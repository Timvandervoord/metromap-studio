/**
 * @fileoverview Legend editor UI — drives the two legend modals of the editor.
 *
 * `#stationLegendModal` edits the station-type legend: the legend title and an
 * arbitrary list of one-character symbol + label items. On save it cascades
 * symbol renames to existing stations (swap-safe), updates the legend on the
 * canvas, and refreshes the station type dropdown.
 *
 * `#metrolineLegendModal` edits the name and target group of every metro line
 * on the canvas. Lines can only be created by drawing them, so that modal
 * mirrors the canvas and offers no add or delete controls.
 *
 * Both open on a single tap on their legend block (see
 * MetroMapDesigner#handleLegendTap), via a tool dock button, or via the
 * hamburger menu.
 *
 * @module interfacemodules/legendeditor
 * @see metromapdesigner/classes/stationlegenda
 * @see metromapdesigner/classes/legenda
 */

import * as config from '../metromapdesigner/config.js?v=1.2.35';
import { updatePageContentWithi18n, showAlert } from './uifunctions.js?v=1.2.35';
import { refreshStationTypeOptions } from './stationeditor.js?v=1.2.35';

/**
 * Helper function to get the application instance with null check.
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

/**
 * Looks up a translation in the active language table with a fallback.
 *
 * @private
 * @param {string} key - The i18n key (e.g. "i18n_legend_modal_saved").
 * @param {string} fallback - Text used when no translation is loaded.
 * @returns {string} The translated string or the fallback.
 */
function translate(key, fallback) {
  return config.applicationConfig.currentLangTable?.[key] || fallback;
}

/**
 * Shows a validation error inside a modal.
 *
 * @private
 * @param {string} message - The error message to display.
 * @param {string} [elementId="legend-edit-error"] - Id of the alert element.
 */
function showError(message, elementId = "legend-edit-error") {
  const errorElement = document.getElementById(elementId);
  if (!errorElement) return;
  errorElement.textContent = message;
  errorElement.classList.remove("d-none");
}

/**
 * Hides the validation error inside a modal.
 *
 * @private
 * @param {string} [elementId="legend-edit-error"] - Id of the alert element.
 */
function hideError(elementId = "legend-edit-error") {
  const errorElement = document.getElementById(elementId);
  if (errorElement) errorElement.classList.add("d-none");
}

/**
 * Builds one editable legend row (symbol input + label input + delete button).
 * The original symbol is kept on the row so renames can be cascaded to
 * stations by row identity — this keeps symbol swaps (w↔e) unambiguous.
 *
 * @private
 * @param {string} [symbol=""] - Current one-character symbol.
 * @param {string} [label=""] - Current label text.
 * @param {string} [originalSymbol=""] - Symbol the row had when the modal opened ("" for new rows).
 * @returns {HTMLDivElement} The row element.
 */
function buildLegendRow(symbol = "", label = "", originalSymbol = "") {
  const row = document.createElement("div");
  row.className = "d-flex gap-2 align-items-center legend-edit-row";
  row.dataset.originalSymbol = originalSymbol;

  const symbolInput = document.createElement("input");
  symbolInput.type = "text";
  symbolInput.className = "form-control form-control-sm text-center legend-edit-symbol";
  symbolInput.maxLength = 1;
  symbolInput.style.width = "3.5rem";
  symbolInput.style.flex = "0 0 auto";
  symbolInput.value = symbol;
  symbolInput.placeholder = "w";

  const labelInput = document.createElement("input");
  labelInput.type = "text";
  labelInput.className = "form-control form-control-sm legend-edit-label";
  labelInput.maxLength = 40;
  labelInput.value = label;
  labelInput.placeholder = "Workshop";

  const deleteButton = document.createElement("button");
  deleteButton.type = "button";
  deleteButton.className = "btn btn-outline-danger btn-sm";
  const deleteIcon = document.createElement("i");
  deleteIcon.className = "bi bi-trash";
  deleteButton.appendChild(deleteIcon);
  deleteButton.addEventListener("click", () => row.remove());

  row.appendChild(symbolInput);
  row.appendChild(labelInput);
  row.appendChild(deleteButton);
  return row;
}

/**
 * Opens the station legend editor modal, populated from the current map's
 * station legend. Does nothing in read-only mode or before the engine is
 * initialized.
 *
 * @returns {void}
 */
