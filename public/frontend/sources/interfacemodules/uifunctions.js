/**
 * @fileoverview General UI helper functions for the metro map editor.
 * Includes i18n translation, toast notifications, clipboard operations,
 * toolbar dragging, zoom controls, right-click panning, and station orientation.
 */

import * as config from '../metromapdesigner/config.js?v=1.2.33';

// ####################################################
// i18n HELPER
//

/**
 * Translates an i18n key using i18next, with a fallback to the key itself.
 * Use this for dynamic messages (alerts, errors) that cannot use DOM-based i18n.
 *
 * @param {string} key - The i18n key (e.g. 'i18n_error_file_too_large')
 * @param {Object} [options] - i18next interpolation options (e.g. { max: '5MB' })
 * @returns {string} The translated string, or the key if no translation found.
 */
export function t(key, options = {}) {
  if (typeof i18next !== 'undefined' && i18next.isInitialized) {
    const result = i18next.t(key, options);
    if (result !== key) return result;
  }
  return key;
}

// ####################################################
// ALERT AND NOTIFICATION FUNCTIONS
//

/**
 * Shows a toast notification using Toastify.
 * Unified notification system — all messages appear in the same location.
 *
 * @param {string} message - The message to display
 * @param {string} type - The alert type ('success', 'warning', 'danger', 'info', 'primary')
 */
export function showAlert(message, type = 'info') {
  const bgMap = {
    success: '#198754',
    danger: '#dc3545',
    warning: '#ffc107',
    info: '#0d6efd',
    primary: '#0d6efd',
  };
  const duration = type === 'danger' ? 8000 : 5000;

  if (typeof Toastify !== 'undefined') {
    Toastify({
      text: message,
      duration,
      gravity: 'top',
      position: 'center',
      style: { background: bgMap[type] || bgMap.info },
      stopOnFocus: true,
    }).showToast();
  } else {
    // Toastify comes from a CDN; when it is blocked (network, SRI mismatch) the
    // user must still see the message, not only the console
    showFallbackToast(message, bgMap[type] || bgMap.info, duration);
  }
}

/**
 * Minimal stand-in for a Toastify toast: a fixed, self-removing banner. Only
 * used when the Toastify script failed to load.
 *
 * @param {string} message - Text to show (set as text, never as HTML).
 * @param {string} background - CSS background color.
 * @param {number} duration - Time on screen in milliseconds.
 */
export function showFallbackToast(message, background, duration) {
  const toast = document.createElement('div');
  toast.className = 'mm-fallback-toast';
  toast.setAttribute('role', 'status');
  toast.textContent = message;
  Object.assign(toast.style, {
    position: 'fixed', top: '16px', left: '50%', transform: 'translateX(-50%)',
    zIndex: '2147483647', maxWidth: '90vw', padding: '12px 20px', borderRadius: '6px',
    background, color: '#fff', font: '14px/1.4 system-ui, sans-serif',
    boxShadow: '0 4px 12px rgba(0,0,0,.2)',
  });
  document.body.appendChild(toast);
  setTimeout(() => toast.remove(), duration);
}

// ####################################################
// CLIPBOARD FUNCTIONS
//

/**
 * Saves URL to clipboard with fallback support.
 * 
 * Copies the URL from the unique link input field to the clipboard using the modern
 * clipboard API with fallback to older methods for browser compatibility.
 * 
 * @example
 * // Copy URL to clipboard
 * saveUrlClipboard();
 */
export function saveUrlClipboard() {
  const uniqueLinkInput = document.getElementById("uniqueLinkInput");
  if (!uniqueLinkInput || !uniqueLinkInput.value) {
    showAlert('No URL to copy', 'warning');
    return;
  }

  const textToCopy = uniqueLinkInput.value;

  try {
    // Use modern clipboard API with fallback
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(textToCopy)
        .then(() => showAlert('URL copied to clipboard!', 'success'))
        .catch(() => fallbackCopyToClipboard(textToCopy));
    } else {
      fallbackCopyToClipboard(textToCopy);
    }
  } catch (error) {
    console.error('Clipboard operation failed:', error);
    showAlert('Failed to copy URL to clipboard', 'warning');
  }
}

