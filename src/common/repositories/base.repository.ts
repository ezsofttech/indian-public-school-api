import { Document, Model } from 'mongoose';
import { IBaseRepository } from '../interfaces/base-repository.interface';
import { PaginationQueryDto } from '../dto/pagination-query.dto';
import { PaginatedResult } from '../interfaces/paginated-result.interface';
import { NotFoundException } from '@nestjs/common';

function isObjectId(value: string): boolean {
  return /^[0-9a-fA-F]{24}$/.test(value);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function getNestedFieldValue(
  doc: unknown,
  fieldPath: string,
): unknown {
  if (!doc || typeof doc !== 'object' || !fieldPath) return undefined;
  const record = doc as Record<string, unknown>;
  if (fieldPath in record) return record[fieldPath];
  return fieldPath.split('.').reduce<unknown>((acc, key) => {
    if (acc && typeof acc === 'object' && key in (acc as Record<string, unknown>)) {
      return (acc as Record<string, unknown>)[key];
    }
    return undefined;
  }, record);
}

function normalizeSearchableText(value: unknown): {
  cleanLower: string;
  rawLower: string;
} {
  if (value === null || value === undefined) {
    return { cleanLower: '', rawLower: '' };
  }
  const raw = Array.isArray(value) ? value.map(String).join(' ') : String(value);
  const rawLower = raw.trim().toLowerCase();
  const cleanLower = raw
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  return { cleanLower, rawLower };
}

function computeFieldMatchTier(
  cleanLower: string,
  rawLower: string,
  queryLower: string,
  wholeWordRegex: RegExp,
  startsWithWordRegex: RegExp,
): number {
  if (cleanLower) {
    if (cleanLower === queryLower) return 5;
    if (startsWithWordRegex.test(cleanLower)) return 4;
    if (cleanLower.startsWith(queryLower)) return 3;
    if (wholeWordRegex.test(cleanLower)) return 2;
    if (cleanLower.includes(queryLower)) return 1;
  }
  if (rawLower.includes(queryLower)) return 0.5;
  return 0;
}

function scoreSearchDocument(
  doc: unknown,
  searchableFields: string[],
  searchQuery: string,
): number {
  const queryLower = searchQuery.toLowerCase();
  const escaped = escapeRegExp(queryLower);
  const wholeWordRegex = new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`);
  const startsWithWordRegex = new RegExp(`^${escaped}(?![a-z0-9])`);

  let bestScore = 0;
  for (let i = 0; i < searchableFields.length; i++) {
    const fieldPriority = searchableFields.length - i;
    const { cleanLower, rawLower } = normalizeSearchableText(
      getNestedFieldValue(doc, searchableFields[i]),
    );
    const tier = computeFieldMatchTier(
      cleanLower,
      rawLower,
      queryLower,
      wholeWordRegex,
      startsWithWordRegex,
    );
    if (tier > 0) {
      const score = fieldPriority * 100 + tier * 10;
      if (score > bestScore) {
        bestScore = score;
      }
    }
  }
  return bestScore;
}

export abstract class BaseRepository<
  T extends Document,
> implements IBaseRepository<T> {
  constructor(protected readonly model: Model<T>) {}

  async create(createDto: any): Promise<T> {
    const createdEntity = new this.model(createDto);
    return createdEntity.save() as unknown as Promise<T>;
  }

  async findAll(
    queryDto: PaginationQueryDto = {},
    searchableFields: string[] = ['name', 'title'],
    additionalFilter: Record<string, any> = {},
  ): Promise<PaginatedResult<T>> {
    const {
      page = 1,
      limit = 10,
      search,
      sortBy = 'createdAt',
      sortOrder = 'desc',
      filter,
    } = queryDto || {};

    const queryConditions: Record<string, any>[] = [];

    // Combine additional static filters
    if (additionalFilter && Object.keys(additionalFilter).length > 0) {
      queryConditions.push(additionalFilter);
    }

    // Parse JSON filter if passed as string
    if (filter) {
      try {
        const parsedFilter =
          typeof filter === 'string' ? JSON.parse(filter) : filter;
        queryConditions.push(parsedFilter);
      } catch {
        // Ignore JSON parse errors for non-JSON filter strings
      }
    }

    const trimmedSearch = typeof search === 'string' ? search.trim() : '';

    // Add regex search across searchable fields
    if (trimmedSearch && searchableFields.length > 0) {
      const searchRegex = new RegExp(escapeRegExp(trimmedSearch), 'i');
      const searchConditions = searchableFields.map((field) => ({
        [field]: searchRegex,
      }));
      queryConditions.push({ $or: searchConditions });
    }

    const finalQuery: Record<string, any> =
      queryConditions.length > 0 ? { $and: queryConditions } : {};

    const pageNum = Math.max(1, Number(page) || 1);
    const limitNum = Math.max(1, Math.min(1000, Number(limit) || 10));
    const skip = (pageNum - 1) * limitNum;

    const sortDirection =
      String(sortOrder).toLowerCase() === 'asc' || String(sortOrder) === '1' ? 1 : -1;
    const sortOptions: Record<string, 1 | -1> =
      sortBy === '_id'
        ? { _id: sortDirection }
        : { [sortBy]: sortDirection, _id: sortDirection };

    let items: any[];
    let total: number;

    if (trimmedSearch && searchableFields.length > 0) {
      const matchedDocs = await this.model
        .find(finalQuery)
        .sort(sortOptions)
        .lean()
        .exec();
      total = matchedDocs.length;

      const rankedDocs = matchedDocs
        .map((doc, index) => ({
          doc,
          index,
          score: scoreSearchDocument(doc, searchableFields, trimmedSearch),
        }))
        .sort((a, b) => (b.score !== a.score ? b.score - a.score : a.index - b.index))
        .map((entry) => entry.doc);

      items = rankedDocs.slice(skip, skip + limitNum);
    } else {
      [items, total] = await Promise.all([
        this.model
          .find(finalQuery)
          .sort(sortOptions)
          .skip(skip)
          .limit(limitNum)
          .lean()
          .exec(),
        this.model.countDocuments(finalQuery).exec(),
      ]);
    }

    const totalPages = Math.ceil(total / limitNum) || 1;

    return {
      items: items as unknown as T[],
      total,
      page: pageNum,
      limit: limitNum,
      totalPages,
      hasNextPage: pageNum < totalPages,
      hasPrevPage: pageNum > 1,
    };
  }

  async findById(id: string): Promise<T> {
    const filter = isObjectId(id) ? { _id: id } : { publicId: id };
    const entity = await this.model.findOne(filter).lean().exec();
    if (!entity) {
      throw new NotFoundException(`Entity with ID "${id}" not found`);
    }
    return entity as unknown as T;
  }

  async update(id: string, updateDto: any): Promise<T> {
    const filter = isObjectId(id) ? { _id: id } : { publicId: id };
    const { _id, id: _dummyId, createdAt, updatedAt, __v, ...cleanDto } = updateDto || {};
    const updatedEntity = await this.model
      .findOneAndUpdate(filter, cleanDto, {
        returnDocument: 'after',
        runValidators: false,
      })
      .lean()
      .exec();
    if (!updatedEntity) {
      throw new NotFoundException(`Entity with ID "${id}" not found`);
    }
    return updatedEntity as unknown as T;
  }

  async delete(id: string): Promise<T> {
    const filter = isObjectId(id) ? { _id: id } : { publicId: id };
    const deletedEntity = await this.model.findOneAndDelete(filter).lean().exec();
    if (!deletedEntity) {
      throw new NotFoundException(`Entity with ID "${id}" not found`);
    }
    return deletedEntity as unknown as T;
  }

  async count(filter: Record<string, any> = {}): Promise<number> {
    return this.model.countDocuments(filter).exec();
  }
}
