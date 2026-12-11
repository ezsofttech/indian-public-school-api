const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const fs = require('fs');
const mongoose = require('mongoose');
const { v2: cloudinary } = require('cloudinary');

const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
const apiKey = process.env.CLOUDINARY_API_KEY;
const apiSecret = process.env.CLOUDINARY_API_SECRET;
const mongoUri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/indian-public-school';

const args = process.argv.slice(2);
if (args.includes('--help') || args.includes('-h')) {
  console.log(`
Usage: npm run assets:migrate [options]

Options:
  -d, --dry-run        Preview discovered files, Cloudinary destinations, and gallery DB records without writing
  -s, --source <dir>   Custom local assets directory to scan (default: public/assets + ../indian-public-school-app/public/assets)
  --no-db              Upload assets to Cloudinary without creating MongoDB gallery records
  -h, --help           Display this help guide
`);
  process.exit(0);
}

const isDryRun = args.includes('--dry-run') || args.includes('-d');
const skipDb = args.includes('--no-db');
const sourceArgIndex = args.findIndex((arg) => arg === '--source' || arg === '-s');
const customSourceDir =
  sourceArgIndex !== -1 && args[sourceArgIndex + 1]
    ? path.resolve(process.cwd(), args[sourceArgIndex + 1])
    : null;

if (!cloudName || !apiKey || !apiSecret) {
  console.error('[assets:migrate] Error: Missing Cloudinary credentials in .env');
  process.exit(1);
}

cloudinary.config({
  cloud_name: cloudName,
  api_key: apiKey,
  api_secret: apiSecret,
});

const root = path.resolve(__dirname, '..');
const apiAssetsDir = path.join(root, 'public', 'assets');
const webAssetsDir = path.resolve(root, '../indian-public-school-app/public/assets');

const rawRootFolder = (process.env.CLOUDINARY_ROOT_FOLDER || '')
  .trim()
  .replace(/^\/+|\/+$/g, '');
const assetsRootFolder = !rawRootFolder
  ? 'assets'
  : rawRootFolder.toLowerCase().endsWith('/assets')
    ? rawRootFolder
    : `${rawRootFolder}/assets`;

const IMAGE_EXTENSIONS = new Set([
  '.jpg', '.jpeg', '.png', '.webp', '.gif', '.svg', '.bmp', '.ico', '.avif', '.tiff', '.tif', '.heic', '.heif', '.pdf',
]);
const VIDEO_OR_AUDIO_EXTENSIONS = new Set([
  '.mp4', '.webm', '.mov', '.avi', '.mkv', '.m4v', '.wmv', '.flv', '.3gp', '.ogv',
  '.mp3', '.wav', '.ogg', '.m4a', '.aac', '.flac', '.wma', '.opus',
]);
const DOCUMENT_EXTENSIONS = new Set([
  '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.txt', '.csv', '.rtf', '.odt', '.ods', '.odp',
]);

const KNOWN_GALLERY_EVENT_TYPES = new Map(
  [
    'Events',
    'Campus',
    'Sports',
    'Activities',
    'Hostel',
    'Arts',
    'Celebration',
    'Academic',
    'Achievements',
    'Competitions',
    'Empowerment',
    'Partners',
    'Awareness',
    'General',
    'Student',
    'Staff',
    'News',
    'PressRelease',
    'Settings',
    'PDFs',
    'Videos',
    'Audios',
    'Documents',
    'Others',
  ].map((t) => [t.toLowerCase(), t]),
);

const EXTENSION_DIRS = new Set(['images', 'pdfs', 'videos', 'audios', 'documents', 'others']);
const IGNORED_FILENAMES = new Set(['.ds_store', 'thumbs.db']);

function collectFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  return entries.flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? collectFiles(full) : [full];
  });
}

