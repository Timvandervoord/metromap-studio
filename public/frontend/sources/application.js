/**
 * @fileoverview Main application entry point for MetroMap Design Studio.
 *
 * Exposes the {@link window.MetroMapEngine} API (mount, getData, isReady) for
 * fullstack integration via the orchestrator, and provides {@link loadInterface}
 * as the legacy standalone entry point. Re-exports all UI/toolbar/station/export
 * modules so they are available as `window.*` globals for inline onclick handlers.
 *
 * @module application
 */

import MetroMapDesigner from './metromapdesigner/MetroMapDesigner.js?v=1.2.35';
import * as helpers from './metromapdesigner/common.js?v=1.2.35';
import * as config from './metromapdesigner/config.js?v=1.2.35';

// UI functions
import * as ui from './interfacemodules/uifunctions.js?v=1.2.35';
export * from './interfacemodules/uifunctions.js?v=1.2.35';

// Station editor functions
import * as stationEditor from './interfacemodules/stationeditor.js?v=1.2.35';
export * from './interfacemodules/stationeditor.js?v=1.2.35';

// Toolbar functions
import * as toolbar from './interfacemodules/toolbar.js?v=1.2.35';
export * from './interfacemodules/toolbar.js?v=1.2.35';

// Export functions
import * as exportFunctions from './interfacemodules/exportfunctions.js?v=1.2.35';
export * from './interfacemodules/exportfunctions.js?v=1.2.35';

// Upload handlers
import * as uploadHandlers from './interfacemodules/uploadhandlers.js?v=1.2.35';
export * from './interfacemodules/uploadhandlers.js?v=1.2.35';

// Station legend editor functions
import * as legendEditor from './interfacemodules/legendeditor.js?v=1.2.35';
export * from './interfacemodules/legendeditor.js?v=1.2.35';

// Two-finger canvas gestures (pan + pinch-zoom) — side-effect module
import './interfacemodules/canvasgestures.js?v=1.2.35';


// ####################################################
// INTERFACE VARIABLES
//

// MetromapDesigner instance
let metromapdesignapplication = null;

// Base path for static assets — set by mount(), defaults to legacy standalone paths
let assetBasePath = '';


// ####################################################
// INIT THE APP
//

const LANGUAGE_STORAGE_KEY = "mm-language";

/**
 * Reads the interface language chosen earlier on this device.
 *
 * @private
 * @returns {string|null} Language code, or null when none is stored or storage is unavailable.
 */
function readStoredLanguage() {
  try {
    return localStorage.getItem(LANGUAGE_STORAGE_KEY);
  } catch {
    return null; // storage blocked (privacy mode, sandboxed frame)
  }
}

/**
 * Remembers the interface language so the next visit starts in it.
 *
 * @private
 * @param {string} lang - Language code.
 */
function storeLanguage(lang) {
  try {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, lang);
  } catch {
    // Not remembering is acceptable; the switch itself already happened
  }
}

/**
 * Brings the language controls and `<html lang>` in line with a language:
 * the hidden selector, the active button in the hamburger menu, and the
 * document language (screen readers and hyphenation rely on it).
 *
 * @private
 * @param {string} lang - Language code.
 */
function reflectLanguage(lang) {
  document.documentElement.lang = lang;
  const selector = document.getElementById(config.applicationConfig.languageSelector);
  if (selector) selector.value = lang;
  document.querySelectorAll(".hamburger-lang-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.lang === lang);
  });
}

/**
 * Initializes the user interface for the MetroMap design application.
 *
 * This function sets up event listeners, initializes internationalization (i18n) for
 * language support, configures toolbars, uploads, and tooltips, and prepares the interface
 * for user interactions.
 *
 * @function
 */
