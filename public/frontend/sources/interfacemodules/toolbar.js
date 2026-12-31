/**
 * @fileoverview Toolbar UI management for the metro map editor.
 * Handles tool selection, metroline color buttons, station palette,
 * canvas size popover, hamburger menu, language selection, and access
 * to the user manual (HTML and PDF).
 */

import * as helpers from '../metromapdesigner/common.js?v=1.2.35';
import * as ui from './uifunctions.js?v=1.2.35';

// Cache for DOM elements to avoid repeated lookups
let metrolineButtons = null;

/**
 * Gets the metroline buttons container with null safety.
 * 
 * @private
 * @returns {HTMLElement|null} The metroline buttons container or null
 */
function getMetrolineButtons() {
  if (!metrolineButtons) {
    metrolineButtons = document.getElementById("metroline-buttons");
    if (!metrolineButtons) {
      console.warn('Metroline buttons container not found in DOM');
    }
  }
  return metrolineButtons;
}

// ####################################################
// TOOL FUNCTIONS
//

/**
 * Highlights the active tool button in the toolbar by toggling the `toolSelected` CSS class.
 *
 * @param {string} id - The DOM element ID of the tool button to highlight, or "none" to clear.
 */
export function highLightTool(id) {
  // Remove previous selection first
  const previousSelected = document.querySelector(".selectAble.toolSelected");
  if (previousSelected) {
    previousSelected.classList.remove("toolSelected");
  }
  
  // Add to new selection if id provided
  if (id && id !== "none") {
    const targetButton = document.getElementById(id);
    if (targetButton) {
      targetButton.classList.add("toolSelected");
    }
  }
}

// Station tool ID → Bootstrap Icon class mapping
const stationToolIcons = {
  normalStationTool: "bi-record-circle-fill",
  startStationTool: "bi-vinyl-fill",
  endStationTool: "bi-vinyl",
  connectionStationTool: "bi-toggle-on",
};

// Track the currently selected station tool
let currentStationTool = "normalStationTool";

/**
 * Activates a tool by ID, updates the toolbar highlight, and manages station/metroline button state.
 *
 * @param {string} id - The tool identifier (e.g. "moveTool", "normalStationTool").
 * @param {Object} metromapdesignapplication - The metro map application instance.
 */
export function useTool(id, metromapdesignapplication) {
  metromapdesignapplication.setTool(id);
  highLightTool(id);

  // Update active station button if this is a station tool
  if (stationToolIcons[id]) {
    currentStationTool = id;
    const icon = document.getElementById("activeStationIcon");
    const btn = document.getElementById("activeStationBtn");
    if (icon) {
      icon.className = "bi " + stationToolIcons[id];
    }
    if (btn) {
      btn.classList.add("tool-active");
    }
  } else {
    const btn = document.getElementById("activeStationBtn");
    if (btn) btn.classList.remove("tool-active");
  }

  // Close station palette popover
  const popover = document.getElementById("stationPalettePopover");
  if (popover) popover.classList.remove("open");
  // The button disappears without a mouseleave, so its tooltip would stay behind in the corner
  const button = document.getElementById(id);
  if (button && popover?.contains(button)) bootstrap.Tooltip.getInstance(button)?.hide();
}

/**
 * Toggles the background grid overlay on the canvas.
 *
 * @param {Object} metromapdesignapplication - The metro map application instance.
 */
export function gridToggle(metromapdesignapplication) {
  metromapdesignapplication.gridToggle();
}

/**
 * Activates the metroline tool with the specified color.
 * 
 * Sets the metroline color, activates the metroline tool, and updates the UI
 * to highlight the selected color button with performance optimization.
 * 
 * @param {string} color - The color to set for the metroline tool (RGB format)
 * @param {Object} metromapdesignapplication - The metro map application instance
 * @example
 * // Activate metroline tool with red color
 * useMetrolineTool('rgb(255, 0, 0)', app);
 */
