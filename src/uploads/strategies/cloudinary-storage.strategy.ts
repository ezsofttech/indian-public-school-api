import { Injectable, Logger, BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';
import { IStorageStrategy, UploadResult } from './storage-strategy.interface';
import {
  formatFileSizeErrorMessage,
  toRelativeMediaPath,
  getCloudinaryRootFolder,
  getCloudinaryAssetsPrefix,
  getUploadExtensionDirectory,
  resolveCloudinaryExtensionFolder,
  UPLOAD_EXTENSION_DIRECTORIES,
  validateUploadFileSize,
} from '../utils';
import { MulterFile } from '../../common/interfaces/multer.interface';
import {
  BoundedMemoryCacheMap,
  DEFAULT_CACHE_MAX_BYTES,
  globalCacheBudget,
} from '../../common/cache/bounded-memory-cache';

@Injectable()
export class CloudinaryStorageStrategy implements IStorageStrategy {
  private readonly logger = new Logger(CloudinaryStorageStrategy.name);
  private cache = new BoundedMemoryCacheMap<string, { timestamp: number; data: any[] }>({
    maxBytes: DEFAULT_CACHE_MAX_BYTES,
    name: 'CloudinaryStrategyCache',
    budget: globalCacheBudget,
  });
  private readonly CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes cache to prevent hitting 500 ops/hr rate limit
  private rateLimitUntil: number = 0;

  constructor(private readonly configService: ConfigService) {}

  private getCredentials() {
    return {
      cloudName: (this.configService.get<string>('cloudinary.cloudName') || '').trim(),
      apiKey: (this.configService.get<string>('cloudinary.apiKey') || '').trim(),
      apiSecret: (this.configService.get<string>('cloudinary.apiSecret') || '').trim(),
    };
  }

  private invalidateCache() {
    this.cache.clear();
    this.rateLimitUntil = 0;
  }

  private isRateLimitError(err: any): boolean {
    if (!err) return false;
    const httpCode = err.http_code || err.error?.http_code || err.status || err.statusCode;
    if (httpCode === 429 || httpCode === 420) return true;

    const message = (
      err.message ||
      err.error?.message ||
      (typeof err === 'string' ? err : JSON.stringify(err))
    ).toLowerCase();

    return (
      message.includes('slow down') ||
      message.includes('out of processing capacity') ||
      message.includes('rate limit') ||
      message.includes('too many requests')
    );
  }

  async uploadFile(file: MulterFile, folder?: string): Promise<UploadResult> {
    if (!file || !file.buffer || file.buffer.length === 0) {
      throw new BadRequestException('Empty file or missing file buffer provided');
    }

    const { directory: extDirectory, folder: resolvedFolder } = resolveCloudinaryExtensionFolder(
      file,
      this.configService,
    );

    // Enforce upload size limits using caller hint (e.g. Student/Staff 500 KB avatar rule) or resolved folder
    validateUploadFileSize(file, folder || resolvedFolder);

    const isPdf = extDirectory === 'pdfs';
    const isVideo = extDirectory === 'videos';
    const isAudio = extDirectory === 'audios';
    const isImage = extDirectory === 'images';

    const doUpload = async (resourceType: 'image' | 'video' | 'raw' | 'auto'): Promise<UploadResult> => {
      const { cloudName, apiKey, apiSecret } = this.getCredentials();
      if (!cloudName || !apiKey || !apiSecret) {
        throw new BadRequestException('Cloudinary credentials (cloudName, apiKey, apiSecret) are missing in environment');
      }

      const cleanName = file.originalname.replace(/\.[^/.]+$/, '').replace(/[^a-zA-Z0-9._-]/g, '_');
      const publicId = `${Date.now()}_${cleanName}${resourceType === 'raw' && isPdf ? '.pdf' : ''}`;
      const timestamp = Math.floor(Date.now() / 1000);

      const paramsToSign: Record<string, string> = {
        folder: resolvedFolder,
        public_id: publicId,
        timestamp: String(timestamp),
      };

      const signString = Object.keys(paramsToSign).sort().map((k) => `${k}=${paramsToSign[k]}`).join('&') + apiSecret;
      const signature = crypto.createHash('sha1').update(signString).digest('hex');

      const formData = new FormData();
      const blob = new Blob([new Uint8Array(file.buffer)], { type: file.mimetype });
      formData.append('file', blob, file.originalname);
      formData.append('api_key', apiKey);
      formData.append('timestamp', String(timestamp));
      formData.append('signature', signature);
      formData.append('folder', resolvedFolder);
      formData.append('public_id', publicId);

      const endpoint = `https://api.cloudinary.com/v1_1/${cloudName}/${resourceType}/upload`;
      const res = await fetch(endpoint, { method: 'POST', body: formData });
      const result = await res.json();

      if (!res.ok || !result || result.error) {
        const rawErr = result?.error?.message || `Upload failed with status ${res.status}`;
        const formattedMsg = formatFileSizeErrorMessage(rawErr);
        const errObj: any = new Error(formattedMsg);
        errObj.http_code = res.status;
        throw errObj;
      }

      let finalUrl = result.secure_url || result.url;
      if (isPdf && finalUrl && !finalUrl.toLowerCase().endsWith('.pdf')) {
        const [base] = finalUrl.split(/[?#]/);
        finalUrl = `${base}.pdf`;
      }
      if (finalUrl) {
        finalUrl = finalUrl.replace(/\.pdf\.pdf(?=($|\?|#))/gi, '.pdf');
      }

      const relativePath = toRelativeMediaPath(finalUrl, this.configService) as string;
      this.invalidateCache();

      return {
        url: relativePath,
        key: result.public_id,
        provider: 'cloudinary',
        mimeType: file.mimetype,
      };
    };

    const initialType: 'image' | 'video' | 'raw' =
      isVideo || isAudio ? 'video' : isPdf || isImage ? 'image' : 'raw';
    try {
      return await doUpload(initialType);
    } catch (err: any) {
      if (this.isRateLimitError(err)) {
        await new Promise((res) => setTimeout(res, 1500));
        return await doUpload(initialType);
      }
      if (initialType === 'image' || isAudio) {
        this.logger.warn(`Cloudinary '${initialType}' upload failed for ${file.originalname}, falling back to 'raw'...`);
        return await doUpload('raw');
      }
      throw err;
    }
  }

  async deleteFile(key: string): Promise<boolean> {
    try {
      this.invalidateCache();
      const { cloudName, apiKey, apiSecret } = this.getCredentials();
      if (!cloudName || !apiKey || !apiSecret) {
        this.logger.warn('Cloudinary credentials missing for deleteFile');
        return false;
      }

      let cleanKey = decodeURIComponent(key).trim();
      const hadUploadSegment = cleanKey.includes('/upload/');
      if (hadUploadSegment) {
        cleanKey = cleanKey.split('/upload/')[1] || cleanKey;
      }
      if (hadUploadSegment) {
        cleanKey = cleanKey.replace(
          /^(?:(?:[a-z]{1,3}_[a-zA-Z0-9_.:-]+(?:,[a-z]{1,3}_[a-zA-Z0-9_.:-]+)*)\/)+/i,
          '',
        );
      }
      cleanKey = cleanKey
        .replace(/^v\d+\//i, '')
        .split('?')[0]
        .split('#')[0]
        .replace(/^\/+/, '');

      if (!cleanKey) {
        return false;
      }

      const rootClean = getCloudinaryRootFolder(this.configService).replace(/^\/+|\/+$/g, '');
      const assetsPrefix = getCloudinaryAssetsPrefix(this.configService).replace(/^\/+|\/+$/g, '');

      const escapedRoot = rootClean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const strippedFromRoot = rootClean
        ? cleanKey.replace(new RegExp(`^${escapedRoot}\\/`, 'i'), '')
        : cleanKey;
      const strippedFromAssets = strippedFromRoot.replace(/^assets\//i, '').replace(/^\/+/, '');

      const withExtCandidates = Array.from(
        new Set(
          [
            cleanKey,
            assetsPrefix && strippedFromAssets ? `${assetsPrefix}/${strippedFromAssets}` : '',
            rootClean && strippedFromRoot ? `${rootClean}/${strippedFromRoot}` : '',
            strippedFromAssets,
          ]
            .map((v) => v.replace(/\/+/g, '/').replace(/^\/+|\/+$/g, ''))
            .filter(Boolean),
        ),
      );

      const noExtCandidates = Array.from(
        new Set(
          withExtCandidates
            .map((v) => v.replace(/\.[a-zA-Z0-9]{1,8}$/, ''))
            .filter(Boolean),
        ),
      );

      const isRawDocExt = /\.(docx?|xlsx?|zip|rar|7z|pptx?|txt|csv|rtf|odt|ods|odp)$/i.test(cleanKey);
      const isPdfExt = /\.pdf$/i.test(cleanKey);
      const isVideoExt = /\.(mp4|webm|mov|avi|mkv|m4v|mp3|wav|ogg|m4a|aac|flac)$/i.test(cleanKey);
      const resourceTypes: Array<'raw' | 'image' | 'video'> = isRawDocExt
        ? ['raw', 'image', 'video']
        : isVideoExt
          ? ['video', 'image', 'raw']
          : isPdfExt
            ? ['image', 'raw', 'video']
            : ['image', 'video', 'raw'];

      for (const rt of resourceTypes) {
        const orderedCandidates =
          rt === 'raw'
            ? Array.from(new Set([...withExtCandidates, ...noExtCandidates]))
            : Array.from(new Set([...noExtCandidates, ...withExtCandidates]));

        for (const candidate of orderedCandidates) {
          try {
            const timestamp = Math.floor(Date.now() / 1000);
            const paramsToSign: Record<string, string> = {
              invalidate: 'true',
              public_id: candidate,
              timestamp: String(timestamp),
            };
            const signString =
              Object.keys(paramsToSign)
                .sort()
                .map((k) => `${k}=${paramsToSign[k]}`)
                .join('&') + apiSecret;
            const signature = crypto.createHash('sha1').update(signString).digest('hex');

            const body = new URLSearchParams({
              public_id: candidate,
              api_key: apiKey,
              timestamp: String(timestamp),
              signature,
              invalidate: 'true',
            });

            const endpoint = `https://api.cloudinary.com/v1_1/${cloudName}/${rt}/destroy`;
            const res = await fetch(endpoint, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/x-www-form-urlencoded',
              },
              body: body.toString(),
            });
            const data = await res.json();
            if (data?.result === 'ok' || data?.result === 'deleted') {
              this.logger.log(`Cloudinary asset destroyed: [${cloudName}] ${candidate} (${rt})`);
              return true;
            }
            if (data?.error) {
              this.logger.warn(
                `Cloudinary destroy error for [${cloudName}] ${candidate} (${rt}): ${data.error.message || JSON.stringify(data.error)}`,
              );
            }
          } catch (err: any) {
            this.logger.warn(
              `Cloudinary destroy request failed for [${cloudName}] ${candidate} (${rt}): ${err?.message || err}`,
            );
          }
        }
      }
      this.logger.warn(`Cloudinary asset not found for deletion: [${cloudName}] ${cleanKey}`);
      return false;
    } catch (err) {
      this.logger.error(`Error deleting Cloudinary asset ${key}`, err);
      return false;
    }
  }

  async listResources(
    folder?: string,
    forceRefresh = false,
  ): Promise<
    Array<{
      id: string;
      url: string;
      title: string;
      category: string;
      directory: string;
      resourceType: string;
      format: string;
      bytes: number;
      createdAt?: string;
    }>
  > {
    const rootFolder = getCloudinaryRootFolder(this.configService);
    const assetsPrefix = getCloudinaryAssetsPrefix(this.configService);
    const rawFolder = folder ? folder.trim().replace(/^\/+|\/+$/g, '') : '';

    let targetFolder: string;
    if (!rawFolder) {
      targetFolder = rootFolder || assetsPrefix;
    } else if (rootFolder && rawFolder.toLowerCase().startsWith(rootFolder.toLowerCase())) {
      targetFolder = rawFolder;
    } else if (rawFolder.toLowerCase().startsWith('assets/')) {
      const sub = rawFolder.slice('assets/'.length).replace(/^\/+/, '');
      targetFolder = sub ? `${assetsPrefix}/${sub}` : assetsPrefix;
    } else {
      targetFolder = `${assetsPrefix}/${rawFolder}`;
    }
    const cacheKey = targetFolder || '__ALL__';
    const cached = this.cache.get(cacheKey);
    const now = Date.now();

    // Serve cached data if within TTL unless forced refresh
    if (!forceRefresh && cached && now - cached.timestamp < this.CACHE_TTL_MS) {
      return cached.data;
    }

    if (now < this.rateLimitUntil) {
      return cached ? cached.data : [];
    }

    const { cloudName, apiKey, apiSecret } = this.getCredentials();
    if (!cloudName || !apiKey || !apiSecret) {
      return cached ? cached.data : [];
    }

    const auth = Buffer.from(`${apiKey}:${apiSecret}`).toString('base64');

    const fetchWithRetry = async (resType: string, cursor?: string, retries = 2, delayMs = 500): Promise<any> => {
      const query = new URLSearchParams({
        max_results: '500',
        type: 'upload',
        prefix: targetFolder,
      });
      if (cursor) {
        query.set('next_cursor', cursor);
      }

      const endpoint = `https://api.cloudinary.com/v1_1/${cloudName}/resources/${resType}?${query.toString()}`;

      for (let i = 0; i <= retries; i++) {
        try {
          const res = await fetch(endpoint, {
            headers: {
              Authorization: `Basic ${auth}`,
            },
          });
          const data = await res.json();
          if (!res.ok) {
            const err: any = new Error(data?.error?.message || `Failed to fetch resources with status ${res.status}`);
            err.http_code = res.status;
            throw err;
          }
          return data;
        } catch (err: any) {
          if (this.isRateLimitError(err)) {
            throw err;
          }

          const isNetworkError = err?.code === 'ECONNRESET' || err?.message?.includes('ECONNRESET');
          if (i < retries && isNetworkError) {
            this.logger.warn(`Cloudinary Admin API connection reset (${err?.code || err?.message}), retrying in ${delayMs}ms... (Attempt ${i + 1}/${retries})`);
            await new Promise((res) => setTimeout(res, delayMs));
            continue;
          }
          throw err;
        }
      }
    };

    try {
      const allResources: any[] = [];
      const resourceTypes = ['image', 'video', 'raw'];

      for (const resType of resourceTypes) {
        let nextCursor: string | undefined = undefined;
        do {
          const res = await fetchWithRetry(resType, nextCursor);
          if (res?.resources && Array.isArray(res.resources)) {
            allResources.push(...res.resources);
          }
          nextCursor = res?.next_cursor;
        } while (nextCursor);
      }

      const formatted = allResources.map((r: any) => {
        let assetUrl = r.secure_url || r.url || '';
        const isPdf = r.format === 'pdf' || (r.public_id || '').toLowerCase().endsWith('.pdf');
        if (isPdf && assetUrl && !assetUrl.toLowerCase().endsWith('.pdf')) {
          assetUrl = `${assetUrl}.pdf`;
        }
        if (assetUrl) {
          assetUrl = assetUrl.replace(/\.pdf\.pdf(?=($|\?|#))/gi, '.pdf');
        }
        const pubId = r.public_id || '';
        const parts = pubId.split('/');
        const filenamePart = parts[parts.length - 1] || 'Cloudinary Asset';
        const folderSegment = (parts.length >= 2 ? parts[parts.length - 2] : '').toLowerCase();
        const isKnownExtDir = (UPLOAD_EXTENSION_DIRECTORIES as readonly string[]).includes(folderSegment);
        const derivedDir = isKnownExtDir
          ? folderSegment
          : getUploadExtensionDirectory(
              assetUrl || `${filenamePart}${r.format ? `.${r.format}` : ''}`,
              isPdf
                ? 'application/pdf'
                : r.resource_type === 'video'
                  ? `video/${r.format || 'mp4'}`
                  : r.resource_type === 'image'
                    ? `image/${r.format || 'jpeg'}`
                    : undefined,
            );

        return {
          id: pubId || r.asset_id,
          url: assetUrl,
          title: filenamePart,
          category: derivedDir,
          directory: derivedDir,
          resourceType: r.resource_type || 'image',
          format: r.format || '',
          bytes: typeof r.bytes === 'number' ? r.bytes : 0,
          createdAt: r.created_at || undefined,
        };
      });

      this.cache.set(cacheKey, { timestamp: now, data: formatted });
      return formatted;
    } catch (err: any) {
      const isRateLimit = this.isRateLimitError(err);
      
      if (isRateLimit) {
        this.rateLimitUntil = now + 10 * 60 * 1000;
        this.logger.warn(`Cloudinary Admin API rate limit reached. Serving cached assets for 10 minutes until rate limit resets.`);
      } else {
        const errorDetail = err?.error?.message || err?.message || (typeof err === 'object' ? JSON.stringify(err) : String(err));
        this.logger.warn(`Could not fetch direct Cloudinary resources via Admin API: ${errorDetail}`);
      }

      if (cached) {
        return cached.data;
      }
      return [];
    }
  }

  async getUsage(forceRefresh = false): Promise<any> {
    const cacheKey = '__CLOUDINARY_USAGE__';
    const cached = this.cache.get(cacheKey);
    const now = Date.now();

    if (!forceRefresh && cached && now - cached.timestamp < this.CACHE_TTL_MS) {
      return cached.data;
    }

    if (now < this.rateLimitUntil && cached) {
      return cached.data;
    }

    const { cloudName, apiKey, apiSecret } = this.getCredentials();
    if (!cloudName || !apiKey || !apiSecret) {
      return cached ? cached.data : null;
    }

    const auth = Buffer.from(`${apiKey}:${apiSecret}`).toString('base64');
    const endpoint = `https://api.cloudinary.com/v1_1/${cloudName}/usage`;

    try {
      const res = await fetch(endpoint, {
        headers: {
          Authorization: `Basic ${auth}`,
        },
      });
      const usage = await res.json();
      if (!res.ok) {
        const err: any = new Error(usage?.error?.message || `Failed to fetch usage: status ${res.status}`);
        err.http_code = res.status;
        throw err;
      }
      this.cache.set(cacheKey, { timestamp: now, data: usage });
      return usage;
    } catch (err: any) {
      const isRateLimit = this.isRateLimitError(err);
      if (isRateLimit) {
        this.rateLimitUntil = now + 10 * 60 * 1000;
        this.logger.warn(`Cloudinary usage rate limit hit. Falling back to cached usage.`);
      } else {
        const errorDetail = err?.error?.message || err?.message || (typeof err === 'object' ? JSON.stringify(err) : String(err));
        this.logger.warn(`Failed to fetch Cloudinary usage via Admin API: ${errorDetail}`);
      }
      return cached ? cached.data : null;
    }
  }
}
