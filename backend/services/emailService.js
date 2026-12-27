const crypto = require('crypto');
const { Resend } = require('resend');
const nodemailer = require('nodemailer');
const jwt = require('jsonwebtoken');
const { prisma } = require('../config/prisma');

// Configuration getters so runtime environment changes or test overrides are respected
function getEmailConfig() {
  const apiKey = (process.env.RESEND_API_KEY || '').trim();
  const from = (
    process.env.EMAIL_FROM || 'Unfoldinn <notifications@unfoldinn.com>'
  ).trim();
  const fallbackFrom = (
    process.env.EMAIL_FALLBACK_FROM || 'Unfoldinn <onboarding@resend.dev>'
  ).trim();
  const replyTo = (
    process.env.EMAIL_REPLY_TO || 'unfoldinn26@gmail.com'
  ).trim();
  const adminEmail = (
    process.env.ADMIN_NOTIFICATION_EMAIL || 'unfoldinn26@gmail.com'
  )
    .trim()
    .toLowerCase();
  const frontendUrl = (
    process.env.FRONTEND_URL || 'https://www.unfoldinn.com'
  )
    .trim()
    .replace(/\/+$/, '');

  return {
    apiKey,
    from,
    fallbackFrom,
    replyTo,
    adminEmail,
    frontendUrl
  };
}

let cachedResendKey = null;
let cachedResendInstance = null;

function getResendClient(apiKey) {
  if (!apiKey) return null;
  if (cachedResendInstance && cachedResendKey === apiKey) {
    return cachedResendInstance;
  }
  cachedResendKey = apiKey;
  cachedResendInstance = new Resend(apiKey);
  return cachedResendInstance;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const RESERVED_DUMMY_DOMAINS = new Set(['example.com', 'example.org', 'example.net', 'invalid', 'test']);

function isValidEmailAddress(email) {
  if (!email || typeof email !== 'string') return false;
  const trimmed = email.trim().toLowerCase();
  if (trimmed.length > 254) return false;
  if (!EMAIL_REGEX.test(trimmed)) return false;
  const domain = trimmed.split('@')[1];
  if (!domain || RESERVED_DUMMY_DOMAINS.has(domain)) return false;
  return true;
}

function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isTransientResendError(err) {
  if (!err) return false;
  const statusCode = Number(err.statusCode || err.status || 0);
  if (statusCode === 429 || statusCode >= 500) return true;
  const name = String(err.name || '').toLowerCase();
  return (
    name.includes('rate_limit') ||
    name.includes('internal_server_error') ||
    name.includes('application_error') ||
    name.includes('fetch')
  );
}

function isUnverifiedDomainError(err) {
  if (!err) return false;
  const statusCode = Number(err.statusCode || err.status || 0);
  const msg = String(err.message || '').toLowerCase();
  return (
    statusCode === 403 &&
    (msg.includes('domain is not verified') ||
      msg.includes('can only send testing emails') ||
      msg.includes('verify a domain'))
  );
}

function canUseResendSandboxFallback(recipientEmail, adminEmail) {
  const normalized = String(recipientEmail || '').trim().toLowerCase();
  if (!normalized) return false;
  return (
    normalized === adminEmail ||
    normalized === 'unfoldinn26@gmail.com' ||
    normalized.endsWith('@resend.dev')
  );
}

async function trySmtpFallback({ to, replyTo, subject, html, text }) {
  const user = (process.env.SMTP_USER || '').trim();
  const pass = (process.env.SMTP_PASS || '').trim();
  if (!user || !pass) return null;

  const host = process.env.SMTP_HOST || 'smtp.gmail.com';
  const port = Number(process.env.SMTP_PORT || 587);
  const secure = String(process.env.SMTP_SECURE || 'false') === 'true';

  const transporter = nodemailer.createTransport({
    host,
    port,
    secure,
    requireTLS: !secure,
    connectionTimeout: 5000,
    greetingTimeout: 5000,
    socketTimeout: 8000,
    auth: { user, pass }
  });

  try {
    const info = await transporter.sendMail({
      from: process.env.SMTP_FROM || `"Unfoldinn" <${user}>`,
      to,
      replyTo,
      subject,
      text,
      html
    });

    return info && info.messageId ? info.messageId : 'smtp-sent';
  } finally {
    transporter.close();
  }
}

async function recordEmailLog(entry) {
  try {
    const data = {
      idempotencyKey: entry.idempotencyKey,
      workflow: entry.workflow || 'unknown',
      recipient: entry.recipient || '',
      from: entry.from || null,
      replyTo: entry.replyTo || null,
      subject: entry.subject || '',
      provider: entry.provider || 'resend',
      providerMessageId: entry.providerMessageId || null,
      status: entry.status || 'failed',
      fallbackSenderUsed: Boolean(entry.fallbackSenderUsed),
      attempts: Number(entry.attempts || 1),
      errorMessage: entry.errorMessage || null,
      metadata: entry.metadata || {}
    };
    await prisma.emailLog.upsert({
      where: { idempotencyKey: data.idempotencyKey },
      update: data,
      create: data
    });
  } catch (dbErr) {
    console.error('[EmailService] Failed to persist EmailLog:', dbErr.message);
  }
}

/**
 * Core transactional email dispatcher via Resend SDK.
 * Follows https://resend.com/docs/send-with-nodejs:
 *   const { data, error } = await resend.emails.send(payload, { idempotencyKey });
 * Never throws uncaught exceptions so calling routes (bookings, payments, enquiries)
 * are never broken by email provider errors.
 */
async function sendTransactionalEmail({
  workflow,
  to,
  subject,
  html,
  text,
  replyTo,
  idempotencyKey,
  metadata = {},
  allowDuplicate = false
}) {
  const config = getEmailConfig();
  const recipient = String(to || '').trim().toLowerCase();
  const safeSubject = String(subject || '(no subject)').replace(/[\r\n]+/g, ' ').trim();
  subject = safeSubject;
  const effectiveReplyTo = (replyTo || config.replyTo).trim();
  const effectiveKey =
    idempotencyKey ||
    `${workflow || 'generic'}:${recipient}:${crypto.randomUUID()}`;

  // 1. Validate recipient format
  if (!isValidEmailAddress(recipient)) {
    const logData = {
      idempotencyKey: effectiveKey,
      workflow: workflow || 'unknown',
      recipient: recipient || 'invalid',
      from: config.from,
      replyTo: effectiveReplyTo,
      subject: safeSubject,
      provider: 'resend',
      providerMessageId: null,
      status: 'skipped_invalid_recipient',
      fallbackSenderUsed: false,
      attempts: 0,
      errorMessage: 'Invalid recipient email address format',
      metadata
    };
    await recordEmailLog(logData);
    return {
      sent: false,
      status: 'skipped_invalid_recipient',
      idempotencyKey: effectiveKey,
      error: 'Invalid recipient email address format'
    };
  }

  // 2. Atomically claim idempotency key so concurrent requests/webhooks never double-send
  if (!allowDuplicate && idempotencyKey) {
    try {
      await prisma.emailLog.create({
        data: {
          idempotencyKey: effectiveKey,
          workflow: workflow || 'unknown',
          recipient,
          from: config.from,
          replyTo: effectiveReplyTo,
          subject: safeSubject,
          provider: 'pending',
          status: 'sending',
          attempts: 1,
          metadata: metadata || {}
        }
      });
    } catch (claimErr) {
      if (claimErr.code === 'P2002') {
        const existing = await prisma.emailLog.findUnique({ where: { idempotencyKey: effectiveKey } }).catch(() => null);
        const staleSendingCutoff = new Date(Date.now() - 2 * 60 * 1000);
        if (
          existing &&
          (existing.status === 'sent' ||
            (existing.status === 'sending' && new Date(existing.updatedAt) > staleSendingCutoff))
        ) {
          return {
            sent: true,
            deduplicated: true,
            status: existing.status,
            id: existing.providerMessageId,
            idempotencyKey: effectiveKey
          };
        }
        // Reclaim failed or stale sending row atomically
        if (existing) {
          const reclaimed = await prisma.emailLog
            .updateMany({
              where: {
                idempotencyKey: effectiveKey,
                status: { not: 'sent' }
              },
              data: {
                status: 'sending',
                attempts: { increment: 1 }
              }
            })
            .catch(() => ({ count: 0 }));
          if (reclaimed.count === 0) {
            return {
              sent: true,
              deduplicated: true,
              status: 'sent',
              id: existing.providerMessageId,
              idempotencyKey: effectiveKey
            };
          }
        }
      } else {
        console.error('[EmailService] Idempotency claim warning:', claimErr.message);
      }
    }
  }

  // 3. Try ZeptoMail India API first if ZEPTOMAIL_TOKEN is configured (10,000+ emails, no 100/day cap)
  const zeptoToken = (process.env.ZEPTOMAIL_TOKEN || '').trim();
  if (zeptoToken) {
    const zeptoApiUrl = (process.env.ZEPTOMAIL_API_URL || 'https://api.zeptomail.in/v1.1/email').trim();
    const fromMatch = config.from.match(/^(.+?)\s*<([^>]+)>$/);
    const fromName = fromMatch ? fromMatch[1].trim() : 'Unfoldinn';
    const fromAddress = fromMatch ? fromMatch[2].trim() : config.from;
    const authHeader = zeptoToken.startsWith('Zoho-enczapikey')
      ? zeptoToken
      : `Zoho-enczapikey ${zeptoToken}`;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 6000);
    try {
      const zRes = await fetch(zeptoApiUrl, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          Authorization: authHeader
        },
        body: JSON.stringify({
          from: { address: fromAddress, name: fromName },
          to: [{ email_address: { address: recipient } }],
          reply_to: [{ address: effectiveReplyTo }],
          subject,
          htmlbody: html,
          textbody: text
        }),
        signal: controller.signal
      });
      const zJson = await zRes.json().catch(() => ({}));
      if (zRes.ok) {
        const messageId =
          zJson?.request_id ||
          zJson?.data?.[0]?.message_id ||
          `zepto_${Date.now()}`;
        await recordEmailLog({
          idempotencyKey: effectiveKey,
          workflow: workflow || 'unknown',
          recipient,
          from: config.from,
          replyTo: effectiveReplyTo,
          subject,
          provider: 'zeptomail',
          providerMessageId: messageId,
          status: 'sent',
          fallbackSenderUsed: false,
          attempts: 1,
          errorMessage: null,
          metadata
        });
        return {
          sent: true,
          status: 'sent',
          provider: 'zeptomail',
          id: messageId,
          idempotencyKey: effectiveKey,
          fallbackSenderUsed: false
        };
      }
      console.warn('[EmailService] ZeptoMail failed, failing over to Resend:', zJson?.error?.message || zJson?.message || zRes.status);
    } catch (zErr) {
      console.warn('[EmailService] ZeptoMail network error, failing over to Resend:', zErr.message);
    } finally {
      clearTimeout(timeout);
    }
  }

  // 4. Check RESEND_API_KEY configuration (Primary if no ZeptoMail, or automatic failover)
  if (!config.apiKey) {
    const logData = {
      idempotencyKey: effectiveKey,
      workflow: workflow || 'unknown',
      recipient,
      from: config.from,
      replyTo: effectiveReplyTo,
      subject,
      provider: 'resend',
      providerMessageId: null,
      status: 'skipped_missing_key',
      fallbackSenderUsed: false,
      attempts: 0,
      errorMessage: 'Neither ZEPTOMAIL_TOKEN nor RESEND_API_KEY succeeded',
      metadata
    };
    await recordEmailLog(logData);
    console.warn(`[EmailService] Skipped '${workflow}' email: no working email provider key.`);
    return {
      sent: false,
      status: 'skipped_missing_key',
      idempotencyKey: effectiveKey,
      error: 'Email provider is not configured'
    };
  }

  const resend = getResendClient(config.apiKey);
  const maxAttempts = 3;
  let attempts = 0;
  let lastError = null;

  // 4. Send with bounded retry for transient (429 / 5xx) failures
  while (attempts < maxAttempts) {
    attempts += 1;
    try {
      const { data, error } = await resend.emails.send(
        {
          from: config.from,
          to: [recipient],
          replyTo: effectiveReplyTo,
          subject,
          html,
          text
        },
        {
          idempotencyKey: effectiveKey
        }
      );

      if (!error && data && data.id) {
        await recordEmailLog({
          idempotencyKey: effectiveKey,
          workflow: workflow || 'unknown',
          recipient,
          from: config.from,
          replyTo: effectiveReplyTo,
          subject,
          provider: 'resend',
          providerMessageId: data.id,
          status: 'sent',
          fallbackSenderUsed: false,
          attempts,
          errorMessage: null,
          metadata
        });
        return {
          sent: true,
          status: 'sent',
          id: data.id,
          idempotencyKey: effectiveKey,
          fallbackSenderUsed: false
        };
      }

      lastError = error || { message: 'Unknown Resend API error' };

      // 5. Handle pending DNS verification on custom domain (`unfoldinn.com`)
      if (isUnverifiedDomainError(lastError)) {
        // 5a. If recipient is the business inbox (`unfoldinn26@gmail.com`) or `@resend.dev`,
        // automatically retry using `Unfoldinn <onboarding@resend.dev>` so admin alerts and
        // test emails deliver immediately even before DNS verification is clicked in Resend.
        if (canUseResendSandboxFallback(recipient, config.adminEmail)) {
          const fallbackKey = `${effectiveKey}:sandbox-fallback`;
          const fallbackResp = await resend.emails.send(
            {
              from: config.fallbackFrom,
              to: [recipient],
              replyTo: effectiveReplyTo,
              subject,
              html,
              text
            },
            {
              idempotencyKey: fallbackKey
            }
          );

          if (!fallbackResp.error && fallbackResp.data && fallbackResp.data.id) {
            await recordEmailLog({
              idempotencyKey: effectiveKey,
              workflow: workflow || 'unknown',
              recipient,
              from: config.fallbackFrom,
              replyTo: effectiveReplyTo,
              subject,
              provider: 'resend',
              providerMessageId: fallbackResp.data.id,
              status: 'sent',
              fallbackSenderUsed: true,
              attempts: attempts + 1,
              errorMessage: null,
              metadata: {
                ...metadata,
                note: 'Delivered via onboarding@resend.dev while unfoldinn.com DNS verification is pending'
              }
            });
            return {
              sent: true,
              status: 'sent',
              id: fallbackResp.data.id,
              idempotencyKey: effectiveKey,
              fallbackSenderUsed: true
            };
          }
        }

        // 5b. For external recipients while domain verification is pending, try optional SMTP fallback if present
        try {
          const smtpMessageId = await trySmtpFallback({
            to: recipient,
            replyTo: effectiveReplyTo,
            subject,
            html,
            text
          });
          if (smtpMessageId) {
            await recordEmailLog({
              idempotencyKey: effectiveKey,
              workflow: workflow || 'unknown',
              recipient,
              from: process.env.SMTP_USER,
              replyTo: effectiveReplyTo,
              subject,
              provider: 'smtp-fallback',
              providerMessageId: smtpMessageId,
              status: 'sent',
              fallbackSenderUsed: true,
              attempts,
              errorMessage: null,
              metadata
            });
            return {
              sent: true,
              status: 'sent',
              id: smtpMessageId,
              idempotencyKey: effectiveKey,
              fallbackSenderUsed: true
            };
          }
        } catch (smtpErr) {
          console.warn('[EmailService] Optional SMTP fallback failed:', smtpErr.message);
        }

        // 5c. Record `skipped_unverified_domain` cleanly without retrying in a loop
        const pendingMsg =
          lastError.message ||
          'Sender domain unfoldinn.com is pending verification in Resend dashboard';
        await recordEmailLog({
          idempotencyKey: effectiveKey,
          workflow: workflow || 'unknown',
          recipient,
          from: config.from,
          replyTo: effectiveReplyTo,
          subject,
          provider: 'resend',
          providerMessageId: null,
          status: 'skipped_unverified_domain',
          fallbackSenderUsed: false,
          attempts,
          errorMessage: pendingMsg,
          metadata
        });
        console.warn(`[EmailService] Domain pending verification for workflow '${workflow}': ${pendingMsg}`);
        return {
          sent: false,
          status: 'skipped_unverified_domain',
          idempotencyKey: effectiveKey,
          error: pendingMsg
        };
      }

      if (attempts < maxAttempts && isTransientResendError(lastError)) {
        await sleep(300 * attempts);
        continue;
      }
      break;
    } catch (networkErr) {
      lastError = networkErr;
      if (attempts < maxAttempts) {
        await sleep(300 * attempts);
        continue;
      }
      break;
    }
  }

  const errorMessage =
    (lastError && (lastError.message || lastError.name)) ||
    'Email delivery failed';

  await recordEmailLog({
    idempotencyKey: effectiveKey,
    workflow: workflow || 'unknown',
    recipient,
    from: config.from,
    replyTo: effectiveReplyTo,
    subject,
    provider: 'resend',
    providerMessageId: null,
    status: 'failed',
    fallbackSenderUsed: false,
    attempts,
    errorMessage,
    metadata
  });

  console.error(`[EmailService] Failed workflow '${workflow}' after ${attempts} attempt(s): ${errorMessage}`);
  return {
    sent: false,
    status: 'failed',
    idempotencyKey: effectiveKey,
    error: errorMessage
  };
}

