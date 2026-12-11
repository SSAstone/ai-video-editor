import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { v4 as uuidv4 } from 'uuid';
import { AspectRatioPreset, Timeline, TimelineSchema, Track } from '@ai-video-studio/video-schema';
import { DatabaseService, DbExecutor } from '../database/database.service';
import { editorVersions, mediaAssets, projects } from '../database/schema';
import { CreateProjectDto, UpdateProjectDto } from './dto/projects.dto';

/** An autosave only creates a history entry if the last one is older than this. */
const AUTOSAVE_HISTORY_INTERVAL_MS = 5 * 60 * 1000;

type ProjectRow = typeof projects.$inferSelect;

@Injectable()
export class ProjectsService {
  constructor(private readonly databaseService: DatabaseService) {}

  private get db() {
    return this.databaseService.db;
  }

  private buildTrack(type: Track['type'], name: string, index: number): Track {
    return { id: uuidv4(), type, name, index, isLocked: false, isMuted: false, isVisible: true, clips: [] };
  }

  async createProject(userId: string, dto: CreateProjectDto): Promise<ProjectRow> {
    const projectId = uuidv4();
    const aspectKey = dto.aspectRatio ?? 'LANDSCAPE_16_9';
    const preset = AspectRatioPreset[aspectKey];
    const name = dto.name.trim();
    const duration = dto.duration ?? 30;

    const timeline: Timeline = {
      id: projectId,
      name,
      width: preset.width,
      height: preset.height,
      fps: 30,
      duration,
      backgroundColor: '#000000',
      tracks: [
        this.buildTrack('video', 'Video 1', 0),
        this.buildTrack('audio', 'Audio 1', 1),
        this.buildTrack('text', 'Text & Titles', 2),
      ],
      version: 1,
    };

    return this.insertProject(this.db, userId, {
      id: projectId,
      workspaceId: dto.workspaceId,
      name,
      aspectRatio: aspectKey,
      width: preset.width,
      height: preset.height,
      fps: 30,
      duration,
      timeline,
    }, 'Initial project creation');
  }

  private async insertProject(
    executor: DbExecutor,
    userId: string,
    values: typeof projects.$inferInsert & { timeline: Timeline },
    summary: string
  ): Promise<ProjectRow> {
    const run = async (tx: DbExecutor) => {
      const [project] = await tx.insert(projects).values(values).returning();
      await tx.insert(editorVersions).values({
        projectId: project.id,
        userId,
        versionNumber: values.timeline.version,
        timeline: values.timeline,
        changeSummary: summary,
      });
      return project;
    };
    return executor === this.db
      ? this.db.transaction((tx) => run(tx as unknown as DbExecutor))
      : run(executor);
  }

  getWorkspaceProjects(workspaceId: string) {
    // the (large) timeline JSON is deliberately not selected for list views
    return this.db
      .select({
        id: projects.id,
        workspaceId: projects.workspaceId,
        name: projects.name,
        description: projects.description,
        thumbnailUrl: projects.thumbnailUrl,
        aspectRatio: projects.aspectRatio,
        width: projects.width,
        height: projects.height,
        fps: projects.fps,
        duration: projects.duration,
        createdAt: projects.createdAt,
        updatedAt: projects.updatedAt,
      })
      .from(projects)
      .where(and(eq(projects.workspaceId, workspaceId), eq(projects.isArchived, false)))
      .orderBy(desc(projects.updatedAt));
  }

  async getProjectById(projectId: string): Promise<ProjectRow> {
    const [project] = await this.db.select().from(projects).where(eq(projects.id, projectId)).limit(1);
    if (!project) throw new NotFoundException(`Project ${projectId} not found`);
    return project;
  }

