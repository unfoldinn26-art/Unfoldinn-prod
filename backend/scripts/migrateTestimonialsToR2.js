/**
 * One-time migration utility: moves existing base64 `data:image/...` testimonial photos
 * out of Neon PostgreSQL and into Cloudflare R2 CDN storage.
 *
 * Usage:
 *   cd backend && npm run migrate:r2
 */
require('dotenv').config();
const { prisma } = require('../config/prisma');
const { isR2Configured, uploadBase64ImageToR2 } = require('../services/r2Storage');

async function run() {
  if (!isR2Configured()) {
    console.error('❌ Cloudflare R2 is not configured. Please set R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME, and R2_PUBLIC_BASE_URL in backend/.env');
    process.exit(1);
  }

  const testimonials = await prisma.testimonial.findMany({
    where: { photoUrl: { startsWith: 'data:image/' } }
  });

  console.log(`Found ${testimonials.length} testimonial(s) with inline base64 images.`);
  let migrated = 0;

  for (const t of testimonials) {
    try {
      const uploaded = await uploadBase64ImageToR2(t.photoUrl, {
        folder: 'testimonials',
        prefix: t.name || t.id
      });
      if (uploaded?.url) {
        await prisma.testimonial.update({
          where: { id: t.id },
          data: { photoUrl: uploaded.url }
        });
        migrated += 1;
        console.log(`✅ Migrated "${t.name}" -> ${uploaded.url} (${Math.round(uploaded.sizeBytes / 1024)} KB)`);
      }
    } catch (err) {
      console.error(`❌ Failed to migrate "${t.name}" (${t.id}):`, err.message);
    }
  }

  console.log(`\nDone! Migrated ${migrated}/${testimonials.length} testimonial images to Cloudflare R2.`);
  await prisma.$disconnect();
}

run().catch(async (err) => {
  console.error(err);
  await prisma.$disconnect();
  process.exit(1);
});