// ---------------------------------------------------------------------------
// Branded HTML & Plain-Text Layout Builder
// ---------------------------------------------------------------------------
function renderBrandEmailLayout({
  eyebrow = 'UNFOLDINN',
  title,
  greeting,
  introHtml,
  detailsRows = [],
  calloutTitle = '',
  calloutBodyHtml = '',
  ctaLabel = '',
  ctaUrl = '',
  closingHtml = '',
  footerNote = 'This is an automated transactional message from Unfoldinn.'
}) {
  const config = getEmailConfig();
  const publicAssetBaseUrl =
    config.frontendUrl &&
    !config.frontendUrl.includes('localhost') &&
    !config.frontendUrl.includes('127.0.0.1')
      ? config.frontendUrl
      : 'https://www.unfoldinn.com';
  const mediaBase = (process.env.R2_PUBLIC_BASE_URL || '').replace(/\/+$/, '');
  const logoUrl = mediaBase
    ? `${mediaBase}/brand/unfoldinn-email-logo.png`
    : `${publicAssetBaseUrl}/logo/unfoldinn-email-logo.png`;

  const cleanRows = detailsRows.filter(
    (r) => r && r.value !== undefined && r.value !== null && String(r.value).trim() !== ''
  );

  const rowsHtml =
    cleanRows.length > 0
      ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin: 24px 0; border-top: 1px solid #E5E1EE;">
          <tbody>
            ${cleanRows
              .map(
                (r) => `
              <tr>
                <td style="padding: 11px 12px 11px 0; font-size: 13px; color: #686579; font-weight: 500; width: 38%; vertical-align: top; border-bottom: 1px solid #E5E1EE;">${escapeHtml(
                  r.label
                )}</td>
                <td style="padding: 11px 0; font-size: 14px; color: #29253A; font-weight: 600; vertical-align: top; border-bottom: 1px solid #E5E1EE;">${
                  r.isSafeHtml ? r.value : escapeHtml(r.value)
                }</td>
              </tr>`
              )
              .join('')}
          </tbody>
        </table>`
      : '';

  const calloutHtml = calloutBodyHtml
    ? `<div style="margin: 24px 0; padding: 4px 0 4px 16px; border-left: 3px solid #E39A5D;">
        ${
          calloutTitle
            ? `<p style="margin: 0 0 6px 0; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 11px; font-weight: 700; letter-spacing: 0.12em; text-transform: uppercase; color: #B56727;">${escapeHtml(
                calloutTitle
              )}</p>`
            : ''
        }
        <div style="margin: 0; font-size: 14px; line-height: 1.65; color: #29253A;">${calloutBodyHtml}</div>
      </div>`
    : '';

  const ctaHtml =
    ctaLabel && ctaUrl
      ? `<div style="margin: 28px 0 20px 0;">
          <a href="${escapeHtml(
            ctaUrl
          )}" style="display: inline-block; background-color: #29253A; color: #FAF8FF; text-decoration: none; font-size: 14px; font-weight: 600; padding: 12px 24px; border-radius: 9999px; letter-spacing: 0.01em;">${escapeHtml(
          ctaLabel
        )}</a>
        </div>`
      : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)}</title>
</head>
<body style="margin: 0; padding: 0; background-color: #FAF8FF; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #29253A;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color: #FAF8FF; padding: 28px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width: 580px; background-color: #FFFFFF; border-radius: 16px; border: 1px solid #E5E1EE;">
          <!-- Quiet Brand Bar -->
          <tr>
            <td style="padding: 24px 32px 18px 32px; border-bottom: 1px solid #E5E1EE;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                <tr>
                  <td style="vertical-align: middle;">
                    <a href="${escapeHtml(
                      publicAssetBaseUrl
                    )}" style="text-decoration: none; color: #29253A; display: inline-block;">
                      <table role="presentation" cellpadding="0" cellspacing="0">
                        <tr>
                          <td style="vertical-align: middle; padding-right: 10px;">
                            <img src="${escapeHtml(
                              logoUrl
                            )}" alt="Unfoldinn" width="30" height="30" style="display: block; width: 30px; height: 30px; border-radius: 8px;" />
                          </td>
                          <td style="vertical-align: middle; font-size: 16px; font-weight: 700; letter-spacing: -0.02em; color: #29253A;">
                            Unfoldinn
                          </td>
                        </tr>
                      </table>
                    </a>
                  </td>
                  <td align="right" style="vertical-align: middle;">
                    <span style="font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 10px; letter-spacing: 0.14em; text-transform: uppercase; color: #B56727; font-weight: 700;">${escapeHtml(
                      eyebrow
                    )}</span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <!-- Letter Body -->
          <tr>
            <td style="padding: 28px 32px 24px 32px;">
              <h1 style="margin: 0 0 18px 0; font-size: 22px; line-height: 1.28; font-weight: 700; letter-spacing: -0.02em; color: #29253A;">${escapeHtml(
                title
              )}</h1>
              ${
                greeting
                  ? `<p style="margin: 0 0 12px 0; font-size: 15px; font-weight: 600; color: #29253A;">${escapeHtml(
                      greeting
                    )}</p>`
                  : ''
              }
              <div style="font-size: 15px; line-height: 1.65; color: #4C465D;">
                ${introHtml}
              </div>
              ${rowsHtml}
              ${calloutHtml}
              ${ctaHtml}
              ${
                closingHtml
                  ? `<div style="margin-top: 20px; font-size: 14px; line-height: 1.65; color: #4C465D;">${closingHtml}</div>`
                  : ''
              }
              <p style="margin: 26px 0 0 0; font-size: 14px; line-height: 1.6; color: #29253A;">
                Warm regards,<br />
                <strong>Deepak &amp; Team Unfoldinn</strong><br />
                <span style="font-size: 12px; color: #686579;">1-on-1 Mentorship for Students &amp; Young Adults</span>
              </p>
            </td>
          </tr>
          <!-- Quiet Footer -->
          <tr>
            <td style="padding: 18px 32px 22px 32px; border-top: 1px solid #E5E1EE; font-size: 12px; line-height: 1.6; color: #686579;">
              <p style="margin: 0 0 4px 0;">
                Need help? Reply to this email or write to
                <a href="mailto:${escapeHtml(
                  config.replyTo
                )}" style="color: #B56727; text-decoration: none; font-weight: 600;">${escapeHtml(
    config.replyTo
  )}</a>.
              </p>
              <p style="margin: 0;">
                <a href="${escapeHtml(
                  config.frontendUrl
                )}" style="color: #686579; text-decoration: underline;">www.unfoldinn.com</a>
                &nbsp;&middot;&nbsp; ${escapeHtml(footerNote)}
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

// ---------------------------------------------------------------------------
// 1. Authentication & Email Verification OTP (Sign-Up Verification + Login 2FA)
// ---------------------------------------------------------------------------
async function sendEmailOtp({ email, otp, name, purpose = 'email_verify', idempotencyKey }) {
  const cleanName = name ? String(name).trim() : 'there';
  const isLogin2FA = purpose === 'login_2fa';

  const subject = isLogin2FA
    ? 'Your Unfoldinn 2-Step Sign-In (2FA) Code'
    : 'Verify your email address — Unfoldinn';

  const html = renderBrandEmailLayout({
    eyebrow: isLogin2FA ? '2-FACTOR AUTHENTICATION (2FA)' : 'EMAIL VERIFICATION',
    title: isLogin2FA ? '2-Step Sign-In Verification Code' : 'Verify Your Email Address',
    greeting: `Hi ${cleanName},`,
    introHtml: isLogin2FA
      ? `<p style="margin: 0 0 12px 0;">Your password was verified. Please enter the 6-digit <strong>2-Factor Authentication (2FA)</strong> code below to complete signing in to your Unfoldinn account. This code expires in <strong>10 minutes</strong>.</p>`
      : `<p style="margin: 0 0 12px 0;">Please use the single-use 6-digit verification code below to confirm your email address and activate your Unfoldinn account. This code expires in <strong>10 minutes</strong>.</p>`,
    calloutTitle: isLogin2FA ? '2FA Security Code' : 'One-Time Verification Code',
    calloutBodyHtml: `<p style="margin: 4px 0; font-size: 28px; font-weight: 700; letter-spacing: 0.25em; color: #1C1B18; font-family: 'Courier New', Courier, monospace;">${escapeHtml(
      otp
    )}</p>`,
    closingHtml: `<p style="margin: 0;">For your security, never share this code with anyone. If you did not initiate this request, please ignore this email.</p>`
  });

  const text = [
    `Hi ${cleanName},`,
    '',
    isLogin2FA
      ? `Your Unfoldinn 2-Factor Authentication (2FA) sign-in code is: ${otp}`
      : `Your Unfoldinn email verification code is: ${otp}`,
    '',
    'This single-use code is valid for 10 minutes. For your security, do not share it with anyone.',
    'If you did not request this code, please ignore this email.',
    '',
    'Warm regards,',
    'Deepak & Team Unfoldinn',
    'https://www.unfoldinn.com'
  ].join('\n');

  return sendTransactionalEmail({
    workflow: 'auth_email_otp',
    to: email,
    subject,
    html,
    text,
    idempotencyKey:
      idempotencyKey || `auth_email_otp:${String(email).toLowerCase()}:${Date.now()}`,
    metadata: { purpose: purpose || 'email_verification' }
  });
}

// ---------------------------------------------------------------------------
// 2. Account Registration Welcome Email
// ---------------------------------------------------------------------------
async function sendWelcomeEmail(user) {
  if (!user || !user.email) return { sent: false, status: 'skipped_invalid_recipient' };
  const config = getEmailConfig();
  const cleanName = user.name || 'there';
  const subject = 'Welcome to Unfoldinn';

  const html = renderBrandEmailLayout({
    eyebrow: 'WELCOME TO UNFOLDINN',
    title: 'Your Mentorship Space Is Ready',
    greeting: `Hello ${cleanName},`,
    introHtml: `<p style="margin: 0 0 12px 0;">Thank you for creating your account with Unfoldinn. We provide a calm, confidential, and structured 1-on-1 mentorship environment where students and young adults can think clearly about academics, career direction, and personal growth.</p>`,
    detailsRows: [
      { label: 'Account Email', value: user.email },
      { label: 'Role', value: user.role === 'parent' ? 'Parent / Guardian' : 'Student / Mentee' }
    ],
    ctaLabel: 'Explore Your Dashboard',
    ctaUrl: `${config.frontendUrl}/dashboard`,
    closingHtml: `<p style="margin: 0;">Whenever you are ready, you can book a 1-on-1 session or explore our flexible mentorship packs from your dashboard.</p>`
  });

  const text = [
    `Hello ${cleanName},`,
    '',
    'Welcome to Unfoldinn! Your account has been created.',
    `Account Email: ${user.email}`,
    '',
    `Visit your dashboard anytime at: ${config.frontendUrl}/dashboard`,
    '',
    'Warm regards,',
    'Deepak & Team Unfoldinn'
  ].join('\n');

  return sendTransactionalEmail({
    workflow: 'auth_welcome',
    to: user.email,
    subject,
    html,
    text,
    idempotencyKey: `auth_welcome:${user.id || user._id || user.email}`,
    metadata: { userId: String(user.id || user._id || '') }
  });
}

// ---------------------------------------------------------------------------
// 3. Contact & General Enquiry Emails (Visitor Confirmation + Deepak Alert)
// ---------------------------------------------------------------------------
async function sendContactEmails(contact) {
  if (!contact) return { userEmail: null, adminEmail: null };
  const config = getEmailConfig();
  const contactId = String(contact.id || contact._id || crypto.randomUUID());
  const enquiryCategory = contact.type || contact.userType || 'General';

  const userSubject = 'We have received your message — Unfoldinn';
  const userHtml = renderBrandEmailLayout({
    eyebrow: 'ENQUIRY RECEIVED',
    title: 'Thank You for Reaching Out',
    greeting: `Hello ${contact.name || 'there'},`,
    introHtml: `<p style="margin: 0 0 12px 0;">We have received your enquiry and Deepak's team will review it shortly. We typically respond within 24 hours on working days.</p>`,
    detailsRows: [
      { label: 'Reference ID', value: `#${contactId.slice(-6).toUpperCase()}` },
      { label: 'Subject', value: contact.subject || 'Website Enquiry' },
      { label: 'Enquiry Type', value: enquiryCategory },
      { label: 'Submitted Email', value: contact.email }
    ],
    calloutTitle: 'Your Message Summary',
    calloutBodyHtml: `<p style="margin: 0; white-space: pre-line;">${escapeHtml(
      contact.message || ''
    )}</p>`,
    ctaLabel: 'Visit Unfoldinn',
    ctaUrl: config.frontendUrl
  });

  const userText = [
    `Hello ${contact.name || 'there'},`,
    '',
    'Thank you for reaching out to Unfoldinn. We have received your message and will respond within 24 hours.',
    '',
    `Subject: ${contact.subject || 'Website Enquiry'}`,
    `Enquiry Type: ${enquiryCategory}`,
    `Your Message: ${contact.message || ''}`,
    '',
    'Warm regards,',
    'Deepak & Team Unfoldinn'
  ].join('\n');

  const adminSubject = 'New website enquiry received — Unfoldinn';
  const adminHtml = renderBrandEmailLayout({
    eyebrow: 'ADMIN NOTIFICATION',
    title: 'New Contact Form Submission',
    greeting: 'Hello Deepak,',
    introHtml: `<p style="margin: 0 0 12px 0;">A new enquiry has been submitted through the Unfoldinn contact form. You can reply directly to this email to respond to <strong>${escapeHtml(
      contact.name
    )}</strong>.</p>`,
    detailsRows: [
      { label: 'Name', value: contact.name },
      { label: 'Email', value: contact.email },
      { label: 'Phone', value: contact.phone || 'Not provided' },
      { label: 'Subject', value: contact.subject || 'Website Enquiry' },
      { label: 'Role / Category', value: enquiryCategory },
      { label: 'Submitted At', value: new Date(contact.createdAt || Date.now()).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) }
    ],
    calloutTitle: 'Enquiry Message',
    calloutBodyHtml: `<p style="margin: 0; white-space: pre-line;">${escapeHtml(
      contact.message || ''
    )}</p>`,
    ctaLabel: 'Open Admin Dashboard',
    ctaUrl: `${config.frontendUrl}/admin`
  });

  const adminText = [
    'Hello Deepak,',
    '',
    'A new contact enquiry was submitted on Unfoldinn:',
    `Name: ${contact.name}`,
    `Email: ${contact.email}`,
    `Phone: ${contact.phone || 'Not provided'}`,
    `Subject: ${contact.subject || 'Website Enquiry'}`,
    `Category: ${enquiryCategory}`,
    `Message: ${contact.message || ''}`,
    '',
    `Manage in Admin Dashboard: ${config.frontendUrl}/admin`
  ].join('\n');

  const [userRes, adminRes] = await Promise.allSettled([
    sendTransactionalEmail({
      workflow: 'contact_user_confirmation',
      to: contact.email,
      subject: userSubject,
      html: userHtml,
      text: userText,
      idempotencyKey: `contact_user_confirmation:${contactId}`,
      metadata: { contactId }
    }),
    sendTransactionalEmail({
      workflow: 'contact_admin_alert',
      to: config.adminEmail,
      replyTo: isValidEmailAddress(contact.email) ? contact.email : config.replyTo,
      subject: adminSubject,
      html: adminHtml,
      text: adminText,
      idempotencyKey: `contact_admin_alert:${contactId}`,
      metadata: { contactId }
    })
  ]);

  return {
    userEmail: userRes.status === 'fulfilled' ? userRes.value : { sent: false },
    adminEmail: adminRes.status === 'fulfilled' ? adminRes.value : { sent: false }
  };
}