  /** Validates and persists a timeline; returns the stored (normalised) timeline. */
  async updateTimeline(
    project: ProjectRow,
    rawTimeline: unknown,
    userId?: string,
    changeSummary?: string,
    baseVersion?: number
  ) {
    const parsed = TimelineSchema.safeParse(rawTimeline);
    if (!parsed.success) {
      throw new BadRequestException(
        `Invalid timeline: ${parsed.error.issues
          .slice(0, 5)
          .map((i) => `${i.path.join('.')}: ${i.message}`)
          .join('; ')}`
      );
    }
    const timeline: Timeline = { ...parsed.data, id: project.id };
    await this.assertMediaBelongsToWorkspace(timeline, project.workspaceId);

    const result = await this.db.transaction(async (tx) => {
      // Lock the row so concurrent saves serialise and versions stay monotonic
      const [locked] = await tx
        .select({ timeline: projects.timeline })
        .from(projects)
        .where(eq(projects.id, project.id))
        .for('update');
      const currentVersion = (locked.timeline as Timeline).version ?? 1;
      if (baseVersion !== undefined && baseVersion !== currentVersion) {
        throw new ConflictException(
          `Project was modified elsewhere (server version ${currentVersion}, yours ${baseVersion})`
        );
      }
      const version = currentVersion + 1;
      const stored: Timeline = { ...timeline, version };

      await tx
        .update(projects)
        .set({
          timeline: stored,
          duration: stored.duration,
          width: stored.width,
          height: stored.height,
          fps: stored.fps,
          updatedAt: new Date(),
        })
        .where(eq(projects.id, project.id));

      const [latest] = await tx
        .select({ createdAt: editorVersions.createdAt })
        .from(editorVersions)
        .where(eq(editorVersions.projectId, project.id))
        .orderBy(desc(editorVersions.versionNumber))
        .limit(1);
      const stale = !latest || Date.now() - latest.createdAt.getTime() > AUTOSAVE_HISTORY_INTERVAL_MS;
      if (changeSummary || stale) {
        await tx.insert(editorVersions).values({
          projectId: project.id,
          userId: userId ?? null,
          versionNumber: version,
          timeline: stored,
          changeSummary: changeSummary ?? 'Autosave',
        });
      }
      return { version, timeline: stored };
    });

    return { success: true as const, ...result };
  }

  /** Every referenced media asset must live in the project's own workspace. */
  private async assertMediaBelongsToWorkspace(timeline: Timeline, workspaceId: string) {
    const ids = [
      ...new Set(timeline.tracks.flatMap((t) => t.clips.map((c) => c.mediaId)).filter((v): v is string => !!v)),
    ];
    if (ids.length === 0) return;
    const rows = await this.db
      .select({ id: mediaAssets.id })
      .from(mediaAssets)
      .where(and(inArray(mediaAssets.id, ids), eq(mediaAssets.workspaceId, workspaceId)));
    if (rows.length !== ids.length) {
      throw new BadRequestException('Timeline references media that does not belong to this workspace');
    }
  }

  async updateProjectMeta(project: ProjectRow, updates: UpdateProjectDto) {
    const set: Partial<typeof projects.$inferInsert> = { updatedAt: new Date() };
    const timeline = { ...(project.timeline as Timeline) };

    if (updates.name !== undefined) {
      set.name = updates.name.trim();
      timeline.name = set.name;
    }
    if (updates.description !== undefined) set.description = updates.description;
    if (updates.aspectRatio !== undefined) {
      const preset = AspectRatioPreset[updates.aspectRatio];
      set.aspectRatio = updates.aspectRatio;
      set.width = preset.width;
      set.height = preset.height;
      timeline.width = preset.width;
      timeline.height = preset.height;
    }
    set.timeline = timeline;

    const [updated] = await this.db.update(projects).set(set).where(eq(projects.id, project.id)).returning();
    return updated;
  }

  async deleteProject(projectId: string) {
    await this.db.update(projects).set({ isArchived: true, updatedAt: new Date() }).where(eq(projects.id, projectId));
    return { success: true };
  }

  /** Deep-copies the timeline (fresh ids for tracks and clips) into a new project. */
  async duplicateProject(original: ProjectRow, userId: string): Promise<ProjectRow> {
    const newId = uuidv4();
    const source = original.timeline as Timeline;
    const trackIdMap = new Map<string, string>();
    const tracks: Track[] = source.tracks.map((t) => {
      const id = uuidv4();
      trackIdMap.set(t.id, id);
      return { ...t, id, clips: [] };
    });
    source.tracks.forEach((t, i) => {
      tracks[i].clips = t.clips.map((c) => ({ ...c, id: uuidv4(), trackId: trackIdMap.get(t.id)! }));
    });

    const name = `${original.name} (Copy)`;
    const timeline: Timeline = { ...source, id: newId, name, tracks, version: 1 };

    return this.insertProject(this.db, userId, {
      id: newId,
      workspaceId: original.workspaceId,
      name,
      description: original.description,
      aspectRatio: original.aspectRatio,
      width: original.width,
      height: original.height,
      fps: original.fps,
      duration: original.duration,
      timeline,
    }, `Duplicated from "${original.name}"`);
  }

  getProjectVersions(projectId: string) {
    return this.db
      .select({
        id: editorVersions.id,
        versionNumber: editorVersions.versionNumber,
        changeSummary: editorVersions.changeSummary,
        userId: editorVersions.userId,
        createdAt: editorVersions.createdAt,
      })
      .from(editorVersions)
      .where(eq(editorVersions.projectId, projectId))
      .orderBy(desc(editorVersions.versionNumber));
  }

  async getVersion(projectId: string, versionNumber: number) {
    const [row] = await this.db
      .select()
      .from(editorVersions)
      .where(and(eq(editorVersions.projectId, projectId), eq(editorVersions.versionNumber, versionNumber)))
      .limit(1);
    if (!row) throw new NotFoundException('Version not found');
    return row;
  }
}
