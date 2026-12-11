import { Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { count, eq } from 'drizzle-orm';
import { v4 as uuidv4 } from 'uuid';
import { Timeline, TimelineSchema } from '@ai-video-studio/video-schema';
import { DatabaseService } from '../database/database.service';
import { editorVersions, projects, templates } from '../database/schema';
import { buildDefaultTemplates } from './default-templates';

@Injectable()
export class TemplatesService implements OnModuleInit {
  private readonly logger = new Logger(TemplatesService.name);

  constructor(private readonly databaseService: DatabaseService) {}

  private get db() {
    return this.databaseService.db;
  }

  /** Seeds the built-in templates the first time the table is empty. */
  async onModuleInit() {
    const [{ value }] = await this.db.select({ value: count() }).from(templates);
    if (Number(value) > 0) return;
    await this.db.insert(templates).values(
      buildDefaultTemplates().map((t) => ({ ...t, isPublic: true }))
    );
    this.logger.log('Seeded default templates');
  }

  getTemplates() {
    return this.db.select().from(templates).where(eq(templates.isPublic, true)).orderBy(templates.name);
  }

  async getTemplate(id: string) {
    const [tpl] = await this.db.select().from(templates).where(eq(templates.id, id)).limit(1);
    if (!tpl || !tpl.isPublic) throw new NotFoundException('Template not found');
    return tpl;
  }

  /** Instantiates a template as a new project with fresh track / clip ids. */
  async createProjectFromTemplate(templateId: string, workspaceId: string, userId: string, name?: string) {
    const tpl = await this.getTemplate(templateId);
    const source = TimelineSchema.parse(tpl.timeline);
    const projectId = uuidv4();

    const trackIds = new Map<string, string>();
    const tracks = source.tracks.map((t) => {
      const id = uuidv4();
      trackIds.set(t.id, id);
      return { ...t, id };
    });
    tracks.forEach((t, i) => {
      t.clips = source.tracks[i].clips.map((c) => ({ ...c, id: uuidv4(), trackId: t.id }));
    });

    const projectName = (name ?? tpl.name).trim();
    const timeline: Timeline = { ...source, id: projectId, name: projectName, tracks, version: 1 };

    return this.db.transaction(async (tx) => {
      const [project] = await tx
        .insert(projects)
        .values({
          id: projectId,
          workspaceId,
          name: projectName,
          aspectRatio: tpl.aspectRatio,
          width: timeline.width,
          height: timeline.height,
          fps: timeline.fps,
          duration: timeline.duration,
          timeline,
        })
        .returning();
      await tx.insert(editorVersions).values({
        projectId,
        userId,
        versionNumber: 1,
        timeline,
        changeSummary: `Created from template "${tpl.name}"`,
      });
      return project;
    });
  }
}
