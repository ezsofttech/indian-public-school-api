import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import configuration from './common/config/configuration';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { Visitor, VisitorSchema } from './common/schemas/visitor.schema';
import { AuthModule } from './auth/auth.module';
import { StudentsModule } from './students/students.module';
import { StaffModule } from './staff/staff.module';
import { GalleryModule } from './gallery/gallery.module';
import { SchoolSettingsModule } from './school-settings/school-settings.module';
import { UploadsModule } from './uploads/uploads.module';
import { MenuItemsModule } from './menu-items/menu-items.module';
import { ReviewsModule } from './reviews/reviews.module';
import { InquiriesModule } from './inquiries/inquiries.module';
import { NewsModule } from './news/news.module';
import { PagesModule } from './pages/pages.module';
import { CareersModule } from './careers/careers.module';
import { ThemeModule } from './theme/theme.module';
import { PublicDisclosureModule } from './public-disclosure/public-disclosure.module';

import { EventEmitterModule } from '@nestjs/event-emitter';
import { CacheModule } from '@nestjs/cache-manager';
import { NotificationsModule } from './notifications/notifications.module';
import { YouTubeModule } from './youtube/youtube.module';
import { MonitoringModule } from './monitoring/monitoring.module';
import {
  createBoundedKeyvStore,
  DEFAULT_CACHE_MAX_BYTES,
  globalCacheBudget,
} from './common/cache/bounded-memory-cache';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [configuration],
    }),
    CacheModule.registerAsync({
      isGlobal: true,
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const maxBytes =
          config.get<number>('cache.maxBytes') ?? DEFAULT_CACHE_MAX_BYTES;
        globalCacheBudget.setMaxBytes(maxBytes);
        return {
          ttl: 60 * 1000,
          stores: [
            createBoundedKeyvStore({
              maxBytes,
              name: 'GlobalCache',
              budget: globalCacheBudget,
            }),
          ],
        };
      },
    }),
    EventEmitterModule.forRoot(),
    MongooseModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        uri: config.get<string>('mongodbUri'),
        serverSelectionTimeoutMS: 5000,
        connectTimeoutMS: 10000,
      }),
    }),
    MongooseModule.forFeature([{ name: Visitor.name, schema: VisitorSchema }]),
    AuthModule,
    StudentsModule,
    StaffModule,
    GalleryModule,
    SchoolSettingsModule,
    UploadsModule,
    MenuItemsModule,
    ReviewsModule,
    InquiriesModule,
    NewsModule,
    PagesModule,
    CareersModule,
    ThemeModule,
    PublicDisclosureModule,
    NotificationsModule,
    YouTubeModule,
    MonitoringModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
