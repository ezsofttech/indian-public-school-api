jest.mock('@nestjs/config', () => ({
  ConfigService: class {},
}));

jest.mock('@nestjs/cache-manager', () => ({
  CACHE_MANAGER: 'CACHE_MANAGER',
}));

jest.mock('../gallery/gallery.repository', () => ({
  GalleryRepository: class {},
}));

jest.mock('../gallery/gallery.service', () => ({
  GalleryService: class {},
}));

jest.mock('../auth/jwt-auth.guard', () => ({
  JwtAuthGuard: class {},
}));

import { BadRequestException } from '@nestjs/common';
import { UploadsService } from './uploads.service';
import { UploadsController } from './uploads.controller';
import { CloudinaryStorageStrategy } from './strategies/cloudinary-storage.strategy';
import { MulterFile } from '../common/interfaces/multer.interface';
import {
  MAX_IMAGE_SIZE_BYTES,
  MAX_PROFILE_IMAGE_SIZE_BYTES,
  MAX_VIDEO_SIZE_BYTES,
  getUploadExtensionDirectory,
  resolveCloudinaryExtensionFolder,
} from './utils';

function createMockFile(
  sizeBytes: number,
  mimetype = 'image/jpeg',
  originalname = 'photo.jpg',
  allocateBuffer = true,
): MulterFile {
  return {
    fieldname: 'file',
    originalname,
    encoding: '7bit',
    mimetype,
    size: sizeBytes,
    buffer: allocateBuffer ? Buffer.alloc(sizeBytes) : ({ length: sizeBytes } as Buffer),
    destination: '',
    filename: '',
    path: '',
    stream: null as any,
  };
}