function discoverAssets() {
  const sourceDirs = customSourceDir ? [customSourceDir] : [apiAssetsDir, webAssetsDir];
  const existingDirs = sourceDirs.filter((dir) => fs.existsSync(dir));
  const byRelativeKey = new Map();

  for (const baseDir of existingDirs) {
    const files = collectFiles(baseDir).filter(
      (filePath) => !IGNORED_FILENAMES.has(path.basename(filePath).toLowerCase()),
    );

    for (const filePath of files) {
      const relativePath = path.relative(baseDir, filePath).replace(/\\/g, '/').replace(/^\/+/, '');
      const dedupKey = relativePath.toLowerCase();
      if (!byRelativeKey.has(dedupKey)) {
        byRelativeKey.set(dedupKey, { filePath, relativePath, sourceDir: baseDir });
      }
    }
  }

  return {
    scannedDirs: existingDirs,
    assets: Array.from(byRelativeKey.values()).sort((a, b) => a.relativePath.localeCompare(b.relativePath)),
  };
}

function getResourceType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  // PDFs are uploaded as image resources so Cloudinary can deliver them inline
  // and generate page previews consistently with files uploaded through the API.
  if (IMAGE_EXTENSIONS.has(ext)) return 'image';
  if (VIDEO_OR_AUDIO_EXTENSIONS.has(ext)) return 'video';
  return 'raw';
}

function formatEventNameFromFile(relativePath) {
  const baseName = path.basename(relativePath, path.extname(relativePath)).trim();
  if (!baseName) return 'Migrated Asset';

  const spaced = baseName
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return spaced
    .split(' ')
    .map((word) => {
      if (!word) return '';
      if (/^(cbse|noc|ips|pdf|tc|gsc|id|doc|cpu)$/i.test(word)) return word.toUpperCase();
      if (/^\d+$/.test(word)) return word;
      return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    })
    .join(' ');
}

function formatFolderEventType(folderName) {
  const known = KNOWN_GALLERY_EVENT_TYPES.get(folderName.toLowerCase());
  if (known) return known;

  const spaced = folderName
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!spaced) return 'General';

  return spaced
    .split(' ')
    .map((word) => {
      if (!word) return '';
      if (/^(cbse|noc|ips|pdf|pdfs|tc|gsc|id|doc|docs)$/i.test(word)) return word.toUpperCase();
      return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    })
    .join(' ');
}

function inferEventTypeFromPath(relativePath) {
  const ext = path.extname(relativePath).toLowerCase();
  const dirPart = path.dirname(relativePath).replace(/\\/g, '/');
  const segments = dirPart === '.' ? [] : dirPart.split('/').filter(Boolean);

  if (segments.length > 0) {
    // Follow the exact subfolder that directly contains the asset (e.g. Home, Icons, Logos)
    const leafSegment = segments[segments.length - 1];
    if (!EXTENSION_DIRS.has(leafSegment.toLowerCase())) {
      return formatFolderEventType(leafSegment);
    }

    const parentNonExt = [...segments].reverse().find((s) => !EXTENSION_DIRS.has(s.toLowerCase()));
    if (parentNonExt) {
      return formatFolderEventType(parentNonExt);
    }

    const matchedExtDir = KNOWN_GALLERY_EVENT_TYPES.get(leafSegment.toLowerCase());
    if (matchedExtDir) return matchedExtDir;
  }

  if (ext === '.pdf') return 'PDFs';
  if (['.mp4', '.webm', '.mov', '.avi', '.mkv', '.m4v', '.wmv', '.flv', '.3gp', '.ogv'].includes(ext)) {
    return 'Videos';
  }
  if (['.mp3', '.wav', '.ogg', '.m4a', '.aac', '.flac', '.wma', '.opus'].includes(ext)) {
    return 'Audios';
  }
  if (DOCUMENT_EXTENSIONS.has(ext)) return 'Documents';
  if (IMAGE_EXTENSIONS.has(ext)) return 'General';
  return 'Others';
}

function generateGalleryPublicId() {
  const timestamp = Date.now().toString(36).toUpperCase();
  const random = Math.random().toString(36).slice(2, 7).toUpperCase();
  return `GAL-${timestamp}-${random}`;
}

