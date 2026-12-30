/**
 * @fileoverview Client-side bridge between the modern application shell and
 * the legacy MetroMap rendering engine.
 *
 * This orchestrator runs in the browser and is the only client-side TypeScript
 * file compiled by `tsconfig.client.json` → `public/js/map-orchestrator.js`.
 * It is loaded in `editor-footer.ejs` with a CSP nonce.
 *
 * Responsibilities:
 * - Poll for `window.MetroMapEngine` and mount the legacy engine with org config overrides
 * - Handle Save/Share button events (save modal for new maps, silent PUT for existing)
 * - Generate PNG thumbnails from SVG canvas on save
 * - Communicate with org-scoped backend API (`/:orgSlug/api/maps`)
 * - Gate save/share actions behind authentication (show login modal if unauthenticated)
 * - Manage the dashboard modal (fetch + render user maps as thumbnail cards)
 * - Manage the in-editor login modal (two-step OTP flow)
 * - Maintain scroll area dimensions for the zoomed canvas
 *
 * Server-injected globals consumed (set in `editor-footer.ejs`):
 * - `window.__ORG_SLUG__` — current organization slug
 * - `window.__ORG_CONFIG__` — org-specific config overrides
 * - `window.__INITIAL_DATA__` — map content for editing/viewing
 * - `window.__USER__` — authenticated user or null
 * - `window.__CSRF_TOKEN__` — CSRF token for API requests
 * - `window.__MAP_ID__` — current map ID (undefined for new maps)
 * - `window.__READ_ONLY__` — true for shared map view
 *
 * @module client/map-orchestrator
 */

declare const Toastify: any;
declare const bootstrap: any;
declare const i18next: any;

// ============================================================
// TRANSLATION
// ============================================================

/**
 * Translate a key for text rendered from JavaScript.
 *
 * Static markup is translated by `updatePageContentWithi18n()` through
 * `class="i18n_*"`; this helper covers strings created at runtime (toasts,
 * inline error messages). Falls back to the supplied text while i18next is
 * still loading or when the key is missing from the active locale.
 *
 * @param key - Locale key, e.g. `'i18n_feedback_sent'`.
 * @param fallback - Text to use when no translation is available.
 * @returns The translated string, or `fallback`.
 */
function t(key: string, fallback: string): string {
  if (typeof i18next === 'undefined' || !i18next.isInitialized) return fallback;
  const translated = i18next.t(key);
  return translated && translated !== key ? translated : fallback;
}

// ============================================================
// ORG-AWARE URL HELPERS
// ============================================================

/**
 * Build the API base path for the current organization.
 *
 * Falls back to `'public'` when `__ORG_SLUG__` is not set (should not happen
 * in practice since the server always injects it).
 *
 * @returns Path like `'/my-school/api'` or `'/public/api'`.
 */
function apiBase(): string {
  return `/${window.__ORG_SLUG__ || 'public'}/api`;
}

/**
 * Build the maps page base path for the current organization.
 *
 * @returns Path like `'/my-school/maps'` or `'/public/maps'`.
 */
function mapsBase(): string {
  return `/${window.__ORG_SLUG__ || 'public'}/maps`;
}

// ============================================================
// TOAST NOTIFICATIONS
// ============================================================

/**
 * Show a toast notification using the Toastify library.
 *
 * @param text - Message to display.
 * @param type - Visual style: green for success, red for error, blue for info.
 */
function showToast(text: string, type: 'success' | 'error' | 'info' = 'info'): void {
  const bgMap = { success: '#198754', error: '#dc3545', info: '#0d6efd' };
  const duration = type === 'error' ? 8000 : 3000;

  // Toastify comes from a CDN. When it did not load (network, SRI mismatch),
  // calling it threw a ReferenceError in the middle of save/share; show a plain
  // banner instead so the user still gets the message.
  if (typeof Toastify === 'undefined') {
    const toast = document.createElement('div');
    toast.className = 'mm-fallback-toast';
    toast.setAttribute('role', 'status');
    toast.textContent = text;
    Object.assign(toast.style, {
      position: 'fixed', top: '16px', left: '50%', transform: 'translateX(-50%)',
      zIndex: '2147483647', maxWidth: '90vw', padding: '12px 20px', borderRadius: '6px',
      background: bgMap[type], color: '#fff', font: '14px/1.4 system-ui, sans-serif',
      boxShadow: '0 4px 12px rgba(0,0,0,.2)',
    });
    document.body.appendChild(toast);
    setTimeout(() => toast.remove(), duration);
    return;
  }

  Toastify({
    text,
    duration,
    gravity: 'top',
    position: 'center',
    style: { background: bgMap[type] },
    stopOnFocus: true,
  }).showToast();
}

/**
 * Escape HTML entities to prevent XSS in dynamically rendered dashboard cards.
 *
 * Safe in text content AND in quoted attribute values. The earlier version
 * (`textContent` → `innerHTML`) left quotes alone, so a map title such as
 * `x" onmouseover="…` broke out of `alt="…"` / `data-map-title="…"` — reachable
 * by saving a copy of someone else's shared map with its prefilled title.
 *
 * @param text - Untrusted text (e.g. map title from the API).
 * @returns HTML-safe string.
 */
