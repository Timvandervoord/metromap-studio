/**
 * @fileoverview Zod validation schema for user feedback submissions.
 *
 * @module modules/feedback/feedback.schemas
 */
import { z } from 'zod';

/** Maximum length of a feedback message in characters. */
export const MAX_FEEDBACK_LENGTH = 5000;

/**
 * Feedback submission payload.
 *
 * `message` is trimmed and must be non-empty. `email` is optional — logged-in
 * users are identified through their session, anonymous visitors may leave an
 * address so we can reply. An empty string is accepted (the form always posts
 * the field) and treated as "not provided". Unknown keys are stripped, which
 * also removes the `cf-turnstile-response` field the form sends alongside.
 */
export const feedbackSchema = z.object({
  message: z
    .string()
    .trim()
    .min(1, 'Message is required')
    .max(MAX_FEEDBACK_LENGTH, `Message is too long (max ${MAX_FEEDBACK_LENGTH} characters)`),
  email: z.email('Invalid email address').optional().or(z.literal('')),
});

/** Parsed and validated feedback input. */
export type FeedbackInput = z.infer<typeof feedbackSchema>;
