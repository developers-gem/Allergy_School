// @ts-check
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import nodemailer from 'nodemailer';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';

/**
 * Email delivery. Subjects and bodies are deliberately generic: no student names, allergens or
 * medical details ever appear in email. In tests, messages are captured in `outbox`.
 */

/** @type {{ to: string, subject: string, text: string, html: string }[]} */
export const outbox = [];

let transport;
function getTransport() {
  if (!transport) {
    const e = env();
    transport = nodemailer.createTransport({
      host: e.SMTP_HOST,
      port: e.SMTP_PORT,
      secure: e.SMTP_SECURE,
      auth: e.SMTP_USER ? { user: e.SMTP_USER, pass: e.SMTP_PASSWORD } : undefined,
    });
  }
  return transport;
}

const escapeHtml = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );

/**
 * @param {{ to: string, subject: string, heading: string, paragraphs: string[], action?: { label: string, url: string } }} msg
 */
export async function sendMail(msg) {
  const lines = [...msg.paragraphs, ...(msg.action ? [`${msg.action.label}: ${msg.action.url}`] : [])];
  const text = `${msg.heading}\n\n${lines.join('\n\n')}\n\n— Allergy School`;
  const html = `<div style="font-family:Arial,sans-serif;color:#0F1B2D;max-width:560px"><h1 style="font-size:20px">${escapeHtml(msg.heading)}</h1>${msg.paragraphs
    .map((p) => `<p>${escapeHtml(p)}</p>`)
    .join('')}${
    msg.action
      ? `<p><a href="${escapeHtml(msg.action.url)}" style="background:#16305A;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none">${escapeHtml(msg.action.label)}</a></p>`
      : ''
  }<p style="color:#45556C;font-size:13px">Allergy School</p></div>`;
  const mail = { to: msg.to, subject: msg.subject, text, html };
  if (env().isTest) {
    outbox.push(mail);
    return;
  }
  try {
    if (env().MAIL_TRANSPORT === 'file') {
      // Development/e2e only (refused in production): lets local tools read links without an SMTP server.
      const dir = resolve(env().MAIL_FILE_DIR);
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- operator-configured directory
      await mkdir(dir, { recursive: true });
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- server-generated file name
      await writeFile(
        join(dir, `${Date.now()}-${randomUUID()}.json`),
        JSON.stringify({ ...mail, sentAt: new Date() }),
      );
      return;
    }
    await getTransport().sendMail({ from: env().MAIL_FROM, ...mail });
  } catch (err) {
    // Delivery failure must not leak whether an account exists; it is logged for operators.
    logger.error({ err: { message: err.message }, subject: msg.subject }, 'Email delivery failed');
  }
}

export const emails = {
  verifyEmail: (to, url) =>
    sendMail({
      to,
      subject: 'Confirm your email address',
      heading: 'Confirm your email address',
      paragraphs: [
        'Confirm this email address to finish setting up your Allergy School account. The link expires in 24 hours.',
      ],
      action: { label: 'Confirm email', url },
    }),
  resetPassword: (to, url) =>
    sendMail({
      to,
      subject: 'Reset your password',
      heading: 'Reset your password',
      paragraphs: [
        'We received a request to reset your Allergy School password. The link expires in 1 hour. If you did not request this, you can ignore this email.',
      ],
      action: { label: 'Choose a new password', url },
    }),
  invitation: (to, schoolName, url) =>
    sendMail({
      to,
      subject: 'You have been invited to Allergy School',
      heading: `Join ${schoolName} on Allergy School`,
      paragraphs: [`${schoolName} has invited you to Allergy School. The invitation expires in 7 days.`],
      action: { label: 'Accept invitation', url },
    }),
  passwordChanged: (to) =>
    sendMail({
      to,
      subject: 'Your password was changed',
      heading: 'Your password was changed',
      paragraphs: [
        'Your Allergy School password was changed and other sessions were signed out. If this was not you, reset your password and contact your school administrator.',
      ],
    }),
  /** Deliberately generic: no student, allergen or family details. */
  escalationOpened: (to, schoolName, url) =>
    sendMail({
      to,
      subject: 'A cafeteria review needs the nurse',
      heading: 'A cafeteria review needs the nurse',
      paragraphs: [
        `Cafeteria staff at ${schoolName} escalated a food review to the nurse. Sign in to see it.`,
      ],
      action: { label: 'Open escalations', url },
    }),
  reviewWaiting: (to, schoolName, url) =>
    sendMail({
      to,
      subject: 'An update is waiting for review',
      heading: 'An update is waiting for review',
      paragraphs: [`A family at ${schoolName} submitted an allergy update. Sign in to review it.`],
      action: { label: 'Open the review queue', url },
    }),
  changeRequestDecided: (to, schoolName, url) =>
    sendMail({
      to,
      subject: 'Your update was reviewed',
      heading: 'Your update was reviewed',
      paragraphs: [
        `The school nurse at ${schoolName} reviewed an update you sent. Sign in to see the result.`,
      ],
      action: { label: 'Open Allergy School', url },
    }),
  plansDueForReview: (to, schoolName, dueCount, expiredCount, url) =>
    sendMail({
      to,
      subject: 'Emergency plans need review',
      heading: 'Emergency plans need review',
      paragraphs: [
        `${schoolName}: ${dueCount} emergency plan(s) reach their review date within 30 days and ${expiredCount} have passed it.`,
        'Sign in to see which plans need attention.',
      ],
      action: { label: 'Open plan reviews', url },
    }),
  sessionAlert: (to) =>
    sendMail({
      to,
      subject: 'Security alert for your account',
      heading: 'We signed out a session',
      paragraphs: [
        'A previously used sign-in token was presented again, so we signed out that session as a precaution. If you did not expect this, change your password.',
      ],
    }),
};
