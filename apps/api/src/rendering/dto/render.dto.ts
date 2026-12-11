import { Type } from 'class-transformer';
import { IsIn, IsInt, IsObject, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { ExportFormat, ExportResolution } from '@ai-video-studio/shared-types';

export class RenderOptionsDto {
  /** Only H.264/AAC MP4 is implemented; other formats are rejected rather than faked. */
  @IsIn([ExportFormat.MP4])
  format!: ExportFormat.MP4;

  @IsIn(Object.values(ExportResolution))
  resolution!: ExportResolution;

  @IsInt()
  @Min(128)
  @Max(7680)
  width!: number;

  @IsInt()
  @Min(128)
  @Max(7680)
  height!: number;

  @IsInt()
  @Min(12)
  @Max(120)
  fps!: number;

  @IsOptional()
  @IsIn(['fast', 'balanced', 'high'])
  quality?: 'fast' | 'balanced' | 'high';

  @IsOptional()
  @IsInt()
  @Min(250)
  @Max(100000)
  bitrateKbps?: number;

  @IsOptional()
  @IsInt()
  @Min(64)
  @Max(512)
  audioBitrateKbps?: number;
}

export class QueueRenderDto {
  @IsObject()
  @ValidateNested()
  @Type(() => RenderOptionsDto)
  options!: RenderOptionsDto;

  /** Same key for the same project returns the existing job instead of charging again. */
  @IsOptional()
  @IsString()
  @MaxLength(128)
  @Matches(/^[A-Za-z0-9._:-]+$/, { message: 'idempotencyKey may only contain letters, digits and . _ : -' })
  idempotencyKey?: string;
}
