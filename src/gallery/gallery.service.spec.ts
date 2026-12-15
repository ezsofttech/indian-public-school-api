jest.mock('@nestjs/cache-manager', () => ({
  CACHE_MANAGER: 'CACHE_MANAGER',
}));

jest.mock('./gallery.repository', () => ({
  GalleryRepository: class {},
}));

jest.mock('../uploads/uploads.service', () => ({
  UploadsService: class {},
}));

import { BadRequestException } from '@nestjs/common';
import { GalleryService } from './gallery.service';

describe('GalleryService', () => {
  let service: GalleryService;
  let galleryRepository: {
    create: jest.Mock;
    findAll: jest.Mock;
    findById: jest.Mock;
    update: jest.Mock;
    delete: jest.Mock;
  };
  let uploadsService: {
    invalidateCloudinaryCache: jest.Mock;
    deleteFileByUrl: jest.Mock;
    getCloudinaryResources: jest.Mock;
  };
  let cacheManager: {
    get: jest.Mock;
    set: jest.Mock;
    del: jest.Mock;
  };

  beforeEach(() => {
    galleryRepository = {
      create: jest.fn().mockImplementation(async (payload) => ({
        _id: 'gal-1',
        ...payload,
      })),
      findAll: jest.fn().mockResolvedValue({
        items: [],
        total: 0,
        page: 1,
        limit: 10,
        totalPages: 1,
        hasNextPage: false,
        hasPrevPage: false,
      }),
      findById: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    };

    uploadsService = {
      invalidateCloudinaryCache: jest.fn().mockResolvedValue(undefined),
      deleteFileByUrl: jest.fn().mockResolvedValue(true),
      getCloudinaryResources: jest.fn().mockResolvedValue([]),
    };

    cacheManager = {
      get: jest.fn().mockResolvedValue(null),
      set: jest.fn().mockResolvedValue(undefined),
      del: jest.fn().mockResolvedValue(undefined),
    };

    service = new GalleryService(
      galleryRepository as any,
      uploadsService as any,
      cacheManager as any,
    );
  });

  it('creates a single gallery record with clean fields and default isPublished=true', async () => {
    const result = await service.create({
      eventName: 'annual_sports_day',
      eventType: 'Sports',
      fileUrl: ['/images/1733040000_race.jpg', '/images/1733040001_medal.png'],
    });

    expect(galleryRepository.create).toHaveBeenCalledTimes(1);
    expect(galleryRepository.create).toHaveBeenCalledWith({
      eventName: 'Annual Sports Day',
      eventType: 'Sports',
      fileUrl: ['/images/1733040000_race.jpg', '/images/1733040001_medal.png'],
      isPublished: true,
    });
    expect(result._id).toBe('gal-1');
  });

  it('auto-infers non-image eventType from fileUrl when eventType is omitted', async () => {
    await service.create({
      eventName: 'Annual Report',
      fileUrl: ['/pdfs/report.pdf'],
    });
    expect(galleryRepository.create).toHaveBeenLastCalledWith(
      expect.objectContaining({ eventType: 'PDFs' }),
    );

    await service.create({
      eventName: 'Campus Tour Video',
      fileUrl: ['/videos/tour.mp4'],
    });
    expect(galleryRepository.create).toHaveBeenLastCalledWith(
      expect.objectContaining({ eventType: 'Videos' }),
    );

    await service.create({
      eventName: 'School Anthem',
      fileUrl: ['/audios/anthem.mp3'],
    });
    expect(galleryRepository.create).toHaveBeenLastCalledWith(
      expect.objectContaining({ eventType: 'Audios' }),
    );

    await service.create({
      eventName: 'Fee Sheet',
      fileUrl: ['/documents/fees.xlsx'],
    });
    expect(galleryRepository.create).toHaveBeenLastCalledWith(
      expect.objectContaining({ eventType: 'Documents' }),
    );
  });

  it('preserves explicit Student and Staff eventType for picture uploads', async () => {
    await service.create({
      eventName: 'Class 10 Student',
      eventType: 'Student',
      fileUrl: ['/images/student1.jpg'],
    });
    expect(galleryRepository.create).toHaveBeenLastCalledWith(
      expect.objectContaining({ eventType: 'Student' }),
    );

    await service.create({
      eventName: 'Math Teacher',
      eventType: 'Staff',
      fileUrl: ['/images/staff1.jpg'],
    });
    expect(galleryRepository.create).toHaveBeenLastCalledWith(
      expect.objectContaining({ eventType: 'Staff' }),
    );
  });

  it('respects explicit isPublished=false when creating a draft gallery record', async () => {
    await service.create({
      eventName: 'Draft Event',
      eventType: 'Events',
      fileUrl: ['/images/draft.jpg'],
      isPublished: false,
    });

    expect(galleryRepository.create).toHaveBeenCalledWith({
      eventName: 'Draft Event',
      eventType: 'Events',
      fileUrl: ['/images/draft.jpg'],
      isPublished: false,
    });
  });

  it('skips creating a duplicate gallery record if fileUrl already exists in gallery', async () => {
    const existingRecord = {
      _id: 'existing-gal',
      eventName: 'Campus Tour',
      eventType: 'Campus',
      fileUrl: ['/images/campus.jpg'],
      isPublished: true,
    };

    galleryRepository.findAll.mockResolvedValueOnce({
      items: [existingRecord],
      total: 1,
    });

    const result = await service.create({
      eventName: 'Duplicate Campus',
      eventType: 'Campus',
      fileUrl: ['/images/campus.jpg'],
    });

    expect(galleryRepository.create).not.toHaveBeenCalled();
    expect(result).toBe(existingRecord);
  });

  it('rejects creating duplicate records explicitly flagged as picked from gallery', async () => {
    await expect(
      service.create({
        eventName: 'Picked Image',
        eventType: 'Events',
        fileUrl: [],
        fromGallery: true,
      }),
    ).rejects.toThrow(BadRequestException);

    expect(galleryRepository.create).not.toHaveBeenCalled();
  });

  it('filters out already-existing gallery URLs when creating a new record with mixed URLs', async () => {
    galleryRepository.findAll.mockResolvedValueOnce({
      items: [
        {
          _id: 'existing-gal',
          fileUrl: ['/images/already-in-gallery.jpg'],
        },
      ],
      total: 1,
    });

    await service.create({
      eventName: 'New Event',
      eventType: 'Events',
      fileUrl: ['/images/already-in-gallery.jpg', '/images/brand-new.jpg'],
    });

    expect(galleryRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({
        fileUrl: ['/images/brand-new.jpg'],
      }),
    );
  });

  it('filters by isPublished and does not merge raw CDN resources in findAll', async () => {
    galleryRepository.findAll.mockResolvedValueOnce({
      items: [
        {
          _id: 'gal-1',
          eventName: 'Sports Day',
          eventType: 'Sports',
          fileUrl: ['/images/sports.jpg'],
          isPublished: true,
        },
      ],
      total: 1,
      page: 1,
      limit: 500,
      totalPages: 1,
      hasNextPage: false,
      hasPrevPage: false,
    });

    const res: any = await service.findAll({ page: 1, limit: 500 }, undefined, 'true');

    expect(uploadsService.getCloudinaryResources).not.toHaveBeenCalled();
    expect(galleryRepository.findAll).toHaveBeenCalledWith(
      expect.any(Object),
      ['eventName', 'eventType', 'publicId', 'fileUrl'],
      { $or: [{ isPublished: true }, { isPublished: { $exists: false } }] },
    );
    expect(res.items).toHaveLength(1);
    expect(res.items[0].isPublished).toBe(true);
    expect(res.items[0].album).toBeUndefined();
    expect(res.items[0].mimeType).toBeUndefined();
    expect(res.items[0].deletedAt).toBeUndefined();
  });

  it('filters draft gallery items when isPublished=false', async () => {
    await service.findAll({ page: 1, limit: 10 }, undefined, 'false');

    expect(galleryRepository.findAll).toHaveBeenCalledWith(
      expect.any(Object),
      ['eventName', 'eventType', 'publicId', 'fileUrl'],
      { isPublished: false },
    );
  });

  it('filters to Primary School Events & Albums when eventType=Album', async () => {
    await service.findAll({ page: 1, limit: 10 }, 'Album', 'true');

    expect(galleryRepository.findAll).toHaveBeenCalledWith(
      expect.any(Object),
      ['eventName', 'eventType', 'publicId', 'fileUrl'],
      {
        $and: [
          {
            eventType: {
              $in: expect.arrayContaining([
                expect.objectContaining({ source: '^Events$' }),
                expect.objectContaining({ source: '^Campus$' }),
                expect.objectContaining({ source: '^Sports$' }),
              ]),
            },
          },
          { $or: [{ isPublished: true }, { isPublished: { $exists: false } }] },
        ],
      },
    );
  });

  it('filters strictly to specific non-album eventTypes when requested (e.g. Staff, PDFs)', async () => {
    await service.findAll({ page: 1, limit: 10 }, 'Staff');

    expect(galleryRepository.findAll).toHaveBeenCalledWith(
      expect.any(Object),
      ['eventName', 'eventType', 'publicId', 'fileUrl'],
      { eventType: /^Staff$/i },
    );
  });

  it('returns only Cloudinary assets missing from gallery DB when eventType=Abandon', async () => {
    (galleryRepository as any).findAllFileUrls = jest.fn().mockResolvedValue([
      '/images/existing-in-gallery.jpg',
      'https://res.cloudinary.com/demo/image/upload/v123/ips-education/assets/Settings/Home/1.jpg',
    ]);

    uploadsService.getCloudinaryResources.mockResolvedValue([
      {
        id: 'ips-education/assets/images/existing-in-gallery',
        url: 'https://res.cloudinary.com/demo/image/upload/v123/ips-education/assets/images/existing-in-gallery.jpg',
        title: 'existing-in-gallery',
        category: 'images',
        directory: 'images',
        resourceType: 'image',
        format: 'jpg',
        bytes: 1024,
        createdAt: '2026-10-01T00:00:00Z',
      },
      {
        id: 'ips-education/assets/Settings/Home/1',
        url: 'https://res.cloudinary.com/demo/image/upload/v123/ips-education/assets/Settings/Home/1.jpg',
        title: '1',
        category: 'images',
        directory: 'images',
        resourceType: 'image',
        format: 'jpg',
        bytes: 2048,
        createdAt: '2026-10-02T00:00:00Z',
      },
      {
        id: 'ips-education/assets/images/orphan-image',
        url: 'https://res.cloudinary.com/demo/image/upload/v123/ips-education/assets/images/orphan-image.jpg',
        title: 'orphan-image',
        category: 'images',
        directory: 'images',
        resourceType: 'image',
        format: 'jpg',
        bytes: 4096,
        createdAt: '2026-10-03T00:00:00Z',
      },
      {
        id: 'ips-education/assets/pdfs/orphan-doc.pdf',
        url: 'https://res.cloudinary.com/demo/image/upload/v123/ips-education/assets/pdfs/orphan-doc.pdf',
        title: 'orphan-doc.pdf',
        category: 'pdfs',
        directory: 'pdfs',
        resourceType: 'image',
        format: 'pdf',
        bytes: 8192,
        createdAt: '2026-10-04T00:00:00Z',
      },
    ]);

    const res: any = await service.findAll({ page: 1, limit: 10 }, 'Abandon');

    expect(uploadsService.getCloudinaryResources).toHaveBeenCalledTimes(1);
    expect(res.total).toBe(2);
    expect(res.items).toHaveLength(2);
    expect(res.items.map((item: any) => item.cloudinaryPublicId)).toEqual([
      'ips-education/assets/pdfs/orphan-doc.pdf',
      'ips-education/assets/images/orphan-image',
    ]);
    expect(res.items[0].isAbandoned).toBe(true);
    expect(res.items[0].source).toBe('cloudinary');
    expect(res.items[0].id).toMatch(/^cdn-/);
  });

  it('supports search and pagination for Abandon filter', async () => {
    (galleryRepository as any).findAllFileUrls = jest.fn().mockResolvedValue([]);
    uploadsService.getCloudinaryResources.mockResolvedValue([
      {
        id: 'ips-education/assets/images/alpha',
        url: 'https://res.cloudinary.com/demo/image/upload/v1/assets/images/alpha.jpg',
        title: 'alpha',
        directory: 'images',
        resourceType: 'image',
        format: 'jpg',
        bytes: 100,
        createdAt: '2026-10-01T00:00:00Z',
      },
      {
        id: 'ips-education/assets/images/beta',
        url: 'https://res.cloudinary.com/demo/image/upload/v1/assets/images/beta.jpg',
        title: 'beta',
        directory: 'images',
        resourceType: 'image',
        format: 'jpg',
        bytes: 200,
        createdAt: '2026-10-02T00:00:00Z',
      },
    ]);

    const res: any = await service.findAll(
      { page: 1, limit: 10, search: 'beta' },
      'Abandon',
    );

    expect(res.total).toBe(1);
    expect(res.items).toHaveLength(1);
    expect(res.items[0].eventName).toBe('beta');
  });

  it('deletes abandoned Cloudinary assets without deleting unrelated gallery docs on partial filename match', async () => {
    galleryRepository.findAll.mockResolvedValueOnce({
      items: [
        {
          _id: 'unrelated-doc',
          fileUrl: ['/images/21.jpg'],
        },
      ],
      total: 1,
    });

    const targetId = 'cdn-https://res.cloudinary.com/demo/image/upload/v1/assets/images/1.jpg';
    const res = await service.remove(targetId);

    expect(galleryRepository.delete).not.toHaveBeenCalled();
    expect(uploadsService.deleteFileByUrl).toHaveBeenCalledWith(
      'https://res.cloudinary.com/demo/image/upload/v1/assets/images/1.jpg',
      true,
    );
    expect(res).toEqual({ deleted: true, id: targetId });
  });
});
