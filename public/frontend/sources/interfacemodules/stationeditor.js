/**
 * @fileoverview Station property editor UI for the metro map editor.
 * Provides a draggable panel for editing station name, date, description,
 * link, type, shape, size, and orientation. Hooks into map selection events.
 */

import * as ui from './uifunctions.js?v=1.2.33';
import * as config from '../metromapdesigner/config.js?v=1.2.33';
import { getTextFormatting, getTextFormattingFromAttributes, applyTextFormatting, loadGoogleFont } from './textformat.js?v=1.2.33';
import { openColorPicker, convertToRgb } from '../metromapdesigner/common.js?v=1.2.33';

let stationEditor = document.getElementById("stationEditor");

/**
 * Helper function to get application instance with null check.
 * 
 * @private
 * @returns {Object|null} The metro map application instance or null if not initialized
 */
function getApp() {
  const app = window.metromapApp;
  if (!app) {
    console.warn('Application not initialized yet');
    return null;
  }
  return app;
}

// ####################################################
// FORMAT CONTROLS (inline in station editor panel)
//

/**
 * Builds an inline format control row (font, size, color, bold, italic)
 * and appends it to the given container. Returns an object with a sync
 * method to populate controls from an SVG text/tspan element.
 *
 * @param {HTMLElement} container - The DOM element to append controls to.
 * @param {Object} [options] - Options for the format row.
 * @param {boolean} [options.useAttributes=false] - Read formatting from SVG attributes instead of computed style (for tspan elements).
 * @param {string} [options.tspanSelector="tspan"] - CSS selector for child tspans to propagate formatting to.
 * @returns {{ sync(el: SVGElement): void }}
 */
function buildFormatRow(container, { useAttributes = false, tspanSelector = "tspan" } = {}) {
  const readFormatting = useAttributes ? getTextFormattingFromAttributes : getTextFormatting;
  const fonts = config.availableFonts || ["Barlow"];
  let textElement = null;

  function saveUndoAndApply(changes) {
    if (!textElement) return;
    const app = getApp();
    if (app) app.stateManager.saveState(app.map);
    applyTextFormatting(textElement, changes, tspanSelector);
  }

  // -- Font select --
  const fontSelect = document.createElement('select');
  fontSelect.className = 'text-format-font';
  fontSelect.title = 'Font';
  fonts.forEach(font => {
    const opt = document.createElement('option');
    opt.value = font;
    opt.textContent = font;
    opt.style.fontFamily = font;
    fontSelect.appendChild(opt);
  });
  fontSelect.addEventListener('change', () => {
    loadGoogleFont(fontSelect.value);
    saveUndoAndApply({ fontFamily: fontSelect.value });
  });

  // -- Size group --
  const sizeGroup = document.createElement('div');
  sizeGroup.className = 'text-format-size-group';

  const sizeDown = document.createElement('button');
  sizeDown.className = 'text-format-btn';
  sizeDown.type = 'button';
  sizeDown.textContent = '\u2212';
  sizeDown.title = '-1';
  sizeDown.addEventListener('click', () => {
    const cur = parseInt(sizeInput.value, 10) || 14;
    const val = Math.max(6, cur - 1);
    sizeInput.value = val;
    saveUndoAndApply({ fontSize: val });
  });

  const sizeInput = document.createElement('input');
  sizeInput.type = 'number';
  sizeInput.className = 'text-format-size-input';
  sizeInput.min = 6;
  sizeInput.max = 72;
  sizeInput.step = 1;
  sizeInput.addEventListener('change', () => {
    const val = Math.max(6, Math.min(72, parseInt(sizeInput.value, 10) || 14));
    sizeInput.value = val;
    saveUndoAndApply({ fontSize: val });
  });
  sizeInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      sizeInput.dispatchEvent(new Event('change'));
    }
    e.stopPropagation();
  });

  const sizeUp = document.createElement('button');
  sizeUp.className = 'text-format-btn';
  sizeUp.type = 'button';
  sizeUp.textContent = '+';
  sizeUp.title = '+1';
  sizeUp.addEventListener('click', () => {
    const cur = parseInt(sizeInput.value, 10) || 14;
    const val = Math.min(72, cur + 1);
    sizeInput.value = val;
    saveUndoAndApply({ fontSize: val });
  });

  sizeGroup.appendChild(sizeDown);
  sizeGroup.appendChild(sizeInput);
  sizeGroup.appendChild(sizeUp);

  // -- Color button --
  const colorBtn = document.createElement('button');
  colorBtn.className = 'text-format-btn text-format-color-btn';
  colorBtn.type = 'button';
  colorBtn.title = 'Color';
  const colorSwatch = document.createElement('span');
  colorSwatch.className = 'text-format-color-swatch';
  colorBtn.appendChild(colorSwatch);

  colorBtn.addEventListener('click', () => {
    const fmt = readFormatting(textElement);
    const hex = rgbToHex(fmt?.fill || 'rgb(0,0,0)');
    openColorPicker(colorBtn, hex, (hexColor) => {
      const rgb = convertToRgb(hexColor);
      colorSwatch.style.backgroundColor = rgb;
      saveUndoAndApply({ fill: rgb });
    });
  });

  // Assemble
  container.appendChild(fontSelect);
  container.appendChild(sizeGroup);
  container.appendChild(colorBtn);

  return {
    /** Sync controls to the given SVG text/tspan element */
    sync(el) {
      textElement = el;
      const fmt = readFormatting(el);
      if (!fmt) return;
      fontSelect.value = fmt.fontFamily;
      sizeInput.value = fmt.fontSize;
      colorSwatch.style.backgroundColor = fmt.fill;
    }
  };
}