function escapeHtml(text: string): string {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ============================================================
// SAVE MODAL
// ============================================================

/**
 * Show the save modal and wait for the user to confirm or cancel.
 * @param currentTitle - Pre-fill title value
 * @param currentDescription - Pre-fill description value
 * @returns The entered title and description, or null if cancelled
 */
function showSaveModal(
  currentTitle?: string,
  currentDescription?: string,
): Promise<{ title: string; description: string } | null> {
  return new Promise((resolve) => {
    const modalEl = document.getElementById('saveMapModal')!;
    const titleInput = document.getElementById('save-map-title') as HTMLInputElement;
    const descInput = document.getElementById('save-map-description') as HTMLTextAreaElement;
    const confirmBtn = document.getElementById('save-map-confirm')!;
    const errorEl = document.getElementById('save-map-error')!;

    // Pre-fill
    titleInput.value = currentTitle || 'Untitled Map';
    descInput.value = currentDescription || '';
    errorEl.classList.add('d-none');

    const modal = new bootstrap.Modal(modalEl);
    let confirmed = false;

    /** Clean up event listeners */
    const cleanup = () => {
      confirmBtn.removeEventListener('click', onConfirm);
      titleInput.removeEventListener('keydown', onKeydown);
      modalEl.removeEventListener('hidden.bs.modal', onHidden);
    };

    /** Handle confirm button click */
    const onConfirm = () => {
      const title = titleInput.value.trim();
      if (!title) {
        errorEl.textContent = 'Title is required.';
        errorEl.classList.remove('d-none');
        return;
      }
      confirmed = true;
      modal.hide();
      cleanup();
      resolve({ title, description: descInput.value.trim() });
    };

    /** Handle Enter key in title field */
    const onKeydown = (e: Event) => {
      if ((e as KeyboardEvent).key === 'Enter') {
        e.preventDefault();
        onConfirm();
      }
    };

    /** Handle modal close without confirming */
    const onHidden = () => {
      if (!confirmed) {
        cleanup();
        resolve(null);
      }
    };

    confirmBtn.addEventListener('click', onConfirm);
    titleInput.addEventListener('keydown', onKeydown);
    modalEl.addEventListener('hidden.bs.modal', onHidden);
    modal.show();

    // Focus title input after modal animation
    modalEl.addEventListener('shown.bs.modal', () => titleInput.focus(), { once: true });
  });
}

// ============================================================
// THUMBNAIL GENERATION
// ============================================================

/**
 * Generate a 400px-wide PNG thumbnail from the current SVG canvas.
 *
 * Process:
 * 1. Clone the live SVG element (avoids mutating the editor)
 * 2. Remove grid layer and resize handles from the clone
 * 3. Serialize to base64 SVG data URL
 * 4. Draw on a `<canvas>` element with white background
 * 5. Export as PNG data URL (`image/png`, 80% quality)
 *
 * Uses `btoa(unescape(encodeURIComponent(...)))` for Unicode-safe base64 encoding
 * of SVG content that may contain non-ASCII characters.
 *
 * @returns Base64 PNG data URL, or `undefined` if generation fails or times out (10s).
 */
async function generateThumbnail(): Promise<string | undefined> {
  try {
    const app = window.metromapApp;
    if (!app?.map?.svgMap) return undefined;

    const svgEl = app.map.svgMap;
    const svgWidth = parseFloat(svgEl.getAttribute('width') || '1440');
    const svgHeight = parseFloat(svgEl.getAttribute('height') || '960');

    // Clone the SVG to avoid mutating the live DOM
    const clone = svgEl.cloneNode(true) as SVGElement;

    // Remove editor-only overlays from the clone (same set as the engine's
    // getCanvasContent): grid, image resize handles (a class, not an id) and the
    // red selection stroke of a selected station
    clone.querySelector('#gridLayer')?.remove();
    clone.querySelectorAll('.resize-handles').forEach((handles) => handles.remove());
    clone.querySelectorAll('.stationButton').forEach((button) => {
      if (/stroke:\s*red/.test(button.getAttribute('style') || '')) {
        button.setAttribute('style', 'stroke: transparent');
      }
    });

    // Ensure proper SVG namespace
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');

    const svgString = new XMLSerializer().serializeToString(clone);
    const svgBase64 = btoa(unescape(encodeURIComponent(svgString)));
    const dataUrl = `data:image/svg+xml;base64,${svgBase64}`;

    const img = new Image();

    return new Promise<string | undefined>((resolve) => {
      const timeout = setTimeout(() => resolve(undefined), 10000);

      img.onload = () => {
        clearTimeout(timeout);
        try {
          const thumbWidth = 400;
          const thumbHeight = Math.round(thumbWidth * (svgHeight / svgWidth));
          const canvas = document.createElement('canvas');
          canvas.width = thumbWidth;
          canvas.height = thumbHeight;
          const ctx = canvas.getContext('2d');
          if (!ctx) { resolve(undefined); return; }

          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, thumbWidth, thumbHeight);
          ctx.drawImage(img, 0, 0, thumbWidth, thumbHeight);
          resolve(canvas.toDataURL('image/png', 0.8));
        } catch {
          resolve(undefined);
        }
      };

      img.onerror = () => {
        clearTimeout(timeout);
        resolve(undefined);
      };

      img.src = dataUrl;
    });
  } catch {
    return undefined;
  }
}

// ============================================================
// SAVE & SHARE
// ============================================================

/**
 * Save the current map to the backend API.
 *
 * Behavior depends on whether a `__MAP_ID__` exists:
 * - **New map** (no ID): shows the save modal for title + description, then `POST /api/maps`.
 *   On success, sets `__MAP_ID__` and updates the browser URL via `history.replaceState`.
 * - **Existing map** (has ID): silent `PUT /api/maps/:id` with content + thumbnail.
 *
 * Requires authentication — if `__USER__` is null, opens the login modal instead.
 */
async function saveMap(): Promise<void> {
  const user = window.__USER__;
  const csrfToken = window.__CSRF_TOKEN__;

  // Gate: require login
  if (!user) {
    const modal = new bootstrap.Modal(document.getElementById('loginModal')!);
    modal.show();
    return;
  }

  // Get data from the legacy engine
  const engine = window.MetroMapEngine;
  if (!engine || !engine.isReady()) {
    showToast('Editor is not ready yet.', 'error');
    return;
  }

  const content = JSON.stringify(engine.getData());
  const mapId = window.__MAP_ID__;
  const thumbnail = await generateThumbnail();

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-CSRF-Token': csrfToken,
  };

  try {
    let response: Response;

    if (mapId) {
      // Update existing map — silent save
      response = await fetch(`${apiBase()}/maps/${mapId}`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({ content, thumbnail }),
      });
    } else {
      // Create new map — show save modal. When editing a copy of a shared
      // map, the server pre-fills a "Kopie van …" title via __COPY_TITLE__.
      const result = await showSaveModal(window.__COPY_TITLE__);
      if (!result) return; // User cancelled

      response = await fetch(`${apiBase()}/maps`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          title: result.title,
          description: result.description,
          content,
          thumbnail,
        }),
      });
    }

    if (!response.ok) {
      const err = await response.json();
      throw new Error(err.error || 'Save failed');
    }

    const data = await response.json();

    // If this was a new map, update the URL so future saves are PUTs
    if (!mapId && data.id) {
      window.__MAP_ID__ = data.id;
      history.replaceState(null, '', `${mapsBase()}/${data.id}/edit`);
    }

    showToast('Map saved successfully!', 'success');
  } catch (err) {
    console.error('Save failed:', err);
    showToast(`Save failed: ${(err as Error).message}`, 'error');
  }
}

