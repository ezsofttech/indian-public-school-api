import { BadRequestException, Injectable, Inject, forwardRef, Logger } from '@nestjs/common';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import type { Cache } from 'cache-manager';
import { GalleryRepository } from './gallery.repository';
import { CreateGalleryDto } from './dto/create-gallery.dto';
import { UpdateGalleryDto } from './dto/update-gallery.dto';
import { PaginationQueryDto } from '../common/dto/pagination-query.dto';
import { UploadsService } from '../uploads/uploads.service';
import {
  formatPrettyEventName,
  toRelativeMediaPath,
  getUploadExtensionDirectory,
} from '../common/config';
import { GalleryEventType, PRIMARY_ALBUM_EVENT_TYPES } from './enums/gallery-event-type.enum';

function inferDefaultEventTypeFromUrls(urls: string[]): string {
  if (!urls || urls.length === 0) return GalleryEventType.EVENTS;
  const dir = getUploadExtensionDirectory(urls[0]);
  switch (dir) {
    case 'pdfs':
      return GalleryEventType.PDFS;
    case 'videos':
      return GalleryEventType.VIDEOS;
    case 'audios':
      return GalleryEventType.AUDIOS;
    case 'documents':
      return GalleryEventType.DOCUMENTS;
    case 'others':
      return GalleryEventType.OTHERS;
    case 'images':
    default:
      return GalleryEventType.EVENTS;
  }
}

function cleanAssetPath(url: string): string {
  if (!url || typeof url !== 'string') return url;
  const rel = toRelativeMediaPath(url);
  return typeof rel === 'string' ? rel : url;
}

function normalizeRelativeAssetPath(url: string): string {
  if (!url || typeof url !== 'string') return '';
  let str = url.trim();
  try {
    str = decodeURIComponent(str);
  } catch {}
  str = str.split('?')[0].split('#')[0];
  const rel = cleanAssetPath(str);
  return String(rel || str)
    .trim()
    .toLowerCase()
    .replace(/^\/+/, '');
}

export function getCanonicalAssetKey(url: string): string {
  if (!url || typeof url !== 'string') return '';
  let str = url.trim().toLowerCase();
  try {
    str = decodeURIComponent(str);
  } catch {}
  str = str.split('?')[0].split('#')[0];
  const filename = str.split('/').pop() || '';
  if (filename && filename.includes('.') && filename.length > 5) {
    return filename;
  }
  return str.replace(/^https?:\/\/[^\/]+/i, '').replace(/^\/+/, '');
}

function buildUrlSearchVariants(urls: string[]): string[] {
  const variants = new Set<string>();
  for (const raw of urls) {
    if (!raw) continue;
    const cleaned = cleanAssetPath(raw);
    variants.add(raw);
    variants.add(cleaned);
    variants.add(cleaned.replace(/^\/+/, ''));
    try {
      variants.add(decodeURIComponent(cleaned));
      variants.add(encodeURI(cleaned));
    } catch {
      // ignore URI decode/encode errors
    }
  }
  return Array.from(variants).filter(Boolean);
}

function parsePublishedFilter(raw?: unknown): boolean | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined;
  if (typeof raw === 'boolean') return raw;
  const normalized = String(raw).trim().toLowerCase();
  if (normalized === 'all') return undefined;
  if (normalized === 'true' || normalized === '1' || normalized === 'published') return true;
  if (normalized === 'false' || normalized === '0' || normalized === 'draft') return false;
  return undefined;
}

@Injectable()
export class GalleryService {
  private readonly logger = new Logger(GalleryService.name);
  private cacheKeys = new Set<string>();

  constructor(
    private readonly galleryRepository: GalleryRepository,
    @Inject(forwardRef(() => UploadsService))
    private readonly uploadsService: UploadsService,
    @Inject(CACHE_MANAGER)
    private readonly cacheManager: Cache,
  ) {}

  public async invalidateGalleryCache() {
    try {
      for (const key of this.cacheKeys) {
        await this.cacheManager.del(key);
      }
      this.cacheKeys.clear();
    } catch {
      // ignore
    }
    try {
      await this.uploadsService.invalidateCloudinaryCache();
    } catch {
      // ignore
    }
  }