function normalizeRelativeAssetKey(urlOrPath) {
  if (typeof urlOrPath !== 'string' || !urlOrPath.trim()) return '';
  let clean = urlOrPath.trim();
  try {
    clean = decodeURIComponent(clean);
  } catch {}
  clean = clean.split('?')[0].split('#')[0];

  if (clean.includes('res.cloudinary.com')) {
    clean = clean.replace(/^https?:\/\/[^/]+/i, '');
    clean = clean
      .replace(/^\/(?:(?:image|video|raw)\/upload\/)+/i, '/')
      .replace(/^\/(?:[a-z]{1,4}_[a-zA-Z0-9_.-]+(?:,[a-z]{1,4}_[a-zA-Z0-9_.-]+)*\/)+/i, '/')
      .replace(/^\/v\d+\//i, '/');
  }

  const escapedRoot = rawRootFolder.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const escapedAssetsRoot = assetsRootFolder.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  clean = clean
    .replace(new RegExp(`^\\/?${escapedAssetsRoot}\\/`, 'i'), '/')
    .replace(new RegExp(`^\\/?${escapedRoot}\\/`, 'i'), '/')
    .replace(/^\/?[a-zA-Z0-9_-]+\/assets\//i, '/')
    .replace(/^\/?assets\//i, '/');

  return clean.replace(/^\/+/, '').toLowerCase();
}

function uploadToCloudinary(filePath, relativePath) {
  const resourceType = getResourceType(filePath);
  const dirName = path.dirname(relativePath).replace(/\\/g, '/');
  const targetFolder = dirName === '.' ? assetsRootFolder : `${assetsRootFolder}/${dirName}`;
  const isRaw = resourceType === 'raw';
  const publicId = isRaw
    ? path.basename(relativePath)
    : path.basename(relativePath, path.extname(relativePath));

  const options = {
    folder: targetFolder,
    public_id: publicId,
    resource_type: resourceType,
    overwrite: true,
    invalidate: true,
  };

  const stat = fs.statSync(filePath);

  return new Promise((resolve, reject) => {
    const onComplete = (err, result) => {
      if (err) return reject(err);
      if (!result?.secure_url) return reject(new Error(`No secure_url returned for ${relativePath}`));
      resolve(result.secure_url);
    };

    if (stat.size > 10 * 1024 * 1024) {
      cloudinary.uploader.upload_large(
        filePath,
        {
          ...options,
          chunk_size: 6 * 1024 * 1024,
        },
        onComplete,
      );
    } else {
      const stream = cloudinary.uploader.upload_stream(options, onComplete);
      fs.createReadStream(filePath).pipe(stream);
    }
  });
}

async function runQueue(tasks, concurrency = 5) {
  let index = 0;
  const results = [];

  async function worker() {
    while (index < tasks.length) {
      const taskIndex = index++;
      results[taskIndex] = await tasks[taskIndex]();
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, tasks.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

async function syncGalleryRecords(migratedAssets, dryRun) {
  if (migratedAssets.length === 0) {
    return { created: 0, existing: 0, skipped: 0 };
  }

  console.log(`\n[assets:migrate] Connecting to MongoDB: ${mongoUri.replace(/\/\/.*@/, '//<credentials>@')}`);
  await mongoose.connect(mongoUri);

  try {
    const db = mongoose.connection.db;
    const galleriesCol = db.collection('galleries');

    const existingDocs = await galleriesCol
      .find({}, { projection: { _id: 1, publicId: 1, eventName: 1, eventType: 1, fileUrl: 1, isPublished: 1 } })
      .toArray();

    const existingByKey = new Map();
    for (const doc of existingDocs) {
      const urls = Array.isArray(doc.fileUrl) ? doc.fileUrl : typeof doc.fileUrl === 'string' ? [doc.fileUrl] : [];
      for (const u of urls) {
        const key = normalizeRelativeAssetKey(u);
        if (key && !existingByKey.has(key)) {
          existingByKey.set(key, doc);
        }
      }
    }

    let created = 0;
    let existing = 0;
    const now = new Date();
    const docsToInsert = [];

    for (const item of migratedAssets) {
      const relativeUrl = `/${item.relativePath}`;
      const lookupKey = normalizeRelativeAssetKey(relativeUrl);
      const matchedDoc = existingByKey.get(lookupKey);

      if (matchedDoc) {
        existing++;
        continue;
      }

      const record = {
        publicId: generateGalleryPublicId(),
        eventName: formatEventNameFromFile(item.relativePath),
        eventType: inferEventTypeFromPath(item.relativePath),
        fileUrl: [relativeUrl],
        isPublished: true,
        createdAt: now,
        updatedAt: now,
      };

      docsToInsert.push(record);
      existingByKey.set(lookupKey, record);
    }

    if (dryRun) {
      if (docsToInsert.length > 0) {
        console.log(`[DRY RUN] Would create ${docsToInsert.length} new gallery record(s) in MongoDB:`);
        docsToInsert.slice(0, 15).forEach((doc) => {
          console.log(`  + [${doc.eventType}] ${doc.eventName} -> ${doc.fileUrl[0]}`);
        });
        if (docsToInsert.length > 15) {
          console.log(`  ... and ${docsToInsert.length - 15} more.`);
        }
      }
      return { created: docsToInsert.length, existing, skipped: 0 };
    }

    if (docsToInsert.length > 0) {
      const insertResult = await galleriesCol.insertMany(docsToInsert);
      created = insertResult.insertedCount;
      console.log(`[assets:migrate] Created ${created} new gallery record(s) in MongoDB "galleries".`);
    } else {
      console.log('[assets:migrate] All migrated assets already have matching gallery records in MongoDB.');
    }

    return { created, existing, skipped: 0 };
  } finally {
    await mongoose.disconnect();
    console.log('[assets:migrate] MongoDB connection closed.');
  }
}

async function main() {
  console.log('=== [assets:migrate] Starting Unified Cloudinary Asset Migration ===');
  console.log(`Cloud Name         : ${cloudName}`);
  console.log(`Root Folder (.env) : ${rawRootFolder}`);
  console.log(`Cloudinary Prefix  : ${assetsRootFolder}`);
  console.log(`Mode               : ${isDryRun ? 'DRY RUN (Preview Only)' : 'LIVE EXECUTION'}`);
  console.log(`Sync Gallery DB    : ${skipDb ? 'NO (--no-db)' : 'YES'}`);

  const { scannedDirs, assets } = discoverAssets();
  if (scannedDirs.length === 0) {
    console.error('[assets:migrate] No local assets directory found.');
    process.exit(1);
  }

  console.log('Scanned directories:');
  scannedDirs.forEach((dir) => console.log(`  - ${dir}`));
  console.log(`Discovered ${assets.length} unique local asset(s) to migrate.\n`);

  if (assets.length === 0) {
    console.log('[assets:migrate] Nothing to migrate.');
    return;
  }

  const uploadedAssets = [];
  let uploadedCount = 0;
  let failedCount = 0;

  if (isDryRun) {
    for (const asset of assets) {
      const dirName = path.dirname(asset.relativePath).replace(/\\/g, '/');
      const targetFolder = dirName === '.' ? assetsRootFolder : `${assetsRootFolder}/${dirName}`;
      console.log(`  [DRY RUN] ${asset.relativePath} -> ${targetFolder}/${path.basename(asset.relativePath)}`);
      uploadedAssets.push(asset);
    }
    uploadedCount = assets.length;
  } else {
    const tasks = assets.map((asset) => async () => {
      try {
        const cloudUrl = await uploadToCloudinary(asset.filePath, asset.relativePath);
        uploadedAssets.push({ ...asset, cloudUrl });
        uploadedCount++;
        if (uploadedCount % 10 === 0 || uploadedCount === assets.length) {
          console.log(`Progress: Uploaded ${uploadedCount}/${assets.length} assets...`);
        }
      } catch (err) {
        failedCount++;
        console.warn(`[assets:migrate] Warning: Failed to upload ${asset.relativePath}: ${err.message}`);
      }
    });

    await runQueue(tasks, 5);
  }

  let dbSummary = { created: 0, existing: 0, skipped: 0 };
  if (!skipDb) {
    dbSummary = await syncGalleryRecords(uploadedAssets, isDryRun);
  }

  console.log('\n[assets:migrate] Migration Summary:');
  console.table({
    totalLocalAssets: assets.length,
    uploaded: isDryRun ? `0 (dry-run: ${uploadedCount})` : uploadedCount,
    failed: failedCount,
    cloudinaryPrefix: assetsRootFolder,
    galleryCreated: isDryRun ? `0 (dry-run: ${dbSummary.created})` : dbSummary.created,
    galleryAlreadyExisted: dbSummary.existing,
  });
}

main().catch((err) => {
  console.error('[assets:migrate] Fatal Error:', err);
  process.exit(1);
});
