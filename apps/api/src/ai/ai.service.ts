import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { v4 as uuidv4 } from 'uuid';
import { WorkspaceRole } from '@ai-video-studio/shared-types';
import {
  AiEditPlan,
  AiEditPlanSchema,
  SerializedCommand,
  Timeline,
  TimelineSchema,
} from '@ai-video-studio/video-schema';
import { DatabaseService } from '../database/database.service';
import { aiJobs, mediaAssets } from '../database/schema';
import { AccessService } from '../common/access/access.service';
import { CreditsService } from '../billing/credits.service';
import { ProjectsService } from '../projects/projects.service';
import { StorageService } from '../storage/storage.service';
import { AuthUser } from '../auth/auth.types';
import { AnalysisRequest, MediaSummary } from './ai.types';
import { GenerateSubtitlesDto, GeneratePlanDto } from './dto/ai.dto';
import { FfmpegAnalysisService } from './analysis/ffmpeg-analysis.service';
import { AiProviderRegistry } from './providers/provider.registry';
import { PlanValidationError, validateAndDryRun } from './planning/validate-plan';
import { buildSilenceRemovalCommands, eligibleSilenceClips } from './planning/silence';
import { buildSceneSplitCommands, eligibleSceneClips } from './planning/scenes';
import { buildSubtitleCommands, ClipTranscript } from './planning/subtitles';
import { Range, clipSpeed } from './planning/time-mapping';

type MediaRow = typeof mediaAssets.$inferSelect;
type MediaInfo = MediaSummary & { url?: string; storageKey: string };

export type PlanStatus = 'PLANNING' | 'PLANNED' | 'NO_CHANGES' | 'APPLYING' | 'APPLIED' | 'REJECTED' | 'FAILED';

/** Shape persisted in ai_jobs.result */
interface StoredPlan {
  kind: 'edit_plan' | 'subtitles';
  plan: AiEditPlan;
  /** timeline.version the plan was computed (and dry-run) against */
  timelineVersion: number;
  provider: string;
  changes: string[];
  warnings: string[];
  appliedAt?: string;
  appliedVersion?: number;
}

const AnalysisSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('remove_silence'),
    thresholdDb: z.number().min(-90).max(-5).optional(),
    minSilenceSeconds: z.number().min(0.1).max(30).optional(),
  }),
  z.object({ type: z.literal('split_scenes'), threshold: z.number().min(0.05).max(0.95).optional() }),
]);

const MAX_SUBTITLE_MINUTES = 120;

@Injectable()
export class AiService {
  private readonly logger = new Logger(AiService.name);
  private readonly planCredits: number;
  private readonly subtitleCreditsPerMinute: number;

  constructor(
    private readonly databaseService: DatabaseService,
    private readonly access: AccessService,
    private readonly credits: CreditsService,
    private readonly projectsService: ProjectsService,
    private readonly storage: StorageService,
    private readonly providers: AiProviderRegistry,
    private readonly analysis: FfmpegAnalysisService,
    config: ConfigService
  ) {
    this.planCredits = Number(config.get('AI_PLAN_CREDITS') ?? 2);
    this.subtitleCreditsPerMinute = Number(config.get('AI_SUBTITLE_CREDITS_PER_MINUTE') ?? 3);
  }

  private get db() {
    return this.databaseService.db;
  }

  // ---------------------------------------------------------------------------------------------
  // Plan generation
  // ---------------------------------------------------------------------------------------------

