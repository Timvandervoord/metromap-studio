/**
 * @fileoverview Shared SMTP mail transport.
 *
 * Provides the single nodemailer transport for the whole application plus a thin
 * `sendMail()` wrapper. Outside production nothing is delivered: the message is
 * logged to the console instead, so local development and the test suite never
 * need a reachable SMTP server.
 *
 * @module utils/mailer
 * @requires {@link module:config/env} - SMTP host/credentials and NODE_ENV
 */
import nodemailer from 'nodemailer';
import env from '../config/env.js';

/** Nodemailer SMTP transport configured from environment variables. */
const transporter = nodemailer.createTransport({
  host: env.SMTP_HOST,
  port: env.SMTP_PORT,
  secure: env.SMTP_PORT === 465,
  auth: {
    user: env.SMTP_USER,
    pass: env.SMTP_PASS,
  },
});

/** A single outgoing message. The sender is always `SMTP_FROM`. */
export interface MailOptions {
  /** Recipient email address. */
  to: string;
  /** Subject line. */
  subject: string;
  /** Plain-text body (always required, also when `html` is given). */
  text: string;
  /** Optional HTML body. */
  html?: string;
  /** Optional Reply-To address. */
  replyTo?: string;
}

/**
 * Mask an email address for logging: `tim@school.example` → `t***@school.example`.
 *
 * Production logs live indefinitely in the container log, so they must not hold
 * a list of everyone who logged in. The domain stays visible because it is what
 * you need when diagnosing delivery problems (one provider bouncing, etc.).
 *
 * @param address - Email address (anything without an `@` is fully masked)
 * @returns The masked address
 */
export function maskEmail(address: string): string {
  const at = address.lastIndexOf('@');
  if (at < 1) return '***';
  return `${address[0]}***${address.slice(at)}`;
}

/**
 * Send an email through the shared SMTP transport.
 *
 * In any non-production environment the message is written to the console and
 * no SMTP connection is opened.
 *
 * @param options - Recipient, subject and body of the message
 * @returns Resolves once the message has been handed to the SMTP server
 * @throws {Error} If SMTP delivery fails in production; the message holds only the masked recipient
 */
export async function sendMail(options: MailOptions): Promise<void> {
  if (env.NODE_ENV !== 'production') {
    console.log(`\n[DEV] Mail to ${options.to} — ${options.subject}\n${options.text}\n`);
    return;
  }

  try {
    const info = await transporter.sendMail({
      from: env.SMTP_FROM,
      to: options.to,
      subject: options.subject,
      text: options.text,
      ...(options.html ? { html: options.html } : {}),
      ...(options.replyTo ? { replyTo: options.replyTo } : {}),
    });
    console.log(`[Mail] Sent to ${maskEmail(options.to)} (messageId: ${info.messageId})`);
  } catch (err) {
    // Nodemailer errors carry the recipient (`rejected`, SMTP response text), and
    // callers log what we throw — so only a masked, flattened error leaves here.
    const masked = maskEmail(options.to);
    const reason = (err instanceof Error ? err.message : String(err)).split(options.to).join(masked);
    const smtp = err as { code?: string; responseCode?: number };
    const failure = new Error(
      `Mail delivery to ${masked} failed` +
      `${smtp.code ? ` [${smtp.code}${smtp.responseCode ? ` ${smtp.responseCode}` : ''}]` : ''}: ${reason}`,
    );
    console.error(`[Mail] ${failure.message}`);
    throw failure;
  }
}
