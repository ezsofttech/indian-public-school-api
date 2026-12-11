import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';

export class UpdateSchoolSettingDto {
  @ApiPropertyOptional({ example: 'site_datasource', description: 'Setting key identifier' })
  @IsOptional()
  @IsString()
  key?: string;

  @ApiPropertyOptional({ example: 'Content', description: 'Setting category' })
  @IsOptional()
  @IsString()
  category?: string;

  @ApiPropertyOptional({ example: {}, description: 'Setting value object or data' })
  @IsOptional()
  value?: any;

  @ApiPropertyOptional({ example: 'Global school configuration', description: 'Description of setting purpose' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ example: 'Active', description: 'Active status of setting' })
  @IsOptional()
  @IsString()
  status?: string;
}