// ---------------------------------------------------------------------------
// 4. Institutional / School Partnership Enquiry Emails
// ---------------------------------------------------------------------------
async function sendInstitutionEnquiryEmails(enquiry) {
  if (!enquiry) return { userEmail: null, adminEmail: null };
  const config = getEmailConfig();
  const enquiryId = String(enquiry.id || enquiry._id || crypto.randomUUID());
  const contactPerson = enquiry.contactPerson || enquiry.contactName || 'Partner';
  const designation = enquiry.designation || enquiry.role || '';
  const cohortInfo = enquiry.studentStrength || enquiry.studentAgeGroup || 'Not specified';
  const enquiryMessage = enquiry.enquiryNature || enquiry.message || 'No additional notes provided.';

  const userSubject = 'Institutional partnership enquiry received — Unfoldinn';
  const userHtml = renderBrandEmailLayout({
    eyebrow: 'INSTITUTIONAL PARTNERSHIPS',
    title: 'Thank You for Your Partnership Enquiry',
    greeting: `Dear ${contactPerson},`,
    introHtml: `<p style="margin: 0 0 12px 0;">Thank you for expressing interest in bringing Unfoldinn mentorship to <strong>${escapeHtml(
      enquiry.institutionName
    )}</strong>. Deepak's office has received your institutional details and will connect with you shortly to discuss a tailored format.</p>`,
    detailsRows: [
      { label: 'Institution', value: enquiry.institutionName },
      { label: 'Contact Person', value: `${contactPerson}${designation ? ` (${designation})` : ''}` },
      { label: 'City', value: enquiry.city || 'Not specified' },
      { label: 'Cohort / Strength', value: cohortInfo }
    ],
    ctaLabel: 'Explore Unfoldinn',
    ctaUrl: `${config.frontendUrl}/institutions`
  });

  const userText = [
    `Dear ${contactPerson},`,
    '',
    `Thank you for your institutional enquiry on behalf of ${enquiry.institutionName}.`,
    'Deepak and our partnerships team have received your details and will get in touch with you shortly.',
    '',
    'Warm regards,',
    'Deepak & Team Unfoldinn'
  ].join('\n');

  const adminSubject = 'New institution partnership enquiry — Unfoldinn';
  const adminHtml = renderBrandEmailLayout({
    eyebrow: 'INSTITUTIONAL ENQUIRY ALERT',
    title: 'New School / College Partnership Request',
    greeting: 'Hello Deepak,',
    introHtml: `<p style="margin: 0 0 12px 0;">An institutional partnership request has been submitted. You can reply directly to this email to reach the institutional representative.</p>`,
    detailsRows: [
      { label: 'Institution Name', value: enquiry.institutionName },
      { label: 'Institution Type', value: enquiry.institutionType || 'Not specified' },
      { label: 'Contact Person', value: contactPerson },
      { label: 'Designation / Role', value: designation || 'Not specified' },
      { label: 'Email', value: enquiry.email },
      { label: 'Phone', value: enquiry.phone },
      { label: 'City / State', value: [enquiry.city, enquiry.state].filter(Boolean).join(', ') || 'Not specified' },
      { label: 'Student Strength', value: cohortInfo }
    ],
    calloutTitle: 'Institutional Notes / Nature of Enquiry',
    calloutBodyHtml: `<p style="margin: 0; white-space: pre-line;">${escapeHtml(
      enquiryMessage
    )}</p>`,
    ctaLabel: 'Review in Admin Dashboard',
    ctaUrl: `${config.frontendUrl}/admin`
  });

  const adminText = [
    'Hello Deepak,',
    '',
    'New Institutional Enquiry on Unfoldinn:',
    `Institution: ${enquiry.institutionName} (${enquiry.institutionType || 'N/A'})`,
    `Contact: ${contactPerson} (${designation || 'N/A'})`,
    `Email: ${enquiry.email}`,
    `Phone: ${enquiry.phone}`,
    `City: ${enquiry.city || 'N/A'}`,
    `Student Strength: ${cohortInfo}`,
    `Enquiry Nature: ${enquiryMessage}`,
    '',
    `Admin Dashboard: ${config.frontendUrl}/admin`
  ].join('\n');

  const [userRes, adminRes] = await Promise.allSettled([
    sendTransactionalEmail({
      workflow: 'institution_user_confirmation',
      to: enquiry.email,
      subject: userSubject,
      html: userHtml,
      text: userText,
      idempotencyKey: `institution_user_confirmation:${enquiryId}`,
      metadata: { enquiryId }
    }),
    sendTransactionalEmail({
      workflow: 'institution_admin_alert',
      to: config.adminEmail,
      replyTo: isValidEmailAddress(enquiry.email) ? enquiry.email : config.replyTo,
      subject: adminSubject,
      html: adminHtml,
      text: adminText,
      idempotencyKey: `institution_admin_alert:${enquiryId}`,
      metadata: { enquiryId }
    })
  ]);

  return {
    userEmail: userRes.status === 'fulfilled' ? userRes.value : { sent: false },
    adminEmail: adminRes.status === 'fulfilled' ? adminRes.value : { sent: false }
  };
}

