/**
 * @fileoverview Express application setup — the central wiring file.
 *
 * Configures all middleware, static file serving, view engine, and route mounting.
 * Routes are organized into two groups:
 *
 * **Global routes** (no org scope):
 * - `GET /health` — health check
 * - `GET /` → redirect to `/public/maps/new`
 * - `GET /shared/:code` — shared map (read-only)
 * - `GET /org-canvas/:slug` — org-specific default canvas SVG
 * - Legacy backward-compat redirects (`/maps/*` → `/public/maps/*`)
 * - `/api/organizations` — super admin org API
 * - `/admin` — super admin panel
 *
 * **Org-scoped routes** (`/:orgSlug/*`):
 * - `/:orgSlug/auth/*` — login/logout pages
 * - `/:orgSlug/maps/*` — editor pages
 * - `/:orgSlug/api/auth/*` — login API (for in-editor modal)
 * - `/:orgSlug/api/maps/*` — maps CRUD API
 *
 * Middleware pipeline order:
 * 1. CSP nonce generation
 * 2. Helmet (security headers incl. CSP)
 * 3. Compression
 * 4. Static files + `GET /health` (before the session: no cookie, no sessions.db row)
 * 5. Body parsing (JSON max 100 KB, except the map API which parses its own after auth)
 * 6. Cookie parser
 * 7. Session (SQLite-backed)
 * 8. CSRF protection (double-submit cookie)
 * 9. Flash messages
 * 10. Template locals (CSRF token, env, safeJsonForScript, Turnstile key)
 *
 * @module app
 */
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { Router } from 'express';
import helmet from 'helmet';
import compression from 'compression';
import session from 'express-session';
import cookieParser from 'cookie-parser';
import connectSqlite3 from 'connect-sqlite3';

import env from './config/env.js';
import { doubleCsrfProtection, generateCsrfToken } from './middleware/csrf.js';
import { flashMiddleware } from './middleware/flash.js';
import { resolveOrganization, attachOrgUser } from './middleware/organization.js';
import { apiLimiter, authLimiter, publicPageLimiter } from './middleware/rate-limits.js';
import { authRoutes } from './modules/auth/auth.routes.js';
import { mapRoutes } from './modules/map/map.routes.js';
import { mapApiRoutes } from './modules/map/map.api.routes.js';
import { authApiRoutes } from './modules/auth/auth.api.routes.js';
import { orgApiRoutes } from './modules/organization/organization.api.routes.js';
import { adminRoutes } from './modules/admin/admin.routes.js';
import { adminApiRoutes } from './modules/admin/admin.api.routes.js';
import { welcomeApiRoutes } from './modules/welcome/welcome.api.routes.js';
import { feedbackApiRoutes } from './modules/feedback/feedback.api.routes.js';
import * as MapController from './modules/map/map.controller.js';
import { getOrganizationCanvasBySlug } from './modules/organization/organization.service.js';
import { safeJsonForScript } from './utils/safe-json.js';
import { sanitizeSvg } from './utils/sanitize-svg.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');

const app = express();

// --- Trust Proxy (required behind a reverse proxy for secure cookies + correct IP) ---
if (env.NODE_ENV === 'production') {
  app.set('trust proxy', 1);
}

// --- View Engine ---
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// --- CSP Nonce (must run before Helmet so the nonce is available when CSP header is set) ---
app.use((_req, res, next) => {
  res.locals.cspNonce = crypto.randomBytes(16).toString('base64');
  next();
});

// --- Security ---
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: [
        "'self'",
        "'unsafe-eval'",  // Required by Cloudflare Turnstile (uses eval-like constructs internally)
        (_req: unknown, res: unknown) => `'nonce-${(res as express.Response).locals.cspNonce}'`,
        "https://cdn.jsdelivr.net",
        "https://cdnjs.cloudflare.com",
        "https://unpkg.com",
        "https://challenges.cloudflare.com",
      ],
      styleSrc: [
        "'self'",
        "'unsafe-inline'",
        "https://cdn.jsdelivr.net",
        "https://cdnjs.cloudflare.com",
        "https://fonts.googleapis.com",
      ],
      scriptSrcAttr: ["'unsafe-inline'"],  // Required for legacy onclick/oninput handlers
      fontSrc: ["'self'", "data:", "https://cdn.jsdelivr.net", "https://cdnjs.cloudflare.com", "https://fonts.gstatic.com"],
      imgSrc: ["'self'", "data:", "blob:"],
      frameSrc: ["'self'", "https://challenges.cloudflare.com"],
      connectSrc: ["'self'", "https://cdn.jsdelivr.net", "https://cdnjs.cloudflare.com", "https://challenges.cloudflare.com", "https://fonts.googleapis.com", "https://fonts.gstatic.com"],
    },
  },
}));

app.use(compression());