  async create(createGalleryDto: CreateGalleryDto) {
    try {
      const { source, fromGallery, ...rawDto } = createGalleryDto as Record<string, any>;
      const rawUrls: string[] = Array.isArray(rawDto.fileUrl)
        ? rawDto.fileUrl
        : typeof rawDto.fileUrl === 'string' && rawDto.fileUrl.trim()
          ? [rawDto.fileUrl]
          : [];

      const normalizedUrls = Array.from(
        new Set(rawUrls.map((u) => cleanAssetPath(u)).filter((u) => typeof u === 'string' && u.trim())),
      );

      const explicitEventType = typeof rawDto.eventType === 'string' ? rawDto.eventType.trim() : '';
      const payload: Record<string, any> = {
        eventName: rawDto.eventName ? formatPrettyEventName(rawDto.eventName) : rawDto.eventName,
        eventType: explicitEventType || inferDefaultEventTypeFromUrls(normalizedUrls),
        fileUrl: normalizedUrls,
        isPublished: typeof rawDto.isPublished === 'boolean' ? rawDto.isPublished : true,
      };

      if (normalizedUrls.length > 0) {
        const searchVariants = buildUrlSearchVariants(normalizedUrls);
        const existing = await this.galleryRepository.findAll(
          { page: 1, limit: 50 },
          [],
          { fileUrl: { $in: searchVariants } },
        );

        const existingItems = existing.items || (existing as any).data || [];

        if (existingItems.length > 0) {
          const existingCanonicalKeys = new Set<string>();
          for (const doc of existingItems) {
            const docUrls = Array.isArray((doc as any).fileUrl) ? (doc as any).fileUrl : [];
            for (const u of docUrls) {
              const key = getCanonicalAssetKey(u);
              if (key) existingCanonicalKeys.add(key);
            }
          }

          const uniqueNewUrls = normalizedUrls.filter((u) => {
            const key = getCanonicalAssetKey(u);
            return !key || !existingCanonicalKeys.has(key);
          });

          if (fromGallery || source === 'gallery' || uniqueNewUrls.length === 0) {
            this.logger.log(
              `Skipping duplicate gallery creation: ${normalizedUrls.length} asset(s) already exist in gallery.`,
            );
            return existingItems[0];
          }

          payload.fileUrl = uniqueNewUrls;
        }
      }

      if (fromGallery || source === 'gallery') {
        throw new BadRequestException(
          'Assets selected from gallery cannot be saved as duplicate gallery records.',
        );
      }

      return await this.galleryRepository.create(payload);
    } finally {
      await this.invalidateGalleryCache();
    }
  }