// ---------------------------------------------------------------------------
// 5. Support Ticket Emails (User Confirmation + Admin Alert)
// ---------------------------------------------------------------------------
async function sendSupportTicketEmails(ticket) {
  if (!ticket) return { userEmail: null, adminEmail: null };
  const config = getEmailConfig();
  const ticketId = String(ticket.id || ticket._id || crypto.randomUUID());
  const shortRef = `#${ticketId.slice(-6).toUpperCase()}`;
  const ticketBody = ticket.description || ticket.message || '';

  const userSubject = `Support request received (${shortRef}) — Unfoldinn`;
  const userHtml = renderBrandEmailLayout({
    eyebrow: 'SUPPORT DESK',
    title: 'We Have Logged Your Support Request',
    greeting: `Hello ${ticket.name || 'there'},`,
    introHtml: `<p style="margin: 0 0 12px 0;">Your support request has been received by Unfoldinn. Our team will look into your query and respond to you shortly.</p>`,
    detailsRows: [
      { label: 'Ticket Reference', value: shortRef },
      { label: 'Subject', value: ticket.subject || 'General Help' },
      { label: 'Category', value: ticket.category || 'support' },
      { label: 'Status', value: 'Open — Under Review' }
    ],
    calloutTitle: 'Your Message',
    calloutBodyHtml: `<p style="margin: 0; white-space: pre-line;">${escapeHtml(
      ticketBody
    )}</p>`
  });

  const userText = [
    `Hello ${ticket.name || 'there'},`,
    '',
    `Your support request (${shortRef}) has been logged with Unfoldinn.`,
    `Subject: ${ticket.subject || 'General Help'}`,
    `Message: ${ticketBody}`,
    '',
    'We will get back to you shortly.',
    'Warm regards,',
    'Deepak & Team Unfoldinn'
  ].join('\n');

  const adminSubject = `New support ticket (${shortRef}) — Unfoldinn`;
  const adminHtml = renderBrandEmailLayout({
    eyebrow: 'SUPPORT ESCALATION',
    title: `New Support Ticket ${shortRef}`,
    greeting: 'Hello Deepak,',
    introHtml: `<p style="margin: 0 0 12px 0;">A user has raised a support ticket on Unfoldinn. Reply directly to this email to respond to <strong>${escapeHtml(
      ticket.name
    )}</strong>.</p>`,
    detailsRows: [
      { label: 'Ticket Reference', value: shortRef },
      { label: 'Name', value: ticket.name },
      { label: 'Email', value: ticket.email },
      { label: 'Phone', value: ticket.phone || 'Not provided' },
      { label: 'Category / Priority', value: `${ticket.category || 'general'} (${ticket.priority || 'medium'})` },
      { label: 'Topic / Subject', value: ticket.subject }
    ],
    calloutTitle: 'Support Description',
    calloutBodyHtml: `<p style="margin: 0; white-space: pre-line;">${escapeHtml(
      ticketBody
    )}</p>`,
    ctaLabel: 'View Support Tickets',
    ctaUrl: `${config.frontendUrl}/admin`
  });

  const adminText = [
    'Hello Deepak,',
    '',
    `New Support Ticket (${shortRef}):`,
    `Name: ${ticket.name}`,
    `Email: ${ticket.email}`,
    `Phone: ${ticket.phone || 'Not provided'}`,
    `Topic: ${ticket.subject}`,
    `Message: ${ticketBody}`,
    '',
    `Admin Dashboard: ${config.frontendUrl}/admin`
  ].join('\n');

  const [userRes, adminRes] = await Promise.allSettled([
    sendTransactionalEmail({
      workflow: 'support_user_confirmation',
      to: ticket.email,
      subject: userSubject,
      html: userHtml,
      text: userText,
      idempotencyKey: `support_user_confirmation:${ticketId}`,
      metadata: { ticketId }
    }),
    sendTransactionalEmail({
      workflow: 'support_admin_alert',
      to: config.adminEmail,
      replyTo: isValidEmailAddress(ticket.email) ? ticket.email : config.replyTo,
      subject: adminSubject,
      html: adminHtml,
      text: adminText,
      idempotencyKey: `support_admin_alert:${ticketId}`,
      metadata: { ticketId }
    })
  ]);

  return {
    userEmail: userRes.status === 'fulfilled' ? userRes.value : { sent: false },
    adminEmail: adminRes.status === 'fulfilled' ? adminRes.value : { sent: false }
  };
}

