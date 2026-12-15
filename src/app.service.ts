import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  ALLOWED_VISITOR_SOURCES,
  Visitor,
  VisitorDocument,
  VisitorSource,
} from './common/schemas/visitor.schema';

export interface HealthResponse {
  status: string;
  message: string;
  source: VisitorSource | null;
  visitCount: number | null;
}

export interface VisitorSourceItem {
  source: VisitorSource;
  visitCount: number;
  updatedAt: string | null;
}

export interface VisitorsSummaryResponse {
  totalVisits: number;
  sources: VisitorSourceItem[];
}

@Injectable()
export class AppService {
  private readonly logger = new Logger(AppService.name);

  constructor(
    @InjectModel(Visitor.name)
    private readonly visitorModel: Model<VisitorDocument>,
  ) {}

  private normalizeAllowedSource(source?: string): VisitorSource | null {
    if (!source || typeof source !== 'string') return null;
    const normalized = source.trim().replace(/\/+$/, '').toLowerCase();
    return (ALLOWED_VISITOR_SOURCES as readonly string[]).includes(normalized)
      ? (normalized as VisitorSource)
      : null;
  }

  private isAdminContext(source?: string, referer?: string): boolean {
    const rawSource = typeof source === 'string' ? source.toLowerCase() : '';
    const rawReferer = typeof referer === 'string' ? referer.toLowerCase() : '';
    return rawSource.includes('/admin') || rawReferer.includes('/admin');
  }

  async getHealth(source?: string, referer?: string): Promise<HealthResponse> {
    const isAdmin = this.isAdminContext(source, referer);
    const validSource = isAdmin ? null : this.normalizeAllowedSource(source);
    let visitCount: number | null = null;

    if (validSource) {
      try {
        const updated = await this.visitorModel
          .findOneAndUpdate(
            { source: validSource },
            { $inc: { visitCount: 1 } },
            {
              upsert: true,
              returnDocument: 'after',
            },
          )
          .lean()
          .exec();

        visitCount = updated?.visitCount ?? null;
      } catch (error) {
        this.logger.warn(
          `Failed to increment visitCount for source "${validSource}": ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }

    return {
      status: 'ok',
      message: 'Health 100% running!',
      source: validSource,
      visitCount,
    };
  }

  async getVisitors(source?: string): Promise<VisitorsSummaryResponse> {
    let targetSources: readonly VisitorSource[] = ALLOWED_VISITOR_SOURCES;

    if (source !== undefined && source !== '') {
      const validSource = this.normalizeAllowedSource(source);
      if (!validSource) {
        return { totalVisits: 0, sources: [] };
      }
      targetSources = [validSource];
    }

    const records = await this.visitorModel
      .find({ source: { $in: [...targetSources] } })
      .lean()
      .exec();

    const bySource = new Map<string, { visitCount?: number; updatedAt?: Date | string }>(
      records.map((doc) => [doc.source, doc as { visitCount?: number; updatedAt?: Date | string }]),
    );

    const sources: VisitorSourceItem[] = targetSources.map((itemSource) => {
      const record = bySource.get(itemSource);
      const visitCount = typeof record?.visitCount === 'number' ? record.visitCount : 0;
      const updatedAt = record?.updatedAt
        ? new Date(record.updatedAt).toISOString()
        : null;

      return {
        source: itemSource,
        visitCount,
        updatedAt,
      };
    });

    const totalVisits = sources.reduce((sum, item) => sum + item.visitCount, 0);

    return {
      totalVisits,
      sources,
    };
  }
}