function initInterface() {
  // Initialize the color buttons and color picker
  toolbar.generateColorButtons(metromapdesignapplication);
  toolbar.initColorPicker(metromapdesignapplication);

  // Initialize zoom display
  ui.updateZoomDisplay();

  // Translate the interface with error handling for individual language files
  const loadLanguage = async (lang) => {
    try {
      // Cache-busted like every other own asset: without ?v= a returning
      // visitor keeps a cached locale file and misses newly added keys,
      // which then fall back to the Dutch text hardcoded in the markup.
      const response = await fetch(`${assetBasePath}locales/${lang}.json?v=1.2.35`);
      if (!response.ok) {
        console.warn(`Failed to load ${lang}.json: ${response.status}`);
        return null;
      }
      return await response.json();
    } catch (error) {
      console.warn(`Error loading ${lang}.json:`, error);
      return null;
    }
  };

  Promise.all([
    loadLanguage("en"),
    loadLanguage("nl"),
    loadLanguage("de"),
    loadLanguage("es"),
    loadLanguage("fr"),
  ]).then(([en, nl, de, es, fr]) => {
    // Filter out failed loads and ensure we have at least one language
    const resources = {};
    if (en) resources.en = { translation: en };
    if (nl) resources.nl = { translation: nl };
    if (de) resources.de = { translation: de };
    if (es) resources.es = { translation: es };
    if (fr) resources.fr = { translation: fr };

    // Fallback to English if no languages loaded
    if (Object.keys(resources).length === 0) {
      ui.showAlert("Failed to load language files. Using fallback.", "warning");
      resources.en = { translation: {} };
    }
    // The language picked last time on this device, else the configured default
    const startLanguage = resources[readStoredLanguage()] ? readStoredLanguage() : config.applicationConfig.defaultLanguage;

    i18next.init(
      {
        lng: startLanguage,
        resources,
      },
      function (err) {
        if (err) {
          ui.showAlert("Error loading languages: " + err, "danger");
          return;
        }

        // Apply the start language to the page and to the language controls
        ui.updatePageContentWithi18n(i18next.getResourceBundle(startLanguage, "translation"));
        reflectLanguage(startLanguage);

        // Set handler for changing language
        const languageSelector = document.getElementById(config.applicationConfig.languageSelector);
        if (languageSelector) {
          languageSelector.addEventListener("change", function () {
            const lang = this.value;
            i18next.changeLanguage(lang, function (err) {
              if (err) {
                ui.showAlert("Error switching language: " + err, "danger");
                return;
              }

              // Update the language content based on the newly selected language
              const newLangContent = i18next.getResourceBundle(lang, "translation");
              ui.updatePageContentWithi18n(newLangContent);
              reflectLanguage(lang);
              storeLanguage(lang);
            });
          });
        }
      }
    );
  });

  // Set app data in the document (only if elements exist — they may not in the fullstack editor)
  const appVersionEl = document.getElementById("appVersion");
  const appNameEl = document.getElementById("appName");
  if (appVersionEl) appVersionEl.textContent = config.applicationConfig.appVersion;
  if (appNameEl) appNameEl.textContent = config.applicationConfig.appName;
  document.title = `${config.applicationConfig.appName} | ${config.applicationConfig.appVersion}`;

  // Setup upload handlers
  uploadHandlers.setupUploadListeners(metromapdesignapplication, toolbar.generateColorButtons, stationEditor.addStationEditorHooks);

  // Initialize tooltips
  const tooltipElements = document.querySelectorAll('[data-bs-toggle="tooltip"]');
  const tooltips = [...tooltipElements].map((tooltipElement) => new bootstrap.Tooltip(tooltipElement));

  // Any press hides every tooltip. Bootstrap also shows them on focus, so after a
  // click the focused button kept its tooltip over the popover it had just opened
  // (it swallowed the click on "+"). Buttons inside a popover that closes on click
  // (station tools) never get a mouseleave, so their tooltip stayed behind,
  // parked at the top-left corner once the button was hidden.
  document.addEventListener("pointerdown", () => {
    tooltips.forEach((tooltip) => tooltip.hide());
  }, true);

}

/**
 * Core initialization logic shared by both mount() and loadInterface().
 * Sets up the MetroMapDesigner instance, registers globals, hooks, and interface.
 *
 * @param {HTMLElement} containerEl - The DOM element to mount the SVG canvas into
 * @private
 */
async function initializeEngine(containerEl) {
    metromapdesignapplication = new MetroMapDesigner(containerEl);

    // Make globally available for inline onclick handlers
    window.metromapApp = metromapdesignapplication;
    window.exportFunctions = exportFunctions;
    window.toolbar = toolbar;
    window.ui = ui;
    window.stationEditor = stationEditor;
    window.uploadHandlers = uploadHandlers;
    window.legendEditor = legendEditor;

    // Open the matching legend editor when a legend block is tapped.
    // Set on the designer singleton so they survive map reloads and undo restores.
    metromapdesignapplication.onEditStationLegend = legendEditor.openStationLegendEditor;
    metromapdesignapplication.onEditMetrolineLegend = legendEditor.openMetrolineLegendEditor;
    // Short user-facing messages from the engine (i18n key + alert type)
    metromapdesignapplication.onNotice = (key, type) => ui.showAlert(ui.t(key), type);

    // Attach hooks to respond to state changes
    stationEditor.addStationEditorHooks();

    // Initialize interface components
    initInterface();

    // Add cleanup on page unload to prevent memory leaks
    window.addEventListener('beforeunload', () => {
      if (metromapdesignapplication) {
        metromapdesignapplication.destroy();
        metromapdesignapplication = null;
      }
    });

    // Set the default metroline tool with the configured default color, or fall back to the first palette color
    const defaultColor = config.metrolineConfig.defaultColor
        ? helpers.convertToRgb(config.metrolineConfig.defaultColor)
        : helpers.convertToRgb(metromapdesignapplication.getAllMetrolineColors()[0]);
    toolbar.useMetrolineTool(defaultColor, metromapdesignapplication);
}

