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
 * Core helper: upload any Buffer to Cloudflare R2 and optionally register in Prisma `MediaAsset`.
 */
async function uploadBufferToR2({
  buffer,
  objectKey,
  contentType = 'application/octet-stream',
  cacheControl = 'public, max-age=31536000, immutable',
  visibility = 'PUBLIC',
  purpose = 'resource',
  uploadedById = null,
  registerAsset = true
}) {
  const client = getR2Client();
  if (!client) return null;

  const bucket = process.env.R2_BUCKET_NAME;
  const checksumSha256 = crypto.createHash('sha256').update(buffer).digest('hex');

  await client.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: objectKey,
      Body: buffer,
      ContentType: contentType,
      CacheControl: cacheControl
    })
  );

  let asset = null;
  if (registerAsset) {
    asset = await prisma.mediaAsset.upsert({
      where: { objectKey },
      update: {
        sizeBytes: buffer.length,
        mimeType: contentType,
        checksumSha256
      },
      create: {
        uploadedById,
        bucket,
        objectKey,
        visibility,
        mimeType: contentType,
        sizeBytes: buffer.length,
        checksumSha256,
        purpose
      }
    }).catch((err) => {
      console.warn('[R2Storage] MediaAsset metadata notice:', err.message);
      return null;
    });
  }

  const publicBase = process.env.R2_PUBLIC_BASE_URL.replace(/\/+$/, '');
  return {
    url: `${publicBase}/${objectKey}`,
    assetId: asset?.id || null,
    objectKey,
    mimeType: contentType,
    sizeBytes: buffer.length,
    checksumSha256
  };
}

/**
 * Upload a validated base64 data URI (WebP/JPEG/PNG/PDF) to Cloudflare R2.
 */
async function uploadBase64FileToR2(
  dataUri,
  {
    folder = 'resources',
    prefix = 'asset',
    uploadedById = null,
    visibility = 'PUBLIC',
    maxBytes = 4 * 1024 * 1024,
    allowedMimeTypes = ['image/webp', 'image/jpeg', 'image/jpg', 'image/png', 'application/pdf']
  } = {}
) {
  if (!isR2Configured()) return null;

  const match = String(dataUri || '').match(
    /^data:(image\/(?:webp|jpeg|jpg|png)|application\/pdf);base64,([A-Za-z0-9+/=]+)$/i
  );
  if (!match) {
    throw new Error('Invalid base64 file data URI (allowed: webp, jpeg, png, pdf)');
  }

  const mimeType = match[1].toLowerCase();
  if (!allowedMimeTypes.includes(mimeType)) {
    throw new Error(`Unsupported file type: ${mimeType}`);
  }

  const extMap = {
    'image/webp': 'webp',
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/png': 'png',
    'application/pdf': 'pdf'
  };
  const ext = extMap[mimeType] || 'bin';
  const buffer = Buffer.from(match[2], 'base64');

  if (buffer.length > maxBytes) {
    throw new Error(`File exceeds max allowed size of ${Math.round(maxBytes / (1024 * 1024))} MB`);
  }

  const checksumSha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  const safePrefix =
    String(prefix || 'asset')
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/(^-|-$)/g, '')
      .slice(0, 40) || 'asset';

  const uniqueSuffix =
    visibility === 'PRIVATE'
      ? crypto.randomBytes(12).toString('hex')
      : checksumSha256.slice(0, 12);
  const objectKey = `${folder}/${safePrefix}-${uniqueSuffix}.${ext}`;
  return uploadBufferToR2({
    buffer,
    objectKey,
    contentType: mimeType,
    cacheControl:
      visibility === 'PRIVATE'
        ? 'private, no-store'
        : 'public, max-age=31536000, immutable',
    visibility,
    purpose: folder,
    uploadedById
  });
}

async function uploadBase64ImageToR2(dataUri, opts = {}) {
  return uploadBase64FileToR2(dataUri, {
    folder: opts.folder || 'testimonials',
    prefix: opts.prefix || 'asset',
    uploadedById: opts.uploadedById || null,
    visibility: opts.visibility || 'PUBLIC',
    maxBytes: opts.maxBytes || 4 * 1024 * 1024,
    allowedMimeTypes: ['image/webp', 'image/jpeg', 'image/jpg', 'image/png']
  });
}

module.exports = {
  isR2Configured,
  uploadBufferToR2,
  uploadBase64FileToR2,
  uploadBase64ImageToR2
};
