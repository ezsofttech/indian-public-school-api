import { Injectable, Inject } from '@nestjs/common';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import type { Cache } from 'cache-manager';
import { PaginationQueryDto } from '../common/dto/pagination-query.dto';
import { CreateNewsDto } from './dto/create-news.dto';
import { UpdateNewsDto } from './dto/update-news.dto';
import { NewsRepository } from './news.repository';

@Injectable()
export class NewsService {
  private cacheKeys = new Set<string>();

  constructor(
    private readonly newsRepository: NewsRepository,
    @Inject(CACHE_MANAGER) private readonly cacheManager: Cache,
  ) {}

  private async invalidateNewsCache() {
    try {
      for (const key of this.cacheKeys) {
        await this.cacheManager.del(key);
      }
      this.cacheKeys.clear();
    } catch {
      // ignore
    }
  }

  async create(createNewsDto: CreateNewsDto) {
    const payload = { ...createNewsDto };
    if (!payload.redirectUrl && payload.attachmentUrl) {
      payload.redirectUrl = payload.attachmentUrl;
    }
    if (!payload.status) {
      payload.status = 'Inactive';
    }
    const created = await this.newsRepository.create(payload);
    await this.invalidateNewsCache();
    return created;
  }

  async findAll(queryDto: PaginationQueryDto = {}, status?: string) {
    const cacheKey = `news_list_${JSON.stringify(queryDto)}_${status || ''}`;
    try {
      const cached = await this.cacheManager.get(cacheKey);
      if (cached) return cached;
    } catch {
      // ignore
    }

    const additionalFilter: Record<string, any> = {};
    if (status && status !== 'All' && status !== 'all') {
      const isAct = status.toLowerCase() === 'active';
      additionalFilter.status = isAct
        ? { $in: ['Active', 'active'] }
        : { $in: ['Inactive', 'inactive'] };
    }

    const res = await this.newsRepository.findAll(
      queryDto,
      ['title', 'redirectUrl', 'attachmentUrl'],
      additionalFilter,
    );
    try {
      this.cacheKeys.add(cacheKey);
      await this.cacheManager.set(cacheKey, res, 60 * 1000);
    } catch {
      // ignore
    }
    return res;
  }

  async findActive() {
    return this.findAll({ limit: 100, page: 1, sortOrder: 'desc' }, 'Active');
  }

  async findOne(id: string) {
    return this.newsRepository.findById(id);
  }

  async update(id: string, updateNewsDto: UpdateNewsDto) {
    const payload = { ...updateNewsDto };
    if (!payload.redirectUrl && payload.attachmentUrl) {
      payload.redirectUrl = payload.attachmentUrl;
    }
    const updated = await this.newsRepository.update(id, payload);
    await this.invalidateNewsCache();
    return updated;
  }

  async remove(id: string) {
    const res = await this.newsRepository.delete(id);
    await this.invalidateNewsCache();
    return res;
  }
}
