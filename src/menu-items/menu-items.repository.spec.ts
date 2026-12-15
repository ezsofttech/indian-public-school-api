jest.mock('@nestjs/mongoose', () => ({
  InjectModel: () => () => {},
  Prop: () => () => {},
  Schema: () => () => {},
  SchemaFactory: { createForClass: () => ({ index: jest.fn() }) },
}));

jest.mock('./schemas/menu-item.schema', () => ({
  MenuItem: class MenuItem {},
}));

import { Types } from 'mongoose';
import { MenuItemsRepository } from './menu-items.repository';

describe('MenuItemsRepository', () => {
  let repo: MenuItemsRepository;
  let mockModel: any;
  let docs: Record<string, any>;

  beforeEach(() => {
    docs = {};

    const rootId = new Types.ObjectId('650000000000000000000001');
    const level2Id = new Types.ObjectId('650000000000000000000002');
    const otherRootId = new Types.ObjectId('650000000000000000000003');

    docs[String(rootId)] = {
      _id: rootId,
      publicId: 'MENU_ROOT',
      menuId: 'academics',
      title: 'Academics',
      slug: 'academics',
      parentId: null,
      level: 1,
      targetUrl: '/pages/academics',
      category: 'Header',
      order: 1,
      isPublished: true,
    };

    docs[String(level2Id)] = {
      _id: level2Id,
      publicId: 'MENU_L2',
      menuId: 'curriculum',
      title: 'Curriculum',
      slug: 'curriculum',
      parentId: rootId,
      level: 2,
      targetUrl: '/academics/curriculum',
      category: 'Header',
      order: 1,
      isPublished: true,
    };

    docs[String(otherRootId)] = {
      _id: otherRootId,
      publicId: 'MENU_OTHER',
      menuId: 'admissions',
      title: 'Admissions',
      slug: 'admissions',
      parentId: null,
      level: 1,
      targetUrl: '/admission',
      category: 'Header',
      order: 2,
      isPublished: true,
    };

    const matchFilter = (doc: any, filter: any): boolean => {
      if (!filter || Object.keys(filter).length === 0) return true;
      if (filter.$or) {
        return filter.$or.some((clause: any) => matchFilter(doc, clause));
      }
      return Object.entries(filter).every(([key, val]) => {
        if (key === '_id' && val && typeof val === 'object' && '$ne' in val) {
          return String(doc._id) !== String((val as any).$ne);
        }
        if (val instanceof RegExp) {
          return val.test(String(doc[key] || ''));
        }
        if (val === null) {
          return doc[key] === null || doc[key] === undefined;
        }
        return String(doc[key]) === String(val);
      });
    };

    mockModel = function (payload: any) {
      const id = payload._id || new Types.ObjectId();
      const doc = { ...payload, _id: id };
      return {
        save: jest.fn().mockImplementation(async () => {
          docs[String(id)] = doc;
          return doc;
        }),
      };
    };

    mockModel.findById = jest.fn((id: any) => ({
      lean: () => ({
        exec: async () => docs[String(id)] || null,
      }),
      exec: async () => docs[String(id)] || null,
    }));

    mockModel.findOne = jest.fn((filter: any) => ({
      lean: () => ({
        exec: async () =>
          Object.values(docs).find((d) => matchFilter(d, filter)) || null,
      }),
      exec: async () =>
        Object.values(docs).find((d) => matchFilter(d, filter)) || null,
    }));

    mockModel.find = jest.fn((filter: any = {}) => {
      const list = Object.values(docs).filter((d) => matchFilter(d, filter));
      return {
        sort: () => ({
          lean: () => ({ exec: async () => list }),
          exec: async () => list,
        }),
        lean: () => ({ exec: async () => list }),
        exec: async () => list,
      };
    });

    mockModel.findOneAndUpdate = jest.fn(
      (filter: any, update: any) => ({
        exec: async () => {
          const existing = Object.values(docs).find((d) =>
            matchFilter(d, filter),
          );
          if (!existing) return null;
          Object.assign(existing, update.$set || {});
          return existing;
        },
      }),
    );

    mockModel.updateOne = jest.fn((filter: any, update: any) => ({
      exec: async () => {
        const existing = Object.values(docs).find((d) =>
          matchFilter(d, filter),
        );
        if (existing) {
          Object.assign(existing, update.$set || {});
        }
        return { modifiedCount: existing ? 1 : 0 };
      },
    }));

    repo = new MenuItemsRepository(mockModel);
  });

  it('builds full inheritance path on create when targetUrl is empty', async () => {
    const createdRoot = await repo.create({
      title: 'Facilities',
      slug: 'facilities',
      targetUrl: '',
    });
    expect(createdRoot.targetUrl).toBe('/facilities');

    const createdLevel3 = await repo.create({
      title: 'Syllabus 2026',
      slug: 'syllabus-2026',
      parentId: 'curriculum',
      targetUrl: '',
    });
    expect(createdLevel3.level).toBe(3);
    expect(createdLevel3.targetUrl).toBe('/academics/curriculum/syllabus-2026');
  });

  it('preserves explicit custom targetUrl on create', async () => {
    const created = await repo.create({
      title: 'CBSE Portal',
      slug: 'cbse-portal',
      parentId: 'academics',
      targetUrl: 'https://www.cbse.gov.in',
    });
    expect(created.targetUrl).toBe('https://www.cbse.gov.in');
  });

  it('updates inherited targetUrl and cascades to descendants when parent changes', async () => {
    const childId = new Types.ObjectId('650000000000000000000004');
    docs[String(childId)] = {
      _id: childId,
      publicId: 'MENU_L3',
      menuId: 'syllabus',
      title: 'Syllabus',
      slug: 'syllabus',
      parentId: new Types.ObjectId('650000000000000000000002'),
      level: 3,
      targetUrl: '/academics/curriculum/syllabus',
      category: 'Header',
      order: 1,
      isPublished: true,
    };

    const updated = await repo.update('curriculum', {
      parentId: 'admissions',
    });

    expect(updated.targetUrl).toBe('/admissions/curriculum');
    expect(docs[String(childId)].targetUrl).toBe('/admissions/curriculum/syllabus');
  });

  it('populates inherited fallback targetUrl in findAll for legacy items with blank targetUrl', async () => {
    const legacyId = new Types.ObjectId('650000000000000000000005');
    docs[String(legacyId)] = {
      _id: legacyId,
      publicId: 'MENU_LEGACY',
      menuId: 'legacy-sub',
      title: 'Legacy Sub',
      slug: 'legacy-sub',
      parentId: new Types.ObjectId('650000000000000000000002'),
      level: 3,
      targetUrl: '',
      category: 'Header',
      order: 2,
      isPublished: true,
    };

    const flat = await repo.findAll({ flat: true });
    const legacy = flat.find((i: any) => i.menuId === 'legacy-sub');
    expect(legacy.targetUrl).toBe('/academics/curriculum/legacy-sub');
  });
});