/**
 * Share the current map by requesting a share code from the backend.
 *
 * Calls `POST /api/maps/:id/share` and copies the resulting global share URL
 * (`/shared/:code`) to the clipboard. Requires both authentication and a saved map.
 */
async function shareMap(): Promise<void> {
  const user = window.__USER__;
  const mapId = window.__MAP_ID__;
  const csrfToken = window.__CSRF_TOKEN__;

  if (!user) {
    const modal = new bootstrap.Modal(document.getElementById('loginModal')!);
    modal.show();
    return;
  }

  if (!mapId) {
    showToast('Save the map first before sharing.', 'info');
    return;
  }

  try {
    const response = await fetch(`${apiBase()}/maps/${mapId}/share`, {
      method: 'POST',
      headers: { 'X-CSRF-Token': csrfToken },
    });

    if (!response.ok) throw new Error('Share failed');

    const data = await response.json();
    // Shared links are global (no org prefix)
    const shareUrl = `${window.location.origin}/shared/${data.shareCode}`;

    // Show share modal with the link
    const urlInput = document.getElementById('share-url-input') as HTMLInputElement;
    if (urlInput) urlInput.value = shareUrl;

    const modalEl = document.getElementById('shareModal');
    if (modalEl) {
      new bootstrap.Modal(modalEl).show();
    }
  } catch (err) {
    console.error('Share failed:', err);
    showToast('Failed to generate share link.', 'error');
  }
}

/**
 * Poll for `window.MetroMapEngine` to become available.
 *
 * The legacy ES module script (`application.js`) may finish loading after this
 * orchestrator runs. Polling every 100ms for up to `maxAttempts` iterations
 * (default: 5 seconds) handles the race condition.
 *
 * @param maxAttempts - Maximum number of 100ms polling intervals before rejecting.
 * @returns The `MetroMapEngine` object.
 * @throws {Error} If the engine is not available after all attempts.
 */
function waitForEngine(maxAttempts = 50): Promise<typeof window.MetroMapEngine> {
  return new Promise((resolve, reject) => {
    let attempts = 0;
    const check = () => {
      if (window.MetroMapEngine) {
        resolve(window.MetroMapEngine);
      } else if (++attempts >= maxAttempts) {
        reject(new Error('MetroMapEngine not available after timeout'));
      } else {
        setTimeout(check, 100);
      }
    };
    check();
  });
}

// ============================================================
// DASHBOARD MODAL
// ============================================================

/**
 * Map data shape returned by `GET /api/maps` for dashboard rendering.
 * Excludes `content` (not needed for the thumbnail grid, too large to fetch in bulk).
 */
