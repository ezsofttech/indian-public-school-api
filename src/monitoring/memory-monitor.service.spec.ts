jest.mock('@nestjs/passport', () => ({
  AuthGuard: () => class MockAuthGuard {},
}));

import { Logger } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { MemoryMonitorService } from './memory-monitor.service';
import { MonitoringController } from './monitoring.controller';

describe('MemoryMonitorService', () => {
  let service: MemoryMonitorService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [MemoryMonitorService],
    }).compile();

    service = module.get<MemoryMonitorService>(MemoryMonitorService);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('should return memory usage in MB rounded to 2 decimal places', () => {
    jest.spyOn(process, 'memoryUsage').mockReturnValue({
      rss: 104_857_600, // 100 MB
      heapTotal: 52_428_800, // 50 MB
      heapUsed: 26_214_400, // 25 MB
      external: 5_242_880, // 5 MB
      arrayBuffers: 1_048_576, // 1 MB
    });

    expect(service.getMemoryUsage()).toEqual({
      rss: 100,
      heapTotal: 50,
      heapUsed: 25,
      external: 5,
      arrayBuffers: 1,
    });
  });

  it('should log and return memory usage', () => {
    const mockSnapshot = {
      rss: 100,
      heapTotal: 50,
      heapUsed: 25,
      external: 5,
      arrayBuffers: 1,
    };
    jest.spyOn(service, 'getMemoryUsage').mockReturnValue(mockSnapshot);
    const logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation();

    const result = service.logMemoryUsage();

    expect(result).toEqual(mockSnapshot);
    expect(logSpy).toHaveBeenCalledWith(
      `Memory Usage: ${JSON.stringify(mockSnapshot)}`,
    );
  });

  it('should include unit MB in MonitoringController.getMemoryUsage()', async () => {
    const mockSnapshot = {
      rss: 100,
      heapTotal: 50,
      heapUsed: 25,
      external: 5,
      arrayBuffers: 1,
    };
    const module: TestingModule = await Test.createTestingModule({
      controllers: [MonitoringController],
      providers: [
        {
          provide: MemoryMonitorService,
          useValue: { getMemoryUsage: jest.fn().mockReturnValue(mockSnapshot) },
        },
      ],
    }).compile();

    const controller = module.get<MonitoringController>(MonitoringController);
    expect(controller.getMemoryUsage()).toEqual({
      unit: 'MB',
      ...mockSnapshot,
    });
  });
});
