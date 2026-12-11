const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const bcrypt = require('bcrypt');
const mongoose = require('mongoose');

const mongoUri =
  process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/indian-public-school';

const rootDir = path.resolve(__dirname, '..');
const schoolsettingsPath = path.join(rootDir, 'public', 'collections', 'schoolsettings.json');
const menuitemsPath = path.join(rootDir, 'public', 'collections', 'menuitems.json');
const themesPath = path.join(rootDir, 'public', 'collections', 'themes.json');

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
  logoUrl: '/images/1796286685424_ips_text_banner.png',
  logoText: 'INDIAN PUBLIC SCHOOL',
  logoSubText: 'AFFILIATED TO CBSE, NEW DELHI',
};

const defaultThemes = [
  {
    name: 'Classic Navy & Gold',
    slug: 'classic-navy-gold',
    description: 'Timeless prestigious academic theme featuring deep navy blue and refined gold accents.',
    portal: 'web',
    isPreset: true,
    isActive: true,
    colors: {
      primary: 'oklch(0.45 0.12 247.7)',
      primaryForeground: 'oklch(0.985 0.005 250)',
      secondary: 'oklch(0.962 0.01 250)',
      secondaryForeground: 'oklch(0.27 0.075 265)',
      accent: 'oklch(0.94 0.035 88)',
      accentForeground: 'oklch(0.28 0.06 70)',
      gold: 'oklch(0.79 0.125 84)',
      goldSoft: 'oklch(0.92 0.06 88)',
      navy: 'oklch(0.27 0.075 265)',
      navyDeep: 'oklch(0.19 0.06 266)',
      background: 'oklch(0.995 0.003 250)',
      foreground: 'oklch(0.21 0.045 264)',
      card: 'oklch(1 0 0)',
      cardForeground: 'oklch(0.21 0.045 264)',
      border: 'oklch(0.915 0.012 255)',
      input: 'oklch(0.915 0.012 255)',
      ring: 'oklch(0.79 0.125 84)',
      gradientNavy: 'linear-gradient(140deg, oklch(0.22 0.06 266), oklch(0.45 0.12 247.7))',
    },
    typography: {
      fontDisplay: '"Plus Jakarta Sans", ui-sans-serif, system-ui, sans-serif',
      fontSans: '"Plus Jakarta Sans", ui-sans-serif, system-ui, sans-serif',
      baseFontSize: '16px',
    },
    layout: {
      radius: '0.9rem',
      headerStyle: 'standard',
      heroStyle: 'gradient',
      cardStyle: 'shadow',
    },
    customCss: '',
  },
];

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
        { key: { publicId: 1 }, options: { unique: true, sparse: true } },
        { key: { menuId: 1 }, options: { unique: true } },
        { key: { parentId: 1 }, options: {} },
        { key: { level: 1 }, options: {} },
        { key: { parentId: 1, level: 1, order: 1 }, options: {} },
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
        { key: { status: 1 }, options: {} },
        { key: { createdAt: -1 }, options: {} },
      ],
    },
    {
      name: 'galleries',
      indexes: [
        { key: { publicId: 1 }, options: { unique: true, sparse: true } },
        { key: { eventName: 1 }, options: {} },
        { key: { eventType: 1 }, options: {} },
        { key: { isPublished: 1 }, options: {} },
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
        { key: { applicationNo: 1 }, options: { unique: true } },
        { key: { postId: 1 }, options: {} },
      ],
    },
    {
      name: 'publicdisclosuresections',
      indexes: [
        { key: { publicId: 1 }, options: { unique: true } },
        { key: { sectionKey: 1 }, options: { unique: true } },
        { key: { order: 1 }, options: {} },
        { key: { isPublished: 1 }, options: {} },
      ],
    },
    {
      name: 'publicdisclosureconfigs',
      indexes: [],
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
        { key: { type: 1 }, options: {} },
        { key: { referenceId: 1 }, options: {} },
        { key: { isRead: 1 }, options: {} },
      ],
    },
    {
      name: 'visitors',
      indexes: [
        { key: { source: 1 }, options: { unique: true } },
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

async function assertDatabaseIsEmpty(database) {
  const existingCols = await database.listCollections().toArray();
  const nonEmpty = [];

  for (const colInfo of existingCols) {
    if (colInfo.name.startsWith('system.')) continue;
    const count = await database.collection(colInfo.name).countDocuments({});
    if (count > 0) {
      nonEmpty.push(`${colInfo.name} (${count})`);
    }
  }

  if (nonEmpty.length > 0) {
    throw new Error(
      `[db:seed] Seeding not allowed: existing records found in [${nonEmpty.join(', ')}]. Database must be empty to run seed.`,
    );
  }
}

async function main() {
  console.log('=== [db:seed] Starting Initial Database Seeding ===');
  console.log('Connecting to database:', mongoUri.replace(/\/\/.*@/, '//<credentials>@'));
  await mongoose.connect(mongoUri);

  try {
    const database = mongoose.connection.db;
    console.log('Connected to MongoDB successfully.');

    // 0. Block seeding if any record already exists in the database
    await assertDatabaseIsEmpty(database);

    // 1. Build and ensure collection structures for all schemas
    await ensureSchemaStructures(database);

    // 2. Seed Super Admin Credential
    const usersCol = database.collection('users');
    const passwordHash = await bcrypt.hash(adminPassword, 10);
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

    // 3. Seed Single School Setting (site_datasource)
    const settingsCol = database.collection('schoolsettings');
    let schoolSettings = {};
    if (fs.existsSync(schoolsettingsPath)) {
      try {
        schoolSettings = JSON.parse(fs.readFileSync(schoolsettingsPath, 'utf8'));
      } catch (err) {
        console.warn('[db:seed] Warning loading schoolsettings.json:', err.message);
      }
    }

    if (!schoolSettings.site_logo) {
      schoolSettings.site_logo = defaultLogoSetting;
    }

    await settingsCol.insertOne({
      key: 'site_datasource',
      category: 'Content',
      value: schoolSettings,
      description: 'Home - Public Indian Public School website settings',
      status: 'Active',
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    console.log('[db:seed] Core School Settings Seeded.');

    // 4. Seed Core Menu Items navigation structure
    const menuCol = database.collection('menuitems');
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

    // 5. Seed Preset Themes
    const themesCol = database.collection('themes');
    let themesToSeed = defaultThemes;
    if (fs.existsSync(themesPath)) {
      try {
        const fileThemes = JSON.parse(fs.readFileSync(themesPath, 'utf8'));
        if (Array.isArray(fileThemes) && fileThemes.length > 0) {
          themesToSeed = fileThemes;
        }
      } catch (err) {
        console.warn('[db:seed] Warning loading themes.json:', err.message);
      }
    }

    const themeDocsToInsert = themesToSeed.map((theme) => {
      const copy = { ...theme };
      const mongoId = copy._id && mongoose.Types.ObjectId.isValid(String(copy._id))
        ? new mongoose.Types.ObjectId(String(copy._id))
        : undefined;
      delete copy._id;
      if (copy.__v !== undefined) delete copy.__v;
      return {
        ...(mongoId ? { _id: mongoId } : {}),
        ...copy,
        createdAt: copy.createdAt ? new Date(copy.createdAt) : new Date(),
        updatedAt: copy.updatedAt ? new Date(copy.updatedAt) : new Date(),
      };
    });

    await themesCol.insertMany(themeDocsToInsert);
    console.log(`[db:seed] Seeded ${themeDocsToInsert.length} Preset Themes.`);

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
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((err) => {
  console.error('[db:seed] Fatal Error:', err);
  process.exit(1);
});