// ---------------------------------------------------------------------------
// 6. Newsletter Welcome Email
// ---------------------------------------------------------------------------
async function sendNewsletterWelcomeEmail(subscriber) {
  if (!subscriber || !subscriber.email) return { sent: false };
  const config = getEmailConfig();
  const subId = String(subscriber.id || subscriber._id || subscriber.email);
  const action = subscriber.manageAction || 'unsubscribe';
  const version = new Date(subscriber.updatedAt || subscriber.createdAt).getTime();
  const manageToken = jwt.sign(
    { purpose: 'newsletter_manage', action, email: String(subscriber.email).toLowerCase(), version },
    process.env.JWT_SECRET,
    { expiresIn: '2d' }
  );
  const manageUrl = `${config.frontendUrl}/newsletter/manage?token=${encodeURIComponent(manageToken)}`;

  const isResubscribe = action === 'resubscribe';
  const subject = isResubscribe ? 'Confirm your Unfoldinn newsletter subscription' : 'Welcome to notes & reflections from Unfoldinn';
  const html = renderBrandEmailLayout({
    eyebrow: 'UNFOLDINN DISPATCH',
    title: 'Thank You for Subscribing',
    greeting: 'Hello,',
    introHtml: `<p style="margin: 0 0 12px 0;">You are now subscribed to occasional essays and thoughtful perspectives from Deepak and Unfoldinn on clarity, academic transitions, career choices, and parenting young adults.</p>`,
    closingHtml: `<p style="margin: 0;">We respect your inbox and write only when we have something worthwhile to share.</p><p style="margin: 16px 0 0;"><a href="${escapeHtml(manageUrl)}">${isResubscribe ? 'Confirm subscription' : 'Unsubscribe'}</a></p>`,
    ctaLabel: 'Read Our Latest Perspectives',
    ctaUrl: config.frontendUrl
  });

  const text = [
    'Hello,',
    '',
    isResubscribe ? 'Confirm your subscription to updates and reflections from Unfoldinn:' : 'Thank you for subscribing to updates and reflections from Unfoldinn.',
    manageUrl,
    `Explore our website: ${config.frontendUrl}`,
    '',
    'Warm regards,',
    'Deepak & Team Unfoldinn'
  ].join('\n');

  return sendTransactionalEmail({
    workflow: 'newsletter_welcome',
    to: subscriber.email,
    subject,
    html,
    text,
    idempotencyKey: `newsletter_welcome:${subId}:${action}:${version}`,
    metadata: { email: subscriber.email }
  });
}

function formatPreferredDate(dateVal) {
  if (!dateVal) return 'To be scheduled';
  const d = new Date(dateVal);
  if (isNaN(d.getTime())) return String(dateVal);
  return d.toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric'
  });
}

// ---------------------------------------------------------------------------
// 7. Booking Confirmation / Request Emails (Student/Parent + Deepak Admin)
//    Safeguarding rule: never place student topics, age, or phone in subjects.
// ---------------------------------------------------------------------------
async function sendBookingConfirmationEmails(booking, options = {}) {
  if (!booking) return { userEmail: null, adminEmail: null };
  const config = getEmailConfig();
  const bookingId = String(booking.id || booking._id || crypto.randomUUID());
  const shortRef = `#${bookingId.slice(-6).toUpperCase()}`;
  const isConfirmed =
    booking.status === 'confirmed' ||
    booking.paymentStatus === 'paid' ||
    booking.paymentStatus === 'credit_redeemed';
  const stageLabel = options.stage || (isConfirmed ? 'confirmed' : 'created');
  const formattedDate = formatPreferredDate(booking.preferredDate);
  const timezoneLabel = `${booking.timezone || 'Asia/Kolkata'} (IST, UTC+05:30)`;
  const formattedSlot = `${formattedDate} — ${booking.preferredTime || 'Flexible'} (IST)`;
  const isParentBooking = booking.userType === 'parent' || booking.bookedBy === 'parent';
  const hasVerifiedMeetLink =
    Boolean(booking.meetingLink) &&
    /^https:\/\/meet\.google\.com\/[a-z0-9-]+/i.test(String(booking.meetingLink).trim());

  const userSubject = isConfirmed
    ? `Your mentorship session is confirmed (${shortRef}) — Unfoldinn`
    : `We have received your session booking request (${shortRef}) — Unfoldinn`;

  const detailsRows = [
    { label: 'Booking Reference', value: shortRef },
    { label: 'Session Number', value: `Session #${booking.sessionNumber || 1}` },
    { label: 'Participant', value: booking.studentName || booking.name },
    {
      label: 'Role',
      value: isParentBooking
        ? `Parent / Guardian${booking.parentName ? ` (${booking.parentName})` : ''}`
        : 'Student / Mentee'
    },
    { label: 'Scheduled Date & Time', value: formattedSlot },
    { label: 'Timezone', value: timezoneLabel },
    { label: 'Booking Status', value: isConfirmed ? 'Confirmed' : 'Pending Confirmation' },
    {
      label: 'Payment / Credit Status',
      value:
        booking.paymentStatus === 'credit_redeemed'
          ? `Subscription Credit Redeemed (${booking.planCode || 'Active Pack'})`
          : booking.paymentStatus === 'paid'
          ? `Paid (INR ${booking.paymentAmount || booking.amount || 0})`
          : booking.paymentStatus === 'not_required'
          ? 'Complimentary / Direct Booking'
          : booking.paymentStatus || 'Pending'
    }
  ];

  if (hasVerifiedMeetLink && isConfirmed) {
    detailsRows.push({
      label: 'Google Meet Link',
      value: `<a href="${escapeHtml(booking.meetingLink)}" style="color: #B85D3B; font-weight: 700;">${escapeHtml(
        booking.meetingLink
      )}</a>`,
      isSafeHtml: true
    });
  }

  const userHtml = renderBrandEmailLayout({
    eyebrow: isConfirmed ? 'BOOKING CONFIRMED' : 'BOOKING REQUEST LOGGED',
    title: isConfirmed
      ? 'Your 1-on-1 Session with Deepak Is Confirmed'
      : 'Your Session Request Has Been Logged',
    greeting: `Hello ${booking.name || booking.studentName || 'there'},`,
    introHtml: isConfirmed
      ? `<p style="margin: 0 0 12px 0;">Your 1-on-1 mentorship session with Deepak at Unfoldinn is confirmed. Please find your session details below.</p>`
      : `<p style="margin: 0 0 12px 0;">We have saved your mentorship session details on Unfoldinn. Please review your booking summary below.</p>`,
    detailsRows,
    calloutTitle: hasVerifiedMeetLink && isConfirmed ? 'Join via Google Meet' : 'What Happens Next',
    calloutBodyHtml:
      hasVerifiedMeetLink && isConfirmed
        ? `<p style="margin: 0;">Your dedicated Google Meet conference room is ready: <a href="${escapeHtml(
            booking.meetingLink
          )}" style="color: #B85D3B; font-weight: 600;">${escapeHtml(
            booking.meetingLink
          )}</a>. A Google Calendar invitation has also been scheduled for your session.</p>`
        : isConfirmed
        ? `<p style="margin: 0;">Deepak will review your context ahead of the conversation. We will coordinate the session details with you prior to your scheduled slot.</p>`
        : `<p style="margin: 0;">You can check your session status or update your preferred time slot directly from your Unfoldinn dashboard.</p>`,
    ctaLabel: hasVerifiedMeetLink && isConfirmed ? 'Join Google Meet Session' : 'View Your Session Dashboard',
    ctaUrl: hasVerifiedMeetLink && isConfirmed ? booking.meetingLink : `${config.frontendUrl}/dashboard`
  });

  const userText = [
    `Hello ${booking.name || booking.studentName || 'there'},`,
    '',
    isConfirmed
      ? `Your 1-on-1 mentorship session (${shortRef}) with Unfoldinn is confirmed.`
      : `Your session booking request (${shortRef}) has been logged with Unfoldinn.`,
    `Participant: ${booking.studentName || booking.name}`,
    `Scheduled Date & Time: ${formattedSlot}`,
    `Timezone: ${timezoneLabel}`,
    `Status: ${isConfirmed ? 'Confirmed' : 'Pending Confirmation'}`,
    hasVerifiedMeetLink && isConfirmed ? `Google Meet Link: ${booking.meetingLink}` : '',
    '',
    `View your dashboard: ${config.frontendUrl}/dashboard`,
    '',
    'Warm regards,',
    'Deepak & Team Unfoldinn'
  ]
    .filter(Boolean)
    .join('\n');

  const adminSubject = isConfirmed
    ? `Confirmed mentorship booking (${shortRef}) — Unfoldinn`
    : `New mentorship booking request (${shortRef}) — Unfoldinn`;

  const bookingTopic =
    booking.topic ||
    booking.concern ||
    (Array.isArray(booking.topics) ? booking.topics.join(', ') : '') ||
    booking.message ||
    'No additional context shared.';

  const adminRows = [
    { label: 'Booking Reference', value: shortRef },
    { label: 'Session Number', value: `Session #${booking.sessionNumber || 1} (${booking.bookingMode || 'standard'})` },
    { label: 'Participant Name', value: booking.studentName || booking.name },
    { label: 'User Type', value: booking.userType || 'student' },
    { label: 'Age / Group', value: booking.age ? `${booking.age} yrs (${booking.ageGroup || ''})` : booking.ageGroup || 'Not specified' },
    { label: 'Email', value: booking.email || 'Not provided' },
    { label: 'Phone / WhatsApp', value: booking.phone },
    { label: 'City / Institution', value: [booking.city, booking.institutionOrOrg].filter(Boolean).join(' • ') || 'Not specified' },
    { label: 'Preferred Date & Time', value: formattedSlot },
    { label: 'Timezone', value: timezoneLabel },
    { label: 'Booking Status', value: booking.status },
    { label: 'Payment Status', value: `${booking.paymentStatus || 'pending'} (${booking.paymentMode || 'online'})` },
    {
      label: 'Amount',
      value:
        booking.paymentAmount || booking.amount
          ? `INR ${booking.paymentAmount || booking.amount}`
          : booking.paymentStatus === 'credit_redeemed'
          ? `1 Credit (${booking.planCode || 'Pack'})`
          : 'INR 0'
    }
  ];

  if (hasVerifiedMeetLink) {
    adminRows.push({
      label: 'Google Meet Link',
      value: `<a href="${escapeHtml(booking.meetingLink)}" style="color: #B85D3B; font-weight: 700;">${escapeHtml(
        booking.meetingLink
      )}</a>`,
      isSafeHtml: true
    });
  }

  if (booking.isUnder18 && booking.parentName) {
    adminRows.push({
      label: 'Parent / Guardian (Under-18)',
      value: `${booking.parentName} (${booking.parentPhone || 'N/A'}) — Consent: ${
        booking.parentConsentConfirmed ? 'Confirmed' : 'Pending'
      }`
    });
  }

  const adminHtml = renderBrandEmailLayout({
    eyebrow: 'MENTORSHIP BOOKING ALERT',
    title: isConfirmed ? `Session Confirmed (${shortRef})` : `New Booking Request (${shortRef})`,
    greeting: 'Hello Deepak,',
    introHtml: `<p style="margin: 0 0 12px 0;">A mentorship session booking has been ${
      isConfirmed ? 'confirmed' : 'created'
    } on Unfoldinn. You can reply directly to this email to contact <strong>${escapeHtml(
      booking.name || booking.studentName
    )}</strong>.</p>`,
    detailsRows: adminRows,
    calloutTitle: 'Mentee Topic & Goal',
    calloutBodyHtml: `<p style="margin: 0 0 8px 0; white-space: pre-line;"><strong>Topic:</strong> ${escapeHtml(
      bookingTopic
    )}</p>${
      booking.usefulGoal
        ? `<p style="margin: 0; white-space: pre-line;"><strong>Desired Outcome:</strong> ${escapeHtml(
            booking.usefulGoal
          )}</p>`
        : ''
    }`,
    ctaLabel: 'Manage Booking in Admin Panel',
    ctaUrl: `${config.frontendUrl}/admin`
  });

  const adminText = [
    'Hello Deepak,',
    '',
    `Mentorship Booking (${shortRef}) [${stageLabel.toUpperCase()}]:`,
    `Participant: ${booking.studentName || booking.name}`,
    `Email: ${booking.email || 'N/A'}`,
    `Phone: ${booking.phone}`,
    `Preferred Slot: ${formattedSlot}`,
    `Status: ${booking.status} | Payment: ${booking.paymentStatus}`,
    `Topic: ${bookingTopic}`,
    booking.usefulGoal ? `Goal: ${booking.usefulGoal}` : '',
    '',
    `Admin Panel: ${config.frontendUrl}/admin`
  ]
    .filter(Boolean)
    .join('\n');

  const promises = [];
  if (isValidEmailAddress(booking.email)) {
    promises.push(
      sendTransactionalEmail({
        workflow: `booking_user_${stageLabel}`,
        to: booking.email,
        subject: userSubject,
        html: userHtml,
        text: userText,
        idempotencyKey: `booking_user_${stageLabel}:${bookingId}`,
        metadata: { bookingId, stage: stageLabel }
      })
    );
  } else {
    promises.push(Promise.resolve({ sent: false, status: 'skipped_invalid_recipient' }));
  }

  promises.push(
    sendTransactionalEmail({
      workflow: `booking_admin_${stageLabel}`,
      to: config.adminEmail,
      replyTo: isValidEmailAddress(booking.email) ? booking.email : config.replyTo,
      subject: adminSubject,
      html: adminHtml,
      text: adminText,
      idempotencyKey: `booking_admin_${stageLabel}:${bookingId}`,
      metadata: { bookingId, stage: stageLabel }
    })
  );

  const [userRes, adminRes] = await Promise.allSettled(promises);

  return {
    userEmail: userRes.status === 'fulfilled' ? userRes.value : { sent: false },
    adminEmail: adminRes.status === 'fulfilled' ? adminRes.value : { sent: false }
  };
}

