jest.mock('@nestjs/config', () => ({
  ConfigService: class {},
}));

import type { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';
import { CloudinaryStorageStrategy } from './cloudinary-storage.strategy';

describe('CloudinaryStorageStrategy', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  function createStrategy() {
    const values: Record<string, string> = {
      'cloudinary.cloudName': 'niefrrkx',
      'cloudinary.apiKey': 'test-key',
      'cloudinary.apiSecret': 'test-secret',
      CLOUDINARY_CLOUD_NAME: 'niefrrkx',
      CLOUDINARY_ROOT_FOLDER: 'school-app',
    };
    const configService = {
      get: jest.fn((key: string, defaultValue?: string) => values[key] ?? defaultValue),
    } as unknown as ConfigService;

    return new CloudinaryStorageStrategy(configService);
  }

  describe('deleteFile', () => {
    it('signs Cloudinary upload destroy request with api_key, timestamp, invalidate, and sha1 signature', async () => {
      const strategy = createStrategy();
      const fetchMock = jest.fn().mockResolvedValue({
        json: async () => ({ result: 'ok' }),
      } as Response);
      global.fetch = fetchMock as any;

      const result = await strategy.deleteFile(
        'https://res.cloudinary.com/niefrrkx/image/upload/f_auto,q_auto/v1733123456/school-app/assets/images/1733_photo.jpg',
      );

      expect(result).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe('https://api.cloudinary.com/v1_1/niefrrkx/image/destroy');
      expect(init.method).toBe('POST');

      const params = new URLSearchParams(init.body as string);
      expect(params.get('public_id')).toBe('school-app/assets/images/1733_photo');
      expect(params.get('api_key')).toBe('test-key');
      expect(params.get('invalidate')).toBe('true');

      const ts = params.get('timestamp');
      const expectedSig = crypto
        .createHash('sha1')
        .update(`invalidate=true&public_id=school-app/assets/images/1733_photo&timestamp=${ts}test-secret`)
        .digest('hex');
      expect(params.get('signature')).toBe(expectedSig);
    });

    it('resolves relative DB path (/images/...) to school-app/assets/images/... candidate', async () => {
      const strategy = createStrategy();
      const attemptedPublicIds: string[] = [];

      const fetchMock = jest.fn().mockImplementation(async (_url, init) => {
        const params = new URLSearchParams(init.body as string);
        const pubId = params.get('public_id') || '';
        attemptedPublicIds.push(pubId);
        if (pubId === 'school-app/assets/images/1733_photo') {
          return { json: async () => ({ result: 'ok' }) } as Response;
        }
        return { json: async () => ({ result: 'not found' }) } as Response;
      });
      global.fetch = fetchMock as any;

      const result = await strategy.deleteFile('/images/1733_photo.jpg');

      expect(result).toBe(true);
      expect(attemptedPublicIds).toContain('school-app/assets/images/1733_photo');
    });
  });
});