/**
 * Initializes and starts the MetroMap design application interface.
 * This is the LEGACY entry point, used when running standalone via index.html.
 *
 * @async
 * @function
 * @throws {Error} Displays an alert if initialization fails or if map retrieval errors occur.
 */
export async function loadInterface() {
    // Legacy standalone mode — asset paths are relative to index.html
    assetBasePath = '';

    await initializeEngine(document.getElementById("canvas-container"));

    // Load the default map from a predefined URL
    try {
      await metromapdesignapplication.loadMapFromUrl("sources/defaultCanvas.svg", true);
    } catch (defaultMapError) {
      console.error('Failed to load default map:', defaultMapError.message);
      ui.showAlert('Critical error: Unable to initialize map. Please refresh the page.', 'danger');
      throw new Error('Failed to load default map');
    }

    // Re-register hooks now that map is initialized (initializeEngine runs too early)
    stationEditor.addStationEditorHooks();

    // Resize the canvas to the default dimensions (after map is loaded)
    metromapdesignapplication.canvasChangeSize(config.applicationConfig.canvasSizes[0].width, config.applicationConfig.canvasSizes[0].height);
    metromapdesignapplication.stateManager?.clearStates(); // Preparing the canvas is not an undo step
}


// ####################################################
// METRO MAP ENGINE API
//
// This is the interface used by the fullstack orchestrator (map-orchestrator.js).
// It replaces the auto-init pattern with an explicit mount/getData/isReady API.
//

/**
 * MetroMapEngine — Public API for the fullstack application layer.
 *
 * The orchestrator calls mount() to initialize the rendering engine,
 * getData() to extract map state for persistence, and isReady() to
 * check initialization status.
 */
window.MetroMapEngine = {

  /**
   * Mount the rendering engine into a DOM container.
   *
   * @param {string|HTMLElement} container - CSS selector or DOM element for the SVG canvas host
   * @param {Object|null} data - Initial map data (JSON) to load, or null for a blank canvas
   * @param {Object} [configOverrides={}] - Org-specific config overrides (colors, fonts, canvas, etc.)
   */
  async mount(container, data, configOverrides = {}) {
    const el = typeof container === 'string'
      ? document.querySelector(container)
      : container;

    if (!el) {
      throw new Error(`MetroMapEngine.mount(): Container not found: ${container}`);
    }

    // Apply organization-specific config overrides before engine init
    // Note: org config may store colors as hex (from input[type="color"]) — normalize to rgb
    if (configOverrides.metrolineColors) {
      config.applicationConfig.metrolineColors = configOverrides.metrolineColors.map(c => helpers.convertToRgb(c));
    }
    if (configOverrides.appName) {
      config.applicationConfig.appName = configOverrides.appName;
    }
    if (configOverrides.defaultLanguage) {
      config.applicationConfig.defaultLanguage = configOverrides.defaultLanguage;
    }
    if (configOverrides.canvasSizes) {
      config.applicationConfig.canvasSizes = configOverrides.canvasSizes;
    }
    if (configOverrides.stationVisualConfig) {
      Object.assign(config.stationVisualConfig, configOverrides.stationVisualConfig);
    }
    if (configOverrides.metrolineConfig) {
      Object.assign(config.metrolineConfig, configOverrides.metrolineConfig);
      if (config.metrolineConfig.defaultColor) {
        config.metrolineConfig.defaultColor = helpers.convertToRgb(config.metrolineConfig.defaultColor);
      }
    }
    if (configOverrides.legendaConfig) {
      Object.assign(config.legendaConfig, configOverrides.legendaConfig);
    }
    if (configOverrides.stationLegendConfig) {
      Object.assign(config.stationLegendConfig, configOverrides.stationLegendConfig);
    }
    if (configOverrides.gridConfig) {
      Object.assign(config.gridConfig, configOverrides.gridConfig);
    }
    if (configOverrides.titleTextConfig) {
      Object.assign(config.titleTextConfig, configOverrides.titleTextConfig);
    }
    if (configOverrides.subTitleTextConfig) {
      Object.assign(config.subTitleTextConfig, configOverrides.subTitleTextConfig);
    }
    if (configOverrides.customTextDefaults) {
      Object.assign(config.customTextDefaults, configOverrides.customTextDefaults);
    }
    if (configOverrides.availableFonts) {
      config.availableFonts = configOverrides.availableFonts;
    }
    if (configOverrides.viewOnly) {
      config.applicationConfig.viewOnly = true;
    }

    // Fullstack mode — assets served from /frontend/ via express.static
    assetBasePath = 'frontend/';

    await initializeEngine(el);

    // Determine canvas URL — org-specific (from DB) or default
    const canvasUrl = (configOverrides.hasCustomCanvas && configOverrides.orgSlug)
      ? `org-canvas/${configOverrides.orgSlug}`
      : 'frontend/sources/defaultCanvas.svg';

    // Always load the default canvas first so this.map gets initialised
    try {
      await metromapdesignapplication.loadMapFromUrl(canvasUrl, true);
    } catch (err) {
      console.error('Failed to load default map:', err.message);
      // Fallback to standard canvas if org-specific one fails
      if (canvasUrl !== 'frontend/sources/defaultCanvas.svg') {
        try {
          await metromapdesignapplication.loadMapFromUrl('frontend/sources/defaultCanvas.svg', true);
        } catch (fallbackErr) {
          console.error('Fallback canvas also failed:', fallbackErr.message);
        }
      }
      ui.showAlert('Unable to initialize blank canvas. Please refresh.', 'danger');
    }

    // Re-register hooks now that map is initialized (initializeEngine runs too early)
    stationEditor.addStationEditorHooks();

    if (data && typeof data === 'object' && Object.keys(data).length > 0) {
      // Load existing map data from the database on top of the blank canvas
      // fromJSON() calls setDimensions() internally, so dimensions are already restored
      metromapdesignapplication.map.fromJSON(data);
      // Re-sync UI after loading data
      toolbar.clearMetroButtons();
      toolbar.generateColorButtons(metromapdesignapplication);
      stationEditor.addStationEditorHooks();
    } else {
      // No saved data: apply the default canvas size to the blank canvas
      metromapdesignapplication.canvasChangeSize(config.applicationConfig.canvasSizes[0].width, config.applicationConfig.canvasSizes[0].height);
      metromapdesignapplication.stateManager?.clearStates(); // Preparing the canvas is not an undo step
    }
  },

  /**
   * Extract the current map state as a serializable JSON object.
   * @returns {Object} The complete map data for persistence
   */
  getData() {
    if (!metromapdesignapplication) {
      throw new Error('MetroMapEngine.getData(): Engine not initialized. Call mount() first.');
    }
    return metromapdesignapplication.map.toJSON();
  },

  /**
   * Check if the engine has been initialized and is ready.
   * @returns {boolean} true if the engine is mounted and operational
   */
  isReady() {
    return metromapdesignapplication !== null;
  }
};


