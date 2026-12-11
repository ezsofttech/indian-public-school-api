import { Injectable, BadRequestException, Logger, Inject, forwardRef, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import type { Cache } from 'cache-manager';
import { CloudinaryStorageStrategy } from './strategies/cloudinary-storage.strategy';
// import { LocalStorageStrategy } from './strategies/local-storage.strategy';
import { GalleryRepository } from '../gallery/gallery.repository';
import { GalleryService } from '../gallery/gallery.service';
import { GalleryEventType } from '../gallery/enums/gallery-event-type.enum';
import { PaginationQueryDto } from '../common/dto/pagination-query.dto';
import {
  extractCloudinaryPublicId,
  formatFileSizeErrorMessage,
  formatBytes,
  formatPrettyEventName,
  toRelativeMediaPath,
  toFullMediaUrl,
  resolveCloudinaryExtensionFolder,
  validateUploadFileSize,
} from './utils';
import { FileCompressorService } from './services/file-compressor.service';
import { MulterFile } from '../common/interfaces/multer.interface';

export interface UploadOptions {
  source?: string;
  fromGallery?: boolean;
  storeInGallery?: boolean;
  explicitStoreInGallery?: boolean;
  eventName?: string;
  isPublished?: boolean;
}

@Injectable()
export class UploadsService {
  private readonly logger = new Logger(UploadsService.name);

  constructor(
    private readonly configService: ConfigService,
    private readonly cloudinaryStrategy: CloudinaryStorageStrategy,
    // private readonly localStorageStrategy: LocalStorageStrategy,
    private readonly fileCompressorService: FileCompressorService,
    @Inject(forwardRef(() => GalleryRepository))
    private readonly galleryRepository: GalleryRepository,
    @Inject(CACHE_MANAGER) private readonly cacheManager: Cache,
    @Optional()
    @Inject(forwardRef(() => GalleryService))
    private readonly galleryService?: GalleryService,
  ) {}

  public async invalidateCloudinaryCache() {
    try {
      await this.cacheManager.del('cloudinary_resources_root');
      await this.cacheManager.del('cloudinary_resources_all');
      await this.cacheManager.del('storage_usage_summary');
    } catch {
      // ignore
    }
  }

  async deleteFileByUrl(url: string, skipGalleryCleanup = false): Promise<boolean> {
    if (!url || typeof url !== 'string') return false;

    await this.invalidateCloudinaryCache();

    // 1. Clean up from Gallery repository (galleries collection) only if not skipped
    if (!skipGalleryCleanup) {
      try {
        if (this.galleryRepository?.cleanupFileUrl) {
          await this.galleryRepository.cleanupFileUrl(url);
        }
      } catch (gErr: any) {
        this.logger.warn(`Failed to cleanup gallery DB record for ${url}: ${gErr?.message || gErr}`);
      }
    }

    // 2. Clean up from Storage Strategy (Cloudinary or Local)
    const provider = this.configService.get<string>('STORAGE_PROVIDER', 'cloudinary');

    if (provider === 'cloudinary') {
      const publicIdWithExt = extractCloudinaryPublicId(url, true);
      const publicIdWithoutExt = extractCloudinaryPublicId(url, false);
      const targetKey = publicIdWithExt || publicIdWithoutExt || url;

      this.logger.log(`Deleting Cloudinary asset for URL/key: ${url} (resolved key: ${targetKey})`);
      return this.cloudinaryStrategy.deleteFile(targetKey);
    } else {
      const filename = url.replace(/^\/uploads\//, '');
      if (filename) {
        this.logger.log(`Deleting local storage file: ${filename}`);
        // return this.localStorageStrategy.deleteFile(filename);
      }
    }

    return false;
  }

  private inferGalleryEventTypeForNonImage(
    directory: string,
    explicitEventType?: string,
  ): string {
    const clean = (explicitEventType || '').trim();
    if (clean && clean.toLowerCase() !== 'all' && clean.toLowerCase() !== 'images') {
      return clean;
    }
    switch (directory) {
      case 'pdfs':
        return GalleryEventType.PDFS;
      case 'videos':
        return GalleryEventType.VIDEOS;
      case 'audios':
        return GalleryEventType.AUDIOS;
      case 'documents':
        return GalleryEventType.DOCUMENTS;
      default:
        return GalleryEventType.OTHERS;
    }
  }

  async upload(
    file: MulterFile,
    eventType?: string,
    altText?: string,
    folder?: string,
    options?: UploadOptions,
  ) {
    if (!file || !file.buffer) {
      throw new BadRequestException('No file or empty file buffer provided');
    }

    // Compress file visually losslessly before pushing to storage provider
    const processedFile = await this.fileCompressorService.compress(file);

    const provider = this.configService.get<string>('STORAGE_PROVIDER', 'cloudinary');

    // Simple extension-based Cloudinary folder structure (images, pdfs, videos, audios, documents, others)
    const { directory, folder: targetFolder } = resolveCloudinaryExtensionFolder(
      processedFile,
      this.configService,
    );

    // Enforce upload size limits (<= 500 KB for Student/Staff profile images, <= 5 MB for other images, <= 50 MB for videos)
    const sizeValidationTarget = (folder || eventType || targetFolder).trim();
    validateUploadFileSize(processedFile, sizeValidationTarget);

    let result: import('./strategies/storage-strategy.interface').UploadResult;

    try {
      const strategy = this.cloudinaryStrategy;
      result = await strategy.uploadFile(processedFile, targetFolder);
    } catch (err: any) {
      const rawMsg = err?.message || err?.error?.message || (typeof err === 'string' ? err : String(err)) || 'Unknown upload error';
      const formattedMsg = formatFileSizeErrorMessage(rawMsg);
      this.logger.error(`Storage provider (${provider}) upload failed for "${processedFile?.originalname}": ${formattedMsg}`);
      throw new BadRequestException(`Cloudinary upload failed: ${formattedMsg}`);
    }

    const relativeUrl = toRelativeMediaPath(result.url, this.configService) as string;

    const isFromGalleryPage =
      options?.fromGallery === true ||
      options?.source?.trim().toLowerCase() === 'gallery';
    const isImageUpload = directory === 'images';
    const shouldStoreOtherImage =
      Boolean(options?.storeInGallery) && isImageUpload && !isFromGalleryPage;
    const shouldStoreExplicitAsset =
      Boolean(options?.explicitStoreInGallery) && !isImageUpload && !isFromGalleryPage;

    let resolvedEventType = eventType?.trim() || undefined;
    let galleryRecord: any = undefined;

    const normalizedEventType = (eventType || '').trim().toLowerCase();
    const preservedImageEventType =
      normalizedEventType === GalleryEventType.STUDENT.toLowerCase()
        ? GalleryEventType.STUDENT
        : normalizedEventType === GalleryEventType.STAFF.toLowerCase()
          ? GalleryEventType.STAFF
          : undefined;

    if (shouldStoreOtherImage || shouldStoreExplicitAsset) {
      resolvedEventType = shouldStoreOtherImage
        ? (preservedImageEventType ?? GalleryEventType.OTHERS)
        : this.inferGalleryEventTypeForNonImage(directory, eventType);

      const rawBaseName = (
        options?.eventName ||
        altText ||
        (processedFile.originalname || '').replace(/\.[^/.]+$/, '') ||
        ''
      ).trim();
      const resolvedEventName =
        formatPrettyEventName(rawBaseName) ||
        (isImageUpload ? 'Uploaded Image' : 'Uploaded Asset');

      const galleryPayload = {
        eventName: resolvedEventName,
        eventType: resolvedEventType,
        fileUrl: [relativeUrl],
        isPublished:
          typeof options?.isPublished === 'boolean'
            ? options.isPublished
            : preservedImageEventType
              ? false
              : true,
      };

      try {
        if (this.galleryService) {
          galleryRecord = await this.galleryService.create(galleryPayload);
        } else if (this.galleryRepository) {
          galleryRecord = await this.galleryRepository.create(galleryPayload);
        }
      } catch (err: any) {
        this.logger.warn(
          `Failed to store uploaded asset "${relativeUrl}" in gallery: ${err?.message || err}`,
        );
      }
    }

    await this.invalidateCloudinaryCache();

    // Absolute full URL for frontend preview / immediate consumption
    const fullUrl = /^https?:\/\//i.test(result.url || '')
      ? result.url
      : (toFullMediaUrl(relativeUrl, processedFile.mimetype, this.configService) as string);

    return {
      url: fullUrl,
      secure_url: fullUrl,
      fileUrl: [fullUrl],
      relativeUrl,
      directory,
      folder: targetFolder,
      fileName: processedFile.originalname,
      mimeType: result.mimeType || processedFile.mimetype,
      key: result.key,
      provider: result.provider,
      ...(resolvedEventType ? { eventType: resolvedEventType } : {}),
      ...(galleryRecord ? { galleryRecord } : {}),
    };
  }

  async findAll(queryDto: PaginationQueryDto = {}, directory?: string) {
    const page = Math.max(1, Number(queryDto.page) || 1);
    const limit = Math.max(1, Math.min(500, Number(queryDto.limit) || 20));
    const search = (queryDto.search || '').trim().toLowerCase();

    const resources = await this.getCloudinaryResources(directory);
    const filtered = resources.filter((item) => {
      if (!search) return true;
      return (
        (item.title || '').toLowerCase().includes(search) ||
        (item.category || '').toLowerCase().includes(search) ||
        (item.url || '').toLowerCase().includes(search)
      );
    });

    const total = filtered.length;
    const totalPages = Math.ceil(total / limit) || 1;
    const start = (page - 1) * limit;
    const items = filtered.slice(start, start + limit);

    return {
      items,
      total,
      page,
      limit,
      totalPages,
      hasNextPage: page < totalPages,
      hasPrevPage: page > 1,
    };
  }

  async findOne(id: string) {
    const resources = await this.getCloudinaryResources();
    const matched = resources.find((r) => r.id === id || r.url === id || r.url.endsWith(id));
    if (matched) return matched;
    return this.galleryRepository.findById(id);
  }

  async remove(id: string) {
    try {
      if (id.startsWith('cdn-') || id.includes('http') || id.includes('/') || id.includes('.')) {
        const targetUrl = id.replace(/^cdn-/, '');
        const deleted = await this.deleteFileByUrl(targetUrl, false);
        return { deleted, id };
      }

      try {
        const asset = await this.galleryRepository.findById(id);
        if (asset && Array.isArray(asset.fileUrl)) {
          for (const url of asset.fileUrl) {
            await this.deleteFileByUrl(url, true);
          }
        }
      } catch (err) {
        this.logger.warn(`Could not fetch asset ${id} for Cloudinary deletion prior to database removal: ${err}`);
      }

      try {
        return await this.galleryRepository.delete(id);
      } catch (err: any) {
        if (err?.status === 404 || err?.name === 'NotFoundException') {
          return { deleted: true, id };
        }
        throw err;
      }
    } finally {
      await this.invalidateCloudinaryCache();
    }
  }

  async getCloudinaryResources(folder?: string, forceRefresh = false) {
    const cacheKey = `cloudinary_resources_${folder || 'root'}`;
    if (!forceRefresh) {
      try {
        const cached = await this.cacheManager.get<any[]>(cacheKey);
        if (cached && Array.isArray(cached) && cached.length > 0) {
          return cached;
        }
      } catch {
        // ignore
      }
    }

    const resources = await this.cloudinaryStrategy.listResources(folder, forceRefresh);
    if (resources && Array.isArray(resources)) {
      try {
        await this.cacheManager.set(cacheKey, resources, 120 * 1000); // 2 minutes
      } catch {
        // ignore
      }
    }
    return resources;
  }

  async getStorageUsage(forceRefresh = false) {
    const cacheKey = 'storage_usage_summary';
    if (!forceRefresh) {
      try {
        const cached = await this.cacheManager.get<any>(cacheKey);
        if (cached) {
          return cached;
        }
      } catch {
        // ignore
      }
    }

    const provider = this.configService.get<string>('STORAGE_PROVIDER', 'cloudinary');

    if (provider !== 'cloudinary') {
      const localResult = {
        provider: 'local',
        plan: 'Local Storage',
        lastUpdated: new Date().toISOString(),
        credits: null,
        storage: {
          usedBytes: 0,
          usedFormatted: '0 MB',
          creditsUsage: 0,
        },
        bandwidth: {
          usedBytes: 0,
          usedFormatted: '0 MB',
          creditsUsage: 0,
        },
        transformations: {
          usage: 0,
          creditsUsage: 0,
        },
        resources: {
          total: 0,
          derived: 0,
          objects: 0,
        },
        mediaLimits: {
          imageMax: '10 MB',
          videoMax: '100 MB',
          rawMax: '10 MB',
        },
        status: 'ok',
      };
      return localResult;
    }

    try {
      const [raw, liveResources] = await Promise.all([
        this.cloudinaryStrategy.getUsage(forceRefresh),
        this.getCloudinaryResources(undefined, forceRefresh).catch(() => null),
      ]);

      const scopedList = Array.isArray(liveResources) ? liveResources : null;
      const liveFilesCount = scopedList ? scopedList.length : (raw?.resources ?? 0);
      const liveFolderBytes = scopedList
        ? scopedList.reduce((sum, item) => sum + (Number(item?.bytes) || 0), 0)
        : (raw?.storage?.usage ?? 0);

      if (!raw && !scopedList) {
        return {
          provider: 'cloudinary',
          plan: 'Free',
          lastUpdated: new Date().toISOString(),
          status: 'warning',
          message: 'Unable to retrieve live Cloudinary usage details or rate limited.',
        };
      }

      const creditsUsage = raw?.credits?.usage ?? 0;
      const creditsLimit = raw?.credits?.limit ?? 25;
      const creditsPercentUsed =
        raw?.credits?.used_percent ?? (creditsLimit > 0 ? (creditsUsage / creditsLimit) * 100 : 0);
      const creditsRemaining = Math.max(0, creditsLimit - creditsUsage);
      const creditsPercentRemaining = Math.max(0, 100 - creditsPercentUsed);

      const accountStorageBytes = raw?.storage?.usage ?? 0;
      const bandwidthBytes = raw?.bandwidth?.usage ?? 0;

      const result = {
        provider: 'cloudinary',
        plan: raw?.plan || 'Free',
        lastUpdated: raw?.last_updated || new Date().toISOString().split('T')[0],
        dateRequested: raw?.date_requested,
        credits: {
          usage: Number(creditsUsage.toFixed(2)),
          limit: creditsLimit,
          remaining: Number(creditsRemaining.toFixed(2)),
          percentUsed: Number(creditsPercentUsed.toFixed(2)),
          percentRemaining: Number(creditsPercentRemaining.toFixed(2)),
        },
        storage: {
          usedBytes: liveFolderBytes,
          usedFormatted: formatBytes(liveFolderBytes),
          accountUsedBytes: accountStorageBytes,
          accountUsedFormatted: formatBytes(accountStorageBytes),
          creditsUsage: raw?.storage?.credits_usage ?? 0,
        },
        bandwidth: {
          usedBytes: bandwidthBytes,
          usedFormatted: formatBytes(bandwidthBytes),
          creditsUsage: raw?.bandwidth?.credits_usage ?? 0,
        },
        transformations: {
          usage: raw?.transformations?.usage ?? 0,
          creditsUsage: raw?.transformations?.credits_usage ?? 0,
          breakdown: raw?.transformations?.breakdown,
        },
        resources: {
          total: liveFilesCount,
          accountTotal: raw?.resources ?? 0,
          derived: raw?.derived_resources ?? 0,
          objects: scopedList ? liveFilesCount : (raw?.objects?.usage ?? 0),
        },
        mediaLimits: {
          imageMax: formatBytes(raw?.media_limits?.image_max_size_bytes || 10485760),
          videoMax: formatBytes(raw?.media_limits?.video_max_size_bytes || 104857600),
          rawMax: formatBytes(raw?.media_limits?.raw_max_size_bytes || 10485760),
        },
        rateLimit: {
          allowed: raw?.rate_limit_allowed,
          remaining: raw?.rate_limit_remaining,
          resetAt: raw?.rate_limit_reset_at,
        },
        status: creditsPercentUsed > 90 ? 'critical' : creditsPercentUsed > 75 ? 'warning' : 'ok',
      };

      try {
        await this.cacheManager.set(cacheKey, result, 180 * 1000); // 3 minutes cache
      } catch {
        // ignore
      }

      return result;
    } catch (err: any) {
      this.logger.error(`Error in getStorageUsage: ${err.message}`);
      return {
        provider: 'cloudinary',
        plan: 'Free',
        status: 'error',
        message: err.message,
      };
    }
  }
}

