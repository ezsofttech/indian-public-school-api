import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsArray, IsBoolean, IsIn, IsNotEmpty, IsOptional, IsString } from 'class-validator';
import { Transform } from 'class-transformer';
import { GalleryEventType } from '../enums/gallery-event-type.enum';

export class CreateGalleryDto {
  @ApiProperty({
    example: 'Annual Sports Day 2026',
    description: 'Name of the school event',
  })
  @IsString()
  @IsNotEmpty()
  eventName: string;

  @ApiPropertyOptional({
    example: 'Sports',
    enum: GalleryEventType,
    default: GalleryEventType.EVENTS,
    description: 'Category or type of event (e.g. Sports, Campus, Events, Academic)',
  })
  @IsOptional()
  @IsString()
  eventType?: string;

  @ApiPropertyOptional({
    example: ['/images/1733040000_sports-day.jpg'],
    description: 'Cloudinary or relative storage URLs for the gallery image, PDF, or video assets',
    type: [String],
  })
  @Transform(({ value }) => {
    if (!value) return [];
    if (typeof value === 'string') return value.trim() ? [value] : [];
    if (Array.isArray(value)) return value.filter((item) => typeof item === 'string' && item.trim());
    return [];
  })
  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  fileUrl?: string[];

  @ApiPropertyOptional({
    example: true,
    default: true,
    description: 'Controls whether this gallery entry is visible on the public web portal',
  })
  @Transform(({ value }) => {
    if (value === undefined || value === null || value === '') return undefined;
    if (typeof value === 'boolean') return value;
    const normalized = String(value).trim().toLowerCase();
    if (normalized === 'true' || normalized === '1' || normalized === 'published') return true;
    if (normalized === 'false' || normalized === '0' || normalized === 'draft') return false;
    return value;
  })
  @IsBoolean()
  @IsOptional()
  isPublished?: boolean;

  @ApiPropertyOptional({
    example: 'direct',
    enum: ['direct', 'gallery'],
    description: 'Origin of the media asset; assets picked from gallery will not create duplicate records',
  })
  @IsOptional()
  @IsIn(['direct', 'gallery'])
  source?: 'direct' | 'gallery';

  @ApiPropertyOptional({
    example: false,
    description: 'Indicates whether the asset was picked from an existing gallery record',
  })
  @IsOptional()
  @IsBoolean()
  fromGallery?: boolean;
}
