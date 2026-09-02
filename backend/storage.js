const { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
const path = require('path');

const BUCKET = process.env.NEON_BUCKET || 'aman-pharma';
const KEY_PREFIX = 'uploads/';

let client = null;
let enabled = false;

function isConfigured() {
  return !!(process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY && process.env.AWS_ENDPOINT_URL_S3 && process.env.AWS_REGION);
}

function getClient() {
  if (client) return client;
  client = new S3Client({
    region: process.env.AWS_REGION,
    endpoint: process.env.AWS_ENDPOINT_URL_S3,
    credentials: {
      accessKeyId: process.env.AWS_ACCESS_KEY_ID,
      secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
    },
    forcePathStyle: true,
    requestChecksumCalculation: 'WHEN_REQUIRED',
  });
  return client;
}

function enableIfConfigured() {
  enabled = isConfigured();
  if (enabled) getClient();
  return enabled;
}

function contentTypeFor(filename) {
  const ext = path.extname(filename || '').toLowerCase();
  const map = {
    '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png',
    '.gif': 'image/gif', '.webp': 'image/webp',
    '.mp4': 'video/mp4', '.webm': 'video/webm', '.ogg': 'video/ogg', '.mov': 'video/quicktime',
  };
  return map[ext] || 'application/octet-stream';
}

const isStorageKey = (ref) => typeof ref === 'string' && ref.startsWith('s3://');

async function uploadFromDisk(fileRecord) {
  if (!enabled) return '/uploads/' + fileRecord.filename;
  const key = KEY_PREFIX + fileRecord.filename;
  const fs = require('fs');
  if (!fs.existsSync(fileRecord.path)) {
    console.error('Storage upload skipped, file missing on disk:', fileRecord.path);
    return '/uploads/' + fileRecord.filename;
  }
  try {
    const body = fs.createReadStream(fileRecord.path);
    await new Promise((resolve, reject) => {
      body.on('error', reject);
      client.send(new PutObjectCommand({
        Bucket: BUCKET,
        Key: key,
        Body: body,
        ContentType: contentTypeFor(fileRecord.originalname || fileRecord.filename),
      })).then(resolve, reject);
    });
    return 's3://' + key;
  } catch (err) {
    console.error('Storage upload failed, falling back to disk:', err.message);
    return '/uploads/' + fileRecord.filename;
  }
}

async function resolveUrl(ref) {
  if (!ref) return '';
  if (isStorageKey(ref)) {
    const key = ref.slice('s3://'.length);
    if (!enabled) return '';
    try {
      return await getSignedUrl(getClient(), new GetObjectCommand({ Bucket: BUCKET, Key: key }), { expiresIn: 7 * 24 * 3600 });
    } catch (err) {
      console.error('Presign failed:', err.message);
      return '';
    }
  }
  if (/^https?:/i.test(ref)) return ref;
  if (ref.startsWith('uploaded:')) return '/uploads/' + ref.slice('uploaded:'.length);
  if (ref.startsWith('/uploads/')) return ref;
  return '/uploads/' + ref;
}

async function parseMediaToUrls(media) {
  if (!media) return [];
  const parts = String(media).split(',').filter(Boolean);
  const out = [];
  for (const p of parts) {
    const url = await resolveUrl(p.trim());
    if (url) out.push(url);
  }
  return out;
}

module.exports = {
  enableIfConfigured,
  uploadFromDisk,
  resolveUrl,
  parseMediaToUrls,
  isStorageKey,
};
