jest.mock('@nestjs/config', () => ({
  ConfigService: class {},
}));

jest.mock('@nestjs/cache-manager', () => ({
  CACHE_MANAGER: 'CACHE_MANAGER',
}));

jest.mock('../gallery/gallery.repository', () => ({
  GalleryRepository: class {},
}));

import { BadRequestException } from '@nestjs/common';
import { UploadsService } from './uploads.service';
import { CloudinaryStorageStrategy } from './strategies/cloudinary-storage.strategy';
import { MulterFile } from '../common/interfaces/multer.interface';
import {
  MAX_IMAGE_SIZE_BYTES,
  MAX_PROFILE_IMAGE_SIZE_BYTES,
  MAX_VIDEO_SIZE_BYTES,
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

describe('UploadsService & CloudinaryStorageStrategy (image size limits)', () => {
  let service: UploadsService;
  let cloudinaryStrategy: { uploadFile: jest.Mock };
  let galleryRepository: { create: jest.Mock };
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
    };

    galleryRepository = {
      create: jest.fn().mockImplementation(async (payload) => ({
        _id: 'mock-id',
        ...payload,
      })),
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

  it('allows Student avatar image <= 500 KB', async () => {
    const file = createMockFile(300 * 1024, 'image/jpeg', 'student.jpg');
    const result = await service.upload(file, 'Student', undefined, 'Student');

    expect(cloudinaryStrategy.uploadFile).toHaveBeenCalledTimes(1);
    expect(cloudinaryStrategy.uploadFile).toHaveBeenCalledWith(file, 'ips-education/assets/Student');
    expect(result.relativeUrl).toContain('/Student/');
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

  it('keeps Staff PDF/document upload (> 500 KB) working normally', async () => {
    const pdfFile = createMockFile(2 * 1024 * 1024, 'application/pdf', 'resume.pdf');
    await service.upload(pdfFile, 'Staff', undefined, 'Staff');

    expect(cloudinaryStrategy.uploadFile).toHaveBeenCalledWith(
      pdfFile,
      'ips-education/assets/Documents/Staff',
    );
  });

  it('allows general/gallery image up to 5 MB', async () => {
    const galleryFile = createMockFile(2 * 1024 * 1024, 'image/jpeg', 'event.jpg');
    await service.upload(galleryFile, 'Events', undefined, 'Album/Events');

    expect(cloudinaryStrategy.uploadFile).toHaveBeenCalledWith(
      galleryFile,
      'ips-education/assets/Album/Events',
    );
  });

  it('rejects general/gallery image > 5 MB before calling Cloudinary', async () => {
    const largeGalleryFile = createMockFile(MAX_IMAGE_SIZE_BYTES + 1024, 'image/jpeg', 'huge.jpg');

    await expect(
      service.upload(largeGalleryFile, 'Events', undefined, 'Album/Events'),
    ).rejects.toThrow(/5 MB/);
    expect(cloudinaryStrategy.uploadFile).not.toHaveBeenCalled();
  });

  it('keeps video upload (<= 50 MB) working normally and rejects video > 50 MB', async () => {
    const videoFile = createMockFile(8 * 1024 * 1024, 'video/mp4', 'tour.mp4');
    await service.upload(videoFile, 'Videos', undefined, 'Videos');

    expect(cloudinaryStrategy.uploadFile).toHaveBeenCalledWith(
      videoFile,
      'ips-education/assets/Videos',
    );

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

  it('enforces limits in CloudinaryStorageStrategy.uploadFile directly as well', async () => {
    const strategy = new CloudinaryStorageStrategy(configService as any);
    const over500Kb = createMockFile(MAX_PROFILE_IMAGE_SIZE_BYTES + 1, 'image/jpeg', 'avatar.jpg');
    const over5Mb = createMockFile(MAX_IMAGE_SIZE_BYTES + 1, 'image/jpeg', 'banner.jpg');
    const over50Mb = createMockFile(MAX_VIDEO_SIZE_BYTES + 1, 'video/mp4', 'video.mp4', false);

    await expect(strategy.uploadFile(over500Kb, 'Student')).rejects.toThrow(/500 KB/);
    await expect(strategy.uploadFile(over500Kb, 'Staff')).rejects.toThrow(/500 KB/);
    await expect(strategy.uploadFile(over5Mb, 'Album/Events')).rejects.toThrow(/5 MB/);
    await expect(strategy.uploadFile(over50Mb, 'Videos')).rejects.toThrow(/50 MB/);
  });
});
