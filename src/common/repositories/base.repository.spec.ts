import { Document, Model } from 'mongoose';
import { BaseRepository } from './base.repository';

interface TestDoc extends Document {
  title: string;
  slug?: string;
  targetUrl?: string;
  textContent?: string;
  createdAt?: Date;
}

class TestRepository extends BaseRepository<TestDoc> {
  constructor(model: Model<TestDoc>) {
    super(model);
  }
}

describe('BaseRepository.findAll search relevance', () => {
  const createMockModel = (docs: Record<string, any>[]) => {
    const chain = {
      sort: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      lean: jest.fn().mockReturnThis(),
      exec: jest.fn().mockResolvedValue(docs),
    };

    const model = {
      find: jest.fn().mockReturnValue(chain),
      countDocuments: jest.fn().mockReturnValue({
        exec: jest.fn().mockResolvedValue(docs.length),
      }),
    };

    return { model: model as unknown as Model<TestDoc>, chain };
  };

  it('ranks title prefix/exact matches above substring and body textContent matches despite createdAt desc order', async () => {
    // Simulates MongoDB returning docs sorted by createdAt desc:
    // Staff Directory (newest), Learning Based Activity (middle), Director Message (oldest)
    const docsSortedByCreatedAtDesc = [
      {
        _id: '1',
        title: 'Staff Directory',
        slug: 'staff-directory',
        targetUrl: '/download/mandatory/staff-directory',
        textContent: '<p>Full staff directory</p>',
        createdAt: new Date('2026-09-16T13:56:00Z'),
      },
      {
        _id: '2',
        title: 'Learning Based Activity',
        slug: 'learning-based-activity',
        targetUrl: '/admissions/learning-based-activity',
        textContent: '<p>Approved by the Director for students.</p>',
        createdAt: new Date('2026-09-15T13:20:00Z'),
      },
      {
        _id: '3',
        title: 'Director Message',
        slug: 'director-message',
        targetUrl: '/about/director-message',
        textContent: '<p>Welcome message</p>',
        createdAt: new Date('2026-09-15T10:57:00Z'),
      },
    ];

    const { model, chain } = createMockModel(docsSortedByCreatedAtDesc);
    const repo = new TestRepository(model);

    const result = await repo.findAll(
      { page: 1, limit: 8, search: 'director', sortBy: 'createdAt', sortOrder: 'desc' },
      ['title', 'slug', 'targetUrl', 'textContent'],
    );

    expect(result.total).toBe(3);
    expect(result.items.map((item) => item.title)).toEqual([
      'Director Message',
      'Staff Directory',
      'Learning Based Activity',
    ]);
    expect(chain.skip).not.toHaveBeenCalled();
    expect(chain.limit).not.toHaveBeenCalled();
  });

  it('orders exact match > starts with word > prefix > whole word > substring, and preserves sort tie-breakers', async () => {
    const docs = [
      { _id: '1', title: 'Staff Directory', createdAt: new Date('2026-09-20') },
      { _id: '2', title: 'Message from Director', createdAt: new Date('2026-09-19') },
      { _id: '3', title: 'Directory Info', createdAt: new Date('2026-09-18') },
      { _id: '4', title: 'Director Message', createdAt: new Date('2026-09-17') },
      { _id: '5', title: 'Director Desk', createdAt: new Date('2026-09-16') },
      { _id: '6', title: 'Director', createdAt: new Date('2026-09-15') },
    ];

    const { model } = createMockModel(docs);
    const repo = new TestRepository(model);

    const result = await repo.findAll(
      { page: 1, limit: 10, search: 'director', sortBy: 'createdAt', sortOrder: 'desc' },
      ['title'],
    );

    expect(result.items.map((item) => item.title)).toEqual([
      'Director',
      'Director Message',
      'Director Desk',
      'Directory Info',
      'Message from Director',
      'Staff Directory',
    ]);
  });

  it('paginates ranked search results properly', async () => {
    const docs = [
      { _id: '1', title: 'Staff Directory' },
      { _id: '2', title: 'Director Message' },
      { _id: '3', title: 'Director' },
    ];

    const { model } = createMockModel(docs);
    const repo = new TestRepository(model);

    const page2 = await repo.findAll(
      { page: 2, limit: 2, search: 'director' },
      ['title'],
    );

    expect(page2.total).toBe(3);
    expect(page2.totalPages).toBe(2);
    expect(page2.hasPrevPage).toBe(true);
    expect(page2.hasNextPage).toBe(false);
    expect(page2.items.map((item) => item.title)).toEqual(['Staff Directory']);
  });

  it('escapes regex special characters in search query without throwing', async () => {
    const docs = [{ _id: '1', title: 'C++ (2026) Syllabus' }];
    const { model } = createMockModel(docs);
    const repo = new TestRepository(model);

    const result = await repo.findAll(
      { page: 1, limit: 10, search: 'C++ (2026)' },
      ['title'],
    );

    expect(result.items).toHaveLength(1);
    expect(result.items[0].title).toBe('C++ (2026) Syllabus');
  });

  it('uses normal MongoDB skip/limit path when search is empty or whitespace', async () => {
    const docs = [{ _id: '1', title: 'Home' }];
    const { model, chain } = createMockModel(docs);
    const repo = new TestRepository(model);

    await repo.findAll({ page: 2, limit: 5, search: '   ' }, ['title']);

    expect(chain.sort).toHaveBeenCalledWith({ createdAt: -1, _id: -1 });
    expect(chain.skip).toHaveBeenCalledWith(5);
    expect(chain.limit).toHaveBeenCalledWith(5);
  });
});
