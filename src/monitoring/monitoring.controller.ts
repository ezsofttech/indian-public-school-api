import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { MemoryMonitorService } from './memory-monitor.service';
import type { MemoryUsageSnapshot } from './memory-monitor.service';

@ApiTags('Monitoring')
@Controller('v1/monitoring')
export class MonitoringController {
  constructor(private readonly memoryMonitorService: MemoryMonitorService) {}

  @Get('memory')
  @ApiBearerAuth('JWT-auth')
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'Get current Node.js process memory usage in MB' })
  getMemoryUsage(): MemoryUsageSnapshot {
    return this.memoryMonitorService.getMemoryUsage();
  }
}
