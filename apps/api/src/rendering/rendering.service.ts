import { Injectable, NotFoundException, BadRequestException, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DatabaseService } from '../database/database.service';
import { StorageService } from '../storage/storage.service';
import { EditorGateway } from '../editor/editor.gateway';
import { renderJobs, projects } from '../database/schema';
import { RenderJobStatus, RenderOptions, RenderJobDto } from '@ai-video-studio/shared-types';
import { eq, desc } from 'drizzle-orm';
import { v4 as uuidv4 } from 'uuid';
import { Timeline } from '@ai-video-studio/video-schema';
import * as path from 'path';
import * as fs from 'fs';
import ffmpeg, { FfmpegCommand } from 'fluent-ffmpeg';

@Injectable()
export class RenderingService {
  private readonly logger = new Logger(RenderingService.name);
  private readonly memoryJobs = new Map<string, any>();
  private readonly activeProcesses = new Map<string, FfmpegCommand>();

  constructor(
    private readonly databaseService: DatabaseService,
    private readonly storageService: StorageService,
    private readonly editorGateway: EditorGateway,
    private readonly configService: ConfigService
  ) {
    try {
      const ffmpegInstaller = require('@ffmpeg-installer/ffmpeg');
      const ffprobeInstaller = require('@ffprobe-installer/ffprobe');
      if (ffmpegInstaller?.path) ffmpeg.setFfmpegPath(ffmpegInstaller.path);
      if (ffprobeInstaller?.path) ffmpeg.setFfprobePath(ffprobeInstaller.path);
      this.logger.log(`Initialized FFmpeg: ${ffmpegInstaller?.path}`);
    } catch (err: any) {
      this.logger.warn(`Could not set FFmpeg path: ${err.message}`);
    }
  }