// ---------------------------------------------------------------------------
// 8. Booking Status / Reschedule / Meeting Link Update Email
//    Safeguarding rule: never include private mentor `notes` in student emails.
// ---------------------------------------------------------------------------
async function sendBookingStatusUpdateEmail(booking, changeSummary = 'updated') {
  if (!booking) return { sent: false };
  const config = getEmailConfig();
  const bookingId = String(booking.id || booking._id || crypto.randomUUID());
  const shortRef = `#${bookingId.slice(-6).toUpperCase()}`;
  const formattedDate = formatPreferredDate(booking.preferredDate);
  const timezoneLabel = `${booking.timezone || 'Asia/Kolkata'} (IST, UTC+05:30)`;
  const formattedSlot = `${formattedDate} — ${booking.preferredTime || 'Flexible'} (IST)`;
  const hasVerifiedMeetLink =
    Boolean(booking.meetingLink) &&
    /^https:\/\/meet\.google\.com\/[a-z0-9-]+/i.test(String(booking.meetingLink).trim());

  const statusMap = {
    confirmed: 'Confirmed',
    completed: 'Completed',
    cancelled: 'Cancelled',
    pending: 'Pending Confirmation',
    'no-show': 'Marked as Missed (No-Show)'
  };
  const friendlyStatus = statusMap[booking.status] || booking.status;

  const subject =
    booking.status === 'cancelled'
      ? `Update on your mentorship booking (${shortRef}) — Unfoldinn`
      : `Session update for your Unfoldinn booking (${shortRef})`;

  const detailsRows = [
    { label: 'Booking Reference', value: shortRef },
    { label: 'Participant', value: booking.studentName || booking.name },
    { label: 'Current Status', value: friendlyStatus },
    { label: 'Scheduled Date & Slot', value: formattedSlot },
    { label: 'Timezone', value: timezoneLabel }
  ];

  if (hasVerifiedMeetLink && booking.status !== 'cancelled') {
    detailsRows.push({
      label: 'Google Meet Link',
      value: `<a href="${escapeHtml(booking.meetingLink)}" style="color: #B85D3B; font-weight: 700;">${escapeHtml(
        booking.meetingLink
      )}</a>`,
      isSafeHtml: true
    });
  }

  const html = renderBrandEmailLayout({
    eyebrow: 'SESSION SCHEDULE UPDATE',
    title:
      booking.status === 'cancelled'
        ? `Your Session (${shortRef}) Has Been Cancelled`
        : `Updated Details for Your Session (${shortRef})`,
    greeting: `Hello ${booking.name || booking.studentName || 'there'},`,
    introHtml:
      booking.status === 'cancelled'
        ? `<p style="margin: 0 0 12px 0;">Your mentorship booking <strong>${shortRef}</strong> has been marked as cancelled. If you would like to reschedule for another date, please reply to this email or visit your dashboard.</p>`
        : `<p style="margin: 0 0 12px 0;">There is an update to your Unfoldinn mentorship booking <strong>${shortRef}</strong>. Please review the latest schedule and session details below.</p>`,
    detailsRows,
    ctaLabel:
      hasVerifiedMeetLink && booking.status === 'confirmed'
        ? 'Join Google Meet Session'
        : 'Open Session Dashboard',
    ctaUrl:
      hasVerifiedMeetLink && booking.status === 'confirmed'
        ? booking.meetingLink
        : `${config.frontendUrl}/dashboard`
  });

  const text = [
    `Hello ${booking.name || booking.studentName || 'there'},`,
    '',
    `There is an update to your Unfoldinn mentorship booking (${shortRef}):`,
    `Status: ${friendlyStatus}`,
    `Date & Slot: ${formattedSlot}`,
    `Timezone: ${timezoneLabel}`,
    hasVerifiedMeetLink && booking.status !== 'cancelled'
      ? `Google Meet Link: ${booking.meetingLink}`
      : '',
    '',
    `View on your dashboard: ${config.frontendUrl}/dashboard`,
    '',
    'Warm regards,',
    'Deepak & Team Unfoldinn'
  ]
    .filter(Boolean)
    .join('\n');

  const signatureKey = `${booking.status}:${formattedDate}:${booking.preferredTime || ''}:${
    hasVerifiedMeetLink ? booking.meetingLink : ''
  }:${changeSummary}`;
  const hash = crypto.createHash('sha1').update(signatureKey).digest('hex').slice(0, 10);

  const promises = [];
  if (isValidEmailAddress(booking.email)) {
    promises.push(
      sendTransactionalEmail({
        workflow: 'booking_status_update',
        to: booking.email,
        subject,
        html,
        text,
        idempotencyKey: `booking_status_update:${bookingId}:${hash}`,
        metadata: { bookingId, status: booking.status, changeSummary }
      })
    );
  } else {
    promises.push(Promise.resolve({ sent: false, status: 'skipped_invalid_recipient' }));
  }

  // Also notify mentor (Deepak) on reschedule or cancellation
  const adminSubject =
    booking.status === 'cancelled'
      ? `Session cancelled (${shortRef}) — Unfoldinn`
      : `Session schedule updated (${shortRef}) — Unfoldinn`;

  const adminHtml = renderBrandEmailLayout({
    eyebrow: 'MENTOR SCHEDULE UPDATE',
    title:
      booking.status === 'cancelled'
        ? `Session Cancelled (${shortRef})`
        : `Session Rescheduled / Updated (${shortRef})`,
    greeting: 'Hello Deepak,',
    introHtml: `<p style="margin: 0 0 12px 0;">Booking <strong>${shortRef}</strong> with <strong>${escapeHtml(
      booking.name
    )}</strong> has been updated (${escapeHtml(changeSummary)}).</p>`,
    detailsRows: [
      ...detailsRows,
      { label: 'Phone / WhatsApp', value: booking.phone || 'Not provided' }
    ],
    ctaLabel: 'Open Admin Bookings',
    ctaUrl: `${config.frontendUrl}/admin/bookings`
  });

  const adminText = [
    'Hello Deepak,',
    '',
    `Booking (${shortRef}) with ${booking.name} was updated (${changeSummary}):`,
    `Status: ${friendlyStatus}`,
    `Scheduled Slot: ${formattedSlot}`,
    hasVerifiedMeetLink && booking.status !== 'cancelled'
      ? `Google Meet Link: ${booking.meetingLink}`
      : '',
    '',
    `Admin Panel: ${config.frontendUrl}/admin/bookings`
  ]
    .filter(Boolean)
    .join('\n');

  promises.push(
    sendTransactionalEmail({
      workflow: 'booking_status_update_admin',
      to: config.adminEmail,
      replyTo: isValidEmailAddress(booking.email) ? booking.email : config.replyTo,
      subject: adminSubject,
      html: adminHtml,
      text: adminText,
      idempotencyKey: `booking_status_update_admin:${bookingId}:${hash}`,
      metadata: { bookingId, status: booking.status, changeSummary }
    })
  );

  const [userRes] = await Promise.allSettled(promises);
  return userRes.status === 'fulfilled' ? userRes.value : { sent: false };
}

