/**
 * @fileoverview Feedback JSON API route for the in-editor feedback modal.
 *
 * Mounted under `/:orgSlug/api/feedback` via the org-scoped router in `app.ts`.
 * Open to anonymous visitors — anyone who can reach the editor can report a bug
 * — so it carries the same protection stack as the login API.
 *
 * Security layers:
 * - CSRF token required (`X-CSRF-Token` header)
 * - Cloudflare Turnstile CAPTCHA (when configured)
 * - Per-IP rate limiting (5 submissions per 15 min) on top of the global apiLimiter
 *
 * @module modules/feedback/feedback.api.routes
 * @requires {@link module:modules/feedback/feedback.service} - Destination lookup and delivery
 * @requires {@link module:middleware/email-rate-limit} - Per-IP rate limiting
 * @requires {@link module:middleware/turnstile} - CAPTCHA verification
 */
import { Router, Request, Response } from 'express';
import * as FeedbackService from './feedback.service.js';
import { feedbackSchema } from './feedback.schemas.js';
import { checkFeedbackRateLimit } from '../../middleware/email-rate-limit.js';
import { verifyTurnstileToken } from '../../middleware/turnstile.js';

/** Router with `mergeParams` to access `:orgSlug` from the parent router. */
export const feedbackApiRoutes = Router({ mergeParams: true });

/**
 * POST /api/feedback — Submit feedback, delivered by email.
 *
 * The reply address is taken from the session when the visitor is logged in;
 * otherwise the optional `email` field is used.
 *
 * @param req.body.message - The feedback message (1–5000 characters)
 * @param req.body.email - Optional reply address for anonymous visitors
 * @returns {{ success: true }} on success, or {{ error: string }} with status
 *   400 (invalid input), 403 (CAPTCHA), 429 (rate limited), 503 (not configured)
 */
feedbackApiRoutes.post('/', async (req: Request, res: Response) => {
  const result = feedbackSchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({ error: result.error.issues[0].message });
    return;
  }

  // Verify Turnstile CAPTCHA (skip if not configured)
  const turnstileToken = (req.body as Record<string, string>)['cf-turnstile-response'] || '';
  if (!await verifyTurnstileToken(turnstileToken, req.ip)) {
    res.status(403).json({ error: 'CAPTCHA verification failed. Please try again.' });
    return;
  }

  // Checked before the rate limiter so probing an unconfigured instance
  // cannot burn a legitimate visitor's submission budget.
  if (!await FeedbackService.getFeedbackEmail()) {
    res.status(503).json({ error: 'Feedback is not available.' });
    return;
  }

  const rateCheck = checkFeedbackRateLimit(req.ip || 'unknown');
  if (!rateCheck.allowed) {
    res.status(429).json({
      error: `Too many feedback submissions. Try again in ${rateCheck.retryAfterSeconds} seconds.`,
    });
    return;
  }

  try {
    await FeedbackService.sendFeedback({
      message: result.data.message,
      submitterEmail: res.locals.user?.email ?? (result.data.email || null),
      orgSlug: res.locals.organization?.slug ?? 'unknown',
    });
    res.json({ success: true });
  } catch (err) {
    console.error('Feedback submission failed:', err);
    res.status(500).json({ error: 'Failed to send feedback. Please try again.' });
  }
});
