/**
 * @fileoverview Feedback service — resolves the destination address and sends the mail.
 *
 * Feedback is never persisted; it is emailed to a single address that is global
 * to the installation. That address lives in the **default organization's**
 * config (`feedbackEmail`), so feedback submitted from any organization ends up
 * in the same mailbox and only one admin form exposes the setting.
 *
 * @module modules/feedback/feedback.service
 * @requires {@link module:modules/organization/organization.service} - Default org lookup + config parsing
 * @requires {@link module:utils/mailer} - Shared SMTP transport
 */
import { getDefaultOrganization, parseOrgConfig } from '../organization/organization.service.js';
import { sendMail } from '../../utils/mailer.js';

/** Config key holding the feedback destination address on the default organization. */
export const FEEDBACK_EMAIL_KEY = 'feedbackEmail';

/**
 * Get the configured feedback destination address.
 *
 * @returns The address, or `null` when feedback is not configured (feature disabled)
 */
export async function getFeedbackEmail(): Promise<string | null> {
  const org = await getDefaultOrganization();
  if (!org) return null;

  const value = parseOrgConfig(org.config)[FEEDBACK_EMAIL_KEY];
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/**
 * Send a feedback submission to the configured address.
 *
 * @param input - The submission
 * @param input.message - The user's message (already validated and trimmed)
 * @param input.submitterEmail - Reply address, or `null` for anonymous submissions
 * @param input.orgSlug - Slug of the organization the feedback was submitted from
 * @throws {Error} If feedback is not configured, or SMTP delivery fails in production
 */
export async function sendFeedback(input: {
  message: string;
  submitterEmail: string | null;
  orgSlug: string;
}): Promise<void> {
  const to = await getFeedbackEmail();
  if (!to) {
    throw new Error('Feedback email is not configured');
  }

  const text = [
    'New feedback submitted via MetroMap Studio.',
    '',
    `Organization: ${input.orgSlug}`,
    `From: ${input.submitterEmail ?? 'anonymous'}`,
    `Date: ${new Date().toISOString()}`,
    '',
    'Message:',
    input.message,
  ].join('\n');

  await sendMail({
    to,
    subject: 'MetroMap Studio — Feedback',
    text,
    ...(input.submitterEmail ? { replyTo: input.submitterEmail } : {}),
  });
}