  async queueRender(
    projectId: string,
    workspaceId: string,
    userId: string,
    options: RenderOptions,
    clientTimeline?: Timeline
  ): Promise<RenderJobDto> {
    const jobId = uuidv4();

    // Verify and retrieve project timeline
    let projectTimeline: Timeline;
    if (clientTimeline && clientTimeline.tracks) {
      projectTimeline = clientTimeline;
    } else if (this.databaseService.isHealthy) {
      const [proj] = await this.databaseService.db
        .select()
        .from(projects)
        .where(eq(projects.id, projectId))
        .limit(1);

      if (!proj) throw new NotFoundException('Project not found');
      projectTimeline = (proj.timeline as Timeline) || {
        id: projectId,
        name: 'Project',
        width: options.width,
        height: options.height,
        fps: options.fps,
        duration: 30,
        backgroundColor: '#000000',
        tracks: [],
        version: 1,
      };
    } else {
      projectTimeline = {
        id: projectId,
        name: 'Project',
        width: options.width,
        height: options.height,
        fps: options.fps,
        duration: 30,
        backgroundColor: '#000000',
        tracks: [],
        version: 1,
      };
    }

    const maxClipEnd = (projectTimeline.tracks || [])
      .flatMap((t) => t.clips || [])
      .reduce((max, c) => Math.max(max, (c.start || 0) + (c.duration || 0)), 0);

    const duration = maxClipEnd > 0 ? maxClipEnd : projectTimeline.duration || 30;
    const fps = options.fps || projectTimeline.fps || 30;
    const width = options.width || projectTimeline.width || 1920;
    const height = options.height || projectTimeline.height || 1080;
    const totalFrames = Math.max(1, Math.round(duration * fps));

    const jobData: any = {
      id: jobId,
      projectId,
      workspaceId,
      userId,
      status: RenderJobStatus.QUEUED,
      progress: 0,
      currentFrame: 0,
      totalFrames,
      options: options as any,
      outputStorageKey: null,
      outputUrl: null,
      outputSizeBytes: null,
      errorMessage: null,
      startedAt: null,
      completedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    if (this.databaseService.isHealthy) {
      await this.databaseService.db.insert(renderJobs).values(jobData);
    } else {
      this.memoryJobs.set(jobId, jobData);
    }

    this.logger.log(`Queued render job ${jobId} for project ${projectId} (duration: ${duration}s, resolution: ${width}x${height})`);

    // Execute render asynchronously in background
    this.executeRender(
      jobId,
      projectId,
      projectTimeline,
      options,
      duration,
      width,
      height,
      fps,
      totalFrames
    ).catch((err) => {
      this.logger.error(`Render execution error for job ${jobId}: ${err.message}`);
    });

    return jobData;
  }

  private async executeRender(
    jobId: string,
    projectId: string,
    timeline: Timeline,
    options: RenderOptions,
    duration: number,
    width: number,
    height: number,
    fps: number,
    totalFrames: number
  ): Promise<void> {
    try {
      await this.updateJobProgress(jobId, 5, 0);
      this.editorGateway.broadcastRenderProgress({
        projectId,
        jobId,
        progress: 5,
        currentFrame: 0,
        totalFrames,
        fps,
        etaSeconds: Math.round(duration),
      });

      const outputKey = `renders/${jobId}.mp4`;
      const outputPath = this.storageService.getLocalPath(outputKey);
      const rendersDir = path.dirname(outputPath);
      if (!fs.existsSync(rendersDir)) {
        fs.mkdirSync(rendersDir, { recursive: true });
      }

      const visibleTracks = (timeline.tracks || []).filter((t) => t.isVisible !== false);

      // Collect valid visual clips
      const validVisualClips: { clip: any; track: any; localPath: string; isVideo: boolean; hasAudio: boolean }[] = [];
      for (const track of visibleTracks) {
        for (const clip of track.clips || []) {
          if (clip.type === 'video' || clip.type === 'image') {
            const localPath = this.resolveClipFilePath(clip.mediaUrl);
            if (localPath) {
              let hasAudio = false;
              if (clip.type === 'video' && track.isMuted !== true && clip.audio?.muted !== true) {
                hasAudio = await this.checkHasAudioStream(localPath);
              }
              validVisualClips.push({ clip, track, localPath, isVideo: clip.type === 'video', hasAudio });
            } else {
              this.logger.warn(`Could not resolve local file for clip ${clip.id} (url: ${clip.mediaUrl})`);
            }
          }
        }
      }
      validVisualClips.sort((a, b) => (a.clip.start || 0) - (b.clip.start || 0));

      // Collect valid audio clips
      const validAudioClips: { clip: any; track: any; localPath: string }[] = [];
      for (const track of visibleTracks) {
        if (track.isMuted) continue;
        for (const clip of track.clips || []) {
          if (clip.type === 'audio' && clip.audio?.muted !== true) {
            const localPath = this.resolveClipFilePath(clip.mediaUrl);
            if (localPath) {
              validAudioClips.push({ clip, track, localPath });
            }
          }
        }
      }

      // Collect text clips
      const validTextClips: any[] = [];
      for (const track of visibleTracks) {
        for (const clip of track.clips || []) {
          if (clip.type === 'text' && clip.text?.content) {
            validTextClips.push(clip);
          }
        }
      }

      const command = ffmpeg();
      this.activeProcesses.set(jobId, command);

      // Input 0: base canvas
      command.input(`color=c=black:s=${width}x${height}:r=${fps}`).inputFormat('lavfi').duration(duration);

      // Input 1: base silent audio
      command.input('anullsrc=r=44100:cl=stereo').inputFormat('lavfi').duration(duration);

      let nextInputIdx = 2;
      const visualInputs: { inputIdx: number; clip: any; isVideo: boolean; hasAudio: boolean }[] = [];
      const audioOnlyInputs: { inputIdx: number; clip: any }[] = [];

      for (const vc of validVisualClips) {
        command.input(vc.localPath);
        if (vc.isVideo) {
          command.inputOptions(['-ss ' + (vc.clip.sourceStart || 0), '-t ' + (vc.clip.duration || 5)]);
        } else {
          command.inputOptions(['-loop 1', '-t ' + (vc.clip.duration || 5)]);
        }
        visualInputs.push({ inputIdx: nextInputIdx, clip: vc.clip, isVideo: vc.isVideo, hasAudio: vc.hasAudio });
        nextInputIdx++;
      }

      for (const ac of validAudioClips) {
        command.input(ac.localPath);
        command.inputOptions(['-ss ' + (ac.clip.sourceStart || 0), '-t ' + (ac.clip.duration || 5)]);
        audioOnlyInputs.push({ inputIdx: nextInputIdx, clip: ac.clip });
        nextInputIdx++;
      }

      // Complex filter graph
      const filterGraph: string[] = [];

      let currentVStage = '0:v';
      for (let i = 0; i < visualInputs.length; i++) {
        const vIn = visualInputs[i];
        const vLabel = `v_${vIn.inputIdx}`;
        const start = Math.max(0, vIn.clip.start || 0);
        const end = start + (vIn.clip.duration || 5);

        filterGraph.push(
          `[${vIn.inputIdx}:v]scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1,setpts=PTS-STARTPTS+${start}/TB[${vLabel}]`
        );
        const nextVStage = `v_stage_${i}`;
        filterGraph.push(
          `[${currentVStage}][${vLabel}]overlay=enable='between(t,${start},${end})'[${nextVStage}]`
        );
        currentVStage = nextVStage;
      }

      // Add text overlays if present
      const defaultFont = [
        '/System/Library/Fonts/Supplemental/Arial.ttf',
        '/System/Library/Fonts/Helvetica.ttc',
        '/System/Library/Fonts/Geneva.ttf',
        '/Library/Fonts/Arial.ttf',
        '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
      ].find((f) => fs.existsSync(f));

      const textFilters: string[] = [];
      for (const tc of validTextClips) {
        if (tc.text?.content) {
          const sanitized = tc.text.content.replace(/[':\\]/g, ' ').trim();
          const fontSize = tc.text.fontSize || 48;
          const fontColor = tc.text.color || 'white';
          const start = Math.max(0, tc.start || 0);
          const end = start + (tc.duration || 5);
          const fontArg = defaultFont ? `fontfile='${defaultFont}':` : '';
          textFilters.push(
            `drawtext=${fontArg}text='${sanitized}':fontsize=${fontSize}:fontcolor=${fontColor}:x=(w-text_w)/2:y=(h-text_h)/2:enable='between(t,${start},${end})'`
          );
        }
      }

      if (textFilters.length > 0) {
        filterGraph.push(`[${currentVStage}]${textFilters.join(',')}[final_v]`);
      } else {
        filterGraph.push(`[${currentVStage}]null[final_v]`);
      }

      // Audio streams mixing
      const audioStreamLabels: string[] = [];

      for (const vIn of visualInputs) {
        if (vIn.isVideo && vIn.hasAudio) {
          const aLabel = `a_${vIn.inputIdx}`;
          const delayMs = Math.max(0, Math.round((vIn.clip.start || 0) * 1000));
          const volume = typeof vIn.clip.audio?.volume === 'number' ? vIn.clip.audio.volume : 1;
          filterGraph.push(`[${vIn.inputIdx}:a]adelay=${delayMs}|${delayMs},volume=${volume}[${aLabel}]`);
          audioStreamLabels.push(aLabel);
        }
      }

      for (const aIn of audioOnlyInputs) {
        const aLabel = `a_${aIn.inputIdx}`;
        const delayMs = Math.max(0, Math.round((aIn.clip.start || 0) * 1000));
        const volume = typeof aIn.clip.audio?.volume === 'number' ? aIn.clip.audio.volume : 1;
        filterGraph.push(`[${aIn.inputIdx}:a]adelay=${delayMs}|${delayMs},volume=${volume}[${aLabel}]`);
        audioStreamLabels.push(aLabel);
      }

      if (audioStreamLabels.length > 0) {
        const mixInputs = ['[1:a]', ...audioStreamLabels.map((l) => `[${l}]`)].join('');
        filterGraph.push(`${mixInputs}amix=inputs=${1 + audioStreamLabels.length}:duration=first:dropout_transition=0[final_a]`);
      } else {
        filterGraph.push(`[1:a]anull[final_a]`);
      }

      command
        .complexFilter(filterGraph)
        .outputOptions([
          '-map [final_v]',
          '-map [final_a]',
          '-c:v libx264',
          '-c:a aac',
          '-b:a 192k',
          '-preset fast',
          '-pix_fmt yuv420p',
          '-movflags +faststart',
        ])
        .output(outputPath);

      let lastProgressPercent = 5;
      let lastProgressTime = 0;

      command.on('progress', (progress) => {
        let percent = 5;
        if (progress.frames && totalFrames > 0) {
          percent = Math.min(99, Math.max(5, Math.round((progress.frames / totalFrames) * 100)));
        } else if (progress.timemark) {
          const parts = progress.timemark.split(':');
          if (parts.length === 3) {
            const secs = parseFloat(parts[0]) * 3600 + parseFloat(parts[1]) * 60 + parseFloat(parts[2]);
            percent = Math.min(99, Math.max(5, Math.round((secs / duration) * 100)));
          }
        }

        const now = Date.now();
        if (percent > lastProgressPercent && (now - lastProgressTime > 150 || percent >= 95)) {
          lastProgressPercent = percent;
          lastProgressTime = now;
          this.updateJobProgress(jobId, percent, progress.frames);
          const remainingFrames = Math.max(0, totalFrames - (progress.frames || 0));
          const etaSeconds = fps > 0 ? Math.round(remainingFrames / fps) : 0;
          this.editorGateway.broadcastRenderProgress({
            projectId,
            jobId,
            progress: percent,
            currentFrame: progress.frames || 0,
            totalFrames,
            fps,
            etaSeconds,
          });
        }
      });

      command.on('end', async () => {
        this.activeProcesses.delete(jobId);
        const stat = fs.existsSync(outputPath) ? fs.statSync(outputPath) : { size: 1024 };
        await this.completeJob(jobId, outputKey, stat.size);
        const outputUrl = `/storage/${outputKey}`;
        this.editorGateway.broadcastRenderCompleted({
          projectId,
          jobId,
          outputUrl,
          outputSizeBytes: stat.size,
        });
        this.logger.log(`Render job ${jobId} completed successfully: ${outputPath} (${stat.size} bytes)`);
      });

      command.on('error', async (err: any) => {
        this.activeProcesses.delete(jobId);
        this.logger.error(`Render job ${jobId} failed: ${err.message}`);
        await this.failJob(jobId, err.message);
      });

      command.run();
    } catch (err: any) {
      this.activeProcesses.delete(jobId);
      this.logger.error(`Failed to execute render for job ${jobId}: ${err.message}`);
      await this.failJob(jobId, err.message);
    }
  }

  private resolveClipFilePath(mediaUrl?: string | null): string | null {
    if (!mediaUrl) return null;

    let key = mediaUrl;
    if (key.includes('/storage/')) {
      key = key.substring(key.indexOf('/storage/') + '/storage/'.length);
    }
    key = key.replace(/^\/+/, '');

    // 1. Standard storage service local path
    const standardPath = this.storageService.getLocalPath(key);
    if (fs.existsSync(standardPath)) return standardPath;

    // 2. Relative to process.cwd() / storage
    const cwdPath = path.resolve(process.cwd(), 'storage', key);
    if (fs.existsSync(cwdPath)) return cwdPath;

    // 3. apps/api/storage
    const apiPath = path.resolve(process.cwd(), 'apps/api/storage', key);
    if (fs.existsSync(apiPath)) return apiPath;

    // 4. Absolute path
    if (path.isAbsolute(mediaUrl) && fs.existsSync(mediaUrl)) return mediaUrl;

    return null;
  }

  private async checkHasAudioStream(filePath: string): Promise<boolean> {
    return new Promise((resolve) => {
      ffmpeg.ffprobe(filePath, (err, metadata) => {
        if (err || !metadata || !metadata.streams) return resolve(false);
        const hasAudio = metadata.streams.some((s) => s.codec_type === 'audio');
        resolve(hasAudio);
      });
    });
  }

  async getJob(jobId: string): Promise<RenderJobDto> {
    if (this.databaseService.isHealthy) {
      const [job] = await this.databaseService.db
        .select()
        .from(renderJobs)
        .where(eq(renderJobs.id, jobId))
        .limit(1);

      if (!job) throw new NotFoundException('Render job not found');
      return job as any;
    }

    const job = this.memoryJobs.get(jobId);
    if (!job) throw new NotFoundException('Render job not found');
    return job;
  }

  async updateJobProgress(jobId: string, progress: number, currentFrame?: number) {
    if (this.databaseService.isHealthy) {
      await this.databaseService.db
        .update(renderJobs)
        .set({
          progress,
          currentFrame,
          status: progress >= 100 ? RenderJobStatus.COMPLETED : RenderJobStatus.PROCESSING,
          updatedAt: new Date(),
        })
        .where(eq(renderJobs.id, jobId));
    } else {
      const job = this.memoryJobs.get(jobId);
      if (job) {
        job.progress = progress;
        job.currentFrame = currentFrame;
        job.status = progress >= 100 ? RenderJobStatus.COMPLETED : RenderJobStatus.PROCESSING;
        this.memoryJobs.set(jobId, job);
      }
    }
  }

  async completeJob(jobId: string, storageKey: string, sizeBytes: number) {
    const url = await this.storageService.getUrl(storageKey);
    if (this.databaseService.isHealthy) {
      await this.databaseService.db
        .update(renderJobs)
        .set({
          status: RenderJobStatus.COMPLETED,
          progress: 100,
          outputStorageKey: storageKey,
          outputUrl: url,
          outputSizeBytes: sizeBytes,
          completedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(renderJobs.id, jobId));
    } else {
      const job = this.memoryJobs.get(jobId);
      if (job) {
        job.status = RenderJobStatus.COMPLETED;
        job.progress = 100;
        job.outputStorageKey = storageKey;
        job.outputUrl = url;
        job.outputSizeBytes = sizeBytes;
        job.completedAt = new Date();
        this.memoryJobs.set(jobId, job);
      }
    }
  }

  async failJob(jobId: string, errorMessage: string) {
    if (this.databaseService.isHealthy) {
      await this.databaseService.db
        .update(renderJobs)
        .set({
          status: RenderJobStatus.FAILED,
          errorMessage,
          updatedAt: new Date(),
        })
        .where(eq(renderJobs.id, jobId));
    } else {
      const job = this.memoryJobs.get(jobId);
      if (job) {
        job.status = RenderJobStatus.FAILED;
        job.errorMessage = errorMessage;
        this.memoryJobs.set(jobId, job);
      }
    }
  }

  async cancelJob(jobId: string) {
    const active = this.activeProcesses.get(jobId);
    if (active) {
      try {
        active.kill('SIGKILL');
      } catch (err: any) {
        this.logger.warn(`Could not kill ffmpeg process for ${jobId}: ${err.message}`);
      }
      this.activeProcesses.delete(jobId);
    }

    if (this.databaseService.isHealthy) {
      await this.databaseService.db
        .update(renderJobs)
        .set({ status: RenderJobStatus.CANCELLED, updatedAt: new Date() })
        .where(eq(renderJobs.id, jobId));
    } else {
      const job = this.memoryJobs.get(jobId);
      if (job) {
        job.status = RenderJobStatus.CANCELLED;
        this.memoryJobs.set(jobId, job);
      }
    }
    return { success: true };
  }

  async getProjectJobs(projectId: string) {
    if (this.databaseService.isHealthy) {
      return this.databaseService.db
        .select()
        .from(renderJobs)
        .where(eq(renderJobs.projectId, projectId))
        .orderBy(desc(renderJobs.createdAt));
    }
    return Array.from(this.memoryJobs.values()).filter((j) => j.projectId === projectId);
  }
}