interface DashboardMap {
  id: string;
  title: string;
  description: string;
  isPublic: boolean;
  shareCode: string | null;
  thumbnail: string | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * Fetch the user's maps from the API and render them as a thumbnail card grid
 * in the dashboard modal.
 *
 * Each card includes:
 * - Thumbnail image (or placeholder icon)
 * - Map title with active indicator
 * - Public/private icon + last-updated date
 * - Edit and Delete action buttons
 *
 * After rendering, calls `updatePageContentWithi18n()` to apply i18n translations
 * to the dynamically created DOM elements (using `class="i18n_*"` convention).
 *
 * Delete handlers show a confirmation modal and remove the card from the DOM on success.
 * If the deleted map is currently loaded, resets `__MAP_ID__` and navigates to `/maps/new`.
 */
async function loadDashboardMaps(): Promise<void> {
  const listContainer = document.getElementById('dashboard-maps-list');
  const loadingEl = document.getElementById('dashboard-loading');
  const emptyEl = document.getElementById('dashboard-empty');
  const countEl = document.getElementById('dashboard-map-count');
  const loginPrompt = document.getElementById('dashboard-login-prompt');

  if (!listContainer) return;

  const user = window.__USER__;
  if (!user) {
    loginPrompt?.classList.remove('d-none');
    return;
  }

  loadingEl?.classList.remove('d-none');
  emptyEl?.classList.add('d-none');
  listContainer.innerHTML = '';

  try {
    const response = await fetch(`${apiBase()}/maps`, {
      headers: { 'X-CSRF-Token': window.__CSRF_TOKEN__ },
    });
    if (!response.ok) throw new Error('Failed to load maps');

    const maps: DashboardMap[] = await response.json();
    loadingEl?.classList.add('d-none');

    if (maps.length === 0) {
      emptyEl?.classList.remove('d-none');
      if (countEl) countEl.textContent = '0 maps';
      return;
    }

    if (countEl) countEl.textContent = `${maps.length} map${maps.length !== 1 ? 's' : ''}`;

    const currentMapId = window.__MAP_ID__;
    const mBase = mapsBase();

    maps.forEach((map) => {
      const card = document.createElement('div');
      card.className = 'card shadow-sm dashboard-map-card';
      card.dataset.mapId = map.id;

      const updated = new Date(map.updatedAt).toLocaleDateString();
      const isActive = currentMapId === map.id;
      const safeId = escapeHtml(map.id);

      const thumbnailHtml = map.thumbnail
        ? `<a href="${mBase}/${safeId}/edit" class="text-decoration-none">
             <img src="${escapeHtml(map.thumbnail)}"
               alt="${escapeHtml(map.title)}"
               class="card-img-top dashboard-thumbnail"
               loading="lazy">
           </a>`
        : `<a href="${mBase}/${safeId}/edit" class="text-decoration-none">
             <div class="card-img-top dashboard-thumbnail-placeholder d-flex align-items-center justify-content-center bg-light">
               <i class="fas fa-subway fa-2x text-muted"></i>
             </div>
           </a>`;

      card.innerHTML = `
        ${thumbnailHtml}
        <div class="card-body p-2">
          <div class="fw-semibold small text-truncate ${isActive ? 'text-primary' : ''}">${escapeHtml(map.title)}</div>
          <div class="text-muted" style="font-size: 0.75rem;">
            ${map.isPublic ? '<i class="fas fa-globe me-1"></i>' : '<i class="fas fa-lock me-1"></i>'}
            ${escapeHtml(updated)}
          </div>
          <div class="d-flex gap-1 mt-1">
            <a href="${mBase}/${safeId}/edit" class="btn btn-sm btn-outline-primary btn-load-map flex-grow-1" title="Edit">
              <i class="bi bi-pencil-fill me-1"></i><span class="i18n_dashboard_edit">Edit</span>
            </a>
            <button class="btn btn-sm btn-outline-danger btn-delete-map"
              data-map-id="${safeId}" data-map-title="${escapeHtml(map.title)}" title="Delete">
              <i class="bi bi-trash-fill"></i>
            </button>
          </div>
        </div>
      `;

      listContainer.appendChild(card);
    });

    // Re-apply i18n translations to dynamically rendered content
    if (typeof window.updatePageContentWithi18n === 'function') {
      window.updatePageContentWithi18n();
    }

    // Attach navigation confirmation for map load links (thumbnail + edit button)
    listContainer.querySelectorAll<HTMLAnchorElement>('a[href*="/edit"]').forEach(link => {
      link.addEventListener('click', (e) => {
        // Skip confirmation if navigating to the already-active map
        const mapCard = link.closest('.dashboard-map-card') as HTMLElement | null;
        if (mapCard?.dataset.mapId === window.__MAP_ID__) return;

        e.preventDefault();
        confirmUnsavedChanges(() => {
          window.location.href = link.href;
        });
      });
    });

    // Attach delete handlers
    listContainer.querySelectorAll('.btn-delete-map').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const el = btn as HTMLElement;
        const id = el.dataset.mapId;

        const deleteModal = document.getElementById('deleteMapModal');
        const confirmBtn = document.getElementById('confirmDeleteMapBtn');
        if (!deleteModal || !confirmBtn) return;

        const bsModal = new bootstrap.Modal(deleteModal);
        bsModal.show();

        // Replace listener to avoid stacking
        const newConfirmBtn = confirmBtn.cloneNode(true) as HTMLElement;
        confirmBtn.parentNode?.replaceChild(newConfirmBtn, confirmBtn);

        newConfirmBtn.addEventListener('click', async () => {
          bsModal.hide();
          const res = await fetch(`${apiBase()}/maps/${id}`, {
            method: 'DELETE',
            headers: { 'X-CSRF-Token': window.__CSRF_TOKEN__ },
          });
          if (res.ok) {
            el.closest('.dashboard-map-card')?.remove();
            showToast('Map deleted', 'success');
            const remaining = listContainer.querySelectorAll('.dashboard-map-card').length;
            if (countEl) countEl.textContent = `${remaining} map${remaining !== 1 ? 's' : ''}`;
            if (remaining === 0) emptyEl?.classList.remove('d-none');
            if (window.__MAP_ID__ === id) {
              window.__MAP_ID__ = undefined;
              history.replaceState(null, '', `${mapsBase()}/new`);
            }
          } else {
            showToast('Failed to delete map', 'error');
          }
        });
      });
    });
  } catch (err) {
    loadingEl?.classList.add('d-none');
    console.error('Failed to load dashboard:', err);
    showToast('Failed to load your maps', 'error');
  }
}

/** sessionStorage key that suppresses the welcome screen on the next page load. */
const SKIP_WELCOME_KEY = 'mm-skip-welcome';

/**
 * Navigate to the org-scoped `/maps/new` URL without showing the welcome screen.
 *
 * "New map" from within the editor is a full page navigation, so the flag has to
 * survive it — sessionStorage does, and is consumed on the next init.
 */
function navigateToNewMap(): void {
  try {
    sessionStorage.setItem(SKIP_WELCOME_KEY, '1');
  } catch {
    // Private browsing modes can refuse sessionStorage; the welcome screen
    // showing again is a cosmetic fallback, not a reason to block navigation.
  }
  window.location.href = `${mapsBase()}/new`;
}

/**
 * Handle "New Map" button click from the dashboard or hamburger menu.
 *
 * Shows the unsaved changes confirmation modal if the engine is ready,
 * then navigates to the org-scoped `/maps/new` URL.
 */
function handleNewMap(): void {
  const engine = window.MetroMapEngine;
  if (engine?.isReady()) {
    confirmUnsavedChanges(navigateToNewMap);
    return;
  }
  navigateToNewMap();
}

// ============================================================
// UNSAVED CHANGES CONFIRMATION
// ============================================================

/**
 * Show a modal confirmation dialog warning about unsaved changes.
 *
 * Displays the `#unsavedChangesModal` and calls `onConfirm` only when the user
 * clicks the confirm button. Uses `cloneNode` to replace the confirm button
 * each time, preventing stacked event listeners from multiple invocations.
 *
 * @param onConfirm - Callback to execute when the user confirms (e.g. navigate away).
 */
function confirmUnsavedChanges(onConfirm: () => void): void {
  const modalEl = document.getElementById('unsavedChangesModal');
  const confirmBtn = document.getElementById('confirmUnsavedBtn');
  if (!modalEl || !confirmBtn) {
    onConfirm();
    return;
  }

  const bsModal = new bootstrap.Modal(modalEl);
  bsModal.show();

  // Replace listener to avoid stacking (same pattern as delete modal)
  const newBtn = confirmBtn.cloneNode(true) as HTMLElement;
  confirmBtn.parentNode?.replaceChild(newBtn, confirmBtn);

  newBtn.addEventListener('click', () => {
    bsModal.hide();
    onConfirm();
  });
}

// ============================================================
// LOGIN MODAL
// ============================================================

/** Email entered in step 1, carried over to step 2 for OTP verification. */
let loginEmail = '';

