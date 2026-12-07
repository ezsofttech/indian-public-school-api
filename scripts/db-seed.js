require('dotenv/config');

const fs = require('fs');
const path = require('path');
const bcrypt = require('bcrypt');
const mongoose = require('mongoose');

const mongoUri =
  process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/indian-public-school';

const rootDir = process.cwd();
const datasourcePath = path.join(rootDir, 'public', 'cloud-datasource.json');
const schoolsettingsPath = path.join(rootDir, 'public', 'collections', 'schoolsettings.json');
const menuitemsPath = path.join(rootDir, 'public', 'collections', 'menuitems.json');

const adminEmail = (process.env.DEFAULT_ADMIN_EMAIL || 'admin.ips@gmail.com').toLowerCase().trim();
const adminPassword = process.env.DEFAULT_ADMIN_PASSWORD || 'Admin@Ips';

const defaultMenuItems = [
  { menuId: 'home', title: 'Home', slug: 'home', targetUrl: '/', icon: 'Home', order: 1, level: 1 },
  { menuId: 'about-us', title: 'About Us', slug: 'about-us', targetUrl: '/about', icon: 'Building', order: 2, level: 1 },
  { menuId: 'academics', title: 'Academics', slug: 'academics', targetUrl: '/academic/courses-offered', icon: 'BookOpen', order: 3, level: 1 },
  { menuId: 'admissions', title: 'Admissions', slug: 'admissions', targetUrl: '/admissions/policy', icon: 'FileText', order: 4, level: 1 },
  { menuId: 'infrastructure', title: 'Infrastructure', slug: 'infrastructure', targetUrl: '/infrastructure', icon: 'Trees', order: 5, level: 1 },
  { menuId: 'press-release', title: 'Media & News', slug: 'press-release', targetUrl: '/press-release', icon: 'Newspaper', order: 6, level: 1 },
  { menuId: 'careers', title: 'Careers', slug: 'careers', targetUrl: '/careers', icon: 'Briefcase', order: 7, level: 1 },
  { menuId: 'contact-us', title: 'Contact Us', slug: 'contact-us', targetUrl: '/contact-us', icon: 'Phone', order: 8, level: 1 },
];

const defaultLogoSetting = {
  logoUrl: 'https://res.cloudinary.com/dnw7mgysa/image/upload/ips-education/assets/Settings/Logos/IPSLogo.png',
  secondaryLogoUrl: 'https://res.cloudinary.com/dnw7mgysa/image/upload/ips-education/assets/Settings/Logos/AakashFoundationLogo.png',
  showSecondaryLogo: true,
  logoText: 'INDIAN PUBLIC SCHOOL',
  logoSubText: 'AFFILIATED TO CBSE, NEW DELHI',
};

function generatePublicId(prefix) {
  const timestamp = Date.now().toString(36).toUpperCase();
  const random = Math.random().toString(36).slice(2, 7).toUpperCase();
  return `${prefix}-${timestamp}-${random}`;
}

/**
 * Ensures collection structures and indexes exist for all application schemas.
 */