/** Convert rgb(r,g,b) to #rrggbb */
function rgbToHex(color) {
  if (color.startsWith('#')) return color;
  const match = color.match(/(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  if (!match) return '#000000';
  const [, r, g, b] = match;
  return '#' + [r, g, b].map(c => Number(c).toString(16).padStart(2, '0')).join('');
}

// Build format rows (once, on module load)
const nameFormatRow = document.getElementById('stationNameFormatRow');
const dateFormatRow = document.getElementById('stationDateFormatRow');
const nameFormat = nameFormatRow ? buildFormatRow(nameFormatRow, { tspanSelector: "tspan.stationNameRule" }) : null;
const dateFormat = dateFormatRow ? buildFormatRow(dateFormatRow, { useAttributes: true }) : null;

// ####################################################
// DRAGGABLE PANEL
//

(function initDraggable() {
  if (!stationEditor) return;
  const header = stationEditor.querySelector('.context-panel-header');
  if (!header) return;

  let isDragging = false;
  let offsetX = 0;
  let offsetY = 0;

  header.style.cursor = 'grab';
  header.style.userSelect = 'none';

  header.addEventListener('mousedown', (e) => {
    // Ignore clicks on buttons inside the header
    if (e.target.closest('button')) return;
    isDragging = true;
    header.style.cursor = 'grabbing';

    const rect = stationEditor.getBoundingClientRect();
    offsetX = e.clientX - rect.left;
    offsetY = e.clientY - rect.top;

    // Switch from right-anchored to left-anchored positioning
    stationEditor.style.left = rect.left + 'px';
    stationEditor.style.top = rect.top + 'px';
    stationEditor.style.right = 'auto';

    e.preventDefault();
  });

  document.addEventListener('mousemove', (e) => {
    if (!isDragging) return;
    const x = Math.max(0, Math.min(e.clientX - offsetX, window.innerWidth - stationEditor.offsetWidth));
    const y = Math.max(0, Math.min(e.clientY - offsetY, window.innerHeight - stationEditor.offsetHeight));
    stationEditor.style.left = x + 'px';
    stationEditor.style.top = y + 'px';
  });

  document.addEventListener('mouseup', () => {
    if (!isDragging) return;
    isDragging = false;
    header.style.cursor = 'grab';
  });
})();

// ####################################################
// SHOW AND HIDE STATION EDITOR
//

/**
 * Shows or hides the station editor based on station selection.
 * 
 * If a station is provided and the current tool is not the move tool,
 * the editor is populated with station data and shown. Otherwise, the editor is hidden.
 * 
 * @param {Object|null} station - The station object to edit, or null to hide editor
 * @example
 * // Show editor for a station
 * stationEditorShow(selectedStation);
 * 
 * // Hide editor
 * stationEditorShow(null);
 */
export function stationEditorShow(station = null) {
  const app = getApp();
  if (!app) return;
  
  // If station is given, show editor and display it, otherwise hide the editor
  const tool = app.getTool();
  if (station && tool !== "eraserTool") {
    document.getElementById("stationEditorName").value = station.getName();
    document.getElementById("stationEditorDate").value = station.getDate();
    // Rebuild type options from the map's station legend before selecting —
    // covers map load, undo/redo restores, and legend edits in one place
    refreshStationTypeOptions();
    document.getElementById("editStationType").value = station.getType();
    document.getElementById("stationEditorLink").value = station.getLink();
    document.getElementById("stationEditorOrientation").value = station.getOrientation();
    document.getElementById("editStationShapeType").value = station.getShape();
    document.getElementById("stationEditorBeschrijving").value = station.getDescription();

    // Enable connection attribute fields for these type of stations
    document.getElementById("editStationSize").value = station.getWidth();
    if (station.getShape() === "connection") {
      document.getElementById("editStationSize").removeAttribute("disabled");
    } else {
      document.getElementById("editStationSize").disabled = true;
    }

    // Sync format controls to the station's live SVG text elements
    const nameEl = station.stationNameGroupLayer?.querySelector("text.stationName");
    const dateEl = station.stationNameGroupLayer?.querySelector("tspan.stationDate");
    if (nameFormat && nameEl) nameFormat.sync(nameEl);
    if (dateFormat && dateEl) dateFormat.sync(dateEl);

    // Show station editor in place
    showStationEditor()
  } else {
    hideStationEditor();
  }
}

/**
 * Hides the station editor by applying the hidden CSS class.
 * 
 * @example
 * // Hide the station editor
 * hideStationEditor();
 */
export function hideStationEditor() {
  if (!stationEditor) return; // The view-only share page has no panel
  stationEditor.classList.toggle("stationEditorHidden", true);
  stationEditor.classList.toggle("stationEditorShow", false);
}

/**
 * Shows the station editor if the current tool is not the move tool.
 * 
 * @example
 * // Show the station editor
 * showStationEditor();
 */
export function showStationEditor() {
  const app = getApp();
  const tool = app && app.getTool();
  if (stationEditor && app && tool !== "eraserTool") {
    stationEditor.classList.toggle("stationEditorHidden", false);
    stationEditor.classList.toggle("stationEditorShow", true);
  }
}

// ####################################################
// STATION EDITOR FUNCTIONS
//


/**
 * Changes the name of the selected station with input validation.
 * 
 * Validates the input length (max 100 characters) and updates the station name.
 * Shows a warning if the name is truncated.
 * 
 * @param {HTMLInputElement} newValue - The input element containing the new station name
 * @example
 * // Change station name from input field
 * changeStationName(document.getElementById('stationName'));
 */
export function changeStationName(newValue) {
  const app = getApp();
  if (!app) return;
  
  const value = newValue.value?.trim();
  if (value && value.length <= 100) { // Reasonable limit for station names
    app.changeSelectedStationProperty("name", value);
  } else if (value && value.length > 100) {
    newValue.value = value.substring(0, 100);
    app.changeSelectedStationProperty("name", newValue.value);
    ui.showAlert(ui.t('i18n_warning_station_name_truncated'), "warning");
  }
}

/**
 * Changes the size of the selected station with input validation.
 * 
 * Validates that the size is between 2 and 7, which are the allowed station sizes.
 * 
 * @param {HTMLSelectElement} selectedSize - The select element containing the new station size
 * @example
 * // Change station size from select dropdown
 * changeStationSize(document.getElementById('stationSize'));
 */
export function changeStationSize(selectedSize) {
  const app = getApp();
  if (!app) return;
  
  const size = parseInt(selectedSize.value, 10);
  if (size >= 2 && size <= 7) {
    app.changeSelectedStationProperty("width", size);
  } else {
    console.warn(`Invalid station size: ${selectedSize.value}. Must be between 2 and 7.`);
  }
}

/**
 * Changes the date of the selected station with input validation.
 * 
 * The date field can contain text and is limited to 100 characters.
 * Shows a warning if the date is truncated.
 * 
 * @param {HTMLInputElement} newValue - The input element containing the new station date
 * @example
 * // Change station date from input field
 * changeStationDate(document.getElementById('stationDate'));
 */
export function changeStationDate(newValue) {
  const app = getApp();
  if (!app) return;
  
  const value = newValue.value?.trim();
  if (!value || value.length <= 100) {
    app.changeSelectedStationProperty("date", value || "");
  } else {
    newValue.value = value.substring(0, 100);
    app.changeSelectedStationProperty("date", newValue.value);
    ui.showAlert(ui.t('i18n_warning_date_truncated'), "warning");
  }
}

/**
 * Changes the description of the selected station with input validation.
 * 
 * Validates the input length (max 500 characters) and updates the station description.
 * Shows a warning if the description is truncated.
 * 
 * @param {HTMLTextAreaElement} newValue - The textarea element containing the new station description
 * @example
 * // Change station description from textarea
 * changeStationDescription(document.getElementById('stationDescription'));
 */
export function changeStationDescription(newValue) {
  const app = getApp();
  if (!app) return;
  
  const value = newValue.value?.trim();
  if (!value || value.length <= 500) { // Reasonable limit for descriptions
    app.changeSelectedStationProperty("description", value || "");
  } else {
    newValue.value = value.substring(0, 500);
    app.changeSelectedStationProperty("description", newValue.value);
    ui.showAlert(ui.t('i18n_warning_description_truncated'), "warning");
  }
}

/**
 * Changes the link of the selected station with URL validation.
 * 
 * Validates URL format and length (max 200 characters). Automatically prepends
 * 'https://' if no protocol is specified. Shows warnings for invalid or truncated URLs.
 * 
 * @param {HTMLInputElement} newValue - The input element containing the new station link
 * @example
 * // Change station link from input field
 * changeStationLink(document.getElementById('stationLink'));
 */
export function changeStationLink(newValue) {
  const app = getApp();
  if (!app) return;

  let value = newValue.value?.trim();
  if (!value) {
    app.changeSelectedStationProperty("link", "");
    return;
  }
  
  // Auto-prepend https:// if no protocol or path prefix
  if (!value.startsWith('http://') && !value.startsWith('https://') && !value.startsWith('/')) {
    value = `https://${value}`;
    newValue.value = value;
  }
  app.changeSelectedStationProperty("link", value);
}

/**
 * Rebuilds the station type `<select>` options from the map's station legend.
 *
 * Types that are still used by stations on the map but no longer present in
 * the legend (e.g. maps saved before the legend became editable, or after a
 * legend item was removed) are appended as extra options marked "not in
 * legend", so a station never silently loses its type.
 *
 * @returns {void}
 */
export function refreshStationTypeOptions() {
  const app = getApp();
  const select = document.getElementById("editStationType");
  if (!select || !app?.map?.stationLegenda) return;

  const items = app.map.stationLegenda.getItems();
  const knownSymbols = new Set(items.map((item) => item.symbol));

  const orphanSuffix = config.applicationConfig.currentLangTable?.i18n_station_type_not_in_legend || "niet in legenda";
  const orphanTypes = [...new Set(app.map.stations.map((station) => station.getType()))]
    .filter((type) => type && !knownSymbols.has(type));

  select.replaceChildren();
  items.forEach(({ symbol, label }) => {
    const option = document.createElement("option");
    option.value = symbol;
    option.textContent = label ? `${symbol} — ${label}` : symbol;
    select.appendChild(option);
  });
  orphanTypes.forEach((type) => {
    const option = document.createElement("option");
    option.value = type;
    option.textContent = `${type} — ${orphanSuffix}`;
    select.appendChild(option);
  });
}

/**
 * Changes the type of the selected station.
 *
 * @param {HTMLSelectElement} selectedType - The select element containing the new station type
 * @example
 * // Change station type from select dropdown
 * changeStationType(document.getElementById('stationType'));
 */
export function changeStationType(selectedType) {
  const app = getApp();
  if (!app) return;
  
  app.changeSelectedStationProperty("type", selectedType.value);
}

/**
 * Changes the shape of the selected station and updates UI accordingly.
 * 
 * When the shape is set to 'connection', enables the station size control.
 * For other shapes, disables the size control.
 * 
 * @param {HTMLSelectElement} newValue - The select element containing the new station shape
 * @example
 * // Change station shape from select dropdown
 * changeStationShape(document.getElementById('stationShape'));
 */
export function changeStationShape(newValue) {
  const app = getApp();
  if (!app) return;
  
  app.changeSelectedStationProperty("shape", newValue.value);
  if(newValue.value === "connection") {
    document.getElementById("editStationSize").removeAttribute("disabled");
  } else {
    document.getElementById("editStationSize").disabled = true;
  }
}

/**
 * Attaches event hooks to the metro map for handling user interactions.
 * 
 * This function sets up event listeners for station selection, deselection,
 * and movement events to control the station editor visibility.
 * 
 * @example
 * // Setup station editor hooks
 * addStationEditorHooks();
 */
export function addStationEditorHooks() {
  const app = getApp();
  if (app && app.map) {
    app.map.addHook('selectStation', stationEditorShow);
    app.map.addHook('unSelectStation', stationEditorShow);
    app.map.addHook('movingStation', hideStationEditor);
    app.map.addHook('movedStation', showStationEditor);
    // Runs after every undo, clear and import: the reloaded map has no selection.
    hideStationEditor();
  }
}