/**
 * Login step 1: request an OTP code via `POST /api/auth/login`.
 *
 * Sends the email address and Turnstile CAPTCHA token (if present).
 * On success, transitions the login modal from the email step to the code step.
 * On failure, shows the error message and resets the Turnstile widget.
 */
async function submitLoginEmail(): Promise<void> {
  const emailInput = document.getElementById('login-email') as HTMLInputElement;
  const errorEl = document.getElementById('login-error')!;
  const submitBtn = document.getElementById('login-submit-email') as HTMLButtonElement;

  loginEmail = emailInput.value.trim();
  if (!loginEmail) {
    errorEl.textContent = 'Please enter your email address.';
    errorEl.classList.remove('d-none');
    return;
  }

  submitBtn.disabled = true;
  errorEl.classList.add('d-none');

  try {
    const res = await fetch(`${apiBase()}/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': window.__CSRF_TOKEN__,
      },
      body: JSON.stringify({
        email: loginEmail,
        'cf-turnstile-response': getTurnstileToken(),
      }),
    });

    const data = await res.json();
    if (!res.ok) {
      errorEl.textContent = data.error || 'Failed to send code.';
      errorEl.classList.remove('d-none');
      resetTurnstile();
      return;
    }

    // Show step 2
    document.getElementById('login-step-email')!.classList.add('d-none');
    document.getElementById('login-step-code')!.classList.remove('d-none');
    document.getElementById('login-sent-email')!.textContent = loginEmail;
    (document.getElementById('login-code') as HTMLInputElement).focus();
  } catch {
    errorEl.textContent = 'Network error. Please try again.';
    errorEl.classList.remove('d-none');
  } finally {
    submitBtn.disabled = false;
  }
}

/**
 * Login step 2: verify the OTP code via `POST /api/auth/verify`.
 *
 * Sends the email (from step 1) and 6-digit code. On success, updates the
 * client-side state and navbar UI without reloading the page, preserving
 * any unsaved map work on the canvas.
 */
async function submitLoginCode(): Promise<void> {
  const codeInput = document.getElementById('login-code') as HTMLInputElement;
  const errorEl = document.getElementById('login-code-error')!;
  const submitBtn = document.getElementById('login-submit-code') as HTMLButtonElement;

  const code = codeInput.value.trim();
  if (code.length !== 6) {
    errorEl.textContent = 'Please enter the 6-digit code.';
    errorEl.classList.remove('d-none');
    return;
  }

  submitBtn.disabled = true;
  errorEl.classList.add('d-none');

  try {
    const res = await fetch(`${apiBase()}/auth/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': window.__CSRF_TOKEN__,
      },
      body: JSON.stringify({ email: loginEmail, code }),
    });

    const data = await res.json();
    if (!res.ok) {
      errorEl.textContent = data.error || 'Verification failed.';
      errorEl.classList.remove('d-none');
      submitBtn.disabled = false;
      return;
    }

    // Success — update state and UI without page reload
    const user = data.user as { id: string; email: string; role: string };
    window.__USER__ = user;
    // Session was regenerated on login — the old CSRF token is now invalid (session-bound)
    if (data.csrfToken) window.__CSRF_TOKEN__ = data.csrfToken as string;
    updateUIAfterLogin(user);

    // Close login modal
    const modalEl = document.getElementById('loginModal');
    if (modalEl) bootstrap.Modal.getInstance(modalEl)?.hide();

    showToast('Logged in successfully!', 'success');
  } catch {
    errorEl.textContent = 'Network error. Please try again.';
    errorEl.classList.remove('d-none');
    submitBtn.disabled = false;
  }
}

/**
 * Update the navbar UI to reflect the authenticated state after login.
 *
 * Replaces anonymous placeholders (visitor icon, promo card) with user-specific
 * content (avatar initial, email, logout form) without a full page reload.
 * This preserves unsaved map work on the canvas.
 *
 * @param user - The authenticated user returned by the verify API.
 */
function updateUIAfterLogin(user: { id: string; email: string; role: string }): void {
  const initial = user.email.charAt(0).toUpperCase();

  // Show "Mijn kaarten" button
  document.getElementById('btn-my-maps')?.classList.remove('d-none');

  // Update avatar circles (small in button + large in dropdown)
  for (const id of ['avatar-circle-sm', 'avatar-circle-lg']) {
    const el = document.getElementById(id);
    if (el) el.innerHTML = `<span>${escapeHtml(initial)}</span>`;
  }

  // Update user info text in dropdown header
  const infoEl = document.getElementById('user-info-text');
  if (infoEl) {
    infoEl.innerHTML =
      `<h6 class="mb-0 fw-bold">${escapeHtml(user.email)}</h6>` +
      `<small class="text-muted">Editor</small>`;
  }

  // Hide promo card, show auth menu
  document.getElementById('user-promo-card')?.classList.add('d-none');
  document.getElementById('user-auth-menu')?.classList.remove('d-none');

  // Show admin link if applicable
  if (user.role === 'ADMIN') {
    document.getElementById('admin-link')?.classList.remove('d-none');
  }

  // Re-apply i18n translations for newly rendered elements
  window.updatePageContentWithi18n?.();
}

/**
 * Extract the Cloudflare Turnstile CAPTCHA token from the hidden input rendered
 * by the Turnstile widget in the login modal's email step.
 *
 * @returns The token string, or empty string if the widget is not present (dev mode).
 */
function getTurnstileToken(): string {
  const input = document.querySelector<HTMLInputElement>(
    '#login-step-email [name="cf-turnstile-response"]',
  );
  return input?.value || '';
}

/**
 * Reset the Cloudflare Turnstile widget to allow a new CAPTCHA challenge.
 * Called after a failed login attempt so the user can retry.
 */
function resetTurnstile(): void {
  window.turnstile?.reset('#login-turnstile');
}

/**
 * Reset the login modal to its initial state (step 1: email input).
 *
 * Clears the stored email, hides the code step, clears all error messages
 * and input values, and resets the Turnstile widget. Called automatically
 * when the modal is closed via the `hidden.bs.modal` event.
 */
