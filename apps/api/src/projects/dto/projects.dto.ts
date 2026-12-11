import { IsIn, IsNumber, IsObject, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength } from 'class-validator';
import { AspectRatioPreset } from '@ai-video-studio/video-schema';

const ASPECT_KEYS = Object.keys(AspectRatioPreset);

export class CreateProjectDto {
  @IsUUID()
  workspaceId!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(255)
  name!: string;

  @IsOptional()
  @IsIn(ASPECT_KEYS)
  aspectRatio?: keyof typeof AspectRatioPreset;

  @IsOptional()
  @IsNumber()
  @Min(1)
  @Max(3600)
  duration?: number;
}

export class UpdateProjectDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @IsOptional()
  @IsIn(ASPECT_KEYS)
  aspectRatio?: keyof typeof AspectRatioPreset;
}

export class SaveTimelineDto {
  /** Validated with the shared Zod TimelineSchema in the service. */
  @IsObject()
  timeline!: Record<string, unknown>;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  changeSummary?: string;

  /** Optimistic concurrency: reject the save if the stored version moved on. */
  @IsOptional()
  @IsNumber()
  baseVersion?: number;
}