/**
 * Fallback clipboard copy method for older browsers.
 * @param {string} text - Text to copy
 */
function fallbackCopyToClipboard(text) {
  try {
    const textArea = document.createElement('textarea');
    textArea.value = text;
    textArea.style.cssText = 'position: fixed; top: -9999px; left: -9999px;';
    document.body.appendChild(textArea);
    textArea.focus();
    textArea.select();
    document.execCommand('copy');
    document.body.removeChild(textArea);
    showAlert('URL copied to clipboard!', 'success');
  } catch (error) {
    console.error('Fallback copy failed:', error);
    showAlert('Please manually copy the URL', 'info');
  }
}

// ####################################################
// INTERNATIONALIZATION FUNCTIONS
//

/**
 * Updates page content with internationalization data.
 * @param {Object} i18nData - Translation data object
 */
export function updatePageContentWithi18n(i18nData = null) {
  if (i18nData === null) {
    i18nData = config.applicationConfig.currentLangTable;
    if (typeof i18nData !== "object") {
      return false;
    } // no correct language data found
  } else {
    // Save for later use to update the interface with current language
    config.applicationConfig.currentLangTable = i18nData;
  }

  // Translate interface
  for (const [key, value] of Object.entries(i18nData)) {
    // Update elements by ID
    const elementById = document.getElementById(key);
    if (elementById) {
      elementById.textContent = value;
    }

    // Update elements by class
    const elementsByClass = document.querySelectorAll(`.${key}`);
    elementsByClass.forEach((element) => {
      element.textContent = value;
    });

  }

  // Translate tooltips
  const tooltipElements = document.querySelectorAll('[data-bs-toggle="tooltip"]');
  tooltipElements.forEach((tooltipElement) => {
    const i18nKey = tooltipElement.getAttribute("data-i18n-key");
    const elementID = tooltipElement.id;

    if (i18nKey && elementID) {
      // Translate using i18next
      const translatedTitle = i18next.t(i18nKey);

      // Set the translated title using Bootstrap tooltip API
      const tooltip = bootstrap.Tooltip.getInstance(`#${elementID}`);
      if (tooltip) {
        // setContent() re-shows a tooltip Bootstrap still considers open — also
        // one whose button is hidden, which then lands in the top-left corner
        tooltip.hide();
        tooltip.setContent({ ".tooltip-inner": translatedTitle });
      }
    }
  });

  // Accessible names: aria-label (and the native title, when the element has
  // one) follow the interface language. Keyed by data-i18n-label.
  document.querySelectorAll("[data-i18n-label]").forEach((element) => {
    const text = i18nData[element.getAttribute("data-i18n-label")];
    if (!text) return;
    element.setAttribute("aria-label", text);
    if (element.hasAttribute("title")) element.setAttribute("title", text);
  });
 
}

// ####################################################
// DRAGGING FUNCTIONS
//

// For toolbars
const toolbarHandles = document.querySelectorAll(".toolbar-handle");
toolbarHandles.forEach((handle) => {
    handle.addEventListener("mousedown", startDragInterfaceItem);
    handle.addEventListener("touchstart", startDragInterfaceItem);
});

// Document-wide event listeners for dragging
document.addEventListener("mousemove", dragInterfaceItem);
document.addEventListener("touchmove", dragInterfaceItem);
document.addEventListener("mouseup", endDragInterfaceItem);
document.addEventListener("mouseleave", endDragInterfaceItem);
document.addEventListener("touchend", endDragInterfaceItem);
document.addEventListener("touchleave", endDragInterfaceItem);

// Dragging interface items
let dragState = { active: false, element: null, offsetX: 0, offsetY: 0 };

/**
 * Initiates dragging of a toolbar element when its drag handle is pressed.
 *
 * @param {MouseEvent|TouchEvent} event - The mousedown or touchstart event on the drag handle.
 * @private
 */
function startDragInterfaceItem(event) {
  if (event.target.classList.contains("dragable")) {
    const element = event.target.parentElement;
    const { x, y } = getMousePosInterface(event);

    dragState = {
      active: true,
      element,
      offsetX: x - element.offsetLeft,
      offsetY: y - element.offsetTop,
    };
  }
}

// Simple throttle for drag updates to prevent memory leaks
let lastDragUpdate = 0;