// ---------------------------------------------------------------------------
// 9. Post-Session Follow-Up & 7-Day Action Plan Email
//    Only sends `sharedNotes` and `actionAgreed` — NEVER private `notes`.
// ---------------------------------------------------------------------------
async function sendSevenDayFollowUpEmail(booking) {
  if (!booking || !booking.email) return { sent: false };
  if (!booking.actionAgreed && !booking.sharedNotes) return { sent: false };

  const config = getEmailConfig();
  const bookingId = String(booking.id || booking._id || crypto.randomUUID());
  const shortRef = `#${bookingId.slice(-6).toUpperCase()}`;

  const subject = `Your post-session notes & 7-day action plan (${shortRef}) — Unfoldinn`;

  const followUpBlocks = [];
  if (booking.sharedNotes) {
    followUpBlocks.push(
      `<p style="margin: 0 0 8px 0;"><strong>Key Reflections Shared by Deepak:</strong></p><p style="margin: 0 0 14px 0; white-space: pre-line;">${escapeHtml(
        booking.sharedNotes
      )}</p>`
    );
  }
  if (booking.actionAgreed) {
    followUpBlocks.push(
      `<p style="margin: 0 0 8px 0;"><strong>Agreed 7-Day Action Step:</strong></p><p style="margin: 0; white-space: pre-line;">${escapeHtml(
        booking.actionAgreed
      )}</p>`
    );
  }

  const html = renderBrandEmailLayout({
    eyebrow: 'POST-SESSION FOLLOW-UP',
    title: 'Your Session Reflections & 7-Day Action Step',
    greeting: `Hello ${booking.studentName || booking.name || 'there'},`,
    introHtml: `<p style="margin: 0 0 12px 0;">Thank you for your conversation with Deepak. Here is a summary of the reflections and the 7-day action step agreed during your session.</p>`,
    detailsRows: [
      { label: 'Session Reference', value: shortRef },
      { label: 'Mentee', value: booking.studentName || booking.name },
      { label: '7-Day Check-In Status', value: booking.followUpDone ? 'Completed' : 'In Progress' }
    ],
    calloutTitle: 'Session Takeaways & Next Steps',
    calloutBodyHtml: followUpBlocks.join(''),
    closingHtml: `<p style="margin: 0;">You can reply directly to this email to share your progress with Deepak after trying out your 7-day action step.</p>`,
    ctaLabel: 'View on Dashboard',
    ctaUrl: `${config.frontendUrl}/dashboard`
  });

  const text = [
    `Hello ${booking.studentName || booking.name || 'there'},`,
    '',
    `Here are the reflections and 7-day action plan from your Unfoldinn session (${shortRef}):`,
    '',
    booking.sharedNotes ? `Key Reflections:\n${booking.sharedNotes}\n` : '',
    booking.actionAgreed ? `Agreed 7-Day Action Step:\n${booking.actionAgreed}\n` : '',
    `View your dashboard: ${config.frontendUrl}/dashboard`,
    '',
    'Warm regards,',
    'Deepak & Team Unfoldinn'
  ]
    .filter(Boolean)
    .join('\n');

  const contentHash = crypto
    .createHash('sha1')
    .update(`${booking.sharedNotes || ''}||${booking.actionAgreed || ''}`)
    .digest('hex')
    .slice(0, 10);

  return sendTransactionalEmail({
    workflow: 'booking_followup_plan',
    to: booking.email,
    subject,
    html,
    text,
    idempotencyKey: `booking_followup_plan:${bookingId}:${contentHash}`,
    metadata: { bookingId }
  });
}

// ---------------------------------------------------------------------------
// 10. Verified Payment Success Emails (User Receipt + Deepak Admin Alert)
//     Keyed by verified Cashfree `orderId` so repeated polls/webhooks deduplicate.
// ---------------------------------------------------------------------------
async function sendPaymentSuccessEmails({
  orderId,
  booking,
  subscription,
  transaction,
  user
}) {
  const config = getEmailConfig();
  const recipientEmail =
    (booking && booking.email) ||
    (user && user.email) ||
    (transaction && transaction.customerEmail) ||
    '';
  const recipientName =
    (booking && (booking.name || booking.studentName)) ||
    (user && user.name) ||
    (transaction && transaction.customerName) ||
    'Valued Member';

  const amountVal =
    (transaction && (transaction.paidAmount || transaction.expectedAmount || transaction.amount)) ||
    (booking && (booking.paymentAmount || booking.amount)) ||
    (subscription && (subscription.amountPaid || subscription.pricePaid)) ||
    0;

  const isSubscription = Boolean(subscription);
  const itemDescription = isSubscription
    ? `${subscription.planName || 'Mentorship Pack'} (${subscription.totalCredits || ''} Sessions)`
    : `1-on-1 Mentorship Session (Session #${(booking && booking.sessionNumber) || 1})`;

  const userSubject = `Payment confirmed (${orderId}) — Unfoldinn`;
  const userRows = [
    { label: 'Order Reference', value: orderId },
    { label: 'Payment Status', value: 'Paid & Verified' },
    { label: 'Amount Paid', value: `INR ${amountVal}` },
    { label: 'Plan / Session', value: itemDescription },
    {
      label: 'Date',
      value: new Date().toLocaleDateString('en-IN', {
        timeZone: 'Asia/Kolkata',
        day: 'numeric',
        month: 'short',
        year: 'numeric'
      })
    }
  ];

  if (booking) {
    userRows.push({
      label: 'Preferred Slot',
      value: `${formatPreferredDate(booking.preferredDate)} — ${booking.preferredTime || 'Flexible'}`
    });
  }
  if (subscription) {
    userRows.push({
      label: 'Available Session Credits',
      value: `${subscription.remainingCredits ?? subscription.totalCredits - (subscription.usedCredits || 0)} of ${subscription.totalCredits} credits available`
    });
  }

  const userHtml = renderBrandEmailLayout({
    eyebrow: 'PAYMENT RECEIPT',
    title: 'Your Payment Has Been Confirmed',
    greeting: `Hello ${recipientName},`,
    introHtml: `<p style="margin: 0 0 12px 0;">Thank you for your payment. We have verified your transaction and updated your Unfoldinn account.</p>`,
    detailsRows: userRows,
    calloutTitle: isSubscription ? 'Using Your Mentorship Pack' : 'Your Session Status',
    calloutBodyHtml: isSubscription
      ? `<p style="margin: 0;">Your mentorship credits are now active! You can book 1-on-1 sessions using your pack credits directly from your dashboard.</p>`
      : `<p style="margin: 0;">Your mentorship booking is now confirmed. If you haven't selected your preferred date and time slot yet, you can pick one on the confirmation screen or in your dashboard.</p>`,
    ctaLabel: 'Go to Your Dashboard',
    ctaUrl: `${config.frontendUrl}/dashboard`
  });

  const userText = [
    `Hello ${recipientName},`,
    '',
    'Your payment with Unfoldinn has been verified.',
    `Order Reference: ${orderId}`,
    `Amount Paid: INR ${amountVal}`,
    `Item: ${itemDescription}`,
    '',
    `Access your dashboard: ${config.frontendUrl}/dashboard`,
    '',
    'Warm regards,',
    'Deepak & Team Unfoldinn'
  ].join('\n');

  const adminSubject = `Payment received: INR ${amountVal} (${orderId}) — Unfoldinn`;
  const adminRows = [
    { label: 'Order ID', value: orderId },
    { label: 'Amount Paid', value: `INR ${amountVal}` },
    { label: 'Type', value: isSubscription ? 'Subscription Pack' : '1-on-1 Session Booking' },
    { label: 'Item Details', value: itemDescription },
    { label: 'Customer Name', value: recipientName },
    { label: 'Customer Email', value: recipientEmail || 'Not available' },
    {
      label: 'Customer Phone',
      value:
        (booking && booking.phone) ||
        (user && user.phone) ||
        (transaction && transaction.customerPhone) ||
        'Not available'
    }
  ];

  const adminHtml = renderBrandEmailLayout({
    eyebrow: 'PAYMENT ALERT',
    title: `Verified Payment of INR ${amountVal}`,
    greeting: 'Hello Deepak,',
    introHtml: `<p style="margin: 0 0 12px 0;">A Cashfree payment has been verified on Unfoldinn.</p>`,
    detailsRows: adminRows,
    ctaLabel: 'Open Admin Panel',
    ctaUrl: `${config.frontendUrl}/admin`
  });

  const adminText = [
    'Hello Deepak,',
    '',
    `Verified Payment Received (${orderId}):`,
    `Amount: INR ${amountVal}`,
    `Item: ${itemDescription}`,
    `Customer: ${recipientName} (${recipientEmail || 'N/A'})`,
    '',
    `Admin Panel: ${config.frontendUrl}/admin`
  ].join('\n');

  const promises = [];
  if (isValidEmailAddress(recipientEmail)) {
    promises.push(
      sendTransactionalEmail({
        workflow: 'payment_success_user',
        to: recipientEmail,
        subject: userSubject,
        html: userHtml,
        text: userText,
        idempotencyKey: `payment_success_user:${orderId}`,
        metadata: { orderId, amount: amountVal }
      })
    );
  } else {
    promises.push(Promise.resolve({ sent: false, status: 'skipped_invalid_recipient' }));
  }

  promises.push(
    sendTransactionalEmail({
      workflow: 'payment_success_admin',
      to: config.adminEmail,
      replyTo: isValidEmailAddress(recipientEmail) ? recipientEmail : config.replyTo,
      subject: adminSubject,
      html: adminHtml,
      text: adminText,
      idempotencyKey: `payment_success_admin:${orderId}`,
      metadata: { orderId, amount: amountVal }
    })
  );

  const [userRes, adminRes] = await Promise.allSettled(promises);
  return {
    userEmail: userRes.status === 'fulfilled' ? userRes.value : { sent: false },
    adminEmail: adminRes.status === 'fulfilled' ? adminRes.value : { sent: false }
  };
}

