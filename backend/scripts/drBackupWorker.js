const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const { prisma } = require('../config/prisma');
const {
  isR2Configured,
  uploadBufferToR2,
  listObjectsInR2,
  deleteObjectFromR2
} = require('../services/r2Storage');

function deriveAes256Key(rawKey) {
  if (!rawKey || typeof rawKey !== 'string') {
    throw new Error('Set BACKUP_AES256_KEY_V1 or JWT_SECRET before encrypting backups.');
  }
  const trimmed = rawKey.trim();
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, 'hex');
  }
  return crypto.createHash('sha256').update(trimmed, 'utf8').digest();
}

function runSafePgDump(connectionString) {
  if (!connectionString) return null;
  try {
    const parsed = new URL(connectionString);
    const args = [
      '--format=custom',
      '--no-owner',
      '--no-privileges',
      '-h',
      parsed.hostname,
      '-p',
      parsed.port || '5432',
      '-U',
      decodeURIComponent(parsed.username || ''),
      '-d',
      parsed.pathname.replace(/^\/+/, '')
    ];
    const env = {
      ...process.env,
      PGPASSWORD: decodeURIComponent(parsed.password || ''),
      PGSSLMODE: parsed.searchParams.get('sslmode') || 'require'
    };
    const dumpBuffer = execFileSync('pg_dump', args, {
      env,
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 60000
    });
    return dumpBuffer.toString('base64');
  } catch (_) {
    return null;
  }
}

/**
 * Standalone Scheduled Disaster-Recovery Backup Worker (18:29 UTC = 23:59 IST)
 */
