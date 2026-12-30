/**
 * @fileoverview Authentication page routes — form-based login flow.
 *
 * Mounted under `/:orgSlug/auth/` via the org-scoped router in `app.ts`.
 * These routes serve EJS pages for the traditional login flow. The API
 * equivalent (JSON responses for the in-editor modal) is `auth.api.routes.ts`.
 *
 * Rate limited by `authLimiter` (15 req/15 min per IP) applied at the org router level.
 *
 * @module modules/auth/auth.routes
 * @requires {@link module:modules/auth/auth.controller} - Route handlers
 */
import { Router } from 'express';
import * as AuthController from './auth.controller.js';

export const authRoutes = Router();

/** GET /auth/login — Show login form */
authRoutes.get('/login', AuthController.showLogin);

/** POST /auth/login — Request OTP code */
authRoutes.post('/login', AuthController.requestOtp);

/** POST /auth/verify — Verify OTP code */
authRoutes.post('/verify', AuthController.verifyOtp);

/** POST /auth/logout — Destroy session */
authRoutes.post('/logout', AuthController.logout);