  async findAll(
    queryDto: PaginationQueryDto = {},
    eventType?: string,
    isPublished?: string,
    filterKeyParam?: string,
    filterValueParam?: string,
  ) {
    const page = Math.max(1, Number(queryDto.page) || 1);
    const limit = Math.max(1, Math.min(1000, Number(queryDto.limit) || 10));
    const search = (queryDto.search || '').trim();

    const filterKey = String(filterKeyParam || (queryDto as any).filterKey || '').trim().toLowerCase();
    const filterValue = String(filterValueParam || (queryDto as any).filterValue || '').trim();

    let activeEventType = (eventType || (queryDto as any).eventType || '').trim();
    if (!activeEventType && filterKey === 'eventtype' && filterValue) {
      activeEventType = filterValue;
    }
    if (!activeEventType && filterValue && filterValue !== 'All' && filterKey !== 'ispublished') {
      activeEventType = filterValue;
    }

    const rawPublishedParam =
      isPublished !== undefined && isPublished !== ''
        ? isPublished
        : (queryDto as any).isPublished !== undefined && (queryDto as any).isPublished !== ''
          ? (queryDto as any).isPublished
          : filterKey === 'ispublished'
            ? filterValue
            : undefined;
    const rawPublishedLower = String(rawPublishedParam || '').trim().toLowerCase();
    const isAbandonFilter =
      rawPublishedLower === 'abandon' ||
      rawPublishedLower === 'abandoned' ||
      activeEventType.toLowerCase() === 'abandon' ||
      activeEventType.toLowerCase() === 'abandoned';

    const sortBy = queryDto.sortBy || 'createdAt';
    const sortOrder = String(queryDto.sortOrder || 'desc').toLowerCase() === 'asc' ? 'asc' : 'desc';

    if (isAbandonFilter) {
      return this.findAbandonedCloudinaryAssets({
        page,
        limit,
        search,
        eventType:
          activeEventType &&
          activeEventType.toLowerCase() !== 'all' &&
          activeEventType.toLowerCase() !== 'abandon' &&
          activeEventType.toLowerCase() !== 'abandoned'
            ? activeEventType
            : undefined,
        sortBy,
        sortOrder,
      });
    }

    const publishedState = parsePublishedFilter(rawPublishedParam);

    const cacheKey = `gallery_list_${page}_${limit}_${activeEventType}_${publishedState ?? 'all'}_${search}_${sortBy}_${sortOrder}`;
    try {
      const cached = await this.cacheManager.get(cacheKey);
      if (cached) return cached;
    } catch {
      // ignore
    }

    const andConditions: Record<string, any>[] = [];

    if (activeEventType && activeEventType.toLowerCase() !== 'all') {
      const normalizedType = activeEventType.toLowerCase();
      if (normalizedType === 'album' || normalizedType === 'albums') {
        andConditions.push({
          eventType: {
            $in: [
              ...PRIMARY_ALBUM_EVENT_TYPES.map((t) => new RegExp(`^${t}$`, 'i')),
              /^Event$/i,
            ],
          },
        });
      } else if (normalizedType === 'events' || normalizedType === 'event') {
        andConditions.push({ eventType: /^Events?$/i });
      } else if (
        normalizedType === 'pressrelease' ||
        normalizedType === 'press_release' ||
        normalizedType === 'press release' ||
        normalizedType === 'press-release'
      ) {
        andConditions.push({ eventType: /^Press[ _-]?Release$/i });
      } else {
        const escapedType = activeEventType.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        andConditions.push({ eventType: new RegExp(`^${escapedType}$`, 'i') });
      }
    }

    if (publishedState === true) {
      andConditions.push({ $or: [{ isPublished: true }, { isPublished: { $exists: false } }] });
    } else if (publishedState === false) {
      andConditions.push({ isPublished: false });
    }

    const additionalFilter =
      andConditions.length === 0
        ? {}
        : andConditions.length === 1
          ? andConditions[0]
          : { $and: andConditions };

    const dbResult = await this.galleryRepository.findAll(
      { page, limit, search, sortBy, sortOrder },
      ['eventName', 'eventType', 'publicId', 'fileUrl'],
      additionalFilter,
    );

    const rawItems = dbResult.items || (dbResult as any).data || [];
    const items = rawItems.map((item: any) => {
      const doc = item.toObject ? item.toObject() : { ...item };
      doc.id = String(doc._id || doc.id);
      doc._id = String(doc._id || doc.id);
      doc.isPublished = doc.isPublished !== false;
      return doc;
    });

    const result = {
      items,
      total: dbResult.total,
      page: dbResult.page,
      limit: dbResult.limit,
      totalPages: dbResult.totalPages,
      hasNextPage: dbResult.hasNextPage,
      hasPrevPage: dbResult.hasPrevPage,
    };

    try {
      this.cacheKeys.add(cacheKey);
      await this.cacheManager.set(cacheKey, result, 60 * 1000);
    } catch {
      // ignore
    }

    return result;
  }

  private async getAllGalleryAssetKeys(): Promise<Set<string>> {
    const keys = new Set<string>();
    const addUrl = (rawUrl: unknown) => {
      if (typeof rawUrl !== 'string' || !rawUrl.trim()) return;
      const rel = normalizeRelativeAssetPath(rawUrl);
      const canon = getCanonicalAssetKey(rawUrl);
      if (rel) keys.add(rel);
      if (canon) keys.add(canon);
    };

    if (typeof (this.galleryRepository as any).findAllFileUrls === 'function') {
      const urls = await this.galleryRepository.findAllFileUrls();
      for (const u of urls) {
        addUrl(u);
      }
      return keys;
    }

    const fallback = await this.galleryRepository.findAll({ page: 1, limit: 1000 });
    const docs = fallback.items || (fallback as any).data || [];
    for (const doc of docs) {
      const fileUrls = Array.isArray((doc as any).fileUrl)
        ? (doc as any).fileUrl
        : typeof (doc as any).fileUrl === 'string'
          ? [(doc as any).fileUrl]
          : [];
      for (const u of fileUrls) {
        addUrl(u);
      }
    }
    return keys;
  }