/**
 * Moves the dragged toolbar element to follow the cursor. Throttled to ~60fps.
 *
 * @param {MouseEvent|TouchEvent} event - The mousemove or touchmove event.
 * @private
 */
function dragInterfaceItem(event) {
  if (dragState.active) {
    const now = Date.now();
    // Throttle to ~60fps (16ms) to prevent excessive DOM updates
    if (now - lastDragUpdate < 16) return;
    lastDragUpdate = now;
    
    const { x, y } = getMousePosInterface(event);
    const { element, offsetX, offsetY } = dragState;

    const left = x - offsetX;
    const top = y - offsetY;
    
    // Direct DOM update without closure
    element.style.left = `${left}px`;
    element.style.top = `${top}px`;
    element.style.bottom = 'auto';
  }
}

/**
 * Ends the toolbar drag operation and resets drag state.
 * @private
 */
function endDragInterfaceItem() {
  // Clear drag state and reset timestamp to prevent memory leaks
  dragState = { active: false, element: null, offsetX: 0, offsetY: 0 };
  lastDragUpdate = 0;
}

/**
 * Retrieves the mouse position relative to the screen or viewport without considering an SVG canvas.
 *
 * @param {Event} evt - The event object.
 * @returns {Object} An object with x and y coordinates.
 */
function getMousePosInterface(evt) {
  if (evt.type.startsWith("touch")) {
    const touch = evt.touches?.[0] || evt.changedTouches?.[0];
    return { x: touch?.clientX || 0, y: touch?.clientY || 0 };
  }
  return { x: evt.clientX, y: evt.clientY };
}


// ####################################################
// ZOOMING FUNCTIONS
//

/**
 * Changes the orientation/rotation of the selected station.
 * 
 * @param {HTMLSelectElement} selectedOrientation - The select element containing the new orientation value
 * @example
 * // Change station orientation from select dropdown
 * changeStationOrientation(document.getElementById('stationOrientation'));
 */
export function changeStationOrientation(selectedOrientation) {
  const app = window.metromapApp;
  if (!app) {
    console.warn('Application not initialized yet');
    return;
  }
  app.changeSelectedStationProperty("rotation", selectedOrientation.value);
}

// Initialize zoomScale
let zoomScale = 1; // Start at normal zoom (100%)
const ZOOM_MIN = 0.5; // 50%
const ZOOM_MAX = 3;   // 300%

/**
 * Zooms in on the metro map by increasing the scale factor.
 * 
 * Increases the zoom scale by 10% up to the maximum zoom level (300%).
 * 
 * @example
 * // Zoom in on the map
 * metroMapZoomIn();
 */
export function metroMapZoomIn() {
  zoomScale = Math.min(ZOOM_MAX, zoomScale * 1.1);
  applyZoom();
}

/**
 * Zooms out on the metro map by decreasing the scale factor.
 * 
 * Decreases the zoom scale by 10% down to the minimum zoom level (50%).
 * 
 * @example
 * // Zoom out on the map
 * metroMapZoomOut();
 */
export function metroMapZoomOut() {
  zoomScale = Math.max(ZOOM_MIN, zoomScale / 1.1);
  applyZoom();
}

/**
 * Applies the current zoom scale to the canvas container using CSS transform.
 * 
 * Sets the transform origin to account for the canvas top margin and updates
 * the zoom display in the toolbar.
 * 
 * @private
 */
function applyZoom() {
  const canvasContainer = document.querySelector("#canvas-container");
  if (canvasContainer) {
      canvasContainer.style.transformOrigin = "0 0";
      canvasContainer.style.transform = `scale(${zoomScale})`;
  } else {
      console.error("Canvas container not found");
  }

  // Update scroll wrapper dimensions for correct scrollbar behavior
  if (typeof window.updateScrollArea === 'function') {
    window.updateScrollArea();
  }

  // Update zoom display in bottom toolbar
  updateZoomDisplay();
}

/**
 * Updates the zoom percentage display in the toolbar.
 * 
 * Calculates the current zoom percentage and updates the display element.
 * 
 * @example
 * // Update zoom display after zoom change
 * updateZoomDisplay();
 */
