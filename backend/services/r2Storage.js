const crypto = require('crypto');
const { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand, ListObjectsV2Command } = require('@aws-sdk/client-s3');
const { prisma } = require('../config/prisma');

let r2Client = null;

function createValidationError(message, statusCode = 400) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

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
 * Sanitize folder path to prevent path traversal (../, leading slashes, invalid chars).
 */
function sanitizeFolderPath(folder) {
  const cleaned = String(folder || 'resources')
    .replace(/\\/g, '/')
    .split('/')
    .map((seg) => seg.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, ''))
    .filter((seg) => seg && seg !== '.' && seg !== '..')
    .slice(0, 4)
    .join('/');
  return cleaned || 'resources';
}

/**
 * Verify file magic bytes match the declared MIME type (PNG, JPEG, WebP, PDF).
 */
function verifyMagicBytes(buffer, mimeType) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) return false;
  switch (mimeType) {
    case 'image/png':
      return (
        buffer.length >= 8 &&
        buffer[0] === 0x89 &&
        buffer[1] === 0x50 &&
        buffer[2] === 0x4e &&
        buffer[3] === 0x47 &&
        buffer[4] === 0x0d &&
        buffer[5] === 0x0a &&
        buffer[6] === 0x1a &&
        buffer[7] === 0x0a
      );
    case 'image/jpeg':
    case 'image/jpg':
      return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    case 'image/webp':
      return (
        buffer.length >= 12 &&
        buffer.toString('ascii', 0, 4) === 'RIFF' &&
        buffer.toString('ascii', 8, 12) === 'WEBP'
      );
    case 'application/pdf':
      return buffer.toString('ascii', 0, 5) === '%PDF-';
    default:
      return false;
  }
}

function resolveBucketForVisibility(visibility = 'PUBLIC') {
  if (visibility === 'PRIVATE' && process.env.R2_PRIVATE_BUCKET_NAME) {
    return process.env.R2_PRIVATE_BUCKET_NAME;
  }
  return process.env.R2_BUCKET_NAME;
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
  registerAsset = true,
  bucketOverride = null
}) {
  const client = getR2Client();
  if (!client) return null;

  const normalizedVisibility = visibility === 'PRIVATE' ? 'PRIVATE' : 'PUBLIC';
  const bucket = bucketOverride || resolveBucketForVisibility(normalizedVisibility);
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
        bucket,
        visibility: normalizedVisibility,
        sizeBytes: buffer.length,
        mimeType: contentType,
        checksumSha256
      },
      create: {
        uploadedById,
        bucket,
        objectKey,
        visibility: normalizedVisibility,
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

  const publicBase = (process.env.R2_PUBLIC_BASE_URL || '').replace(/\/+$/, '');
  const isPrivate = normalizedVisibility === 'PRIVATE';

  return {
    url: isPrivate ? null : `${publicBase}/${objectKey}`,
    assetId: asset?.id || null,
    bucket,
    visibility: normalizedVisibility,
    objectKey,
    mimeType: contentType,
    sizeBytes: buffer.length,
    checksumSha256
  };
}

/**
 * Delete an object from Cloudflare R2 (used by DPDP erasure and DR retention pruning).
 */
async function deleteObjectFromR2(objectKey, { bucket = null, visibility = 'PUBLIC' } = {}) {
  const client = getR2Client();
  if (!client || !objectKey) return false;
  const targetBucket = bucket || resolveBucketForVisibility(visibility);
  try {
    await client.send(
      new DeleteObjectCommand({
        Bucket: targetBucket,
        Key: objectKey
      })
    );
    return true;
  } catch (err) {
    console.warn(`[R2Storage] Failed to delete ${objectKey}:`, err.message);
    return false;
  }
}

/**
 * Fetch an object from Cloudflare R2 as a Buffer (used to serve private user avatars securely).
 */
async function getObjectFromR2(objectKey, { bucket = null, visibility = 'PRIVATE' } = {}) {
  const client = getR2Client();
  if (!client || !objectKey) return null;
  const targetBucket = bucket || resolveBucketForVisibility(visibility);
  try {
    const res = await client.send(
      new GetObjectCommand({
        Bucket: targetBucket,
        Key: objectKey
      })
    );
    if (!res?.Body) return null;
    const bytes = await res.Body.transformToByteArray();
    return {
      buffer: Buffer.from(bytes),
      contentType: res.ContentType || 'application/octet-stream'
    };
  } catch (err) {
    console.warn(`[R2Storage] Failed to fetch ${objectKey}:`, err.message);
    return null;
  }
}

/**
 * List objects in R2 under a prefix (used by DR backup retention pruning).
 */
async function listObjectsInR2(prefix, { bucket = null, visibility = 'PRIVATE', maxKeys = 200 } = {}) {
  const client = getR2Client();
  if (!client) return [];
  const targetBucket = bucket || resolveBucketForVisibility(visibility);
  try {
    const res = await client.send(
      new ListObjectsV2Command({
        Bucket: targetBucket,
        Prefix: prefix,
        MaxKeys: maxKeys
      })
    );
    return Array.isArray(res.Contents) ? res.Contents : [];
  } catch (err) {
    console.warn(`[R2Storage] Failed to list ${prefix}:`, err.message);
    return [];
  }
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

  const raw = String(dataUri || '');
  // Pre-decode base64 length cap (~1.37x raw bytes + header overhead) to prevent memory DoS
  const maxBase64Chars = Math.ceil((maxBytes * 4) / 3) + 256;
  if (raw.length > maxBase64Chars) {
    throw createValidationError(`File exceeds max allowed size of ${Math.max(1, Math.round(maxBytes / (1024 * 1024)))} MB`, 400);
  }

  const match = raw.match(
    /^data:(image\/(?:webp|jpeg|jpg|png)|application\/pdf);base64,([A-Za-z0-9+/=]+)$/i
  );
  if (!match) {
    throw createValidationError('Invalid base64 file data URI (allowed: webp, jpeg, png, pdf)', 400);
  }

  const mimeType = match[1].toLowerCase();
  if (!allowedMimeTypes.includes(mimeType)) {
    throw createValidationError(`Unsupported file type: ${mimeType}`, 400);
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

  if (buffer.length === 0 || buffer.length > maxBytes) {
    throw createValidationError(`File exceeds max allowed size of ${Math.max(1, Math.round(maxBytes / (1024 * 1024)))} MB`, 400);
  }

  if (!verifyMagicBytes(buffer, mimeType)) {
    throw createValidationError('File content does not match the declared file type (magic-byte verification failed).', 400);
  }

  const safeFolder = sanitizeFolderPath(folder);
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
  const objectKey = `${safeFolder}/${safePrefix}-${uniqueSuffix}.${ext}`;
  return uploadBufferToR2({
    buffer,
    objectKey,
    contentType: mimeType,
    cacheControl:
      visibility === 'PRIVATE'
        ? 'private, no-store'
        : 'public, max-age=31536000, immutable',
    visibility,
    purpose: safeFolder,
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
  sanitizeFolderPath,
  verifyMagicBytes,
  resolveBucketForVisibility,
  uploadBufferToR2,
  getObjectFromR2,
  deleteObjectFromR2,
  listObjectsInR2,
  uploadBase64FileToR2,
  uploadBase64ImageToR2
};