  private async findAbandonedCloudinaryAssets(params: {
    page: number;
    limit: number;
    search: string;
    eventType?: string;
    sortBy: string;
    sortOrder: 'asc' | 'desc';
  }) {
    const { page, limit, search, eventType, sortBy, sortOrder } = params;
    const cacheKey = `gallery_abandon_${page}_${limit}_${eventType || 'all'}_${search}_${sortBy}_${sortOrder}`;
    try {
      const cached = await this.cacheManager.get(cacheKey);
      if (cached) return cached;
    } catch {
      // ignore
    }

    const [cdnResources, galleryKeys] = await Promise.all([
      this.uploadsService.getCloudinaryResources(),
      this.getAllGalleryAssetKeys(),
    ]);

    const seenKeys = new Set<string>();
    let abandoned = (Array.isArray(cdnResources) ? cdnResources : [])
      .filter((res: any) => {
        const resUrl = typeof res?.url === 'string' ? res.url : '';
        if (!resUrl) return false;
        const rel = normalizeRelativeAssetPath(resUrl);
        const canon = getCanonicalAssetKey(resUrl);
        if ((rel && galleryKeys.has(rel)) || (canon && galleryKeys.has(canon))) {
          return false;
        }
        const dedupKey = rel || canon || resUrl;
        if (seenKeys.has(dedupKey)) return false;
        seenKeys.add(dedupKey);
        return true;
      })
      .map((res: any) => {
        const rawDir = String(res.directory || res.category || 'Others').trim();
        const eventTypeLabel = rawDir
          ? rawDir.toLowerCase() === 'pdfs'
            ? 'PDFs'
            : rawDir.charAt(0).toUpperCase() + rawDir.slice(1)
          : 'Others';
        const assetId = `cdn-${res.url || res.id}`;
        return {
          id: assetId,
          _id: assetId,
          cloudinaryPublicId: res.id,
          eventName: res.title || 'Cloudinary Asset',
          eventType: eventTypeLabel,
          fileUrl: [res.url],
          isPublished: false,
          isAbandoned: true,
          source: 'cloudinary',
          resourceType: res.resourceType,
          format: res.format,
          bytes: res.bytes,
          createdAt: res.createdAt || null,
          updatedAt: res.createdAt || null,
        };
      });

    if (eventType) {
      const targetType = eventType.toLowerCase();
      abandoned = abandoned.filter(
        (item) => String(item.eventType || '').toLowerCase() === targetType,
      );
    }

    if (search) {
      const q = search.toLowerCase();
      abandoned = abandoned.filter(
        (item) =>
          String(item.eventName || '').toLowerCase().includes(q) ||
          String(item.eventType || '').toLowerCase().includes(q) ||
          String(item.cloudinaryPublicId || '').toLowerCase().includes(q) ||
          String(item.fileUrl?.[0] || '').toLowerCase().includes(q),
      );
    }

    const dir = sortOrder === 'asc' ? 1 : -1;
    abandoned.sort((a: any, b: any) => {
      let cmp = 0;
      if (sortBy === 'eventName' || sortBy === 'eventType') {
        cmp = String(a[sortBy] || '').localeCompare(String(b[sortBy] || '')) * dir;
      } else if (sortBy === 'bytes') {
        cmp = ((Number(a.bytes) || 0) - (Number(b.bytes) || 0)) * dir;
      } else {
        const timeA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
        const timeB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
        cmp = (timeA - timeB) * dir;
      }
      if (cmp !== 0) return cmp;
      return String(a.id || '').localeCompare(String(b.id || '')) * dir;
    });

    const total = abandoned.length;
    const totalPages = Math.ceil(total / limit) || 1;
    const safePage = Math.min(page, totalPages);
    const start = (safePage - 1) * limit;
    const items = abandoned.slice(start, start + limit);

    const result = {
      items,
      total,
      page: safePage,
      limit,
      totalPages,
      hasNextPage: safePage < totalPages,
      hasPrevPage: safePage > 1,
    };

    try {
      this.cacheKeys.add(cacheKey);
      await this.cacheManager.set(cacheKey, result, 60 * 1000);
    } catch {
      // ignore
    }

    return result;
  }

