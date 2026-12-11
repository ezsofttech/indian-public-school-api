jest.mock('@nestjs/cache-manager', () => ({
  CACHE_MANAGER: 'CACHE_MANAGER',
}));

jest.mock('./pages.repository', () => ({
  PagesRepository: class {},
}));

import { PagesService } from './pages.service';

describe('PagesService', () => {
  let service: PagesService;
  let pagesRepository: {
    create: jest.Mock;
    findAll: jest.Mock;
    findPublishedAll: jest.Mock;
    findBySlugOrId: jest.Mock;
    update: jest.Mock;
    delete: jest.Mock;
  };
  let cacheManager: {
    get: jest.Mock;
    set: jest.Mock;
    del: jest.Mock;
  };

  beforeEach(() => {
    pagesRepository = {
      create: jest.fn().mockImplementation(async (payload) => ({
        _id: 'page-1',
        ...payload,
      })),
      findAll: jest.fn(),
      findPublishedAll: jest.fn().mockResolvedValue([]),
      findBySlugOrId: jest.fn().mockResolvedValue({
        _id: 'page-1',
        title: 'About Us',
        slug: 'about',
        targetUrl: '/about',
        isPublished: true,
      }),
      update: jest.fn().mockImplementation(async (_id, payload) => ({
        _id: 'page-1',
        title: 'About Us',
        slug: 'about',
        targetUrl: '/about',
        ...payload,
      })),
      delete: jest.fn(),
    };

    cacheManager = {
      get: jest.fn().mockResolvedValue(null),
      set: jest.fn().mockResolvedValue(undefined),
      del: jest.fn().mockResolvedValue(undefined),
    };

    service = new PagesService(pagesRepository as any, cacheManager as any);
  });

  it('preserves existing targetUrl when only isPublished status is updated', async () => {
    const updated = await service.update('page-1', { isPublished: false });

    expect(pagesRepository.update).toHaveBeenCalledWith('page-1', {
      isPublished: false,
    });
    expect(updated.targetUrl).toBe('/about');
    expect(cacheManager.del).toHaveBeenCalledWith('pages_published_all');
  });

  it('ignores undefined targetUrl on partial status update', async () => {
    await service.update('page-1', {
      isPublished: true,
      targetUrl: undefined,
    });

    expect(pagesRepository.update).toHaveBeenCalledWith('page-1', {
      isPublished: true,
    });
  });

  it('preserves existing slug and targetUrl when only title is updated', async () => {
    await service.update('page-1', { title: 'Updated About' });

    expect(pagesRepository.update).toHaveBeenCalledWith('page-1', {
      title: 'Updated About',
    });
  });

  it('formats explicit targetUrl when provided in update payload', async () => {
    await service.update('page-1', { targetUrl: 'custom-about' });

    expect(pagesRepository.update).toHaveBeenCalledWith('page-1', {
      targetUrl: '/custom-about',
    });
  });

  it('falls back to existing slug when targetUrl is explicitly cleared', async () => {
    await service.update('page-1', { targetUrl: '' });

    expect(pagesRepository.update).toHaveBeenCalledWith('page-1', {
      targetUrl: '/pages/about',
    });
  });
});
