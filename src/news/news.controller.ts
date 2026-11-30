import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { PaginationQueryDto } from '../common/dto/pagination-query.dto';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CreateNewsDto } from './dto/create-news.dto';
import { UpdateNewsDto } from './dto/update-news.dto';
import { NewsService } from './news.service';

@ApiTags('News')
@Controller('v1/news')
export class NewsController {
  constructor(private readonly newsService: NewsService) {}

  @ApiBearerAuth('JWT-auth')
  @UseGuards(JwtAuthGuard)
  @Post()
  @ApiOperation({ summary: 'Create a news item' })
  create(@Body() createNewsDto: CreateNewsDto) {
    return this.newsService.create(createNewsDto);
  }

  @Get('active')
  @ApiOperation({ summary: 'Get active news items for public website' })
  findActive() {
    return this.newsService.findActive();
  }

  @Get()
  @ApiOperation({ summary: 'List news with search, filter, and pagination' })
  @ApiQuery({ name: 'status', required: false, type: String, description: 'Filter by status (Active / Inactive)' })
  findAll(
    @Query() queryDto: PaginationQueryDto = {},
    @Query('status') status?: string,
  ) {
    return this.newsService.findAll(queryDto, status);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a news item by ID' })
  findOne(@Param('id') id: string) {
    return this.newsService.findOne(id);
  }

  @ApiBearerAuth('JWT-auth')
  @UseGuards(JwtAuthGuard)
  @Patch(':id')
  @ApiOperation({ summary: 'Update a news item by ID' })
  update(@Param('id') id: string, @Body() updateNewsDto: UpdateNewsDto) {
    return this.newsService.update(id, updateNewsDto);
  }

  @ApiBearerAuth('JWT-auth')
  @UseGuards(JwtAuthGuard)
  @Delete(':id')
  @ApiOperation({ summary: 'Delete a news item by ID' })
  remove(@Param('id') id: string) {
    return this.newsService.remove(id);
  }
}
