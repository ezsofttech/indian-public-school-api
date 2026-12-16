import { Module } from '@nestjs/common';
import { MemoryMonitorService } from './memory-monitor.service';
import { MonitoringController } from './monitoring.controller';

@Module({
  controllers: [MonitoringController],
  providers: [MemoryMonitorService],
  exports: [MemoryMonitorService],
})
export class MonitoringModule {}
