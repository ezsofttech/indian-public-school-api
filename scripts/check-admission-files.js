const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });
const mongoose = require('mongoose');
const cloudinary = require('cloudinary').v2;

const cloudName = (process.env.CLOUDINARY_CLOUD_NAME || '').trim();
const apiKey = (process.env.CLOUDINARY_API_KEY || '').trim();
const apiSecret = (process.env.CLOUDINARY_API_SECRET || '').trim();
const rawRootFolder = (process.env.CLOUDINARY_ROOT_FOLDER || '').trim().replace(/^\/+|\/+$/g, '');
const assetsPrefix = !rawRootFolder
  ? 'assets'
  : rawRootFolder.toLowerCase().endsWith('/assets')
    ? rawRootFolder
    : `${rawRootFolder}/assets`;

if (!process.env.MONGODB_URI) {
  throw new Error('MONGODB_URI is required in environment variables.');
}

if (!cloudName || !apiKey || !apiSecret) {
  throw new Error('CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET are required in environment variables.');
}

cloudinary.config({
  cloud_name: cloudName,
  api_key: apiKey,
  api_secret: apiSecret,
});

async function run() {
  console.log('--- Checking MongoDB ---');
  await mongoose.connect(process.env.MONGODB_URI);
  const db = mongoose.connection.db;
  const docs = await db.collection('galleries').find({
    $or: [
      { eventType: /admission/i },
      { eventName: /admission/i },
      { fileUrl: /admission/i },
    ],
  }).toArray();
  console.log('MongoDB Admission count:', docs.length);
  docs.forEach((d) => console.log('DB ID:', d._id, 'name:', d.eventName, 'type:', d.eventType, 'urls:', d.fileUrl));

  const prefixes = [`${assetsPrefix}/pdfs`, `${assetsPrefix}/documents`];
  console.log(`\n--- Checking Cloudinary (${cloudName}) ---`);
  for (const prefix of prefixes) {
    const rawResources = await cloudinary.api.resources({ type: 'upload', resource_type: 'raw', prefix, max_results: 50 });
    console.log(`Raw resources in ${prefix}:`, rawResources.resources.length);
    rawResources.resources.forEach((r) => console.log('  ', r.public_id, r.secure_url));

    const imgResources = await cloudinary.api.resources({ type: 'upload', resource_type: 'image', prefix, max_results: 50 });
    console.log(`Image resources in ${prefix}:`, imgResources.resources.length);
    imgResources.resources.forEach((r) => console.log('  ', r.public_id, r.secure_url));
  }

  await mongoose.disconnect();
}

run();
