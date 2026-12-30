/**
 * @fileoverview Simple flash message middleware using express-session.
 *
 * Implements the flash message pattern: messages are stored in the session
 * on one request and consumed (read + cleared) on the next. This is used
 * for POST-Redirect-GET (PRG) flows in the admin panel.
 *
 * Exposes two helpers:
 * - `res.locals.setFlash(type, message)` — store a message for the next request
 * - `res.locals.flash` — object with flash messages from the previous request
 *
 * @module middleware/flash
 */
import { Request, Response, NextFunction } from 'express';

/**
 * Attach flash helper methods to `res.locals` for EJS templates.
 *
 * On each request, reads any pending flash messages from the session into
 * `res.locals.flash`, then clears them from the session. Also provides
 * `res.locals.setFlash()` for controllers to set new messages.
 *
 * @middleware
 * @param req - Express Request with session
 * @param res - Express Response. Sets `res.locals.flash` and `res.locals.setFlash`.
 * @param next - Next middleware in the chain
 *
 * @example
 * ```typescript
 * // In a controller (after flash middleware):
 * res.locals.setFlash('success', 'Organization created.');
 * req.session.save(() => res.redirect('/admin/organizations'));
 *
 * // In EJS template:
 * // <% if (flash.success) { %><div class="alert alert-success"><%= flash.success[0] %></div><% } %>
 * ```
 */
export function flashMiddleware(req: Request, res: Response, next: NextFunction): void {
  // Initialize flash storage in session if needed
  if (!req.session.flash) {
    req.session.flash = {};
  }

  /**
   * Set a flash message.
   */
  res.locals.setFlash = (type: string, message: string) => {
    // flash is always initialized: line 40 + line 56 guarantee it exists
    if (!req.session.flash![type]) req.session.flash![type] = [];
    req.session.flash![type].push(message);
  };

  /**
   * Read and clear flash messages for templates.
   */
  res.locals.flash = req.session.flash || {};
  req.session.flash = {};

  next();
}
