import {
  BadRequestException,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiResponse, WorkspaceRole } from '@ai-video-studio/shared-types';
import { MediaService } from './media.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/auth.decorators';
import { AuthUser } from '../auth/auth.types';
import { AccessService } from '../common/access/access.service';
import { ListMediaQueryDto, UploadQueryDto } from './dto/media.dto';
import { UploadAccessGuard } from './upload-access.guard';

@Controller('media')
@UseGuards(JwtAuthGuard)
export class MediaController {
  constructor(
    private readonly mediaService: MediaService,
    private readonly access: AccessService
  ) {}

  @Post('upload')
  @UseGuards(UploadAccessGuard)
  @UseInterceptors(FileInterceptor('file'))
  async upload(
    @CurrentUser() user: AuthUser,
    @Query() query: UploadQueryDto,
    @UploadedFile() file?: Express.Multer.File
  ): Promise<ApiResponse> {
    if (!file) throw new BadRequestException('No file uploaded (multipart field "file" is required)');
    const asset = await this.mediaService.processUpload(user, query.workspaceId, file, query.folderId);
    return { success: true, data: asset, message: 'Media uploaded; processing queued' };
  }

  @Get()
  async list(@CurrentUser() user: AuthUser, @Query() query: ListMediaQueryDto): Promise<ApiResponse> {
    await this.access.assertWorkspaceAccess(user, query.workspaceId, WorkspaceRole.VIEWER);
    return { success: true, data: await this.mediaService.listWorkspaceMedia(query.workspaceId, query.type) };
  }

  @Get(':id')
  async getOne(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<ApiResponse> {
    const asset = await this.access.assertMediaAccess(user, id, WorkspaceRole.VIEWER);
    return { success: true, data: asset };
  }

  @Delete(':id')
  async remove(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<ApiResponse> {
    const asset = await this.access.assertMediaAccess(user, id, WorkspaceRole.EDITOR);
    await this.mediaService.deleteMedia(asset);
    return { success: true, message: 'Media deleted' };
  }
}