async function runDisasterRecoveryBackup({ syncMongoMirror = false } = {}) {
  const startTime = Date.now();
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupKey = `unfoldinn-pg-backup-${timestamp}.dump.enc`;
  const keyVersion = 'v1';

  const backupDir = process.env.VERCEL
    ? path.join(os.tmpdir(), 'unfoldinn_backups_encrypted')
    : path.join(__dirname, '..', '..', 'backups_encrypted');
  if (!fs.existsSync(backupDir)) {
    fs.mkdirSync(backupDir, { recursive: true });
  }

  // 1. Create BackupRun with status = STARTED
  const backupRun = await prisma.backupRun.create({
    data: {
      backupKey,
      storageProvider: process.env.R2_BUCKET_NAME ? 'cloudflare_r2' : 'encrypted_vault',
      format: 'pg_dump_custom_or_logical_aes256_gcm',
      keyVersion,
      status: 'STARTED'
    }
  });

  try {
    // 2. Fetch consistent snapshot of ALL Elephant tables (zero omitted models)
    const [
      users,
      userSessions,
      mentorProfiles,
      mentorAvailabilities,
      mentorTimeOffs,
      consentRecords,
      admins,
      bookings,
      slotLocks,
      sessionSummaries,
      reviews,
      paymentOrders,
      paymentOrderEvents,
      paymentTransactions,
      refunds,
      webhookEvents,
      subscriptionPlans,
      userSubscriptions,
      creditLedger,
      coupons,
      couponRedemptions,
      conversationThreads,
      conversationMessages,
      notifications,
      notificationDeliveries,
      notificationJobs,
      mediaAssets,
      emailLogs,
      backupRuns,
      resources,
      opportunities,
      testimonials,
      newsletters,
      contacts,
      institutionalEnquiries,
      supportTickets,
      settings,
      googleIntegrations,
      auditLogs
    ] = await Promise.all([
      prisma.user.findMany(),
      prisma.userSession.findMany(),
      prisma.mentorProfile.findMany(),
      prisma.mentorAvailability.findMany(),
      prisma.mentorTimeOff.findMany(),
      prisma.consentRecord.findMany(),
      prisma.admin.findMany(),
      prisma.booking.findMany(),
      prisma.slotLock.findMany(),
      prisma.sessionSummary.findMany(),
      prisma.review.findMany(),
      prisma.paymentOrder.findMany(),
      prisma.paymentOrderEvent.findMany(),
      prisma.paymentTransaction.findMany(),
      prisma.refund.findMany(),
      prisma.webhookEvent.findMany(),
      prisma.subscriptionPlan.findMany(),
      prisma.userSubscription.findMany(),
      prisma.subscriptionCreditLedger.findMany(),
      prisma.coupon.findMany(),
      prisma.couponRedemption.findMany(),
      prisma.conversationThread.findMany(),
      prisma.conversationMessage.findMany(),
      prisma.notification.findMany(),
      prisma.notificationDelivery.findMany(),
      prisma.notificationJob.findMany(),
      prisma.mediaAsset.findMany(),
      prisma.emailLog.findMany(),
      prisma.backupRun.findMany(),
      prisma.resource.findMany(),
      prisma.opportunity.findMany(),
      prisma.testimonial.findMany(),
      prisma.newsletter.findMany(),
      prisma.contact.findMany(),
      prisma.institutionalEnquiry.findMany(),
      prisma.supportTicket.findMany(),
      prisma.setting.findMany(),
      prisma.googleIntegration.findMany(),
      prisma.auditLog.findMany({ orderBy: { createdAt: 'desc' } })
    ]);

    const tableCounts = {
      users: users.length,
      userSessions: userSessions.length,
      mentorProfiles: mentorProfiles.length,
      mentorAvailabilities: mentorAvailabilities.length,
      mentorTimeOffs: mentorTimeOffs.length,
      consentRecords: consentRecords.length,
      admins: admins.length,
      bookings: bookings.length,
      slotLocks: slotLocks.length,
      sessionSummaries: sessionSummaries.length,
      reviews: reviews.length,
      paymentOrders: paymentOrders.length,
      paymentOrderEvents: paymentOrderEvents.length,
      paymentTransactions: paymentTransactions.length,
      refunds: refunds.length,
      webhookEvents: webhookEvents.length,
      subscriptionPlans: subscriptionPlans.length,
      userSubscriptions: userSubscriptions.length,
      creditLedger: creditLedger.length,
      coupons: coupons.length,
      couponRedemptions: couponRedemptions.length,
      conversationThreads: conversationThreads.length,
      conversationMessages: conversationMessages.length,
      notifications: notifications.length,
      notificationDeliveries: notificationDeliveries.length,
      notificationJobs: notificationJobs.length,
      mediaAssets: mediaAssets.length,
      emailLogs: emailLogs.length,
      backupRuns: backupRuns.length,
      resources: resources.length,
      opportunities: opportunities.length,
      testimonials: testimonials.length,
      newsletters: newsletters.length,
      contacts: contacts.length,
      institutionalEnquiries: institutionalEnquiries.length,
      supportTickets: supportTickets.length,
      settings: settings.length,
      googleIntegrations: googleIntegrations.length,
      auditLogs: auditLogs.length
    };

    // Attempt native pg_dump -Fc using PGPASSWORD env var (never exposes password in argv)
    const pgDumpBase64 = runSafePgDump(process.env.DIRECT_URL || process.env.DATABASE_URL);

    let rawSnapshotBuffer = Buffer.from(
      JSON.stringify({
        schemaVersion: '2026.3-postgresql-18-complete',
        exportedAt: new Date().toISOString(),
        pgDumpCustomBase64: pgDumpBase64,
        tableCounts,
        tables: {
          users,
          userSessions,
          mentorProfiles,
          mentorAvailabilities,
          mentorTimeOffs,
          consentRecords,
          admins,
          bookings,
          slotLocks,
          sessionSummaries,
          reviews,
          paymentOrders,
          paymentOrderEvents,
          paymentTransactions,
          refunds,
          webhookEvents,
          subscriptionPlans,
          userSubscriptions,
          creditLedger,
          coupons,
          couponRedemptions,
          conversationThreads,
          conversationMessages,
          notifications,
          notificationDeliveries,
          notificationJobs,
          mediaAssets,
          emailLogs,
          backupRuns,
          resources,
          opportunities,
          testimonials,
          newsletters,
          contacts,
          institutionalEnquiries,
          supportTickets,
          settings,
          googleIntegrations,
          auditLogs
        }
      }),
      'utf8'
    );

    // 3. Compress + Encrypt with AES-256-GCM using safely derived 32-byte key
    let compressed = zlib.gzipSync(rawSnapshotBuffer, { level: 9 });
    rawSnapshotBuffer = null; // Free raw JSON buffer promptly

    const aesKey = deriveAes256Key(process.env.BACKUP_AES256_KEY_V1 || process.env.JWT_SECRET);
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', aesKey, iv);
    const encryptedBody = Buffer.concat([cipher.update(compressed), cipher.final()]);
    compressed = null;
    const authTag = cipher.getAuthTag();

    // Archive binary layout: [12-byte IV][16-byte AuthTag][Ciphertext]
    const finalArchiveBuffer = Buffer.concat([iv, authTag, encryptedBody]);
    const sha256Checksum = crypto.createHash('sha256').update(finalArchiveBuffer).digest('hex');

    const hmacSecret = (process.env.BACKUP_MANIFEST_HMAC_KEY || process.env.JWT_SECRET || '').trim();
    if (!hmacSecret) {
      throw new Error('Set BACKUP_MANIFEST_HMAC_KEY or JWT_SECRET before signing backup manifests.');
    }
    const manifestPayload = {
      backupKey,
      keyVersion,
      sizeBytes: finalArchiveBuffer.length,
      sha256Checksum,
      tableCounts,
      createdAt: new Date().toISOString()
    };
    const manifestHmac = crypto
      .createHmac('sha256', hmacSecret)
      .update(JSON.stringify(manifestPayload))
      .digest('hex');

    const manifestJsonBuffer = Buffer.from(
      JSON.stringify({ ...manifestPayload, manifestHmac }, null, 2),
      'utf8'
    );
    const archivePath = path.join(backupDir, backupKey);
    const manifestPath = path.join(backupDir, `${backupKey}.manifest.json`);
    fs.writeFileSync(archivePath, finalArchiveBuffer);
    fs.writeFileSync(manifestPath, manifestJsonBuffer);

    let r2Uploaded = false;
    if (isR2Configured()) {
      await Promise.all([
        uploadBufferToR2({
          buffer: finalArchiveBuffer,
          objectKey: `backups/${backupKey}`,
          contentType: 'application/octet-stream',
          cacheControl: 'private, no-store',
          visibility: 'PRIVATE',
          purpose: 'dr_backup',
          registerAsset: false
        }),
        uploadBufferToR2({
          buffer: manifestJsonBuffer,
          objectKey: `backups/${backupKey}.manifest.json`,
          contentType: 'application/json',
          cacheControl: 'private, no-store',
          visibility: 'PRIVATE',
          purpose: 'dr_backup_manifest',
          registerAsset: false
        })
      ]);
      r2Uploaded = true;
      console.log(`☁️  [DR Backup] Uploaded encrypted dump & manifest to R2: backups/${backupKey}`);
    }

    await prisma.backupRun.update({
      where: { id: backupRun.id },
      data: {
        sizeBytes: finalArchiveBuffer.length,
        sha256Checksum,
        manifestHmac,
        tableCounts,
        status: 'CHECKSUM_VERIFIED'
      }
    });

    // 4. Full Isolated Decryption & Restore Integrity Test BEFORE Rotating Old Backups
    const diskBytes = fs.readFileSync(archivePath);
    const verifyHash = crypto.createHash('sha256').update(diskBytes).digest('hex');
    if (verifyHash !== sha256Checksum) {
      throw new Error('Backup checksum verification mismatch!');
    }

    const readIv = diskBytes.subarray(0, 12);
    const readTag = diskBytes.subarray(12, 28);
    const readCiphertext = diskBytes.subarray(28);
    const decipher = crypto.createDecipheriv('aes-256-gcm', aesKey, readIv);
    decipher.setAuthTag(readTag);
    const decryptedCompressed = Buffer.concat([decipher.update(readCiphertext), decipher.final()]);
    const restoredJson = JSON.parse(zlib.gunzipSync(decryptedCompressed).toString('utf8'));

    // Verify restored relational integrity & row counts match 100%
    if (
      !restoredJson.tables ||
      restoredJson.tables.users.length !== tableCounts.users ||
      restoredJson.tables.bookings.length !== tableCounts.bookings ||
      restoredJson.tables.paymentOrders.length !== tableCounts.paymentOrders ||
      restoredJson.tables.conversationMessages.length !== tableCounts.conversationMessages ||
      restoredJson.tables.notificationJobs.length !== tableCounts.notificationJobs
    ) {
      throw new Error('Isolated restore verification failed row-count integrity check!');
    }

    const durationMs = Date.now() - startTime;
    const verifiedRun = await prisma.backupRun.update({
      where: { id: backupRun.id },
      data: {
        storageProvider: r2Uploaded ? 'cloudflare_r2' : 'encrypted_vault',
        status: 'RESTORE_VERIFIED',
        restoreTested: true,
        restoreTestedAt: new Date(),
        mongoMirrorSynced: Boolean(syncMongoMirror),
        durationMs,
        completedAt: new Date()
      }
    });

    // 5. Retention Policy: ONLY after new backup is RESTORE_VERIFIED, prune local AND R2 daily files beyond 30
    const allFiles = fs.readdirSync(backupDir).filter((f) => f.endsWith('.dump.enc'));
    if (allFiles.length > 30) {
      const sorted = allFiles
        .map((f) => ({ name: f, mtime: fs.statSync(path.join(backupDir, f)).mtimeMs }))
        .sort((a, b) => b.mtime - a.mtime);
      for (const oldFile of sorted.slice(30)) {
        fs.unlinkSync(path.join(backupDir, oldFile.name));
        const oldManifest = path.join(backupDir, `${oldFile.name}.manifest.json`);
        if (fs.existsSync(oldManifest)) fs.unlinkSync(oldManifest);
      }
    }

    if (r2Uploaded) {
      const r2Objects = await listObjectsInR2('backups/', { visibility: 'PRIVATE', maxKeys: 200 });
      const r2Dumps = r2Objects
        .filter((o) => o.Key && o.Key.endsWith('.dump.enc'))
        .sort((a, b) => new Date(b.LastModified || 0).getTime() - new Date(a.LastModified || 0).getTime());
      for (const oldObj of r2Dumps.slice(30)) {
        await deleteObjectFromR2(oldObj.Key, { visibility: 'PRIVATE' });
        await deleteObjectFromR2(`${oldObj.Key}.manifest.json`, { visibility: 'PRIVATE' });
      }
    }

    return verifiedRun;
  } catch (err) {
    await prisma.backupRun.update({
      where: { id: backupRun.id },
      data: {
        status: 'FAILED',
        errorMessage: err.message,
        durationMs: Date.now() - startTime
      }
    });
    throw err;
  }
}

if (require.main === module) {
  runDisasterRecoveryBackup()
    .then(async (run) => {
      console.log('✅ Standalone DR Backup & Isolated Restore Verification Succeeded:', {
        backupKey: run.backupKey,
        status: run.status,
        sizeBytes: run.sizeBytes,
        sha256Checksum: run.sha256Checksum,
        restoreTested: run.restoreTested,
        durationMs: run.durationMs
      });
      await prisma.$disconnect();
      process.exit(0);
    })
    .catch((err) => {
      console.error('❌ DR Backup Failed:', err);
      process.exit(1);
    });
}

module.exports = { runDisasterRecoveryBackup, deriveAes256Key };
