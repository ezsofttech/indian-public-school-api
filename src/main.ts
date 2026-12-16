import { NestFactory } from '@nestjs/core';
import { ValidationPipe, RequestMethod, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { join } from 'path';
import { AppModule } from './app.module';
import { HttpExceptionFilter } from './common/filters/http-exception.filter';
import { TransformInterceptor } from './common/interceptors/transform.interceptor';

import { json, urlencoded } from 'express';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  app.use(json({ limit: '50mb' }));
  app.use(urlencoded({ extended: true, limit: '50mb' }));

  const configService = app.get(ConfigService);
  const corsOrigins = (
    configService.get<string>('corsOrigins') ||
    configService.get<string>('CORS_ORIGINS') ||
    process.env.CORS_ORIGINS ||
    ''
  ).trim();
  const origin = corsOrigins
    ? corsOrigins
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean)
    : '*';
  const hasWildcardOrigin = origin === '*' || origin.includes('*');

  app.enableCors({
    origin,
    credentials: !hasWildcardOrigin,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  });

  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: false,
    }),
  );

  app.useGlobalFilters(new HttpExceptionFilter());
  app.useGlobalInterceptors(new TransformInterceptor());

  app.setGlobalPrefix('api', {
    exclude: [
      { path: '', method: RequestMethod.GET },
      { path: 'health', method: RequestMethod.GET },
      { path: 'api/v1/health', method: RequestMethod.GET },
      { path: 'api/health', method: RequestMethod.GET },
    ],
  });

  const isSwaggerEnabled =
    configService.get<boolean>('swagger.enabled') ??
    process.env.ENABLE_SWAGGER === 'true';

  if (isSwaggerEnabled) {
    const config = new DocumentBuilder()
      .setTitle('Indian Public School API')
      .setDescription('RESTful API documentation for Indian Public School management system')
      .setVersion('1.0')
      .addBearerAuth(
        {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT',
          name: 'Authorization',
          description: 'Enter JWT token',
          in: 'header',
        },
        'JWT-auth',
      )
      .build();

    const document = SwaggerModule.createDocument(app, config);
    SwaggerModule.setup('docs', app, document, {
      customSiteTitle: 'IPS API Documentation',
    });
  }

  // Browsers request this automatically; keep it out of the API 404 handler.
  app.use('/favicon.ico', (_req, res) => res.status(204).end());
  app.useStaticAssets(join(process.cwd(), 'public'));

  const port =
    configService.get<number>('port') ||
    process.env.PORT ||
    5000;
  await app.listen(port, '0.0.0.0');
  console.log(`Indian Public School API is running on: http://localhost:${port}/api`);
  console.log(`Swagger Documentation is available at: http://localhost:${port}/docs`);
  /*
    const logger = new Logger();
    const memoryMonitor = setInterval(() => {
      const memory = process.memoryUsage();
  
      logger.log(
        `Memory: RSS ${(memory.rss / 1024 / 1024).toFixed(2)} MB | ` +
          `Heap ${(memory.heapUsed / 1024 / 1024).toFixed(2)} MB | ` +
          `External ${(memory.external / 1024 / 1024).toFixed(2)} MB`,
        'MemoryMonitor',
      );
    }, 30_000);
  
    memoryMonitor.unref();
    */
}
bootstrap();