export function updateZoomDisplay() {
  const zoomDisplay = document.getElementById("zoomDisplay");
  if (zoomDisplay) {
      const percentage = Math.round(zoomScale * 100);
      zoomDisplay.textContent = `${percentage}%`;
  }
}

/**
 * Resets the zoom scale to 100% (normal size).
 * 
 * Sets the zoom scale back to 1 and applies the change to the canvas.
 * 
 * @example
 * // Reset zoom to normal size
 * resetZoom();
 */
export function resetZoom() {
  zoomScale = 1;
  applyZoom();
}

/**
 * Returns the current zoom scale of the canvas.
 *
 * @returns {number} The current zoom factor (1 = 100%).
 */
export function getZoom() {
  return zoomScale;
}

/**
 * Sets the zoom scale, optionally anchored to a screen position so the canvas
 * point under that position stays put (used by pinch-zoom).
 *
 * The value is clamped to [ZOOM_MIN, ZOOM_MAX]. Without anchor coordinates
 * this behaves like the +/- buttons: zoom around the current scroll position.
 *
 * @param {number} scale - The requested zoom factor (1 = 100%).
 * @param {number} [anchorClientX] - Anchor X in client (viewport) coordinates.
 * @param {number} [anchorClientY] - Anchor Y in client (viewport) coordinates.
 */
export function setZoom(scale, anchorClientX, anchorClientY) {
  const oldScale = zoomScale;
  zoomScale = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, scale));

  const wrapper = document.getElementById("canvas-scroll-wrapper");
  const canvasContainer = document.querySelector("#canvas-container");
  if (!wrapper || !canvasContainer ||
      typeof anchorClientX !== "number" || typeof anchorClientY !== "number") {
    applyZoom();
    return;
  }

  // The container's layout position inside the wrapper's scroll content is
  // scale-invariant (transform-origin is 0 0), so measure it once up front
  const wrapperRect = wrapper.getBoundingClientRect();
  const containerRect = canvasContainer.getBoundingClientRect();
  const containerOffsetX = containerRect.left - wrapperRect.left + wrapper.scrollLeft;
  const containerOffsetY = containerRect.top - wrapperRect.top + wrapper.scrollTop;

  // Canvas-content point currently under the anchor
  const anchorX = anchorClientX - wrapperRect.left;
  const anchorY = anchorClientY - wrapperRect.top;
  const contentX = (wrapper.scrollLeft + anchorX - containerOffsetX) / oldScale;
  const contentY = (wrapper.scrollTop + anchorY - containerOffsetY) / oldScale;

  // Apply transform + update scroll area first, then re-anchor
  applyZoom();
  wrapper.scrollLeft = containerOffsetX + contentX * zoomScale - anchorX;
  wrapper.scrollTop = containerOffsetY + contentY * zoomScale - anchorY;
}


// ####################################################
// RIGHT-CLICK PAN (Miro-style)
//

(function initRightClickPan() {
  const wrapper = document.getElementById("canvas-scroll-wrapper");
  if (!wrapper) return;

  let isPanning = false;
  let startX = 0;
  let startY = 0;
  let scrollLeft = 0;
  let scrollTop = 0;

  wrapper.addEventListener("mousedown", (e) => {
    if (e.button !== 2) return;
    isPanning = true;
    startX = e.clientX;
    startY = e.clientY;
    scrollLeft = wrapper.scrollLeft;
    scrollTop = wrapper.scrollTop;
    wrapper.classList.add("is-panning");
    e.preventDefault();
    e.stopPropagation();
  }, { capture: true });

  document.addEventListener("mousemove", (e) => {
    if (!isPanning) return;
    wrapper.scrollLeft = scrollLeft - (e.clientX - startX);
    wrapper.scrollTop = scrollTop - (e.clientY - startY);
  });

  document.addEventListener("mouseup", (e) => {
    if (!isPanning) return;
    isPanning = false;
    wrapper.classList.remove("is-panning");
  });

  // Suppress context menu only after a drag (allow normal right-click menu for small movements)
  wrapper.addEventListener("contextmenu", (e) => {
    if (isPanning || Math.abs(e.clientX - startX) > 3 || Math.abs(e.clientY - startY) > 3) {
      e.preventDefault();
    }
  });
})();