function resetLoginModal(): void {
  loginEmail = '';
  document.getElementById('login-step-email')!.classList.remove('d-none');
  document.getElementById('login-step-code')!.classList.add('d-none');
  document.getElementById('login-error')!.classList.add('d-none');
  document.getElementById('login-code-error')!.classList.add('d-none');
  (document.getElementById('login-email') as HTMLInputElement).value = '';
  (document.getElementById('login-code') as HTMLInputElement).value = '';
  resetTurnstile();
}

// ============================================================
// FEEDBACK MODAL
// ============================================================
// The whole section is inert when the server did not render the modal
// (no feedback address configured) — every lookup is null-safe.

/**
 * Extract the Turnstile token from the widget inside the feedback modal.
 * @returns The token string, or empty string when Turnstile is not configured.
 */
function getFeedbackTurnstileToken(): string {
  const input = document.querySelector<HTMLInputElement>(
    '#feedbackModal [name="cf-turnstile-response"]',
  );
  return input?.value || '';
}

/**
 * Reset the feedback modal's Turnstile widget.
 * Tokens are single-use, so this runs after every failed submission.
 */
function resetFeedbackTurnstile(): void {
  window.turnstile?.reset('#feedback-turnstile');
}

/**
 * Clear the feedback modal — message, optional email, error and CAPTCHA.
 * Bound to `hidden.bs.modal` so a reopened modal always starts empty.
 */
function resetFeedbackModal(): void {
  const messageEl = document.getElementById('feedback-message') as HTMLTextAreaElement | null;
  const emailEl = document.getElementById('feedback-email') as HTMLInputElement | null;
  if (messageEl) messageEl.value = '';
  if (emailEl) emailEl.value = '';
  document.getElementById('feedback-error')?.classList.add('d-none');
  resetFeedbackTurnstile();
}

/**
 * Submit the feedback form via `POST /api/feedback`.
 *
 * The reply address is only sent for anonymous visitors; for logged-in users
 * the server uses the session email. Errors stay inside the modal so the typed
 * message is never lost; success closes the modal and shows a toast.
 */
async function submitFeedback(): Promise<void> {
  const messageEl = document.getElementById('feedback-message') as HTMLTextAreaElement | null;
  const emailEl = document.getElementById('feedback-email') as HTMLInputElement | null;
  const errorEl = document.getElementById('feedback-error');
  const submitBtn = document.getElementById('feedback-submit') as HTMLButtonElement | null;
  if (!messageEl || !errorEl || !submitBtn) return;

  const showError = (text: string) => {
    errorEl.textContent = text;
    errorEl.classList.remove('d-none');
  };

  const message = messageEl.value.trim();
  if (!message) {
    showError(t('i18n_feedback_empty', 'Vul eerst een bericht in.'));
    return;
  }

  submitBtn.disabled = true;
  errorEl.classList.add('d-none');

  try {
    const res = await fetch(`${apiBase()}/feedback`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': window.__CSRF_TOKEN__,
      },
      body: JSON.stringify({
        message,
        email: emailEl?.value.trim() || '',
        'cf-turnstile-response': getFeedbackTurnstileToken(),
      }),
    });

    const data = await res.json();
    if (!res.ok) {
      showError(res.status === 429
        ? t('i18n_feedback_rate_limited', 'Te veel inzendingen. Probeer het later opnieuw.')
        : data.error || t('i18n_feedback_error', 'Versturen mislukt. Probeer het opnieuw.'));
      resetFeedbackTurnstile();
      return;
    }

    bootstrap.Modal.getInstance(document.getElementById('feedbackModal'))?.hide();
    showToast(t('i18n_feedback_sent', 'Bedankt voor je feedback!'), 'success');
  } catch {
    showError(t('i18n_feedback_error', 'Versturen mislukt. Probeer het opnieuw.'));
    resetFeedbackTurnstile();
  } finally {
    submitBtn.disabled = false;
  }
}

// ============================================================
// INITIALIZATION
// ============================================================
// WELCOME SCREEN
// ============================================================

/**
 * Fetch welcome screen data (latest release note + recent maps) and
 * populate the `#welcomeModal` DOM elements.
 */
async function loadWelcomeScreen(): Promise<void> {
  const user = window.__USER__;
  const loadingEl = document.getElementById('welcome-loading');
  const recentGrid = document.getElementById('welcome-recent-grid');
  const emptyState = document.getElementById('welcome-empty-state');
  const noMapsState = document.getElementById('welcome-no-maps');
  const updatePanel = document.getElementById('welcome-update-panel');

  // Show auth-dependent sections immediately
  if (user) {
    document.getElementById('welcome-auth-logged-in')!.style.display = 'block';
    document.getElementById('welcome-avatar')!.textContent = user.email.charAt(0).toUpperCase();
    document.getElementById('welcome-user-email')!.textContent = user.email;
  } else {
    document.getElementById('welcome-auth-logged-out')!.style.display = 'block';
    if (loadingEl) loadingEl.style.display = 'none';
    if (emptyState) emptyState.style.display = 'block';
  }

  try {
    const response = await fetch(`${apiBase()}/welcome`);
    if (!response.ok) throw new Error('Failed to load welcome data');
    const data = await response.json();

    // Render release note
    if (data.releaseNote) {
      const note = data.releaseNote;
      const items = JSON.parse(note.items);
      document.getElementById('welcome-version-badge')!.textContent = `v${note.version}`;
      document.getElementById('welcome-date')!.textContent = new Date(note.date).toLocaleDateString();
      const list = document.getElementById('welcome-items-list')!;
      list.textContent = '';
      const typeClassMap: Record<string, string> = {
        new: 'i18n_release_type_new',
        fix: 'i18n_release_type_fix',
        improvement: 'i18n_release_type_improvement',
      };
      items.slice(0, 3).forEach((item: { type: string; text: string }) => {
        const li = document.createElement('li');
        const strong = document.createElement('strong');
        strong.className = typeClassMap[item.type] || '';
        strong.textContent = `${item.type}: `;
        li.appendChild(strong);
        li.appendChild(document.createTextNode(` ${item.text}`));
        list.appendChild(li);
      });
      if (updatePanel) updatePanel.style.display = 'block';
    }

    // Render recent maps
    if (loadingEl) loadingEl.style.display = 'none';
    if (data.recentMaps && data.recentMaps.length > 0) {
      if (recentGrid) recentGrid.style.display = 'grid';
      document.getElementById('welcome-view-all')!.style.display = 'block';
      data.recentMaps.forEach((map: { id: string; title: string; thumbnail?: string; updatedAt: string }) => {
        const card = document.createElement('a');
        card.href = `${mapsBase()}/${map.id}/edit`;
        card.className = 'welcome-map-card';

        const thumb = document.createElement('div');
        thumb.className = 'welcome-map-thumbnail';
        if (map.thumbnail) {
          const img = document.createElement('img');
          img.src = map.thumbnail;
          img.alt = map.title;
          thumb.appendChild(img);
        } else {
          const icon = document.createElement('i');
          icon.className = 'bi bi-bezier2 fs-4';
          thumb.appendChild(icon);
        }
        card.appendChild(thumb);

        const title = document.createElement('h3');
        title.className = 'h6 mb-1 text-truncate';
        title.style.fontSize = '0.9rem';
        title.textContent = map.title;
        card.appendChild(title);

        const date = document.createElement('p');
        date.className = 'small text-muted mb-0';
        date.style.fontSize = '0.75rem';
        date.textContent = new Date(map.updatedAt).toLocaleDateString();
        card.appendChild(date);

        recentGrid!.appendChild(card);
      });
    } else {
      if (noMapsState) noMapsState.style.display = 'block';
    }
    // Apply i18n translations to dynamically rendered content
    if (window.updatePageContentWithi18n) window.updatePageContentWithi18n();
  } catch (err) {
    console.error('Welcome screen load failed:', err);
    if (loadingEl) loadingEl.style.display = 'none';
  }
}