describe('UploadsService & Extension-Based Cloudinary Folders', () => {
  let service: UploadsService;
  let cloudinaryStrategy: {
    uploadFile: jest.Mock;
    listResources: jest.Mock;
    getUsage: jest.Mock;
  };
  let galleryRepository: { create: jest.Mock; cleanupFileUrl: jest.Mock };
  let fileCompressorService: { compress: jest.Mock };
  let cacheManager: { del: jest.Mock; get: jest.Mock; set: jest.Mock };
  let configService: { get: jest.Mock };

  beforeEach(() => {
    process.env.CLOUDINARY_CLOUD_NAME = 'dnw7mgysa';
    process.env.CLOUDINARY_ROOT_FOLDER = 'ips-education/assets';

    const configValues: Record<string, string> = {
      STORAGE_PROVIDER: 'cloudinary',
      CLOUDINARY_CLOUD_NAME: 'dnw7mgysa',
      CLOUDINARY_ROOT_FOLDER: 'ips-education/assets',
    };

    configService = {
      get: jest.fn((key: string, defaultVal?: any) => configValues[key] ?? defaultVal),
    };

    cloudinaryStrategy = {
      uploadFile: jest.fn().mockImplementation(async (file: MulterFile, folder?: string) => ({
        url: `/${folder?.replace(/^ips-education\/assets\/?/i, '')}/${file.originalname}`,
        key: `${folder}/${file.originalname}`,
        provider: 'cloudinary',
        mimeType: file.mimetype,
      })),
      listResources: jest.fn().mockResolvedValue([]),
      getUsage: jest.fn().mockResolvedValue(null),
    };

    galleryRepository = {
      create: jest.fn(),
      cleanupFileUrl: jest.fn().mockResolvedValue(0),
    };

    fileCompressorService = {
      compress: jest.fn().mockImplementation(async (file: MulterFile) => file),
    };

    cacheManager = {
      del: jest.fn().mockResolvedValue(undefined),
      get: jest.fn().mockResolvedValue(null),
      set: jest.fn().mockResolvedValue(undefined),
    };

    service = new UploadsService(
      configService as any,
      cloudinaryStrategy as any,
      fileCompressorService as any,
      galleryRepository as any,
      cacheManager as any,
    );
  });

  describe('extension-based directory resolution', () => {
    it('routes all image extensions to images directory', () => {
      expect(getUploadExtensionDirectory(createMockFile(10, 'image/jpeg', 'a.jpg'))).toBe('images');
      expect(getUploadExtensionDirectory(createMockFile(10, 'image/png', 'a.png'))).toBe('images');
      expect(getUploadExtensionDirectory(createMockFile(10, 'image/webp', 'a.webp'))).toBe('images');
      expect(getUploadExtensionDirectory(createMockFile(10, 'image/svg+xml', 'a.svg'))).toBe('images');
      expect(getUploadExtensionDirectory(createMockFile(10, 'application/octet-stream', 'a.avif'))).toBe('images');
      expect(resolveCloudinaryExtensionFolder(createMockFile(10, 'image/png', 'logo.png'), configService as any)).toEqual({
        directory: 'images',
        folder: 'ips-education/assets/images',
      });
    });

    it('routes pdfs, videos, audios, documents, and others to flat extension folders', () => {
      expect(getUploadExtensionDirectory(createMockFile(10, 'application/pdf', 'doc.pdf'))).toBe('pdfs');
      expect(getUploadExtensionDirectory(createMockFile(10, 'video/mp4', 'clip.mp4'))).toBe('videos');
      expect(getUploadExtensionDirectory(createMockFile(10, 'audio/mpeg', 'song.mp3'))).toBe('audios');
      expect(getUploadExtensionDirectory(createMockFile(10, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'marks.xlsx'))).toBe('documents');
      expect(getUploadExtensionDirectory(createMockFile(10, 'application/zip', 'archive.zip'))).toBe('others');
    });
  });

  it('stores Student avatar image <= 500 KB in images folder without creating a gallery record', async () => {
    const file = createMockFile(300 * 1024, 'image/jpeg', 'student.jpg');
    const result = await service.upload(file, 'Student', undefined, 'Student');

    expect(cloudinaryStrategy.uploadFile).toHaveBeenCalledTimes(1);
    expect(cloudinaryStrategy.uploadFile).toHaveBeenCalledWith(file, 'ips-education/assets/images');
    expect(result.relativeUrl).toContain('/images/');
    expect(result.directory).toBe('images');
    expect(galleryRepository.create).not.toHaveBeenCalled();
  });

  it('rejects Student avatar image > 500 KB before calling Cloudinary', async () => {
    const file = createMockFile(MAX_PROFILE_IMAGE_SIZE_BYTES + 1024, 'image/jpeg', 'student-large.jpg');

    await expect(service.upload(file, 'Student', undefined, 'Student')).rejects.toThrow(
      BadRequestException,
    );
    expect(cloudinaryStrategy.uploadFile).not.toHaveBeenCalled();
  });

  it('rejects Staff avatar image > 500 KB before calling Cloudinary', async () => {
    const file = createMockFile(MAX_PROFILE_IMAGE_SIZE_BYTES + 1024, 'image/png', 'staff-large.png');

    await expect(service.upload(file, 'Staff', undefined, 'Staff')).rejects.toThrow(
      /500 KB/,
    );
    expect(cloudinaryStrategy.uploadFile).not.toHaveBeenCalled();
  });

  it('stores Staff PDF (> 500 KB) in pdfs folder without creating a gallery record', async () => {
    const pdfFile = createMockFile(2 * 1024 * 1024, 'application/pdf', 'resume.pdf');
    const result = await service.upload(pdfFile, 'Staff', undefined, 'Staff');

    expect(cloudinaryStrategy.uploadFile).toHaveBeenCalledWith(
      pdfFile,
      'ips-education/assets/pdfs',
    );
    expect(result.directory).toBe('pdfs');
    expect(result.url).toBe(
      'https://res.cloudinary.com/dnw7mgysa/image/upload/ips-education/assets/pdfs/resume.pdf',
    );
    expect(result.secure_url).toBe(result.url);
    expect(result.fileUrl).toEqual([result.url]);
    expect(result.relativeUrl).toBe('/pdfs/resume.pdf');
    expect(galleryRepository.create).not.toHaveBeenCalled();
  });

  it('allows general/gallery image up to 5 MB and stores in images folder', async () => {
    const galleryFile = createMockFile(2 * 1024 * 1024, 'image/jpeg', 'event.jpg');
    const result = await service.upload(galleryFile, 'Events', undefined, 'Album/Events');

    expect(cloudinaryStrategy.uploadFile).toHaveBeenCalledWith(
      galleryFile,
      'ips-education/assets/images',
    );
    expect(result.directory).toBe('images');
    expect(galleryRepository.create).not.toHaveBeenCalled();
  });

  it('rejects general/gallery image > 5 MB before calling Cloudinary', async () => {
    const largeGalleryFile = createMockFile(MAX_IMAGE_SIZE_BYTES + 1024, 'image/jpeg', 'huge.jpg');

    await expect(
      service.upload(largeGalleryFile, 'Events', undefined, 'images'),
    ).rejects.toThrow(/5 MB/);
    expect(cloudinaryStrategy.uploadFile).not.toHaveBeenCalled();
  });

  it('stores video upload (<= 50 MB) in videos folder and rejects video > 50 MB', async () => {
    const videoFile = createMockFile(8 * 1024 * 1024, 'video/mp4', 'tour.mp4');
    const result = await service.upload(videoFile, 'Videos', undefined, 'Videos');

    expect(cloudinaryStrategy.uploadFile).toHaveBeenCalledWith(
      videoFile,
      'ips-education/assets/videos',
    );
    expect(result.directory).toBe('videos');
    expect(galleryRepository.create).not.toHaveBeenCalled();

    const oversizedVideo = createMockFile(
      MAX_VIDEO_SIZE_BYTES + 1024,
      'video/mp4',
      'oversized.mp4',
      false,
    );
    await expect(service.upload(oversizedVideo, 'Videos', undefined, 'Videos')).rejects.toThrow(
      /50 MB/,
    );
    expect(cloudinaryStrategy.uploadFile).toHaveBeenCalledTimes(1);
  });

  it('stores office documents in documents folder and unknown extensions in others folder', async () => {
    const xlsxFile = createMockFile(50 * 1024, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'sheet.xlsx');
    const zipFile = createMockFile(50 * 1024, 'application/zip', 'bundle.zip');

    const docRes = await service.upload(xlsxFile);
    const otherRes = await service.upload(zipFile);

    expect(cloudinaryStrategy.uploadFile).toHaveBeenNthCalledWith(1, xlsxFile, 'ips-education/assets/documents');
    expect(cloudinaryStrategy.uploadFile).toHaveBeenNthCalledWith(2, zipFile, 'ips-education/assets/others');
    expect(docRes.directory).toBe('documents');
    expect(otherRes.directory).toBe('others');
  });

  it('enforces limits in CloudinaryStorageStrategy.uploadFile directly as well', async () => {
    const strategy = new CloudinaryStorageStrategy(configService as any);
    const over500Kb = createMockFile(MAX_PROFILE_IMAGE_SIZE_BYTES + 1, 'image/jpeg', 'avatar.jpg');
    const over5Mb = createMockFile(MAX_IMAGE_SIZE_BYTES + 1, 'image/jpeg', 'banner.jpg');
    const over50Mb = createMockFile(MAX_VIDEO_SIZE_BYTES + 1, 'video/mp4', 'video.mp4', false);

    await expect(strategy.uploadFile(over500Kb, 'Student')).rejects.toThrow(/500 KB/);
    await expect(strategy.uploadFile(over500Kb, 'Staff')).rejects.toThrow(/500 KB/);
    await expect(strategy.uploadFile(over5Mb, 'images')).rejects.toThrow(/5 MB/);
    await expect(strategy.uploadFile(over50Mb, 'videos')).rejects.toThrow(/50 MB/);
  });

  describe('getStorageUsage', () => {
    it('uses live root-folder resources count instead of stale account-wide /usage count', async () => {
      cloudinaryStrategy.getUsage.mockResolvedValueOnce({
        plan: 'Free',
        last_updated: '2026-12-01',
        resources: 507,
        derived_resources: 136,
        objects: { usage: 643 },
        storage: { usage: 366055293, credits_usage: 0.34 },
        bandwidth: { usage: 342424440, credits_usage: 0.32 },
        credits: { usage: 0.69, limit: 25, used_percent: 2.76 },
      });
      cloudinaryStrategy.listResources.mockResolvedValueOnce([
        { id: 'school-app/assets/images/a', bytes: 102400 },
        { id: 'school-app/assets/pdfs/b.pdf', bytes: 204800 },
      ]);

      const usage: any = await service.getStorageUsage();

      expect(usage.resources.total).toBe(2);
      expect(usage.resources.accountTotal).toBe(507);
      expect(usage.storage.usedBytes).toBe(307200);
      expect(usage.credits.usage).toBe(0.69);
    });

    it('reports 0 stored files when root folder is empty even if /usage snapshot is non-zero', async () => {
      cloudinaryStrategy.getUsage.mockResolvedValueOnce({
        plan: 'Free',
        resources: 507,
        storage: { usage: 366055293, credits_usage: 0.34 },
        credits: { usage: 0.69, limit: 25, used_percent: 2.76 },
      });
      cloudinaryStrategy.listResources.mockResolvedValueOnce([]);

      const usage: any = await service.getStorageUsage(true);

      expect(cloudinaryStrategy.listResources).toHaveBeenCalledWith(undefined, true);
      expect(cloudinaryStrategy.getUsage).toHaveBeenCalledWith(true);
      expect(usage.resources.total).toBe(0);
      expect(usage.storage.usedBytes).toBe(0);
    });
  });

  describe('non-gallery image upload storage as Others', () => {
    it('forces eventType to Others and stores gallery record when storeInGallery=true for non-gallery image uploads', async () => {
      const galleryService = {
        create: jest.fn().mockImplementation(async (payload) => ({
          _id: 'gal-others-1',
          ...payload,
        })),
      };
      const serviceWithGallery = new UploadsService(
        configService as any,
        cloudinaryStrategy as any,
        fileCompressorService as any,
        galleryRepository as any,
        cacheManager as any,
        galleryService as any,
      );

      const imageFile = createMockFile(250 * 1024, 'image/png', 'quick_card_icon.png');
      const result: any = await serviceWithGallery.upload(imageFile, 'Home', undefined, undefined, {
        storeInGallery: true,
      });

      expect(galleryService.create).toHaveBeenCalledTimes(1);
      expect(galleryService.create).toHaveBeenCalledWith({
        eventName: 'Quick Card Icon',
        eventType: 'Others',
        fileUrl: ['/images/quick_card_icon.png'],
        isPublished: true,
      });
      expect(result.eventType).toBe('Others');
      expect(result.galleryRecord).toEqual(
        expect.objectContaining({ _id: 'gal-others-1', eventType: 'Others' }),
      );
    });

    it('still enforces 500 KB Student/Staff limit while storing valid image as Others when storeInGallery=true', async () => {
      const galleryService = {
        create: jest.fn().mockImplementation(async (payload) => ({
          _id: 'gal-student-1',
          ...payload,
        })),
      };
      const serviceWithGallery = new UploadsService(
        configService as any,
        cloudinaryStrategy as any,
        fileCompressorService as any,
        galleryRepository as any,
        cacheManager as any,
        galleryService as any,
      );

      const oversizedAvatar = createMockFile(MAX_PROFILE_IMAGE_SIZE_BYTES + 1024, 'image/jpeg', 'avatar.jpg');
      await expect(
        serviceWithGallery.upload(oversizedAvatar, 'Others', undefined, 'Student', {
          storeInGallery: true,
        }),
      ).rejects.toThrow(/500 KB/);
      expect(galleryService.create).not.toHaveBeenCalled();

      const validAvatar = createMockFile(200 * 1024, 'image/jpeg', 'student_photo.jpg');
      const result: any = await serviceWithGallery.upload(validAvatar, 'Others', undefined, 'Student', {
        storeInGallery: true,
      });
      expect(galleryService.create).toHaveBeenCalledWith({
        eventName: 'Student Photo',
        eventType: 'Others',
        fileUrl: ['/images/student_photo.jpg'],
        isPublished: true,
      });
      expect(result.eventType).toBe('Others');
    });

    it('preserves eventType Student and stores gallery record as Student when eventType is Student', async () => {
      const galleryService = {
        create: jest.fn().mockImplementation(async (payload) => ({
          _id: 'gal-student-only-1',
          ...payload,
        })),
      };
      const serviceWithGallery = new UploadsService(
        configService as any,
        cloudinaryStrategy as any,
        fileCompressorService as any,
        galleryRepository as any,
        cacheManager as any,
        galleryService as any,
      );

      const studentPhoto = createMockFile(200 * 1024, 'image/jpeg', 'student_avatar.jpg');
      const result: any = await serviceWithGallery.upload(studentPhoto, 'Student', undefined, 'Student', {
        storeInGallery: true,
        eventName: 'Rahul Sharma',
      });

      expect(galleryService.create).toHaveBeenCalledWith({
        eventName: 'Rahul Sharma',
        eventType: 'Student',
        fileUrl: ['/images/student_avatar.jpg'],
        isPublished: false,
      });
      expect(result.eventType).toBe('Student');
      expect(result.galleryRecord).toEqual(
        expect.objectContaining({
          _id: 'gal-student-only-1',
          eventType: 'Student',
          eventName: 'Rahul Sharma',
          isPublished: false,
        }),
      );
    });

    it('preserves eventType Staff and stores gallery record as Staff when eventType is Staff', async () => {
      const galleryService = {
        create: jest.fn().mockImplementation(async (payload) => ({
          _id: 'gal-staff-only-1',
          ...payload,
        })),
      };
      const serviceWithGallery = new UploadsService(
        configService as any,
        cloudinaryStrategy as any,
        fileCompressorService as any,
        galleryRepository as any,
        cacheManager as any,
        galleryService as any,
      );

      const staffPhoto = createMockFile(200 * 1024, 'image/jpeg', 'staff_avatar.jpg');
      const result: any = await serviceWithGallery.upload(staffPhoto, 'Staff', undefined, 'Staff', {
        storeInGallery: true,
        eventName: 'Priya Verma',
      });

      expect(galleryService.create).toHaveBeenCalledWith({
        eventName: 'Priya Verma',
        eventType: 'Staff',
        fileUrl: ['/images/staff_avatar.jpg'],
        isPublished: false,
      });
      expect(result.eventType).toBe('Staff');
      expect(result.galleryRecord).toEqual(
        expect.objectContaining({
          _id: 'gal-staff-only-1',
          eventType: 'Staff',
          eventName: 'Priya Verma',
          isPublished: false,
        }),
      );
    });

    it('does not auto-create an Others gallery record when upload originates from admin gallery page (source=gallery)', async () => {
      const galleryService = {
        create: jest.fn(),
      };
      const serviceWithGallery = new UploadsService(
        configService as any,
        cloudinaryStrategy as any,
        fileCompressorService as any,
        galleryRepository as any,
        cacheManager as any,
        galleryService as any,
      );

      const galleryFile = createMockFile(400 * 1024, 'image/jpeg', 'sports_day.jpg');
      const result: any = await serviceWithGallery.upload(galleryFile, 'Sports', undefined, 'Sports', {
        source: 'gallery',
        fromGallery: true,
        storeInGallery: false,
      });

      expect(galleryService.create).not.toHaveBeenCalled();
      expect(result.eventType).toBe('Sports');
      expect(result.galleryRecord).toBeUndefined();
    });

    it('routes UploadsController.upload with storeInGallery=true unless source=gallery', async () => {
      const mockUploadsService = {
        upload: jest.fn().mockResolvedValue({ url: 'https://cdn.example.com/a.jpg' }),
      };
      const controller = new UploadsController(mockUploadsService as any);
      const imageFile = createMockFile(1024, 'image/jpeg', 'banner.jpg');

      await controller.upload(imageFile, 'Home', undefined, undefined, undefined, undefined, undefined, undefined);
      expect(mockUploadsService.upload).toHaveBeenLastCalledWith(
        imageFile,
        'Home',
        undefined,
        undefined,
        expect.objectContaining({
          fromGallery: false,
          storeInGallery: true,
        }),
      );

      await controller.upload(imageFile, 'Sports', undefined, 'Sports', undefined, undefined, undefined, 'gallery');
      expect(mockUploadsService.upload).toHaveBeenLastCalledWith(
        imageFile,
        'Sports',
        undefined,
        'Sports',
        expect.objectContaining({
          source: 'gallery',
          fromGallery: true,
          storeInGallery: false,
        }),
      );
    });
  });
});