export function useMetrolineTool(color, metromapdesignapplication) {
  metromapdesignapplication.setMetrolineColor(color);
  metromapdesignapplication.setTool("metrolineTool");

  // More efficient selection update - remove from all first, then add to specific
  const container = getMetrolineButtons();
  if (!container) return;

  const previousSelected = container.querySelector(".metro-button.colorSelected");
  if (previousSelected) {
    previousSelected.classList.remove("colorSelected");
  }

  // Use data attribute for more efficient selection
  const targetButton = container.querySelector(`button[data-color="${color}"]`) ||
                      container.querySelector(`button[style*="${color}"]`);
  if (targetButton) {
    targetButton.classList.add("colorSelected");
  }

  // Update color badge on metroline tool button
  const badge = document.getElementById("activeColorBadge");
  if (badge) {
    badge.style.backgroundColor = color;
  }

  // Close popovers and remove station tool highlight (metroline is now active)
  const popover = document.getElementById("colorPalettePopover");
  if (popover) popover.classList.remove("open");
  const stBtn = document.getElementById("activeStationBtn");
  if (stBtn) stBtn.classList.remove("tool-active");

  highLightTool("activeColorBtn");
}


// ####################################################
// METROLINE COLOR BUTTONS
//

/**
 * Generates color buttons for all available metroline colors.
 * 
 * Creates or updates color buttons based on the current metroline colors in the application.
 * Removes buttons for colors that no longer exist and adds new buttons as needed.
 * Uses performance optimization to minimize DOM operations.
 * 
 * @param {Object} metromapdesignapplication - The metro map application instance
 * @example
 * // Regenerate all color buttons
 * generateColorButtons(app);
 */
export function generateColorButtons(metromapdesignapplication) {
  const container = getMetrolineButtons();
  if (!container) return;
  
  const existingColors = new Set();
  const colorButtons = container.querySelectorAll(".metro-button");
  
  // Track existing colors to avoid unnecessary DOM operations
  colorButtons.forEach(button => {
    existingColors.add(button.style.backgroundColor);
  });
  
  const currentColors = metromapdesignapplication.getAllMetrolineColors();
  const currentColorsRgb = new Set(currentColors.map(color => helpers.convertToRgb(color)));

  // Remove buttons that are no longer needed (O(1) lookup with Set)
  colorButtons.forEach(button => {
    if (!currentColorsRgb.has(button.style.backgroundColor)) {
      button.remove();
    }
  });
  
  // Add new buttons only if they don't exist
  currentColors.forEach(color => {
    const rgbColor = helpers.convertToRgb(color);
    if (!existingColors.has(rgbColor)) {
      createColorButton(color);
    }
  });
}
/**
 * Adds a new color button from the color picker selection.
 * 
 * Takes the color from the color picker input, validates it, adds it to the
 * application's color palette, and creates a new color button. Shows appropriate
 * alerts for validation errors or duplicate colors.
 * 
 * @param {Object} metromapdesignapplication - The metro map application instance
 * @example
 * // Add color from color picker
 * addColorButton(app);
 */
/**
 * Initializes the color picker so that the "+" button opens the native picker
 * and the chosen color is added automatically on selection.
 *
 * @param {Object} metromapdesignapplication - The metro map application instance
 */
export function initColorPicker(metromapdesignapplication) {
  const addBtn = document.getElementById("kleurToevoegenButton");
  if (!addBtn) return;

  const setup = () => {
    helpers.initGlobalColorPicker();

    addBtn.addEventListener("click", () => {
      helpers.openColorPicker(addBtn, '#000000', (hexColor) => {
        addColorFromHex(hexColor, metromapdesignapplication);
      });
    });
  };

  // Coloris may not be loaded yet (defer), wait for it
  if (window.Coloris) {
    setup();
  } else {
    document.addEventListener('DOMContentLoaded', () => {
      if (window.Coloris) setup();
    });
  }
}

/**
 * Adds a color from a hex value to the metroline palette.
 * Called by the global color picker callback.
 *
 * @param {string} hexColor - Hex color string (e.g. '#ff0000')
 * @param {Object} metromapdesignapplication - The metro map application instance
 */
