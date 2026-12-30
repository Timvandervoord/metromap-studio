// Copyright (C) 2024 Tim van der Voord
//
// This file may be distributed under the terms of the GNU AGPLv3 license.

/**
 * @fileoverview Text formatting controls for SVG text elements.
 * Provides utilities for reading/applying font properties and a reusable
 * {@link TextFormatPopover} class with font, size, color, bold, and italic controls.
 */

import * as config from '../metromapdesigner/config.js?v=1.2.33';

//############################################################################################
// ## TEXT FORMAT UTILITIES
//

/**
 * Set of fonts already loaded (avoids duplicate <link> elements).
 * "Barlow" is pre-loaded via CSS so it's included by default.
 */
const loadedFonts = new Set(["Barlow"]);

/**
 * Dynamically loads a Google Font by injecting a <link> stylesheet.
 * Safe to call multiple times — only loads each font once.
 *
 * @param {string} fontFamily - The font family name (e.g. "Roboto", "Open Sans").
 */
export function loadGoogleFont(fontFamily) {
  if (!fontFamily || loadedFonts.has(fontFamily)) return;
  loadedFonts.add(fontFamily);

  // System fonts are already available — no need to load from Google Fonts
  if (config.systemFonts && config.systemFonts.has(fontFamily)) return;

  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(fontFamily)}:ital,wght@0,400;0,600;0,700;1,400;1,600;1,700&display=swap`;
  document.head.appendChild(link);
}

/**
 * Reads the current text formatting from an SVG <text> element's attributes.
 *
 * @param {SVGTextElement} textElement - The <text> element to read from.
 * @returns {{ fontFamily: string, fontSize: number, fontWeight: string, fontStyle: string, fill: string }}
 */
/**
 * Reads text formatting directly from an SVG element's attributes (not computed style).
 * Use this for child elements like <tspan> where getComputedStyle would return
 * inherited values from the parent <text> instead of the element's own attributes.
 *
 * @param {SVGElement} element - The SVG element to read attributes from.
 * @returns {{ fontFamily: string, fontSize: number, fontWeight: string, fontStyle: string, fill: string } | null}
 */
export function getTextFormattingFromAttributes(element) {
  if (!element) return null;
  return {
    fontFamily: element.getAttribute("font-family") || "Barlow",
    fontSize: parseInt(element.getAttribute("font-size"), 10) || 14,
    fontWeight: element.getAttribute("font-weight") || "400",
    fontStyle: element.getAttribute("font-style") || "normal",
    fill: element.getAttribute("fill") || "rgb(0, 0, 0)",
  };
}

/**
 * Reads the current text formatting from an SVG <text> element's computed style.
 * Use this for <text> elements where computed style resolves all attributes correctly.
 *
 * @param {SVGTextElement} textElement - The <text> element to read from.
 * @returns {{ fontFamily: string, fontSize: number, fontWeight: string, fontStyle: string, fill: string } | null}
 */
export function getTextFormatting(textElement) {
  if (!textElement) return null;

  // Use getComputedStyle as the reliable source — it resolves SVG attributes,
  // inline style, and CSS inheritance correctly for all text elements.
  const computed = window.getComputedStyle(textElement);
  return {
    fontFamily: computed.fontFamily?.replace(/['"]/g, '') || "Barlow",
    fontSize: parseInt(computed.fontSize, 10) || 16,
    fontWeight: computed.fontWeight || "400",
    fontStyle: computed.fontStyle || "normal",
    fill: textElement.getAttribute("fill") || computed.fill || textElement.style?.fill || "rgb(0, 0, 0)",
  };
}

/**
 * Applies a formatting object to an SVG <text> element by setting its attributes.
 * Also updates fill on all child <tspan> elements for consistent rendering.
 *
 * @param {SVGTextElement} textElement - The <text> element to update.
 * @param {{ fontFamily?: string, fontSize?: number, fontWeight?: string, fontStyle?: string, fill?: string }} formatting
 * @param {string} [tspanSelector="tspan"] - CSS selector for child tspans to propagate to.
 *   Use e.g. "tspan.stationNameRule" to skip the date tspan inside a station text element.
 */
export function applyTextFormatting(textElement, formatting, tspanSelector = "tspan") {
  if (!textElement || !formatting) return;

  if (formatting.fontFamily !== undefined) {
    textElement.setAttribute("font-family", formatting.fontFamily);
  }
  if (formatting.fontSize !== undefined) {
    textElement.setAttribute("font-size", formatting.fontSize + "px");
  }
  if (formatting.fontWeight !== undefined) {
    textElement.setAttribute("font-weight", formatting.fontWeight);
  }
  if (formatting.fontStyle !== undefined) {
    textElement.setAttribute("font-style", formatting.fontStyle);
  }

  // Propagate all set attributes to matching child tspans — tspan attributes override
  // parent <text> attributes in SVG, so they must be updated explicitly.
  textElement.querySelectorAll(tspanSelector).forEach(tspan => {
    if (formatting.fontFamily !== undefined) tspan.setAttribute("font-family", formatting.fontFamily);
    if (formatting.fontSize !== undefined) tspan.setAttribute("font-size", formatting.fontSize + "px");
    if (formatting.fontWeight !== undefined) tspan.setAttribute("font-weight", formatting.fontWeight);
    if (formatting.fontStyle !== undefined) tspan.setAttribute("font-style", formatting.fontStyle);
    if (formatting.fill !== undefined) {
      tspan.setAttribute("fill", formatting.fill);
      tspan.style.fill = '';
    }
  });

  if (formatting.fill !== undefined) {
    textElement.setAttribute("fill", formatting.fill);
    textElement.style.fill = '';
  }
}


//############################################################################################
// ## TEXT FORMAT POPOVER
//

/**
 * Reusable popover for text formatting controls (font, size, color, bold, italic).
 * Designed to work with any SVG <text> element. Positioned near the edited text.
 *
 * Usage:
 *   const popover = new TextFormatPopover({ availableFonts: [...], onChange: (fmt) => { ... } });
 *   popover.show(svgTextElement);
 *   popover.hide();
 *   popover.revert();  // restore original formatting
 */
export class TextFormatPopover {
  /**
   * @param {Object} options
   * @param {string[]} [options.availableFonts] - List of font families for the dropdown.
   * @param {Function} [options.onChange] - Callback invoked with the full formatting object on every change.
   * @param {Function} options.openColorPicker - Function to open the global color picker (from common.js).
   * @param {Function} options.convertToRgb - Function to convert hex to rgb string (from common.js).
   */
  constructor(options = {}) {
    this.availableFonts = options.availableFonts || config.availableFonts || ["Barlow"];
    this.onChange = options.onChange || null;
    this._openColorPicker = options.openColorPicker;
    this._convertToRgb = options.convertToRgb;
    this.textElement = null;
    this.originalFormatting = null;
    this.currentFormatting = null;
    this.element = null;

    // UI references
    this._fontSelect = null;
    this._sizeInput = null;
    this._colorSwatch = null;
    this._boldBtn = null;
    this._italicBtn = null;

    this._buildDOM();
  }

  /**
   * Creates the popover DOM element programmatically.
   * All interactive elements get tabindex="-1" so relatedTarget works on blur.
   */
  _buildDOM() {
    const el = document.createElement('div');
    el.className = 'text-format-popover';
    el.id = 'textFormatPopover';

    // Prevent clicks from propagating to SVG canvas
    el.addEventListener('mousedown', (e) => e.stopPropagation());
    el.addEventListener('click', (e) => e.stopPropagation());

    // -- Font family dropdown --
    const fontSelect = document.createElement('select');
    fontSelect.className = 'text-format-font';
    fontSelect.tabIndex = -1;
    fontSelect.title = 'Font';
    this.availableFonts.forEach(font => {
      const opt = document.createElement('option');
      opt.value = font;
      opt.textContent = font;
      opt.style.fontFamily = font;
      fontSelect.appendChild(opt);
    });
    fontSelect.addEventListener('change', () => {
      const font = fontSelect.value;
      loadGoogleFont(font);
      this._updateFormatting({ fontFamily: font });
    });
    this._fontSelect = fontSelect;

    // -- Font size controls --
    const sizeGroup = document.createElement('div');
    sizeGroup.className = 'text-format-size-group';

    const sizeDown = document.createElement('button');
    sizeDown.className = 'text-format-btn';
    sizeDown.tabIndex = -1;
    sizeDown.textContent = '\u2212'; // minus sign
    sizeDown.title = '-2';
    sizeDown.addEventListener('click', () => {
      const newSize = Math.max(8, (this.currentFormatting?.fontSize || 40) - 2);
      this._sizeInput.value = newSize;
      this._updateFormatting({ fontSize: newSize });
    });

    const sizeInput = document.createElement('input');
    sizeInput.type = 'number';
    sizeInput.className = 'text-format-size-input';
    sizeInput.tabIndex = -1;
    sizeInput.min = 8;
    sizeInput.max = 200;
    sizeInput.step = 2;
    sizeInput.addEventListener('change', () => {
      const val = Math.max(8, Math.min(200, parseInt(sizeInput.value, 10) || 40));
      sizeInput.value = val;
      this._updateFormatting({ fontSize: val });
    });
    // Also handle Enter key in size input
    sizeInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const val = Math.max(8, Math.min(200, parseInt(sizeInput.value, 10) || 40));
        sizeInput.value = val;
        this._updateFormatting({ fontSize: val });
      }
      e.stopPropagation(); // Prevent Enter/Escape from bubbling to inline editor
    });
    this._sizeInput = sizeInput;

    const sizeUp = document.createElement('button');
    sizeUp.className = 'text-format-btn';
    sizeUp.tabIndex = -1;
    sizeUp.textContent = '+';
    sizeUp.title = '+2';
    sizeUp.addEventListener('click', () => {
      const newSize = Math.min(200, (this.currentFormatting?.fontSize || 40) + 2);
      this._sizeInput.value = newSize;
      this._updateFormatting({ fontSize: newSize });
    });

    sizeGroup.appendChild(sizeDown);
    sizeGroup.appendChild(sizeInput);
    sizeGroup.appendChild(sizeUp);

    // -- Color button --
    const colorBtn = document.createElement('button');
    colorBtn.className = 'text-format-btn text-format-color-btn';
    colorBtn.tabIndex = -1;
    colorBtn.title = 'Color';

    const colorSwatch = document.createElement('span');
    colorSwatch.className = 'text-format-color-swatch';
    colorBtn.appendChild(colorSwatch);
    this._colorSwatch = colorSwatch;

    colorBtn.addEventListener('click', () => {
      // Convert current fill to hex for Coloris
      const currentColor = this._rgbToHex(this.currentFormatting?.fill || '#000000');
      this._openColorPicker(colorBtn, currentColor, (hexColor) => {
        const rgbColor = this._convertToRgb(hexColor);
        this._colorSwatch.style.backgroundColor = rgbColor;
        this._updateFormatting({ fill: rgbColor });
      });
    });

    // -- Bold button --
    const boldBtn = document.createElement('button');
    boldBtn.className = 'text-format-btn text-format-toggle';
    boldBtn.tabIndex = -1;
    boldBtn.title = 'Bold';
    const boldLabel = document.createElement('b');
    boldLabel.textContent = 'B';
    boldBtn.appendChild(boldLabel);
    boldBtn.addEventListener('click', () => {
      const isBold = this.currentFormatting?.fontWeight === "700";
      // When un-bolding, restore the original weight (e.g. "600") instead of hardcoding "400"
      const newWeight = isBold ? (this.originalFormatting?.fontWeight || "400") : "700";
      boldBtn.classList.toggle('active', !isBold);
      this._updateFormatting({ fontWeight: newWeight });
    });
    this._boldBtn = boldBtn;

    // -- Italic button --
    const italicBtn = document.createElement('button');
    italicBtn.className = 'text-format-btn text-format-toggle';
    italicBtn.tabIndex = -1;
    italicBtn.title = 'Italic';
    const italicLabel = document.createElement('i');
    italicLabel.textContent = 'I';
    italicBtn.appendChild(italicLabel);
    italicBtn.addEventListener('click', () => {
      const isItalic = this.currentFormatting?.fontStyle === "italic";
      const newStyle = isItalic ? "normal" : "italic";
      italicBtn.classList.toggle('active', !isItalic);
      this._updateFormatting({ fontStyle: newStyle });
    });
    this._italicBtn = italicBtn;

    // -- Assemble popover --
    el.appendChild(fontSelect);
    el.appendChild(sizeGroup);
    el.appendChild(colorBtn);
    el.appendChild(boldBtn);
    el.appendChild(italicBtn);

    this.element = el;
    document.body.appendChild(el);
  }

  /**
   * Shows the popover near a given SVG text element.
   * Reads and stores the current formatting as the revert snapshot.
   *
   * @param {SVGTextElement} textElement - The parent <text> element being edited.
   */
  show(textElement) {
    this.textElement = textElement;
    this.originalFormatting = getTextFormatting(textElement);
    this.currentFormatting = { ...this.originalFormatting };

    // Pre-load the current font if it's a Google Font
    if (this.originalFormatting.fontFamily) {
      loadGoogleFont(this.originalFormatting.fontFamily);
    }

    // Sync UI controls to current values
    this._syncUI();

    // Position and show (hidden during measurement to prevent flicker)
    this.element.style.visibility = 'hidden';
    this.element.classList.add('open');
    this._position();
    this.element.style.visibility = '';
  }

  /**
   * Hides the popover.
   */
  hide() {
    this.element.classList.remove('open');
    this.textElement = null;
  }

  /**
   * Reverts the text element to its original formatting (captured at show() time).
   */
  revert() {
    if (this.textElement && this.originalFormatting) {
      applyTextFormatting(this.textElement, this.originalFormatting);
    }
  }

  /**
   * Removes the popover from the DOM entirely.
   */
  destroy() {
    this.hide();
    if (this.element && this.element.parentNode) {
      this.element.remove();
    }
    this.element = null;
  }

  /**
   * Updates the available fonts list (e.g., after org config override).
   *
   * @param {string[]} fonts - New list of font family names.
   */
  updateFontList(fonts) {
    if (!fonts || !Array.isArray(fonts)) return;
    this.availableFonts = fonts;

    // Rebuild the select options
    this._fontSelect.textContent = '';
    fonts.forEach(font => {
      const opt = document.createElement('option');
      opt.value = font;
      opt.textContent = font;
      opt.style.fontFamily = font;
      this._fontSelect.appendChild(opt);
    });
  }

  // ── Private methods ──────────────────────────────────────

  /**
   * Syncs the popover UI controls to the current formatting values.
   */
  _syncUI() {
    const fmt = this.currentFormatting;
    if (!fmt) return;

    // Font dropdown
    this._fontSelect.value = fmt.fontFamily;
    // If font not in list, add it temporarily
    if (this._fontSelect.value !== fmt.fontFamily) {
      const opt = document.createElement('option');
      opt.value = fmt.fontFamily;
      opt.textContent = fmt.fontFamily;
      opt.style.fontFamily = fmt.fontFamily;
      this._fontSelect.prepend(opt);
      this._fontSelect.value = fmt.fontFamily;
    }

    // Size input
    this._sizeInput.value = fmt.fontSize;

    // Color swatch
    this._colorSwatch.style.backgroundColor = fmt.fill;

    // Bold toggle
    this._boldBtn.classList.toggle('active', fmt.fontWeight === "700");

    // Italic toggle
    this._italicBtn.classList.toggle('active', fmt.fontStyle === "italic");
  }

  /**
   * Applies a partial formatting update, merges with current state,
   * and notifies the onChange callback.
   *
   * @param {Object} changes - Partial formatting object.
   */
  _updateFormatting(changes) {
    Object.assign(this.currentFormatting, changes);
    applyTextFormatting(this.textElement, changes);
    this.onChange?.(this.currentFormatting);
  }

  /**
   * Positions the popover above (or below) the text element using fixed positioning.
   * Uses getBoundingClientRect() which accounts for SVG transforms and zoom.
   */
  _position() {
    if (!this.textElement || !this.element) return;

    const textRect = this.textElement.getBoundingClientRect();
    const popover = this.element;

    // Temporarily make visible for measurement
    popover.style.left = '0px';
    popover.style.top = '0px';
    const popoverRect = popover.getBoundingClientRect();

    // Default: above the text, left-aligned
    let left = textRect.left;
    let top = textRect.top - popoverRect.height - 8;

    // Flip below if no room above
    if (top < 8) {
      top = textRect.bottom + 8;
    }

    // Clamp to right edge of viewport
    if (left + popoverRect.width > window.innerWidth - 8) {
      left = window.innerWidth - popoverRect.width - 8;
    }

    // Clamp to left edge
    if (left < 8) {
      left = 8;
    }

    popover.style.left = `${left}px`;
    popover.style.top = `${top}px`;
  }

  /**
   * Converts an rgb() or hex color string to hex format for Coloris.
   *
   * @param {string} color - Color string (e.g. "rgb(0, 0, 0)" or "#000000").
   * @returns {string} Hex color string.
   */
  _rgbToHex(color) {
    if (!color) return '#000000';
    if (color.startsWith('#')) return color;

    const match = color.match(/rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)/);
    if (match) {
      const r = parseInt(match[1], 10).toString(16).padStart(2, '0');
      const g = parseInt(match[2], 10).toString(16).padStart(2, '0');
      const b = parseInt(match[3], 10).toString(16).padStart(2, '0');
      return `#${r}${g}${b}`;
    }
    return '#000000';
  }
}
