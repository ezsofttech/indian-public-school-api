import { Injectable, Logger } from '@nestjs/common';

export interface MemoryUsageSnapshot {
  rss: number;
  heapTotal: number;
  heapUsed: number;
  external: number;
  arrayBuffers: number;
}

@Injectable()
export class MemoryMonitorService {
  private readonly logger = new Logger(MemoryMonitorService.name);

  getMemoryUsage(): MemoryUsageSnapshot {
    const memory = process.memoryUsage();

    const toMB = (bytes: number) => Number((bytes / 1024 / 1024).toFixed(2));

    return {
      rss: toMB(memory.rss),
      heapTotal: toMB(memory.heapTotal),
      heapUsed: toMB(memory.heapUsed),
      external: toMB(memory.external),
      arrayBuffers: toMB(memory.arrayBuffers),
    };
  }

  logMemoryUsage(): MemoryUsageSnapshot {
    const memory = this.getMemoryUsage();

    this.logger.log(`Memory Usage: ${JSON.stringify(memory)}`);

    return memory;
  }
}
