import { Test, TestingModule } from '@nestjs/testing';

jest.mock('@nestjs/passport', () => ({
  AuthGuard: () => class MockAuthGuard {},
}));

jest.mock('@nestjs/mongoose', () => {
  const { Inject } = jest.requireActual('@nestjs/common');
  return {
    InjectModel: (name: string) => Inject(`${name}Model`),
    getModelToken: (name: string) => `${name}Model`,
    Prop: () => () => {},
    Schema: () => () => {},
    SchemaFactory: {
      createForClass: () => ({}),
    },
  };
});

import { getModelToken } from '@nestjs/mongoose';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { Visitor } from './common/schemas/visitor.schema';

describe('AppController', () => {
  let appController: AppController;
  let mockVisitorModel: {
    findOneAndUpdate: jest.Mock;
    find: jest.Mock;
  };

  beforeEach(async () => {
    mockVisitorModel = {
      findOneAndUpdate: jest.fn(),
      find: jest.fn(),
    };

    const app: TestingModule = await Test.createTestingModule({
      controllers: [AppController],
      providers: [
        AppService,
        {
          provide: getModelToken(Visitor.name),
          useValue: mockVisitorModel,
        },
      ],
    }).compile();

    appController = app.get<AppController>(AppController);
  });

  describe('getHealth', () => {
    it('should return health check without incrementing when source is omitted', async () => {
      const result = await appController.getHealth();
      expect(result).toEqual({
        status: 'ok',
        message: 'Health 100% running!',
        source: null,
        visitCount: null,
      });
      expect(mockVisitorModel.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('should increment visitCount for allowed source', async () => {
      mockVisitorModel.findOneAndUpdate.mockReturnValue({
        lean: jest.fn().mockReturnValue({
          exec: jest.fn().mockResolvedValue({
            source: 'https://indian-public-school.devs.surf',
            visitCount: 5,
          }),
        }),
      });

      const result = await appController.getHealth(
        'https://indian-public-school.devs.surf/',
      );

      expect(mockVisitorModel.findOneAndUpdate).toHaveBeenCalledWith(
        { source: 'https://indian-public-school.devs.surf' },
        { $inc: { visitCount: 1 } },
        { upsert: true, returnDocument: 'after' },
      );
      expect(result).toEqual({
        status: 'ok',
        message: 'Health 100% running!',
        source: 'https://indian-public-school.devs.surf',
        visitCount: 5,
      });
    });

    it('should ignore disallowed source and not increment', async () => {
      const result = await appController.getHealth('http://localhost:3000');

      expect(mockVisitorModel.findOneAndUpdate).not.toHaveBeenCalled();
      expect(result).toEqual({
        status: 'ok',
        message: 'Health 100% running!',
        source: null,
        visitCount: null,
      });
    });

    it('should not increment when referer or source includes /admin', async () => {
      const result = await appController.getHealth(
        'https://indian-public-school.devs.surf',
        'https://indian-public-school.devs.surf/admin/dashboard',
      );

      expect(mockVisitorModel.findOneAndUpdate).not.toHaveBeenCalled();
      expect(result).toEqual({
        status: 'ok',
        message: 'Health 100% running!',
        source: null,
        visitCount: null,
      });
    });
  });

  describe('getVisitors', () => {
    it('should return all allowed sources with totalVisits when source is omitted', async () => {
      const updatedDate = new Date('2026-12-07T08:00:00.000Z');
      mockVisitorModel.find.mockReturnValue({
        lean: jest.fn().mockReturnValue({
          exec: jest.fn().mockResolvedValue([
            {
              source: 'https://indian-public-school.devs.surf',
              visitCount: 12,
              updatedAt: updatedDate,
            },
          ]),
        }),
      });

      const result = await appController.getVisitors();

      expect(result).toEqual({
        totalVisits: 12,
        sources: [
          {
            source: 'https://ips-web.ezsoftapp.in',
            visitCount: 0,
            updatedAt: null,
          },
          {
            source: 'https://indian-public-school.devs.surf',
            visitCount: 12,
            updatedAt: '2026-12-07T08:00:00.000Z',
          },
        ],
      });
    });

    it('should return only the requested allowed source when source query is provided', async () => {
      const updatedDate = new Date('2026-12-07T08:00:00.000Z');
      mockVisitorModel.find.mockReturnValue({
        lean: jest.fn().mockReturnValue({
          exec: jest.fn().mockResolvedValue([
            {
              source: 'https://indian-public-school.devs.surf',
              visitCount: 12,
              updatedAt: updatedDate,
            },
          ]),
        }),
      });

      const result = await appController.getVisitors(
        'https://indian-public-school.devs.surf',
      );

      expect(mockVisitorModel.find).toHaveBeenCalledWith({
        source: { $in: ['https://indian-public-school.devs.surf'] },
      });
      expect(result).toEqual({
        totalVisits: 12,
        sources: [
          {
            source: 'https://indian-public-school.devs.surf',
            visitCount: 12,
            updatedAt: '2026-12-07T08:00:00.000Z',
          },
        ],
      });
    });
  });
});