// ============================================================
// INITIALIZATION
// ============================================================

/**
 * Initialize the map orchestrator.
 *
 * Executed on `DOMContentLoaded` (or immediately if the DOM is already ready).
 *
 * Steps:
 * 1. Wait for `window.MetroMapEngine` to become available (polling)
 * 2. Mount the engine into `#canvas-container` with org config overrides
 * 3. Attach Save/Share button click handlers (edit mode only)
 * 4. Attach dashboard modal open handler (`show.bs.modal` → {@link loadDashboardMaps})
 * 5. Attach "New Map" button handlers (dashboard + hamburger menu)
 * 6. Attach login modal event handlers (email/code submit, back, Enter key, reset on close)
 * 7. Initialize canvas scroll area dimensions
 */
async function init(): Promise<void> {
  const isReadOnly = window.__READ_ONLY__ === true;

  try {
    // Wait for the legacy engine module to register window.MetroMapEngine
    const engine = await waitForEngine();

    // Mount the engine with org-specific config overrides.
    // Shared links are strictly view-only: the engine skips all editing
    // listeners so the map can only be viewed, panned/zoomed and exported.
    const orgConfig = window.__ORG_CONFIG__ || {};
    await engine!.mount('#canvas-container', window.__INITIAL_DATA__, {
      ...orgConfig,
      orgSlug: window.__ORG_SLUG__,
      viewOnly: isReadOnly,
    });

    console.log('[Orchestrator] MetroMapEngine mounted successfully.');

    // After mount, register a hook so that importing an SVG or JSON file
    // resets the map ID — the next save will create a new map instead of
    // overwriting the previously saved one. 'mapImported', not 'mapLoaded':
    // undo reloads a snapshot through loadMap too, and used to make the next
    // save of an edited map create a duplicate.
    const app = window.metromapApp;
    if (app) {
      app.addHook('mapImported', () => {
        if (window.__MAP_ID__) {
          window.__MAP_ID__ = undefined as any;
          history.replaceState(null, '', `${mapsBase()}/new`);
        }
      });
    }
  } catch (err) {
    console.error('[Orchestrator] Failed to initialize engine:', err);
    showToast('Failed to load the map editor. Please refresh.', 'error');
    return;
  }

  // Attach Save/Share button handlers — the read-only view has neither button
  if (!isReadOnly) {
    const saveBtn = document.getElementById('btn-save');
    const shareBtn = document.getElementById('btn-share');

    if (saveBtn) saveBtn.addEventListener('click', saveMap);
    if (shareBtn) shareBtn.addEventListener('click', shareMap);
  }

  // --- Share modal: copy button ---
  const shareCopyBtn = document.getElementById('share-copy-btn');
  if (shareCopyBtn) {
    shareCopyBtn.addEventListener('click', async () => {
      const urlInput = document.getElementById('share-url-input') as HTMLInputElement;
      if (!urlInput?.value) return;

      try {
        await navigator.clipboard.writeText(urlInput.value);
        const icon = shareCopyBtn.querySelector('i')!;
        icon.className = 'bi bi-clipboard-check';
        setTimeout(() => { icon.className = 'bi bi-clipboard'; }, 1500);
      } catch {
        // Clipboard API can fail when document lacks focus (e.g. during modal animation)
      }
    });
  }

  // --- Dashboard modal: load maps when opened ---
  const dashboardModal = document.getElementById('dashboardModal');
  if (dashboardModal) {
    dashboardModal.addEventListener('show.bs.modal', () => {
      loadDashboardMaps();
    });
  }

  // New map buttons (dashboard + hamburger menu)
  const newMapBtn = document.getElementById('btn-new-map');
  if (newMapBtn) newMapBtn.addEventListener('click', handleNewMap);
  const newMapMenuBtn = document.getElementById('btn-new-map-menu');
  if (newMapMenuBtn) newMapMenuBtn.addEventListener('click', handleNewMap);

  // Dashboard login link → open login modal
  const dashboardLoginLink = document.getElementById('dashboard-login-link');
  if (dashboardLoginLink) {
    dashboardLoginLink.addEventListener('click', (e) => {
      e.preventDefault();
      // Close dashboard modal first
      const dm = document.getElementById('dashboardModal');
      if (dm) bootstrap.Modal.getInstance(dm)?.hide();
      setTimeout(() => {
        new bootstrap.Modal(document.getElementById('loginModal')!).show();
      }, 300);
    });
  }

  // --- Login modal ---
  const loginModal = document.getElementById('loginModal');
  if (loginModal) {
    // Reset on close
    loginModal.addEventListener('hidden.bs.modal', resetLoginModal);

    // Submit email button
    document.getElementById('login-submit-email')?.addEventListener('click', submitLoginEmail);

    // Submit code button
    document.getElementById('login-submit-code')?.addEventListener('click', submitLoginCode);

    // Back button
    document.getElementById('login-back')?.addEventListener('click', () => {
      document.getElementById('login-step-code')!.classList.add('d-none');
      document.getElementById('login-step-email')!.classList.remove('d-none');
      document.getElementById('login-code-error')!.classList.add('d-none');
      (document.getElementById('login-email') as HTMLInputElement).focus();
    });

    // Enter key on email field
    document.getElementById('login-email')?.addEventListener('keydown', (e) => {
      if ((e as KeyboardEvent).key === 'Enter') { e.preventDefault(); submitLoginEmail(); }
    });

    // Enter key on code field
    document.getElementById('login-code')?.addEventListener('keydown', (e) => {
      if ((e as KeyboardEvent).key === 'Enter') { e.preventDefault(); submitLoginCode(); }
    });
  }

  // --- Feedback modal (only rendered when a feedback address is configured) ---
  const feedbackModal = document.getElementById('feedbackModal');
  if (feedbackModal) {
    feedbackModal.addEventListener('hidden.bs.modal', resetFeedbackModal);

    // Logged-in visitors are identified through their session; evaluated on
    // open so an in-page login is picked up without a reload.
    feedbackModal.addEventListener('show.bs.modal', () => {
      document.getElementById('feedback-email-group')
        ?.classList.toggle('d-none', !!window.__USER__);
    });

    document.getElementById('feedback-submit')?.addEventListener('click', submitFeedback);
  }

  // --- Initialize scroll area for canvas ---
  updateScrollArea();

  // --- Welcome modal: show on new map only ---
  if (window.__IS_NEW_MAP__ && !window.__READ_ONLY__) {
    const welcomeModalEl = document.getElementById('welcomeModal');
    if (welcomeModalEl) {
      // "New map" from within the editor lands here too; it sets a one-shot
      // flag so the welcome screen is not shown a second time.
      let skipWelcome = false;
      try {
        skipWelcome = sessionStorage.getItem(SKIP_WELCOME_KEY) === '1';
        sessionStorage.removeItem(SKIP_WELCOME_KEY);
      } catch {
        // sessionStorage unavailable — fall through and show the welcome screen
      }

      const welcomeModal = new bootstrap.Modal(welcomeModalEl);
      if (!skipWelcome) {
        loadWelcomeScreen();
        welcomeModal.show();
      }

      document.getElementById('welcome-new-map')?.addEventListener('click', () => {
        welcomeModal.hide();
      });

      document.getElementById('welcome-upload-svg')?.addEventListener('click', () => {
        welcomeModal.hide();
        const uploadInput = document.getElementById('uploadMap') as HTMLInputElement;
        if (uploadInput) uploadInput.click();
      });

      // Hand over to the intro video; same 300ms pattern as the other
      // hand-offs so the welcome modal has finished fading out first.
      // `window.toolbar` cannot be declared on the Window interface: the DOM
      // lib already defines `toolbar` as a readonly BarProp, so the legacy
      // global is reached through a narrow cast at this boundary.
      document.getElementById('welcome-intro-video')?.addEventListener('click', () => {
        welcomeModal.hide();
        setTimeout(() => {
          const legacyToolbar = (window as unknown as {
            toolbar?: { openIntroVideo?: () => void };
          }).toolbar;
          legacyToolbar?.openIntroVideo?.();
        }, 300);
      });

      document.getElementById('welcome-my-maps')?.addEventListener('click', () => {
        welcomeModal.hide();
        setTimeout(() => {
          new bootstrap.Modal(document.getElementById('dashboardModal')!).show();
        }, 300);
      });

      document.getElementById('welcome-view-all')?.addEventListener('click', (e) => {
        e.preventDefault();
        welcomeModal.hide();
        setTimeout(() => {
          new bootstrap.Modal(document.getElementById('dashboardModal')!).show();
        }, 300);
      });

      document.getElementById('welcome-login-btn')?.addEventListener('click', () => {
        welcomeModal.hide();
        setTimeout(() => {
          new bootstrap.Modal(document.getElementById('loginModal')!).show();
        }, 300);
      });

      // Only rendered when feedback is configured; same hand-off as above.
      document.getElementById('welcome-feedback')?.addEventListener('click', () => {
        welcomeModal.hide();
        setTimeout(() => {
          new bootstrap.Modal(document.getElementById('feedbackModal')!).show();
        }, 300);
      });
    }
  }
}