export function openStationLegendEditor() {
  if (window.__READ_ONLY__ === true) return;

  const app = getApp();
  if (!app?.map?.stationLegenda) return;

  const modalElement = document.getElementById("stationLegendModal");
  if (!modalElement) return;

  const titleInput = document.getElementById("legend-edit-title");
  if (titleInput) titleInput.value = app.map.stationLegenda.getTitle();

  const list = document.getElementById("legendItemsList");
  if (list) {
    list.replaceChildren();
    app.map.stationLegenda.getItems().forEach(({ symbol, label }) => {
      list.appendChild(buildLegendRow(symbol, label, symbol));
    });
  }

  hideError();

  // Re-apply translations for dynamically inserted content
  updatePageContentWithi18n();

  bootstrap.Modal.getOrCreateInstance(modalElement).show();
}

/**
 * Appends an empty legend row to the modal, up to the configured maximum
 * number of items.
 *
 * @returns {void}
 */
export function addLegendRow() {
  const list = document.getElementById("legendItemsList");
  if (!list) return;

  if (list.children.length >= config.stationLegendConfig.maxItems) {
    showError(translate("i18n_legend_modal_error_max", "Maximum aantal types bereikt"));
    return;
  }

  const row = buildLegendRow();
  list.appendChild(row);
  row.querySelector(".legend-edit-symbol")?.focus();
}

/**
 * Validates the modal form and applies it to the map: saves an undo snapshot,
 * cascades symbol renames to stations (single pass, swap-safe), updates the
 * legend title/items on the canvas, and refreshes the station type dropdown.
 * Keeps the modal open with an inline error when validation fails.
 *
 * @returns {void}
 */
export function saveStationLegend() {
  const app = getApp();
  if (!app?.map?.stationLegenda) return;

  hideError();

  const rows = [...document.querySelectorAll("#legendItemsList .legend-edit-row")];
  const items = [];
  const renames = {};
  const seenSymbols = new Set();

  for (const row of rows) {
    const symbol = (row.querySelector(".legend-edit-symbol")?.value || "").trim();
    const label = (row.querySelector(".legend-edit-label")?.value || "").trim();

    // Ignore rows the user left completely empty
    if (symbol === "" && label === "") continue;

    if (symbol.length !== 1) {
      showError(translate("i18n_legend_modal_error_symbol", "Elk symbool moet precies 1 teken zijn"));
      return;
    }
    if (seenSymbols.has(symbol)) {
      showError(translate("i18n_legend_modal_error_duplicate", "Symbolen moeten uniek zijn"));
      return;
    }
    if (label === "") {
      showError(translate("i18n_legend_modal_error_label", "Elk type heeft een naam nodig"));
      return;
    }
    seenSymbols.add(symbol);

    const originalSymbol = row.dataset.originalSymbol || "";
    if (originalSymbol && originalSymbol !== symbol) {
      renames[originalSymbol] = symbol;
    }
    items.push({ symbol, label });
  }

  const title = (document.getElementById("legend-edit-title")?.value || "").trim()
    || config.stationLegendConfig.title;

  // Snapshot for undo before mutating the map
  app.stateManager.saveState(app.map);

  // Cascade symbol renames to stations in a single pass (swap-safe)
  app.map.remapStationTypes(renames);

  app.map.stationLegenda.setTitle(title);
  app.map.stationLegenda.setItems(items);

  // Keep an open station editor panel in sync with the new type list
  refreshStationTypeOptions();

  const modalElement = document.getElementById("stationLegendModal");
  if (modalElement) bootstrap.Modal.getOrCreateInstance(modalElement).hide();

  showAlert(translate("i18n_legend_modal_saved", "Legenda bijgewerkt"), "success");
}

// ####################################################
// METROLINE LEGEND EDITOR
//

/** Id of the alert element inside the metroline legend modal. @private */
const METROLINE_ERROR_ID = "metroline-edit-error";

/**
 * Builds one metroline row: a read-only color swatch plus editable name and
 * target group inputs. The metroline id travels on the row so the save step
 * can map each row back to its legend item.
 *
 * @private
 * @param {Object} item - Legend item as returned by `metromapLegenda#toJSON`.
 * @param {string} item.metroLineId - Id of the metro line.
 * @param {string} item.color - Line color, used for the swatch.
 * @param {string} item.name - Current line name.
 * @param {string} item.targetGroup - Current target group.
 * @returns {HTMLDivElement} The row element.
 */