  async generatePlan(user: AuthUser, projectId: string, dto: GeneratePlanDto) {
    const project = await this.access.assertProjectAccess(user, projectId, WorkspaceRole.EDITOR);
    const provider = this.providers.get(); // 503 when AI_PROVIDER=none / unconfigured
    const timeline = this.parseTimeline(project.timeline);
    const media = await this.loadMedia(project.workspaceId);
    const selected = dto.selectedClipIds ?? [];

    const jobId = await this.startJob(project.workspaceId, project.id, user.id, dto.prompt, 'edit_plan', this.planCredits, 'AI edit plan');

    try {
      const raw = await provider.planEdits({
        prompt: dto.prompt,
        timeline,
        media: [...media.values()].map(({ storageKey: _k, url: _u, ...m }) => m),
        selectedClipIds: selected,
      });
      const parsed = this.parseProviderOutput(raw);
      const analysisRun = await this.runAnalyses(parsed.analyses, timeline, media, selected);

      const commandsRaw = [...analysisRun.commands, ...parsed.commands];
      const warnings = [...analysisRun.warnings];
      const explanation = [parsed.explanation, ...analysisRun.notes].filter(Boolean).join(' ');

      if (commandsRaw.length === 0) {
        return await this.finishWithoutChanges(jobId, project.workspaceId, dto.prompt, explanation || 'No changes were proposed.', warnings, timeline, provider.name, 'edit_plan', this.planCredits);
      }

      const validated = validateAndDryRun(commandsRaw, timeline, { media, remapIds: true });
      return await this.storePlan({
        jobId,
        kind: 'edit_plan',
        prompt: dto.prompt,
        explanation: explanation || 'AI edit plan',
        validated,
        timeline,
        provider: provider.name,
        warnings,
        confidence: typeof parsed.confidence === 'number' ? parsed.confidence : provider.name === 'local' ? 0.9 : 0.6,
        credits: this.planCredits,
      });
    } catch (err) {
      throw await this.failJob(jobId, project.workspaceId, this.planCredits, err);
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Automatic subtitles
  // ---------------------------------------------------------------------------------------------

  async generateSubtitles(user: AuthUser, projectId: string, dto: GenerateSubtitlesDto) {
    const project = await this.access.assertProjectAccess(user, projectId, WorkspaceRole.EDITOR);
    const transcriber = this.providers.getTranscriber(); // 503 if the provider cannot transcribe (never invents text)
    const timeline = this.parseTimeline(project.timeline);
    const media = await this.loadMedia(project.workspaceId);

    let clips = eligibleSilenceClips(timeline, dto.clipIds);
    if (!dto.clipIds?.length) {
      const videoClips = clips.filter((c) => c.type === 'video');
      clips = videoClips.length > 0 ? videoClips : clips;
    }
    clips = clips.filter((c) => c.mediaId && media.has(c.mediaId));
    if (clips.length === 0) {
      throw new UnprocessableEntityException('There are no video/audio clips with media to transcribe');
    }

    const minutes = clips.reduce((s, c) => s + (c.duration * clipSpeed(c)) / 60, 0);
    if (minutes > MAX_SUBTITLE_MINUTES) {
      throw new UnprocessableEntityException(`Too much audio to transcribe at once (${minutes.toFixed(1)} min, max ${MAX_SUBTITLE_MINUTES})`);
    }
    const credits = this.subtitleCreditsPerMinute > 0 ? Math.max(1, Math.ceil(minutes * this.subtitleCreditsPerMinute)) : 0;
    const prompt = `Generate subtitles (${clips.length} clip(s), ${minutes.toFixed(1)} min)`;
    const jobId = await this.startJob(project.workspaceId, project.id, user.id, prompt, 'subtitles', credits, 'AI subtitles');

    try {
      const transcripts: ClipTranscript[] = [];
      for (const clip of clips) {
        const info = media.get(clip.mediaId!)!;
        const file = this.storage.getLocalPath(info.storageKey);
        const length = clip.duration * clipSpeed(clip);
        const audio = await this.analysis.extractAudioForTranscription(file, clip.sourceStart, length);
        try {
          const result = await transcriber.transcribe(audio, { language: dto.language });
          transcripts.push({ clip, segments: result.segments });
        } finally {
          await this.analysis.cleanup(audio);
        }
      }

      const built = buildSubtitleCommands(timeline, transcripts);
      if (built.error) throw new UnprocessableEntityException(built.error);
      if (built.cueCount === 0) {
        return await this.finishWithoutChanges(jobId, project.workspaceId, prompt, 'No speech was detected, so no subtitles were created.', [], timeline, transcriber.name, 'subtitles', credits);
      }
      const validated = validateAndDryRun(built.commands, timeline, { media, remapIds: true });
      return await this.storePlan({
        jobId,
        kind: 'subtitles',
        prompt,
        explanation: `Add ${built.cueCount} subtitle cue(s) transcribed from the audio of ${clips.length} clip(s).`,
        validated,
        timeline,
        provider: transcriber.name,
        warnings: [],
        confidence: 0.8,
        credits,
      });
    } catch (err) {
      throw await this.failJob(jobId, project.workspaceId, credits, err);
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Plan lifecycle
  // ---------------------------------------------------------------------------------------------

  async listPlans(user: AuthUser, projectId: string) {
    await this.access.assertProjectAccess(user, projectId, WorkspaceRole.VIEWER);
    const rows = await this.db
      .select()
      .from(aiJobs)
      .where(eq(aiJobs.projectId, projectId))
      .orderBy(desc(aiJobs.createdAt))
      .limit(50);
    return rows.map((r) => {
      const stored = r.result as StoredPlan | null;
      return {
        id: r.id,
        type: r.type,
        status: r.status,
        prompt: r.prompt,
        explanation: stored?.plan?.explanation ?? null,
        durationDelta: stored?.plan?.durationDelta ?? 0,
        commandCount: stored?.plan?.commands?.length ?? 0,
        timelineVersion: stored?.timelineVersion ?? null,
        creditsCharged: r.creditsCharged,
        errorMessage: r.errorMessage,
        createdAt: r.createdAt,
      };
    });
  }

  async getPlan(user: AuthUser, projectId: string, planId: string) {
    await this.access.assertProjectAccess(user, projectId, WorkspaceRole.VIEWER);
    const job = await this.loadJob(projectId, planId);
    return this.present(job);
  }

  async applyPlan(user: AuthUser, projectId: string, planId: string) {
    const project = await this.access.assertProjectAccess(user, projectId, WorkspaceRole.EDITOR);
    const job = await this.loadJob(projectId, planId);
    const stored = job.result as StoredPlan | null;
    if (job.status !== 'PLANNED' || !stored) {
      throw new ConflictException(`Plan is ${job.status}; only PLANNED plans can be applied`);
    }
    const timeline = this.parseTimeline(project.timeline);
    if (timeline.version !== stored.timelineVersion) {
      throw new ConflictException(
        `The timeline changed since this plan was created (plan v${stored.timelineVersion}, project v${timeline.version}); generate a new plan`
      );
    }

    // Claim the plan atomically so a double click / two editors cannot apply it twice.
    const claimed = await this.db
      .update(aiJobs)
      .set({ status: 'APPLYING', updatedAt: new Date() })
      .where(and(eq(aiJobs.id, planId), eq(aiJobs.status, 'PLANNED')))
      .returning({ id: aiJobs.id });
    if (claimed.length === 0) throw new ConflictException('Plan is already being applied or was changed');

    try {
      // The STORED plan is applied (never a client body) and re-validated against the live timeline.
      const plan = AiEditPlanSchema.parse(stored.plan);
      const media = await this.loadMedia(project.workspaceId);
      const validated = validateAndDryRun(plan.commands, timeline, { media, remapIds: false });
      const summary = `AI: ${plan.explanation}`.slice(0, 250);
      const saved = await this.projectsService.updateTimeline(project, validated.timeline, user.id, summary, timeline.version);

      await this.db
        .update(aiJobs)
        .set({
          status: 'APPLIED',
          result: { ...stored, appliedAt: new Date().toISOString(), appliedVersion: saved.version },
          updatedAt: new Date(),
        })
        .where(eq(aiJobs.id, planId));
      return {
        planId,
        version: saved.version,
        timeline: saved.timeline,
        durationDelta: validated.durationDelta,
        changes: validated.changes,
      };
    } catch (err) {
      await this.db
        .update(aiJobs)
        .set({ status: 'PLANNED', updatedAt: new Date() })
        .where(and(eq(aiJobs.id, planId), eq(aiJobs.status, 'APPLYING')));
      if (err instanceof PlanValidationError) throw new ConflictException(err.message);
      throw err;
    }
  }

  async rejectPlan(user: AuthUser, projectId: string, planId: string) {
    await this.access.assertProjectAccess(user, projectId, WorkspaceRole.EDITOR);
    await this.loadJob(projectId, planId);
    const updated = await this.db
      .update(aiJobs)
      .set({ status: 'REJECTED', updatedAt: new Date() })
      .where(and(eq(aiJobs.id, planId), eq(aiJobs.projectId, projectId), eq(aiJobs.status, 'PLANNED')))
      .returning({ id: aiJobs.id });
    if (updated.length === 0) throw new ConflictException('Only PLANNED plans can be rejected');
  }

  // ---------------------------------------------------------------------------------------------
  // Internals
  // ---------------------------------------------------------------------------------------------

  private parseTimeline(raw: unknown): Timeline {
    const parsed = TimelineSchema.safeParse(raw);
    if (!parsed.success) throw new UnprocessableEntityException('The stored project timeline is invalid');
    return parsed.data;
  }

  private async loadMedia(workspaceId: string): Promise<Map<string, MediaInfo>> {
    const rows: MediaRow[] = await this.db
      .select()
      .from(mediaAssets)
      .where(and(eq(mediaAssets.workspaceId, workspaceId), eq(mediaAssets.status, 'READY')))
      .limit(2000);
    const map = new Map<string, MediaInfo>();
    for (const r of rows) {
      const meta = (r.metadata ?? {}) as Record<string, any>;
      map.set(r.id, {
        id: r.id,
        name: r.name,
        type: r.type,
        duration: typeof meta.duration === 'number' ? meta.duration : undefined,
        width: typeof meta.width === 'number' ? meta.width : undefined,
        height: typeof meta.height === 'number' ? meta.height : undefined,
        url: r.url,
        storageKey: r.storageKey,
      });
    }
    return map;
  }

  private async loadJob(projectId: string, planId: string) {
    const [job] = await this.db
      .select()
      .from(aiJobs)
      .where(and(eq(aiJobs.id, planId), eq(aiJobs.projectId, projectId)))
      .limit(1);
    if (!job) throw new NotFoundException('AI plan not found');
    return job;
  }

  private present(job: typeof aiJobs.$inferSelect) {
    const stored = job.result as StoredPlan | null;
    return {
      id: job.id,
      type: job.type,
      status: job.status,
      prompt: job.prompt,
      explanation: stored?.plan?.explanation ?? null,
      changes: stored?.changes ?? [],
      warnings: stored?.warnings ?? [],
      durationDelta: stored?.plan?.durationDelta ?? 0,
      timelineVersion: stored?.timelineVersion ?? null,
      provider: stored?.provider ?? null,
      plan: stored?.plan ?? null,
      creditsCharged: job.creditsCharged,
      errorMessage: job.errorMessage,
      createdAt: job.createdAt,
    };
  }

  /** Creates the job row, then charges credits keyed by the job id (idempotent, refundable). */
  private async startJob(workspaceId: string, projectId: string, userId: string, prompt: string, type: string, credits: number, label: string) {
    const jobId = uuidv4();
    await this.db.insert(aiJobs).values({ id: jobId, projectId, userId, prompt, type, status: 'PLANNING' });
    try {
      if (credits > 0) {
        await this.credits.charge(workspaceId, credits, 'ai_deduction', `${label} (${jobId})`, jobId);
        await this.db.update(aiJobs).set({ creditsCharged: credits }).where(eq(aiJobs.id, jobId));
      }
    } catch (err) {
      await this.db.delete(aiJobs).where(eq(aiJobs.id, jobId));
      throw err;
    }
    return jobId;
  }

  private async refundJob(jobId: string, workspaceId: string, credits: number, reason: string) {
    if (credits <= 0) return;
    try {
      await this.credits.refund(workspaceId, credits, 'ai_refund', `Refund: ${reason}`.slice(0, 200), jobId);
    } catch (e) {
      this.logger.error(`Refund for AI job ${jobId} failed: ${(e as Error).message}`);
    }
  }

  /** Marks the job failed, refunds, and returns the exception to throw to the caller. */
  private async failJob(jobId: string, workspaceId: string, credits: number, err: unknown): Promise<Error> {
    const e = err instanceof PlanValidationError ? new UnprocessableEntityException(err.message) : (err as Error);
    await this.db
      .update(aiJobs)
      .set({ status: 'FAILED', errorMessage: (e.message ?? 'failed').slice(0, 1000), creditsCharged: 0, updatedAt: new Date() })
      .where(eq(aiJobs.id, jobId));
    await this.refundJob(jobId, workspaceId, credits, 'AI request failed');
    if (!(e as any).getStatus) this.logger.error(`AI job ${jobId} failed: ${e.stack ?? e.message}`);
    return e;
  }

  private async finishWithoutChanges(
    jobId: string,
    workspaceId: string,
    prompt: string,
    explanation: string,
    warnings: string[],
    timeline: Timeline,
    providerName: string,
    kind: StoredPlan['kind'],
    credits: number
  ) {
    const plan = AiEditPlanSchema.parse({ id: jobId, prompt: prompt.slice(0, 2000), explanation, commands: [], affectedClipIds: [], durationDelta: 0, confidence: 1 });
    const stored: StoredPlan = { kind, plan, timelineVersion: timeline.version, provider: providerName, changes: [], warnings };
    await this.db.update(aiJobs).set({ status: 'NO_CHANGES', result: stored, creditsCharged: 0, updatedAt: new Date() }).where(eq(aiJobs.id, jobId));
    await this.refundJob(jobId, workspaceId, credits, 'no changes produced');
    const [job] = await this.db.select().from(aiJobs).where(eq(aiJobs.id, jobId)).limit(1);
    return { ...this.present(job), creditsCharged: 0 };
  }

  private async storePlan(args: {
    jobId: string;
    kind: StoredPlan['kind'];
    prompt: string;
    explanation: string;
    validated: ReturnType<typeof validateAndDryRun>;
    timeline: Timeline;
    provider: string;
    warnings: string[];
    confidence: number;
    credits: number;
  }) {
    const plan = AiEditPlanSchema.parse({
      id: args.jobId,
      prompt: args.prompt.slice(0, 2000),
      explanation: args.explanation.slice(0, 2000),
      commands: args.validated.commands,
      affectedClipIds: args.validated.affectedClipIds,
      durationDelta: args.validated.durationDelta,
      confidence: Math.min(1, Math.max(0, args.confidence)),
    });
    const stored: StoredPlan = {
      kind: args.kind,
      plan,
      timelineVersion: args.timeline.version,
      provider: args.provider,
      changes: args.validated.changes,
      warnings: args.warnings,
    };
    await this.db.update(aiJobs).set({ status: 'PLANNED', result: stored, updatedAt: new Date() }).where(eq(aiJobs.id, args.jobId));
    const [job] = await this.db.select().from(aiJobs).where(eq(aiJobs.id, args.jobId)).limit(1);
    return this.present(job);
  }

  /** Provider output is untrusted: coerce into a known shape; reject garbage. */
  private parseProviderOutput(raw: unknown): {
    explanation: string;
    commands: unknown[];
    analyses: AnalysisRequest[];
    confidence?: number;
  } {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      throw new UnprocessableEntityException('AI provider returned an invalid plan (not an object)');
    }
    const r = raw as Record<string, unknown>;
    const commands = r.commands === undefined ? [] : r.commands;
    if (!Array.isArray(commands)) throw new UnprocessableEntityException('AI provider returned an invalid plan (commands is not an array)');
    const analysesRaw = r.analyses === undefined ? [] : r.analyses;
    if (!Array.isArray(analysesRaw)) throw new UnprocessableEntityException('AI provider returned an invalid plan (analyses is not an array)');
    const analyses: AnalysisRequest[] = [];
    for (const a of analysesRaw.slice(0, 4)) {
      const parsed = AnalysisSchema.safeParse(a);
      if (!parsed.success) throw new UnprocessableEntityException('AI provider requested an unknown analysis');
      if (!analyses.some((x) => x.type === parsed.data.type)) analyses.push(parsed.data);
    }
    return {
      explanation: typeof r.explanation === 'string' ? r.explanation.trim().slice(0, 1500) : '',
      commands,
      analyses,
      confidence: typeof r.confidence === 'number' && Number.isFinite(r.confidence) ? r.confidence : undefined,
    };
  }

  /** Runs the real ffmpeg analyses the provider asked for and turns the results into commands. */
  private async runAnalyses(requests: AnalysisRequest[], timeline: Timeline, media: Map<string, MediaInfo>, selected: string[]) {
    const commands: SerializedCommand[] = [];
    const warnings: string[] = [];
    const notes: string[] = [];

    for (const req of requests) {
      if (req.type === 'remove_silence') {
        const clips = eligibleSilenceClips(timeline, selected);
        const silenceByMedia = new Map<string, Range[]>();
        for (const mediaId of unique(clips.map((c) => c.mediaId!))) {
          const info = media.get(mediaId);
          if (!info) continue;
          try {
            const file = this.localFile(info);
            const result = await this.analysis.detectSilence(file, req.thresholdDb ?? -30, req.minSilenceSeconds ?? 0.5);
            silenceByMedia.set(mediaId, result.ranges);
          } catch (e) {
            warnings.push(`Skipped "${info.name}": ${(e as Error).message}`);
          }
        }
        const built = buildSilenceRemovalCommands(timeline, silenceByMedia, { clipIds: selected });
        commands.push(...built.commands);
        warnings.push(...built.warnings);
        notes.push(
          built.removedSeconds > 0
            ? `Silence analysis removes ${built.removedSeconds.toFixed(2)}s of silence.`
            : 'Silence analysis found no silent sections to remove.'
        );
      } else {
        // scene splitting must not run on clips the silence pass already rewrote (ids would be stale)
        if (requests.some((r) => r.type === 'remove_silence')) {
          warnings.push('Scene splitting was skipped because it cannot be combined with silence removal in one plan.');
          continue;
        }
        const clips = eligibleSceneClips(timeline, selected);
        const scenesByMedia = new Map<string, number[]>();
        for (const mediaId of unique(clips.map((c) => c.mediaId!))) {
          const info = media.get(mediaId);
          if (!info) continue;
          try {
            scenesByMedia.set(mediaId, await this.analysis.detectScenes(this.localFile(info), req.threshold ?? 0.4));
          } catch (e) {
            warnings.push(`Skipped "${info.name}": ${(e as Error).message}`);
          }
        }
        const built = buildSceneSplitCommands(timeline, scenesByMedia, { clipIds: selected });
        commands.push(...built.commands);
        notes.push(
          built.splitCount > 0
            ? `Scene analysis found ${built.splitCount} scene change(s); the clips are split there.`
            : 'Scene analysis found no scene changes.'
        );
      }
    }
    return { commands, warnings, notes };
  }

  private localFile(info: MediaInfo): string {
    return this.storage.getLocalPath(info.storageKey);
  }
}

function unique<T>(items: T[]): T[] {
  return [...new Set(items)];
}