// ####################################################
// EXPORTED UI ACTIONS (used by onclick handlers in HTML)
//

/**
 * Moves all elements on the metro map in the specified direction.
 * @param {string} direction - The direction to move ('left', 'right', 'up', 'down')
 */
export function moveMetroMap(direction) {
  metromapdesignapplication.moveEveryThingAlongGrid(direction);
}

/**
 * Clears the entire metro map and resets the interface.
 */
export function clearMetroMap() {
  metromapdesignapplication.clearMap();
  toolbar.clearMetroButtons();
  toolbar.generateColorButtons(metromapdesignapplication);
  stationEditor.addStationEditorHooks();
}

/**
 * Undoes the last action performed on the metro map.
 */
export function undoAction() {
  metromapdesignapplication.undo();
  toolbar.clearMetroButtons();
  toolbar.generateColorButtons(metromapdesignapplication);
  stationEditor.addStationEditorHooks();
}

/**
 * Changes the size of the canvas based on the selected size.
 * @param {string} selectedSize - The size identifier (e.g., "big", "huge", or "default").
 */
export function changeCanvasSize(selectedSize) {
  if (!selectedSize || typeof selectedSize !== 'string') {
    console.error('Invalid canvas size parameter:', selectedSize);
    ui.showAlert('Invalid canvas size selection', 'warning');
    return;
  }

  const sizeMap = {
    big: config.applicationConfig.canvasSizes[1] || { width: 1920, height: 1440 },
    huge: config.applicationConfig.canvasSizes[2] || { width: 2560, height: 1920 },
    default: config.applicationConfig.canvasSizes[0] || { width: 1280, height: 960 },
  };

  const newSize = sizeMap[selectedSize.toLowerCase()];
  if (!newSize) {
    console.error(`Invalid canvas size: '${selectedSize}'. Valid options are "big", "huge", or "default".`);
    ui.showAlert(`Invalid canvas size: '${selectedSize}'. Please select a valid size.`, 'warning');
    return;
  }

  if (newSize.width < 100 || newSize.width > 10000 || newSize.height < 100 || newSize.height > 10000) {
    console.error('Canvas dimensions out of valid range:', newSize);
    ui.showAlert('Canvas dimensions are out of valid range (100-10000px)', 'warning');
    return;
  }

  try {
    metromapdesignapplication.canvasChangeSize(newSize.width, newSize.height);
  } catch (error) {
    console.error('Failed to change canvas size:', error);
    ui.showAlert('Failed to change canvas size: ' + error.message, 'danger');
  }
}