// ---------------------------------------------------------------------------
// 11. Payment Failure Notification Email
// ---------------------------------------------------------------------------
async function sendPaymentFailedEmail({ orderId, booking, transaction, user }) {
  const config = getEmailConfig();
  const recipientEmail =
    (booking && booking.email) ||
    (user && user.email) ||
    (transaction && transaction.customerEmail) ||
    '';
  if (!isValidEmailAddress(recipientEmail)) {
    return { sent: false, status: 'skipped_invalid_recipient' };
  }

  const recipientName =
    (booking && (booking.name || booking.studentName)) ||
    (user && user.name) ||
    (transaction && transaction.customerName) ||
    'there';
  const amountVal =
    (transaction && (transaction.expectedAmount || transaction.amount)) ||
    (booking && (booking.paymentAmount || booking.amount)) ||
    '';

  const subject = `Payment could not be completed (${orderId}) — Unfoldinn`;
  const html = renderBrandEmailLayout({
    eyebrow: 'PAYMENT UPDATE',
    title: 'Your Payment Could Not Be Completed',
    greeting: `Hello ${recipientName},`,
    introHtml: `<p style="margin: 0 0 12px 0;">We noticed that your recent payment attempt on Unfoldinn did not go through. No confirmed charge was applied to your booking.</p>`,
    detailsRows: [
      { label: 'Order Reference', value: orderId },
      { label: 'Amount', value: amountVal ? `INR ${amountVal}` : 'As selected' },
      { label: 'Status', value: 'Payment Unsuccessful' }
    ],
    calloutTitle: 'How to Complete Your Booking',
    calloutBodyHtml: `<p style="margin: 0;">You can retry the payment anytime from your Unfoldinn booking page or reach out to us by replying to this email if you need assistance.</p>`,
    ctaLabel: 'Retry Booking on Unfoldinn',
    ctaUrl: `${config.frontendUrl}/book`
  });

  const text = [
    `Hello ${recipientName},`,
    '',
    `Your recent payment attempt (${orderId}) on Unfoldinn could not be completed.`,
    `You can retry anytime at: ${config.frontendUrl}/book`,
    '',
    'If any amount was debited by your bank, it is typically auto-refunded within 5-7 business days.',
    '',
    'Warm regards,',
    'Deepak & Team Unfoldinn'
  ].join('\n');

  return sendTransactionalEmail({
    workflow: 'payment_failed_user',
    to: recipientEmail,
    subject,
    html,
    text,
    idempotencyKey: `payment_failed_user:${orderId}`,
    metadata: { orderId }
  });
}

/**
 * Security Alert Email for Repeated Failed Logins / Suspicious Activity
 */
async function sendSecurityAlertEmail({ eventType, email, ip, userAgent, details }) {
  const config = getEmailConfig();
  const safeEventType = String(eventType || 'Security Event').replace(/[\r\n]+/g, ' ').trim();
  const safeEmail = String(email || 'unknown').replace(/[\r\n]+/g, ' ').trim();
  const safeDetails = String(details || 'Account temporarily locked for 15 minutes.');
  const subject = `⚠️ Security Alert: ${safeEventType} on Unfoldinn`;

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 580px; margin: 0 auto; padding: 24px; color: #23180F; background: #FAF6EE; border: 1px solid #E3D9C8; border-radius: 12px;">
      <div style="margin-bottom: 20px; border-bottom: 1px solid #E3D9C8; padding-bottom: 12px;">
        <span style="font-size: 11px; font-family: monospace; text-transform: uppercase; letter-spacing: 0.1em; color: #C8792C; font-weight: 600;">Security Monitoring</span>
        <h2 style="margin: 6px 0 0; font-size: 20px; color: #23180F; font-weight: 600;">${escapeHtml(safeEventType)}</h2>
      </div>
      <p style="font-size: 14px; line-height: 1.6; color: #52473D;">
        An automated security threshold was reached on Unfoldinn. Details of the incident:
      </p>
      <table style="width: 100%; border-collapse: collapse; margin: 16px 0; font-size: 13px;">
        <tr>
          <td style="padding: 8px 12px; background: #F1ECE1; font-weight: 600; width: 140px; border: 1px solid #E3D9C8;">Target Email:</td>
          <td style="padding: 8px 12px; background: #FAF6EE; border: 1px solid #E3D9C8;">${escapeHtml(safeEmail)}</td>
        </tr>
        <tr>
          <td style="padding: 8px 12px; background: #F1ECE1; font-weight: 600; border: 1px solid #E3D9C8;">IP Address:</td>
          <td style="padding: 8px 12px; background: #FAF6EE; border: 1px solid #E3D9C8;">${escapeHtml(ip || 'Unknown')}</td>
        </tr>
        <tr>
          <td style="padding: 8px 12px; background: #F1ECE1; font-weight: 600; border: 1px solid #E3D9C8;">Timestamp:</td>
          <td style="padding: 8px 12px; background: #FAF6EE; border: 1px solid #E3D9C8;">${new Date().toISOString()}</td>
        </tr>
        <tr>
          <td style="padding: 8px 12px; background: #F1ECE1; font-weight: 600; border: 1px solid #E3D9C8;">Action Taken:</td>
          <td style="padding: 8px 12px; background: #FAF6EE; border: 1px solid #E3D9C8; color: #B33A3A; font-weight: 600;">${escapeHtml(safeDetails)}</td>
        </tr>
      </table>
      <p style="font-size: 12px; color: #8C7E72; margin-top: 24px; border-top: 1px solid #E3D9C8; padding-top: 12px;">
        This is an automated alert from the Unfoldinn Security Defense System.
      </p>
    </div>
  `;

  const text = [
    `SECURITY ALERT: ${safeEventType}`,
    `Target Email: ${safeEmail}`,
    `IP Address: ${ip || 'Unknown'}`,
    `Timestamp: ${new Date().toISOString()}`,
    `Action Taken: ${safeDetails}`
  ].join('\n');

  return sendTransactionalEmail({
    workflow: 'security_alert_admin',
    to: config.adminEmail,
    subject,
    html,
    text,
    idempotencyKey: `sec_alert:${safeEmail}:${Date.now()}`
  });
}

/**
 * DPDP Act Section 9 Verifiable Parental Consent & Safeguarding Notification Email
 */
async function sendParentalConsentNotificationEmail({
  studentName,
  studentEmail,
  studentAge,
  parentName,
  parentEmail,
  parentPhone
}) {
  if (!parentEmail || !isValidEmailAddress(parentEmail)) return { sent: false };
  const config = getEmailConfig();
  const subject = `Parental Safeguarding & Consent Notice for ${studentName} — Unfoldinn`;

  const html = renderBrandEmailLayout({
    eyebrow: 'UNDER-18 SAFEGUARDING & DPDP NOTICE',
    title: 'Parental Consent & Safeguarding Record',
    greeting: `Dear ${parentName || 'Parent / Guardian'},`,
    introHtml: `<p style="margin: 0 0 12px 0;">This is an official safeguarding and data protection notification under India's <strong>Digital Personal Data Protection (DPDP) Act, 2023</strong>.</p><p style="margin: 0 0 12px 0;">Your child/ward <strong>${escapeHtml(
      studentName
    )}</strong> (Age: ${escapeHtml(
      String(studentAge || 'Under 18')
    )}) has created a mentee profile on <strong>Unfoldinn</strong> (founded by Deepak Sogani, Jaipur) and listed you as their parent/legal guardian with affirmative parental consent.</p>`,
    detailsRows: [
      { label: 'Student Name', value: studentName },
      { label: 'Student Email', value: studentEmail },
      { label: 'Student Age', value: `${studentAge} years (Minor < 18)` },
      { label: 'Parent / Guardian', value: `${parentName} (${parentPhone || 'N/A'})` },
      { label: 'Consent Recorded At', value: new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) }
    ],
    calloutTitle: 'Your Parental Rights Under the DPDP Act (Section 9)',
    calloutBodyHtml: `<p style="margin: 0;">We never conduct behavioral tracking, profiling, or targeted advertising for minors. As a parent/guardian, you have the right to review, correct, or withdraw consent and request complete erasure of ${escapeHtml(
      studentName
    )}'s personal data at any time by replying directly to this email (${escapeHtml(
      config.adminEmail
    )}).</p>`,
    ctaLabel: 'Review Privacy & Safeguarding Policy',
    ctaUrl: `${config.frontendUrl}/privacy-policy#under-18`
  });

  const text = [
    `Dear ${parentName || 'Parent / Guardian'},`,
    '',
    `This is an official safeguarding notice under India's Digital Personal Data Protection (DPDP) Act, 2023.`,
    `${studentName} (Age: ${studentAge}) has registered on Unfoldinn and recorded your parental consent.`,
    '',
    `If you wish to review, update, or withdraw consent / erase this account at any time, please reply to ${config.adminEmail}.`,
    '',
    `Privacy Policy: ${config.frontendUrl}/privacy-policy`
  ].join('\n');

  return sendTransactionalEmail({
    workflow: 'dpdp_parental_consent_notice',
    to: parentEmail,
    subject,
    html,
    text,
    idempotencyKey: `dpdp_parent_notice:${studentEmail}:${parentEmail}`
  });
}

/**
 * DPDP Act Section 6(4) & Section 12 Account Erasure / Consent Withdrawal Confirmation
 */
async function sendAccountErasureConfirmationEmail({ email, name }) {
  if (!email || !isValidEmailAddress(email)) return { sent: false };
  const config = getEmailConfig();
  const subject = 'Confirmation of Consent Withdrawal & Account Erasure — Unfoldinn';

  const html = renderBrandEmailLayout({
    eyebrow: 'DPDP ACT • RIGHT TO ERASURE',
    title: 'Your Personal Data Has Been Erased',
    greeting: `Hello ${name || 'there'},`,
    introHtml: `<p style="margin: 0 0 12px 0;">In accordance with Sections 6(4) and 12 of India's <strong>Digital Personal Data Protection (DPDP) Act, 2023</strong>, we confirm that your consent withdrawal and account erasure request has been processed immediately.</p>`,
    detailsRows: [
      { label: 'Account Email', value: email },
      { label: 'Status', value: 'Personal Profile & Intake Data Erased' },
      { label: 'Processed At', value: new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) }
    ],
    calloutTitle: 'Statutory Retention Note (Section 8(7))',
    calloutBodyHtml: `<p style="margin: 0;">Your personal profile, contact details, and mentoring intake notes have been permanently removed. Where applicable, anonymized financial/tax transaction references are retained solely to comply with Indian tax and accounting laws.</p>`
  });

  const text = [
    `Hello ${name || 'there'},`,
    '',
    `Under India's DPDP Act 2023 (Sections 6(4) & 12), we confirm that your Unfoldinn account (${email}) and personal profile data have been permanently erased.`,
    '',
    'Warm regards,',
    'Deepak Sogani — Grievance & Data Protection Officer, Unfoldinn'
  ].join('\n');

  return sendTransactionalEmail({
    workflow: 'dpdp_account_erasure',
    to: email,
    subject,
    html,
    text,
    idempotencyKey: `dpdp_erasure:${email}:${Date.now()}`
  });
}

module.exports = {
  getEmailConfig,
  isValidEmailAddress,
  sendTransactionalEmail,
  sendEmailOtp,
  sendWelcomeEmail,
  sendContactEmails,
  sendInstitutionEnquiryEmails,
  sendSupportTicketEmails,
  sendNewsletterWelcomeEmail,
  sendBookingConfirmationEmails,
  sendBookingStatusUpdateEmail,
  sendSevenDayFollowUpEmail,
  sendPaymentSuccessEmails,
  sendPaymentFailedEmail,
  sendSecurityAlertEmail,
  sendParentalConsentNotificationEmail,
  sendAccountErasureConfirmationEmail
};