// --- Static Files & Health Check ---
// Registered before body parsing and the session. Docker probes /health every
// 30 s and each page pulls dozens of assets; every one of those requests used
// to create or touch a row in sessions.db and receive a CSRF cookie.
// Alias /images → /frontend/images so legacy cursor paths (e.g. "images/tools/pen.cur")
// resolve correctly under <base href="/">
// Static files with cache headers (versioned assets use ?v= query strings)
const staticMaxAge = env.NODE_ENV === 'production' ? '7d' : 0;
app.use('/images', express.static(path.join(projectRoot, 'public', 'frontend', 'images'), { maxAge: staticMaxAge }));
app.use(express.static(path.join(projectRoot, 'public'), { maxAge: staticMaxAge }));
// Org-specific static assets (custom defaultCanvas.svg, etc.)
app.use('/org-assets', express.static(path.join(projectRoot, 'public', 'org-assets'), { maxAge: staticMaxAge }));

/** Health check */
app.get('/health', (_req, res) => {
  // Registered before the session/locals middleware that sets no-store for
  // every page, so it sets the header itself — a cached "ok" hides an outage.
  res.setHeader('Cache-Control', 'no-store');
  res.json({ status: 'ok' });
});

// --- Body Parsing ---
// JSON bodies are small everywhere except map saves (content up to 25 MB).
// The map API parses its own body after requireAuth (map.api.routes.ts), so an
// anonymous caller can no longer make the server parse 30 MB on any URL.
const MAP_API_PATH = /^\/[^/]+\/api\/maps(?:\/|$)/;
const smallJsonParser = express.json({ limit: '100kb' });
app.use((req, res, next) => {
  if (MAP_API_PATH.test(req.path)) {
    next();
    return;
  }
  smallJsonParser(req, res, next);
});
app.use(express.urlencoded({ extended: false, limit: '1mb' }));
app.use(cookieParser(env.SESSION_SECRET));

// --- Session ---
const SQLiteStore = connectSqlite3(session);
app.use(session({
  store: new (SQLiteStore as any)({
    db: 'sessions.db',
    dir: process.env.SESSION_DB_DIR || projectRoot,
  }),
  secret: env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    secure: env.NODE_ENV === 'production',
    sameSite: 'strict',
    maxAge: 30 * 24 * 60 * 60 * 1000, // 30 days
  },
  rolling: true, // Reset expiry on each request
}));

// --- Absolute Session Expiry (30 days, regardless of rolling maxAge) ---
const ABSOLUTE_SESSION_MAX_AGE = 30 * 24 * 60 * 60 * 1000;
app.use((req, _res, next) => {
  if (req.session) {
    if (!req.session.createdAt) {
      req.session.createdAt = Date.now();
    } else if (Date.now() - req.session.createdAt > ABSOLUTE_SESSION_MAX_AGE) {
      // regenerate() destroys the expired session AND issues a fresh anonymous one,
      // so req.session stays a real Session object (id/touch/save) for downstream
      // middleware. Replacing it with a plain object breaks express-session's
      // res.end wrapper (req.session.touch is not a function → hung response).
      req.session.regenerate((err) => {
        if (err) return next(err);
        req.session.createdAt = Date.now();
        next();
      });
      return;
    }
  }
  next();
});

// --- CSRF Protection ---
app.use(doubleCsrfProtection);

// --- Flash Messages ---
app.use(flashMiddleware);

// --- Make CSRF token + environment available to all views ---
app.use((req, res, next) => {
  // v4: silently regenerates when the existing cookie token is stale (e.g. after login)
  res.locals.csrfToken = generateCsrfToken(req, res);
  res.locals.env = env.NODE_ENV;
  res.locals.sourceUrl = env.SOURCE_URL;
  res.locals.safeJsonForScript = safeJsonForScript;
  res.locals.turnstileSiteKey = env.TURNSTILE_SITE_KEY || '';
  // Prevent Safari bfcache from serving stale pages with expired CSRF tokens
  res.setHeader('Cache-Control', 'no-store');
  next();
});

// ============================================================
// GLOBAL ROUTES (no org scope)
// ============================================================

/** Root redirect → default organization */
app.get('/', (_req, res) => {
  res.redirect('/public/maps/new');
});

/** Shared map view (global — renders with the map's org config) */
app.get('/shared/:code', publicPageLimiter, MapController.viewSharedMap);

/** Shared map thumbnail as PNG (for og:image social previews) */
app.get('/shared/:code/thumbnail.png', publicPageLimiter, MapController.sharedMapThumbnail);

/** Edit a copy of a shared map (global — opens the editor without a map id) */
app.get('/shared/:code/copy', publicPageLimiter, MapController.copySharedMap);

/** Serve org-specific default canvas SVG from database */
app.get('/org-canvas/:slug', publicPageLimiter, async (req, res) => {
  const svg = await getOrganizationCanvasBySlug(req.params.slug as string);
  if (!svg) {
    res.status(404).json({ error: 'No custom canvas found' });
    return;
  }
  res.setHeader('Content-Type', 'image/svg+xml');
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.send(sanitizeSvg(svg));
});