async function ensureSchemaStructures(database) {
  const existingColsCursor = await database.listCollections();
  const existingNames = new Set((await existingColsCursor.toArray()).map((c) => c.name));

  const schemaDefinitions = [
    {
      name: 'users',
      indexes: [
        { key: { email: 1 }, options: { unique: true } },
        { key: { publicId: 1 }, options: { unique: true } },
      ],
    },
    {
      name: 'schoolsettings',
      indexes: [
        { key: { key: 1 }, options: { unique: true } },
      ],
    },
    {
      name: 'menuitems',
      indexes: [
        { key: { menuId: 1 }, options: { unique: true } },
        { key: { parentId: 1 }, options: {} },
        { key: { order: 1 }, options: {} },
      ],
    },
    {
      name: 'pages',
      indexes: [
        { key: { publicId: 1 }, options: { unique: true } },
        { key: { slug: 1 }, options: {} },
      ],
    },
    {
      name: 'news',
      indexes: [
        { key: { publicId: 1 }, options: { unique: true } },
        { key: { createdAt: -1 }, options: {} },
      ],
    },
    {
      name: 'galleries',
      indexes: [
        { key: { publicId: 1 }, options: { unique: true, sparse: true } },
        { key: { directory: 1 }, options: {} },
        { key: { eventType: 1 }, options: {} },
      ],
    },
    {
      name: 'reviews',
      indexes: [
        { key: { publicId: 1 }, options: { unique: true } },
        { key: { isApproved: 1 }, options: {} },
      ],
    },
    {
      name: 'students',
      indexes: [
        { key: { publicId: 1 }, options: { unique: true } },
        { key: { studentId: 1 }, options: { unique: true } },
      ],
    },
    {
      name: 'staffs',
      indexes: [
        { key: { publicId: 1 }, options: { unique: true } },
        { key: { employeeId: 1 }, options: { unique: true } },
        { key: { email: 1 }, options: { unique: true } },
      ],
    },
    {
      name: 'inquiries',
      indexes: [
        { key: { publicId: 1 }, options: { unique: true } },
        { key: { status: 1 }, options: {} },
      ],
    },
    {
      name: 'careerposts',
      indexes: [
        { key: { createdAt: -1 }, options: {} },
      ],
    },
    {
      name: 'careerapplications',
      indexes: [
        { key: { postId: 1 }, options: {} },
      ],
    },
    {
      name: 'publicdisclosuresections',
      indexes: [
        { key: { publicId: 1 }, options: { unique: true } },
        { key: { sectionKey: 1 }, options: { unique: true } },
      ],
    },
    {
      name: 'publicdisclosureconfigs',
      indexes: [
        { key: { key: 1 }, options: { unique: true } },
      ],
    },
    {
      name: 'themes',
      indexes: [
        { key: { slug: 1 }, options: { unique: true } },
      ],
    },
    {
      name: 'notifications',
      indexes: [
        { key: { publicId: 1 }, options: { unique: true } },
        { key: { read: 1 }, options: {} },
      ],
    },
  ];

  for (const schema of schemaDefinitions) {
    if (!existingNames.has(schema.name)) {
      try {
        await database.createCollection(schema.name);
        console.log(`[db:seed] Created collection: ${schema.name}`);
      } catch {
        // collection might already exist
      }
    }
    const col = database.collection(schema.name);
    for (const idx of schema.indexes) {
      try {
        await col.createIndex(idx.key, idx.options);
      } catch {
        // Index already exists
      }
    }
  }

  console.log(`[db:seed] Verified schema structures and indexes for ${schemaDefinitions.length} collections.`);
}