  async findOne(id: string) {
    const item = await this.galleryRepository.findById(id);
    if (item) {
      const doc = (item as any).toObject ? (item as any).toObject() : { ...item };
      doc.isPublished = doc.isPublished !== false;
      return doc;
    }
    return item;
  }

  async update(id: string, updateGalleryDto: UpdateGalleryDto) {
    try {
      const { source, fromGallery, album, mimeType, deletedAt, directory, ...rawDto } =
        updateGalleryDto as Record<string, any>;
      const payload: Record<string, any> = { ...rawDto };

      if (payload.eventName) {
        payload.eventName = formatPrettyEventName(payload.eventName);
      }

      if (Array.isArray(payload.fileUrl)) {
        payload.fileUrl = Array.from(
          new Set(payload.fileUrl.map((u: string) => cleanAssetPath(u)).filter(Boolean)),
        );
      }

      try {
        if (Array.isArray(payload.fileUrl)) {
          const existing = await this.galleryRepository.findById(id);
          if (existing && Array.isArray(existing.fileUrl)) {
            const newUrls = new Set(payload.fileUrl);
            const removedUrls = existing.fileUrl.filter((url) => !newUrls.has(url));
            for (const url of removedUrls) {
              await this.uploadsService.deleteFileByUrl(url, true);
            }
          }
        }
      } catch (err) {
        this.logger.warn(`Could not perform Cloudinary cleanup on update for ${id}: ${err}`);
      }

      return await this.galleryRepository.update(id, payload);
    } finally {
      await this.invalidateGalleryCache();
    }
  }

  async remove(id: string) {
    try {
      if (id.startsWith('cdn-') || id.includes('http') || id.includes('/')) {
        const targetUrl = id.replace(/^cdn-/, '');
        const targetRel = normalizeRelativeAssetPath(targetUrl);
        const targetCanon = getCanonicalAssetKey(targetUrl);
        const filename = targetUrl.split('/').pop()?.split('?')[0] || '';
        const searchConditions: any[] = [{ fileUrl: targetUrl }, { fileUrl: `/${targetUrl}` }];
        if (filename) {
          searchConditions.push({
            fileUrl: { $regex: filename.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' },
          });
        }

        const existing = await this.galleryRepository.findAll(
          { page: 1, limit: 20 },
          [],
          { $or: searchConditions },
        );
        const items = existing.items || (existing as any).data || [];

        for (const doc of items) {
          const docUrls: string[] = Array.isArray((doc as any).fileUrl) ? (doc as any).fileUrl : [];
          const hasExactMatch = docUrls.some((u) => {
            const rel = normalizeRelativeAssetPath(u);
            const canon = getCanonicalAssetKey(u);
            return (targetRel && rel === targetRel) || (targetCanon && canon === targetCanon);
          });
          if (!hasExactMatch) continue;

          const docId = (doc as any)._id || (doc as any).id;
          if (docId) {
            try {
              await this.galleryRepository.delete(String(docId));
            } catch {}
          }
        }

        const deleted = await this.uploadsService.deleteFileByUrl(targetUrl, true);
        return { deleted, id };
      }

      try {
        const existing = await this.galleryRepository.findById(id);
        if (existing && Array.isArray(existing.fileUrl)) {
          for (const url of existing.fileUrl) {
            await this.uploadsService.deleteFileByUrl(url, true);
          }
        }
      } catch (err) {
        this.logger.warn(`Could not perform Cloudinary cleanup on delete for ${id}: ${err}`);
      }

      try {
        return await this.galleryRepository.delete(id);
      } catch (err: any) {
        if (
          err?.status === 404 ||
          err?.name === 'NotFoundException' ||
          String(err?.message || '').includes('not found')
        ) {
          return { deleted: true, id };
        }
        throw err;
      }
    } finally {
      await this.invalidateGalleryCache();
    }
  }
}
