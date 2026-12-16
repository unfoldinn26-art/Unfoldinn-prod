const crypto = require('crypto');
const { S3Client, PutObjectCommand } = require('@aws-sdk/client-s3');
const { prisma } = require('../config/prisma');

let r2Client = null;

function isR2Configured() {
  return Boolean(
    (process.env.R2_ENDPOINT || process.env.R2_ACCOUNT_ID) &&
    process.env.R2_ACCESS_KEY_ID &&
    process.env.R2_SECRET_ACCESS_KEY &&
    process.env.R2_BUCKET_NAME &&
    process.env.R2_PUBLIC_BASE_URL
  );
}

function getR2Client() {
  if (!isR2Configured()) return null;
  if (r2Client) return r2Client;

  const endpoint = process.env.R2_ENDPOINT
    ? process.env.R2_ENDPOINT.replace(/\/+$/, '')
    : `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`;

  r2Client = new S3Client({
    region: 'auto',
    endpoint,
    credentials: {
      accessKeyId: process.env.R2_ACCESS_KEY_ID,
      secretAccessKey: process.env.R2_SECRET_ACCESS_KEY
    }
  });

  return r2Client;
}

/**
 * Upload a validated `data:image/...;base64,...` payload to Cloudflare R2
 * and register it in Prisma `MediaAsset`.
 */
async function uploadBase64ImageToR2(dataUri, { folder = 'testimonials', prefix = 'asset', uploadedById = null } = {}) {
  const client = getR2Client();
  if (!client) return null;

  const match = String(dataUri || '').match(/^data:(image\/(webp|jpeg|jpg|png));base64,([A-Za-z0-9+/=]+)$/i);
  if (!match) {
    throw new Error('Invalid base64 image data URI');
  }

  const mimeType = match[1].toLowerCase();
  const ext = match[2].toLowerCase() === 'jpeg' ? 'jpg' : match[2].toLowerCase();
  const buffer = Buffer.from(match[3], 'base64');
  const checksumSha256 = crypto.createHash('sha256').update(buffer).digest('hex');

  const safePrefix = String(prefix || 'asset')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/(^-|-$)/g, '')
    .slice(0, 40) || 'asset';

  const bucket = process.env.R2_BUCKET_NAME;
  const objectKey = `${folder}/${safePrefix}-${checksumSha256.slice(0, 12)}.${ext}`;

  await client.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: objectKey,
      Body: buffer,
      ContentType: mimeType,
      CacheControl: 'public, max-age=31536000, immutable'
    })
  );

  // Record in MediaAsset table (idempotent upsert on objectKey)
  await prisma.mediaAsset.upsert({
    where: { objectKey },
    update: {
      sizeBytes: buffer.length,
      mimeType,
      checksumSha256
    },
    create: {
      uploadedById,
      bucket,
      objectKey,
      visibility: 'PUBLIC',
      mimeType,
      sizeBytes: buffer.length,
      checksumSha256,
      purpose: folder
    }
  }).catch((err) => console.warn('[R2Storage] MediaAsset metadata notice:', err.message));

  const publicBase = process.env.R2_PUBLIC_BASE_URL.replace(/\/+$/, '');
  return {
    url: `${publicBase}/${objectKey}`,
    objectKey,
    mimeType,
    sizeBytes: buffer.length,
    checksumSha256
  };
}

module.exports = {
  isR2Configured,
  uploadBase64ImageToR2
};