function buildMetrolineRow({ metroLineId, color, name, targetGroup }) {
  const row = document.createElement("div");
  row.className = "row g-2 align-items-center metroline-edit-row";
  row.dataset.metrolineId = metroLineId;

  const swatchCol = document.createElement("div");
  swatchCol.className = "col-auto";
  swatchCol.style.width = "3rem";
  const swatch = document.createElement("span");
  swatch.className = "d-inline-block rounded";
  swatch.style.width = "2rem";
  swatch.style.height = "1rem";
  swatch.style.background = color || "#000";
  swatch.title = color || "";
  swatchCol.appendChild(swatch);

  const nameCol = document.createElement("div");
  nameCol.className = "col";
  const nameInput = document.createElement("input");
  nameInput.type = "text";
  nameInput.className = "form-control form-control-sm metroline-edit-name";
  nameInput.maxLength = 40;
  nameInput.value = name || "";
  nameInput.placeholder = "Metrolijn";
  nameCol.appendChild(nameInput);

  const targetGroupCol = document.createElement("div");
  targetGroupCol.className = "col";
  const targetGroupInput = document.createElement("input");
  targetGroupInput.type = "text";
  targetGroupInput.className = "form-control form-control-sm metroline-edit-targetgroup";
  targetGroupInput.maxLength = 40;
  targetGroupInput.value = targetGroup || "";
  targetGroupInput.placeholder = "Doelgroep";
  targetGroupCol.appendChild(targetGroupInput);

  row.append(swatchCol, nameCol, targetGroupCol);
  return row;
}

/**
 * Opens the metroline legend editor modal, populated from the metro lines
 * currently on the canvas. Lines can only be created by drawing them, so the
 * modal offers no way to add or remove rows. Does nothing in read-only mode or
 * before the engine is initialized.
 *
 * @returns {void}
 */
export function openMetrolineLegendEditor() {
  if (window.__READ_ONLY__ === true) return;

  const app = getApp();
  if (!app?.map?.legenda) return;

  const modalElement = document.getElementById("metrolineLegendModal");
  if (!modalElement) return;

  const list = document.getElementById("metrolineItemsList");
  const header = document.getElementById("metrolineItemsHeader");
  const items = app.map.legenda.toJSON();

  if (list) {
    list.replaceChildren();

    if (items.length === 0) {
      const empty = document.createElement("p");
      empty.className = "text-muted mb-0 i18n_metroline_modal_empty";
      empty.textContent = translate(
        "i18n_metroline_modal_empty",
        "Nog geen metrolijnen — teken er eerst een op de kaart."
      );
      list.appendChild(empty);
    } else {
      items.forEach(item => list.appendChild(buildMetrolineRow(item)));
    }
  }

  // The column headers only make sense when there are rows below them
  header?.classList.toggle("d-none", items.length === 0);

  hideError(METROLINE_ERROR_ID);

  // Re-apply translations for dynamically inserted content
  updatePageContentWithi18n();

  bootstrap.Modal.getOrCreateInstance(modalElement).show();
}

/**
 * Validates the metroline modal and applies it to the map: saves an undo
 * snapshot, writes the new name and target group of every line into the legend
 * and re-fits the legend layout to the new text widths. Keeps the modal open
 * with an inline error when a name is missing.
 *
 * @returns {void}
 */
export function saveMetrolineLegend() {
  const app = getApp();
  if (!app?.map?.legenda) return;

  hideError(METROLINE_ERROR_ID);

  const rows = [...document.querySelectorAll("#metrolineItemsList .metroline-edit-row")];
  const updates = [];

  for (const row of rows) {
    const name = (row.querySelector(".metroline-edit-name")?.value || "").trim();
    const targetGroup = (row.querySelector(".metroline-edit-targetgroup")?.value || "").trim();

    // A colored line without a label is an unreadable legend — the target
    // group is optional though
    if (name === "") {
      showError(
        translate("i18n_metroline_modal_error_name", "Elke metrolijn heeft een naam nodig"),
        METROLINE_ERROR_ID
      );
      return;
    }

    updates.push({ metroLineId: row.dataset.metrolineId, name, targetGroup });
  }

  // Snapshot for undo before mutating the map
  app.stateManager.saveState(app.map);

  updates.forEach(({ metroLineId, name, targetGroup }) => {
    app.map.legenda.setItemTexts(metroLineId, name, targetGroup);
  });

  // Re-fit line lengths and box widths to the new text widths
  app.map.legenda.resize();

  const modalElement = document.getElementById("metrolineLegendModal");
  if (modalElement) bootstrap.Modal.getOrCreateInstance(modalElement).hide();

  showAlert(translate("i18n_metroline_modal_saved", "Metrolijnen bijgewerkt"), "success");
}
