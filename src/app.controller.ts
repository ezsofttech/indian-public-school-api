import { Controller, Get, Headers, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import {
  AppService,
  HealthResponse,
  VisitorsSummaryResponse,
} from './app.service';
import { ALLOWED_VISITOR_SOURCES } from './common/schemas/visitor.schema';
import { JwtAuthGuard } from './auth/jwt-auth.guard';

@ApiTags('Health')
@Controller()
export class AppController {
  constructor(private readonly appService: AppService) {}

  @Get(['', 'health', 'api/v1/health', 'api/health'])
  @ApiOperation({ summary: 'Check API health and record visitor source count' })
  @ApiQuery({
    name: 'source',
    required: false,
    enum: ALLOWED_VISITOR_SOURCES,
    description: 'Allowed client URL to increment visitCount for',
  })
  getHealth(
    @Query('source') source?: string,
    @Headers('referer') referer?: string,
  ): Promise<HealthResponse> {
    return this.appService.getHealth(source, referer);
  }

  @Get('v1/visitors')
  @ApiBearerAuth('JWT-auth')
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'Get visitor counts per allowed web source' })
  @ApiQuery({
    name: 'source',
    required: false,
    enum: ALLOWED_VISITOR_SOURCES,
    description: 'Optional client URL filter to return only that source',
  })
  getVisitors(@Query('source') source?: string): Promise<VisitorsSummaryResponse> {
    return this.appService.getVisitors(source);
  }
}