function addColorFromHex(hexColor, metromapdesignapplication) {
  if (!hexColor) return;

  try {
    const color = helpers.convertToRgb(hexColor);

    if (!helpers.isRgb(color)) {
      ui.showAlert(ui.t('i18n_error_invalid_color'), 'warning');
      return;
    }

    if(metromapdesignapplication.addMetrolineColor(color)) {
      createColorButton(color);
      useMetrolineTool(color, metromapdesignapplication);
    } else {
      ui.showAlert(ui.t('i18n_info_color_exists'), 'info');
    }
  } catch (error) {
    console.error('Error adding color:', error);
    ui.showAlert(ui.t('i18n_error_add_color_failed', { detail: error.message }), 'danger');
  }
}

/**
 * Creates a new color button element with the specified color.
 * 
 * Creates a button element with the given color as background, adds event listeners,
 * and appends it to the metroline buttons container. Uses performance optimization
 * to avoid creating duplicate buttons.
 * 
 * @private
 * @param {string} color - The color for the button (RGB format)
 * @example
 * // Create a red color button
 * createColorButton('rgb(255, 0, 0)');
 */
function createColorButton(color) {
  const rgbColor = helpers.convertToRgb(color);
  
  const container = getMetrolineButtons();
  if (!container) return;
  
  // Use more efficient querySelector instead of querySelectorAll when possible
  const existingButton = container.querySelector(`button[style*="${rgbColor}"]`);
  
  if (!existingButton) {
    // Use DocumentFragment for better performance when adding multiple elements
    const newButton = document.createElement("button");
    newButton.className = "metro-button";
    newButton.style.backgroundColor = rgbColor;
    newButton.setAttribute('data-color', rgbColor); // Add data attribute for easier selection
    
    // Use event delegation pattern for better performance
    newButton.addEventListener("click", () => useMetrolineTool(rgbColor, window.metromapApp), { passive: true });
    container.appendChild(newButton);
  }
}

/**
 * Clears all metro-buttons from the metroline buttons container.
 */
export function clearMetroButtons() {
  const container = getMetrolineButtons();
  if (!container) return;

  const colorButtons = container.querySelectorAll(".metro-button");
  colorButtons.forEach((button) => button.remove());
}


// ####################################################
// COLOR PALETTE POPOVER
//

/**
 * Toggles the color palette popover visibility and activates the metroline tool
 * with the currently selected color. Closes other open popovers.
 */
export function toggleColorPalette() {
  const popover = document.getElementById("colorPalettePopover");
  if (!popover) return;
  // Hide tooltip so it doesn't overlap the popover
  const btn = document.getElementById("activeColorBtn");
  if (btn) {
    const tooltip = bootstrap.Tooltip.getInstance(btn);
    if (tooltip) tooltip.hide();
  }
  // Close other popovers
  const stationPopover = document.getElementById("stationPalettePopover");
  if (stationPopover) stationPopover.classList.remove("open");
  const canvasPopover = document.getElementById("canvasSizePopover");
  if (canvasPopover) canvasPopover.classList.remove("open");
  popover.classList.toggle("open");

  // Activate metroline tool with current color (without closing popover)
  const app = window.metromapApp;
  if (app) {
    const badge = document.getElementById("activeColorBadge");
    const color = badge ? badge.style.backgroundColor : null;
    if (color) {
      app.setMetrolineColor(color);
      app.setTool("metrolineTool");
      highLightTool("none");
      // Remove station tool highlight
      const stBtn = document.getElementById("activeStationBtn");
      if (stBtn) stBtn.classList.remove("tool-active");
    }
  }
}

// ####################################################
// STATION PALETTE POPOVER
//

/**
 * Toggles the station palette popover visibility and activates the current
 * station tool. Closes other open popovers.
 */
export function toggleStationPalette() {
  const popover = document.getElementById("stationPalettePopover");
  if (!popover) return;
  // Hide tooltip so it doesn't overlap the popover
  const btn = document.getElementById("activeStationBtn");
  if (btn) {
    const tooltip = bootstrap.Tooltip.getInstance(btn);
    if (tooltip) tooltip.hide();
  }
  // Close other popovers
  const colorPopover = document.getElementById("colorPalettePopover");
  if (colorPopover) colorPopover.classList.remove("open");
  const canvasPopover = document.getElementById("canvasSizePopover");
  if (canvasPopover) canvasPopover.classList.remove("open");
  popover.classList.toggle("open");

  // Activate current station tool (without closing popover)
  const app = window.metromapApp;
  if (app) {
    app.setTool(currentStationTool);
    highLightTool(currentStationTool);
    // Highlight the active station button
    const btn = document.getElementById("activeStationBtn");
    if (btn) btn.classList.add("tool-active");
  }
}

