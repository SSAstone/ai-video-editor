import { IsEnum, IsOptional, IsUUID } from 'class-validator';
import { MediaType } from '@ai-video-studio/shared-types';

export class UploadQueryDto {
  @IsUUID()
  workspaceId!: string;

  @IsOptional()
  @IsUUID()
  folderId?: string;
}

export class ListMediaQueryDto {
  @IsUUID()
  workspaceId!: string;

  @IsOptional()
  @IsEnum(MediaType)
  type?: MediaType;
}