// --- Legacy backward-compat redirects ---
app.get('/maps/new', (_req, res) => {
  res.redirect(301, '/public/maps/new');
});
app.get('/maps/shared/:code', (req, res) => {
  res.redirect(301, `/shared/${req.params.code as string}`);
});
app.get('/maps/:id/edit', (req, res) => {
  res.redirect(301, `/public/maps/${req.params.id as string}/edit`);
});
app.get('/maps', (_req, res) => {
  res.redirect(301, '/public/maps/new');
});

// --- Global admin API (super admin only, needs global user attachment) ---
// The orgApiRoutes handles its own auth via requireAuth which needs org context.
// For global admin routes, we use a simpler auth check inside the routes themselves.
app.use('/api/organizations', orgApiRoutes);

// --- Admin panel (super admin only, server-rendered pages + API) ---
app.use('/admin/api', adminApiRoutes);
app.use('/admin', adminRoutes);

// ============================================================
// ORG-SCOPED ROUTES (/:orgSlug/*)
// ============================================================

const orgRouter = Router({ mergeParams: true });

// Rate limiters inside org router (paths are relative to org mount)
orgRouter.use('/api/', apiLimiter);
orgRouter.use('/auth/login', authLimiter);
orgRouter.use('/auth/verify', authLimiter);
orgRouter.use('/api/auth/login', authLimiter);
orgRouter.use('/api/auth/verify', authLimiter);

// Org-scoped route modules
orgRouter.use('/auth', authRoutes);
orgRouter.use('/maps', mapRoutes);
orgRouter.use('/api/maps', mapApiRoutes);
orgRouter.use('/api/auth', authApiRoutes);
orgRouter.use('/api/feedback', feedbackApiRoutes);
orgRouter.use('/api', welcomeApiRoutes);

// Org landing page → redirect to editor
orgRouter.get('/', (_req, res) => {
  res.redirect(`/${res.locals.orgSlug}/maps/new`);
});

// Mount org router with org resolution + user attachment
app.use('/:orgSlug', resolveOrganization, attachOrgUser, orgRouter);

/**
 * Whether a request targets the JSON API (`/:orgSlug/api/...`).
 * API callers parse the response with `response.json()`, so they must never
 * get the HTML error page — that surfaced as "Unexpected token '<'".
 */
const API_PATH = /^\/[^/]+\/api(?:\/|$)/;

// --- 404 Handler ---
app.use((req, res) => {
  if (API_PATH.test(req.path)) {
    res.status(404).json({ error: 'Not found' });
    return;
  }
  res.status(404).render('error', {
    title: 'Not Found',
    message: 'The page you are looking for does not exist.',
    status: 404,
  });
});

// --- Global Error Handler ---
app.use((err: any, req: express.Request, res: express.Response, _next: express.NextFunction) => {
  // CSRF token errors — expected from bots/expired tokens, don't pollute logs
  if (err.code === 'EBADCSRFTOKEN') {
    const isApiRequest = API_PATH.test(req.path) || req.headers['x-csrf-token'];
    if (isApiRequest) {
      res.status(403).json({ error: 'Invalid CSRF token. Please refresh and try again.', code: 'session_expired' });
      return;
    }
    // Form submissions get redirected back so the page loads a fresh CSRF token
    res.locals.setFlash?.('danger', 'Your session has expired. Please try again.');
    const orgSlug = res.locals.orgSlug || 'public';
    req.session.save(() => res.redirect(`/${orgSlug}/maps/new`));
    return;
  }

  const status = err.status || 500;

  // Client errors (e.g. body-parser's 413 for an oversized body) are the caller's
  // fault: one line is enough, a stack trace only for real server errors.
  if (status < 500) {
    console.warn(`[${status}] ${req.method} ${req.originalUrl}: ${err.message}`);
  } else {
    console.error('Unhandled error:', err);
  }

  if (API_PATH.test(req.path)) {
    res.status(status).json({ error: apiErrorMessage(err, status), ...(status === 413 && { code: 'too_large' }) });
    return;
  }

  res.status(status).render('error', {
    title: 'Error',
    message: env.NODE_ENV === 'production' ? 'Something went wrong.' : err.message,
    status,
  });
});

/**
 * User-facing message for an error on an API route.
 *
 * Body-parser errors get a readable text instead of their internal wording;
 * other client errors only expose their message when the error says it is safe
 * (`expose`, set by http-errors); server errors never leak details in production.
 *
 * @param err - The error passed to the error handler
 * @param status - The HTTP status that will be sent
 * @returns Message for the `{ error }` JSON body
 */
function apiErrorMessage(err: { type?: string; expose?: boolean; message?: string }, status: number): string {
  if (status === 413) return 'The request is too large.';
  if (err.type === 'entity.parse.failed') return 'The request body is not valid JSON.';
  if (status < 500) return err.expose && err.message ? err.message : 'Bad request.';
  return env.NODE_ENV === 'production' ? 'Something went wrong.' : (err.message || 'Something went wrong.');
}

export default app;
