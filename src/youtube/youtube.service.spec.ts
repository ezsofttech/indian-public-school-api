jest.mock('@nestjs/config', () => ({
  ConfigService: class {},
}));

jest.mock('@nestjs/cache-manager', () => ({
  CACHE_MANAGER: 'CACHE_MANAGER',
}));

import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { YouTubeService } from './youtube.service';

describe('YouTubeService', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('uses the HTML fallback when the YouTube Data API returns 403', async () => {
    const configValues: Record<string, string> = {
      'youtube.channelHandle': '@test-school',
      'youtube.channelId': 'UCtest-channel',
      'youtube.apiKey': 'test-api-key',
    };
    const configService = {
      get: jest.fn((key: string) => configValues[key]),
    };
    const channelData = {
      header: {
        pageHeaderRenderer: {
          content: {
            pageHeaderViewModel: {
              metadata: {
                contentMetadataViewModel: {
                  metadataRows: [
                    {},
                    {
                      metadataParts: [
                        { text: { content: '1.2K subscribers' } },
                        { text: { content: '45 videos' } },
                      ],
                    },
                  ],
                },
              },
              title: {
                dynamicTextViewModel: { text: { content: 'Test School' } },
              },
            },
          },
        },
      },
    };
    const fetchMock = jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: {
              errors: [{ reason: 'accessNotConfigured' }],
              message: 'YouTube Data API v3 is disabled',
            },
          }),
          { status: 403 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          `var ytInitialData = ${JSON.stringify(channelData)};</script>`,
          { status: 200 },
        ),
      );
    const warnSpy = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const service = new YouTubeService(configService as ConfigService);

    const result = await service.getChannelInfo();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.title).toBe('Test School');
    expect(result.subscriberCount).toBe('1.2K');
    expect(result.videoCount).toBe('45');
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('accessNotConfigured'),
    );
  });
});
