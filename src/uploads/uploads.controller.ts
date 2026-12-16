import {
  Controller,
  Get,
  Post,
  Delete,
  Param,
  Query,
  UseInterceptors,
  UploadedFile,
  Body,
  UseGuards,
  Req,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { UploadsService } from './uploads.service';
import { PaginationQueryDto } from '../common/dto/pagination-query.dto';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ApiTags, ApiConsumes, ApiBody, ApiBearerAuth, ApiOperation, ApiQuery } from '@nestjs/swagger';
import type { MulterFile } from '../common/interfaces/multer.interface';

@ApiTags('Uploads')
@Controller('v1/uploads')
export class UploadsController {
  constructor(private readonly uploadsService: UploadsService) {}

  @Post()
  @ApiBearerAuth('JWT-auth')
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'Upload file to Cloudinary under extension-based directory' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: {
          type: 'string',
          format: 'binary',
        },
        eventType: { type: 'string', nullable: true },
        folder: { type: 'string', nullable: true },
        altText: { type: 'string', nullable: true },
        eventName: { type: 'string', nullable: true },
        source: { type: 'string', nullable: true },
        fromGallery: { type: 'boolean', nullable: true },
        storeInGallery: { type: 'boolean', nullable: true },
        isPublished: { type: 'boolean', nullable: true },
      },
    },
  })
  @UseInterceptors(FileInterceptor('file'))
  upload(
    @UploadedFile() file: MulterFile,
    @Body('eventType') eventType?: string,
    @Body('album') album?: string,
    @Body('folder') folder?: string,
    @Body('directory') directory?: string,
    @Body('altText') altText?: string,
    @Body('eventName') eventName?: string,
    @Body('source') source?: string,
    @Body('fromGallery') fromGallery?: string,
    @Body('storeInGallery') storeInGallery?: string,
    @Query('folder') queryFolder?: string,
    @Query('eventType') queryEventType?: string,
    @Query('album') queryAlbum?: string,
    @Query('source') querySource?: string,
    @Query('fromGallery') queryFromGallery?: string,
    @Query('storeInGallery') queryStoreInGallery?: string,
    @Query('eventName') queryEventName?: string,
    @Body('isPublished') isPublished?: string,
    @Query('isPublished') queryIsPublished?: string,
  ) {
    const targetFolder = (folder || directory || queryFolder || '').trim();
    const targetEventType = (eventType || queryEventType || album || queryAlbum || '').trim() || undefined;
    const targetEventName = (eventName || queryEventName || '').trim() || undefined;
    const targetSource = (source || querySource || '').trim().toLowerCase() || undefined;
    const fromGalleryFlag = String(fromGallery || queryFromGallery || '').trim().toLowerCase();
    const isFromGallery = targetSource === 'gallery' || fromGalleryFlag === 'true' || fromGalleryFlag === '1';
    const rawStoreFlag = String(storeInGallery || queryStoreInGallery || '').trim().toLowerCase();
    const shouldStoreInGallery =
      rawStoreFlag === 'false' || rawStoreFlag === '0'
        ? false
        : isFromGallery
          ? false
          : true;
    const explicitStoreInGallery = rawStoreFlag === 'true' || rawStoreFlag === '1';
    const rawPublishedFlag = String(isPublished ?? queryIsPublished ?? '').trim().toLowerCase();
    const resolvedIsPublished =
      rawPublishedFlag === 'false' || rawPublishedFlag === '0'
        ? false
        : rawPublishedFlag === 'true' || rawPublishedFlag === '1'
          ? true
          : undefined;

    return this.uploadsService.upload(file, targetEventType, altText, targetFolder || undefined, {
      source: targetSource,
      fromGallery: isFromGallery,
      storeInGallery: shouldStoreInGallery,
      explicitStoreInGallery,
      eventName: targetEventName,
      ...(resolvedIsPublished !== undefined ? { isPublished: resolvedIsPublished } : {}),
    });
  }

  @Post('public')
  @ApiOperation({ summary: 'Public upload file for admission applications and forms' })
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file'))
  publicUpload(
    @UploadedFile() file: MulterFile,
    @Body('eventType') eventType?: string,
    @Body('album') album?: string,
    @Body('folder') folder?: string,
    @Body('altText') altText?: string,
    @Query('folder') queryFolder?: string,
    @Query('eventType') queryEventType?: string,
    @Query('album') queryAlbum?: string,
  ) {
    const resolvedFolder = (folder || queryFolder || '').trim() || undefined;
    const resolvedEventType = (eventType || queryEventType || album || queryAlbum || '').trim() || undefined;

    return this.uploadsService.upload(
      file,
      resolvedEventType,
      altText,
      resolvedFolder,
    );
  }

  @Get('cloudinary-resources')
  @ApiOperation({ summary: 'List direct Cloudinary CDN storage resources' })
  @ApiQuery({ name: 'folder', required: false, type: String, description: 'Filter Cloudinary assets by folder path' })
  getCloudinaryResources(@Query('folder') folder?: string) {
    return this.uploadsService.getCloudinaryResources(folder);
  }

  @Get('storage')
  @ApiOperation({ summary: 'Get Cloudinary storage usage, plan, remaining limits, credits, and metrics' })
  @ApiQuery({ name: 'refresh', required: false, type: String, description: 'Pass true to bypass cache and fetch live metrics' })
  getStorageUsage(@Query('refresh') refresh?: string) {
    return this.uploadsService.getStorageUsage(refresh === 'true');
  }

  @Get()
  @ApiOperation({ summary: 'List uploaded assets with pagination, search, and filtering' })
  @ApiQuery({ name: 'eventType', required: false, type: String, description: 'Filter gallery assets by event type' })
  findAll(
    @Query() queryDto: PaginationQueryDto = {},
    @Query('eventType') eventType?: string,
  ) {
    return this.uploadsService.findAll(queryDto, eventType);
  }

  @Get('{*path}')
  @ApiOperation({ summary: 'Get asset details by ID' })
  findOne(@Param() params: any, @Req() req: any) {
    const rawPath = req.url ? req.url.split('?')[0] : '';
    const targetId = decodeURIComponent(rawPath.replace(/^\/api\/v1\/uploads\/?/, '').replace(/^\/v1\/uploads\/?/, '').replace(/^\/+/, ''));
    return this.uploadsService.findOne(targetId);
  }

  @ApiBearerAuth('JWT-auth')
  @UseGuards(JwtAuthGuard)
  @Delete('{*path}')
  @ApiOperation({ summary: 'Delete file from cloud/local storage and database' })
  remove(@Param() params: any, @Req() req: any) {
    const rawPath = req.url ? req.url.split('?')[0] : '';
    const targetId = decodeURIComponent(rawPath.replace(/^\/api\/v1\/uploads\/?/, '').replace(/^\/v1\/uploads\/?/, '').replace(/^\/+/, ''));
    return this.uploadsService.remove(targetId);
  }
}