async function main() {
  console.log('=== [db:seed] Starting Initial Database Seeding ===');
  console.log('Connecting to database:', mongoUri.replace(/\/\/.*@/, '//<credentials>@'));
  await mongoose.connect(mongoUri);
  const database = mongoose.connection.db;
  console.log('Connected to MongoDB successfully.');

  // 1. Build and ensure collection structures for all schemas
  await ensureSchemaStructures(database);

  // 2. Seed / Sync Super Admin Credential (dynamic bcrypt hash, basic clean fields)
  const usersCol = database.collection('users');
  const passwordHash = await bcrypt.hash(adminPassword, 10);
  const existingUser = await usersCol.findOne({ email: adminEmail });

  if (!existingUser) {
    await usersCol.insertOne({
      publicId: generatePublicId('USR'),
      email: adminEmail,
      name: 'Super Admin',
      passwordHash,
      role: 'Super Admin',
      allowedModules: ['*'],
      status: 'ACTIVE',
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    console.log(`[db:seed] Super Admin Created: ${adminEmail}`);
  } else {
    await usersCol.updateOne(
      { _id: existingUser._id },
      {
        $set: {
          passwordHash,
          role: 'Super Admin',
          allowedModules: ['*'],
          status: 'ACTIVE',
          updatedAt: new Date(),
        },
      },
    );
    console.log(`[db:seed] Super Admin Synced: ${adminEmail}`);
  }

  // 3. Seed Single School Setting (site_datasource) strictly
  const settingsCol = database.collection('schoolsettings');
  const targetPath = fs.existsSync(schoolsettingsPath) ? schoolsettingsPath : datasourcePath;
  let datasource = {};
  if (fs.existsSync(targetPath)) {
    try {
      datasource = JSON.parse(fs.readFileSync(targetPath, 'utf8'));
    } catch (err) {
      console.warn('[db:seed] Warning loading datasource:', err.message);
    }
  }

  if (!datasource.site_logo) {
    datasource.site_logo = defaultLogoSetting;
  }

  await settingsCol.updateOne(
    { key: 'site_datasource' },
    {
      $set: {
        key: 'site_datasource',
        category: 'Content',
        value: datasource,
        description: 'Home - Public Indian Public School website datasource',
        status: 'Active',
        updatedAt: new Date(),
      },
      $setOnInsert: { createdAt: new Date() },
    },
    { upsert: true },
  );

  // Enforce strictly 1 record in schoolsettings collection
  await settingsCol.deleteMany({ key: { $ne: 'site_datasource' } });
  console.log('[db:seed] Core Site Datasource Seeded (Single Record Enforced).');

  // 4. Seed Core Menu Items navigation structure (if collection is empty or initialized)
  const menuCol = database.collection('menuitems');
  const existingMenuCount = await menuCol.countDocuments({});

  if (existingMenuCount === 0) {
    let itemsToSeed = defaultMenuItems;
    if (fs.existsSync(menuitemsPath)) {
      try {
        const fileItems = JSON.parse(fs.readFileSync(menuitemsPath, 'utf8'));
        if (Array.isArray(fileItems) && fileItems.length > 0) {
          itemsToSeed = fileItems;
        }
      } catch {}
    }

    const menuDocsToInsert = itemsToSeed.map((item) => {
      const copy = { ...item };
      const mongoId = item._id && mongoose.Types.ObjectId.isValid(String(item._id))
        ? new mongoose.Types.ObjectId(String(item._id))
        : undefined;
      delete copy._id;
      if (copy.__v !== undefined) delete copy.__v;
      if (copy.parentId && mongoose.Types.ObjectId.isValid(String(copy.parentId))) {
        copy.parentId = new mongoose.Types.ObjectId(String(copy.parentId));
      } else {
        copy.parentId = null;
      }
      return {
        ...(mongoId ? { _id: mongoId } : {}),
        ...copy,
        publicId: copy.publicId || generatePublicId('MENU'),
        category: copy.category || 'Header',
        isPublished: copy.isPublished !== false,
        createdAt: copy.createdAt ? new Date(copy.createdAt) : new Date(),
        updatedAt: copy.updatedAt ? new Date(copy.updatedAt) : new Date(),
      };
    });

    await menuCol.insertMany(menuDocsToInsert);
    console.log(`[db:seed] Initialized ${menuDocsToInsert.length} Core Menu Navigation Items.`);
  } else {
    console.log(`[db:seed] Menu Items Preserved (${existingMenuCount} existing items).`);
  }

  // All other collections (students, staff, inquiries, news, reviews, gallery, pages, careers, etc.)
  // are guaranteed to have their schema and indexes built, with ZERO fake/dummy data.

  console.log('\n========================================');
  console.log('   IPS Database Initial Seeding Done!   ');
  console.log('========================================');
  console.log('Admin Console Login Credentials:');
  console.log(`  Email:    ${adminEmail}`);
  console.log(`  Password: ${adminPassword}`);
  console.log('  URL:      http://localhost:3000/admin/login');
  console.log('========================================\n');

  await mongoose.disconnect();
}

main().catch((err) => {
  console.error('[db:seed] Fatal Error:', err);
  process.exit(1);
});