/**
 * Update the `#application` element's `minWidth`/`minHeight` so the scroll
 * wrapper around the canvas shows correct scrollbars at the current zoom level.
 *
 * Reads the current `scale()` transform from `#canvas-container` and the
 * SVG canvas dimensions, then applies margins (240px horizontal, 260px vertical)
 * to create a comfortable scrollable area around the canvas.
 *
 * Exposed globally as `window.updateScrollArea` so the legacy zoom functions
 * in the rendering engine can call it after zoom changes.
 */
function updateScrollArea(): void {
  const application = document.getElementById('application');
  const canvas = document.querySelector('#canvas') as SVGElement | null;
  if (!application || !canvas) return;

  // Read current zoom scale from the canvas container transform
  const container = document.getElementById('canvas-container');
  let scale = 1;
  if (container) {
    const match = container.style.transform?.match(/scale\(([\d.]+)\)/);
    if (match) scale = parseFloat(match[1]);
  }

  const w = parseFloat(canvas.getAttribute('width') || '1440');
  const h = parseFloat(canvas.getAttribute('height') || '960');

  // Account for canvas margins (220px right/bottom, 20px top in scroll context)
  application.style.minWidth = Math.ceil((w + 240) * scale) + 'px';
  application.style.minHeight = Math.ceil((h + 260) * scale) + 'px';
}

// Expose updateScrollArea globally so the legacy zoom functions can call it
window.updateScrollArea = updateScrollArea;

// Run on DOM ready
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