/**
 * Toggles the canvas size popover visibility. Closes other open popovers.
 */
export function toggleCanvasSizePalette() {
  const popover = document.getElementById("canvasSizePopover");
  if (!popover) return;
  // Hide tooltip so it doesn't overlap the popover
  const btn = document.getElementById("canvasSizeBtn");
  if (btn) {
    const tooltip = bootstrap.Tooltip.getInstance(btn);
    if (tooltip) tooltip.hide();
  }
  // Close other popovers
  const colorPopover = document.getElementById("colorPalettePopover");
  if (colorPopover) colorPopover.classList.remove("open");
  const stationPopover = document.getElementById("stationPalettePopover");
  if (stationPopover) stationPopover.classList.remove("open");
  popover.classList.toggle("open");
}

/**
 * Closes the canvas size popover if it is open.
 */
export function closeCanvasSizePopover() {
  const popover = document.getElementById("canvasSizePopover");
  if (popover) popover.classList.remove("open");
}

/**
 * Selects a canvas size, updates the active indicator, applies the size, and closes the popover.
 *
 * @param {string} size - The canvas size identifier (e.g. "A4", "A3", "custom").
 */
export function selectCanvasSize(size) {
  // Update active state
  const options = document.querySelectorAll(".canvas-size-option");
  options.forEach((opt) => opt.classList.remove("active"));
  const selected = document.querySelector(`.canvas-size-option[data-size="${size}"]`);
  if (selected) selected.classList.add("active");

  // Apply the size change
  window.changeCanvasSize(size);
  closeCanvasSizePopover();
}

// Bootstrap shows a tooltip a moment after the hover or focus. By then the button can be gone, or its popover can be open,
// where the tooltip would cover the choices.
document.addEventListener("show.bs.tooltip", (e) => {
  const button = e.target;
  const popover = {
    activeColorBtn: "colorPalettePopover",
    activeStationBtn: "stationPalettePopover",
    canvasSizeBtn: "canvasSizePopover",
  }[button.id];
  const isOpen = popover && document.getElementById(popover)?.classList.contains("open");
  const isBehindDialog = document.querySelector(".modal.show") && !button.closest(".modal");
  if (isOpen || isBehindDialog || button.getClientRects().length === 0) e.preventDefault();
});

// A dialog opens: nothing of the page behind it may lie over it. An error stays, because it can be about the work.
document.addEventListener("show.bs.modal", () => {
  document.querySelectorAll('[data-bs-toggle="tooltip"]').forEach((button) => {
    bootstrap.Tooltip.getInstance(button)?.hide();
  });
  document.querySelectorAll(".mm-toast:not(.mm-toast-error)").forEach((toast) => toast.remove());
});

// CSS selectors for elements that should not trigger popover close (e.g. floating pickers, modals)
const popoverIgnoreSelectors = '.clr-picker, #globalColorPicker, #textFormatPopover';

// Close popovers when clicking outside
document.addEventListener("click", (e) => {
  // Don't close popovers when interacting with overlay UI elements
  if (e.target.closest(popoverIgnoreSelectors)) return;

  const colorPopover = document.getElementById("colorPalettePopover");
  const colorBtn = document.getElementById("activeColorBtn");
  if (colorPopover && colorBtn && !colorPopover.contains(e.target) && !colorBtn.contains(e.target)) {
    colorPopover.classList.remove("open");
  }

  const stationPopover = document.getElementById("stationPalettePopover");
  const stationBtn = document.getElementById("activeStationBtn");
  if (stationPopover && stationBtn && !stationPopover.contains(e.target) && !stationBtn.contains(e.target)) {
    stationPopover.classList.remove("open");
  }

  const canvasPopover = document.getElementById("canvasSizePopover");
  const canvasBtn = document.getElementById("canvasSizeBtn");
  if (canvasPopover && canvasBtn && !canvasPopover.contains(e.target) && !canvasBtn.contains(e.target)) {
    canvasPopover.classList.remove("open");
  }

  const hamburgerPopover = document.getElementById("hamburgerMenuPopover");
  const hamburgerBtn = document.getElementById("hamburgerMenuBtn");
  if (hamburgerPopover && hamburgerBtn && !hamburgerPopover.contains(e.target) && !hamburgerBtn.contains(e.target)) {
    hamburgerPopover.classList.remove("open");
  }
});

