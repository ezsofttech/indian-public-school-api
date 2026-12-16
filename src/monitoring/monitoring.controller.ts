import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { MemoryMonitorService } from './memory-monitor.service';
import type { MemoryUsageSnapshot } from './memory-monitor.service';

export interface MemoryUsageResponse extends MemoryUsageSnapshot {
  unit: 'MB';
}

@ApiTags('Monitoring')
@Controller('v1/monitoring')
export class MonitoringController {
  constructor(private readonly memoryMonitorService: MemoryMonitorService) {}

  @Get('memory')
  @ApiBearerAuth('JWT-auth')
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'Get current Node.js process memory usage in MB' })
  getMemoryUsage(): MemoryUsageResponse {
    return {
      unit: 'MB',
      ...this.memoryMonitorService.getMemoryUsage(),
    };
  }
}