// ####################################################
// HAMBURGER MENU
//

/**
 * Toggles the hamburger menu popover. Closes other open popovers.
 */
export function toggleHamburgerMenu() {
  const popover = document.getElementById("hamburgerMenuPopover");
  if (!popover) return;
  // Close dock popovers
  const colorPopover = document.getElementById("colorPalettePopover");
  if (colorPopover) colorPopover.classList.remove("open");
  const stationPopover = document.getElementById("stationPalettePopover");
  if (stationPopover) stationPopover.classList.remove("open");
  const canvasPopover = document.getElementById("canvasSizePopover");
  if (canvasPopover) canvasPopover.classList.remove("open");
  popover.classList.toggle("open");
}

/**
 * Closes the hamburger menu popover if it is open.
 */
export function closeHamburgerMenu() {
  const popover = document.getElementById("hamburgerMenuPopover");
  if (popover) popover.classList.remove("open");
}

/**
 * Selects a language from the hamburger menu, triggers the legacy i18n system,
 * and closes the menu.
 *
 * @param {string} lang - Language code (e.g. "nl", "en", "de").
 */
export function selectLanguage(lang) {
  // Update hidden select (triggers legacy i18n system)
  const selector = document.getElementById("languageSelector");
  if (selector) {
    selector.value = lang;
    selector.dispatchEvent(new Event("change"));
  }
  // Update active button
  document.querySelectorAll(".hamburger-lang-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.lang === lang);
  });
  closeHamburgerMenu();
}

// ####################################################
// USER MANUAL
//

/**
 * Returns the manual language for the interface language currently selected.
 * The manual only exists in Dutch and English, so every other interface
 * language falls back to English.
 *
 * @private
 * @returns {"nl"|"en"} Language code of the manual to serve.
 */
function getManualLanguage() {
  const selected = document.getElementById("languageSelector")?.value;
  return selected === "nl" ? "nl" : "en";
}

/**
 * Opens the user manual (single-page HTML) in a new browser tab, in the
 * language matching the interface. Uses a root-absolute URL: the manual is
 * served from `public/` at the site root and is not available under an
 * organization prefix.
 *
 * @returns {void}
 */
export function openManual() {
  closeHamburgerMenu();
  window.open(`/handleiding/handleiding-${getManualLanguage()}.html`, "_blank", "noopener");
}

/**
 * Opens the welcome animation in its own modal and starts playback.
 *
 * The clip is silent, so it plays muted without any browser autoplay
 * restrictions. Playback is stopped and rewound when the modal closes, so
 * reopening always starts from the beginning and no audio/video decoding keeps
 * running in the background.
 *
 * @returns {void}
 */
export function openIntroVideo() {
  closeHamburgerMenu();

  const modalElement = document.getElementById("introVideoModal");
  if (!modalElement) return;

  const player = document.getElementById("introVideoPlayer");

  if (player && !player.dataset.resetBound) {
    modalElement.addEventListener("hidden.bs.modal", () => {
      player.pause();
      player.currentTime = 0;
    });
    player.dataset.resetBound = "true";
  }

  bootstrap.Modal.getOrCreateInstance(modalElement).show();

  // play() rejects when the browser blocks it; nothing to recover, the user
  // still has the controls
  player?.play?.().catch(() => {});
}

/**
 * Downloads the user manual as a PDF in the language matching the interface.
 * Uses the `download` attribute so the browser saves the file instead of
 * opening its built-in PDF viewer.
 *
 * @returns {void}
 */
export function downloadManual() {
  closeHamburgerMenu();

  const lang = getManualLanguage();
  const fileName = `handleiding-metromap-design-studio-${lang}.pdf`;

  const link = document.createElement("a");
  link.href = `/handleiding/${fileName}`;
  link.download = fileName;
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}