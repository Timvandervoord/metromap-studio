/**
 * @fileoverview Shared utility and helper functions used across the MetroMap Designer engine.
 *
 * Provides SVG element creation, coordinate transforms, inline text editing,
 * color conversion (hex/RGB), spatial indexing ({@link SpatialGrid}), geometry
 * helpers (point-on-line, polygon intersection, ray-casting), DOM batching for
 * performance, SVG sanitization via DOMPurify, and a global Coloris color picker.
 *
 * @module common
 */

import * as config from './config.js?v=1.2.33';
import { TextFormatPopover } from '../interfacemodules/textformat.js?v=1.2.33';

//############################################################################################
// ## COMMON HELPER FUNCTIONS
const svgNS = "http://www.w3.org/2000/svg";

// Reusable canvas for text measurement (avoids DOM manipulation)
const measureCanvas = document.createElement('canvas');
const measureCtx = measureCanvas.getContext('2d');

/**
 * Enables inline text editing for an SVG text or tspan element using foreignObject.
 * Creates a transparent input field that matches the original text styling perfectly.
 *
 * @param {SVGTextElement|SVGTSpanElement} textElement - The text element to edit.
 * @param {Object} options - Configuration options.
 * @param {Function} [options.onSave] - Callback function called after saving changes.
 * @param {Object} [options.stateManager] - State manager for undo functionality.
 * @param {Object} [options.map] - Map object for legend updates.
 * @param {Object} [options.textFormatConfig] - If provided, shows the text format popover during editing.
 */
export function enableInlineTextEditing(textElement, options = {}) {
  const { onSave, stateManager, map, textFormatConfig } = options;

  // Detect multi-line text: if tspan is clicked and parent <text> has multiple tspan children,
  // edit the entire text group as a multi-line textarea
  const isTspan = textElement.tagName.toLowerCase() === "tspan";
  const parentText = isTspan ? textElement.parentNode : textElement;
  const tspans = Array.from(parentText.querySelectorAll("tspan"));
  const isMultiLine = tspans.length > 1;

  // For multi-line: use the parent <text> as the editing target
  const editTarget = isMultiLine ? parentText : textElement;

  // Prevent multiple inline editors for the same element
  if (editTarget.dataset.editing === 'true') {
    return;
  }
  editTarget.dataset.editing = 'true';

  // Capture the original content before editing (used to cascade station
  // legend symbol renames to stations after the edit is committed)
  const originalTextContent = editTarget.textContent;

  // Get the owning SVG element
  const svg = editTarget.ownerSVGElement;
  if (!svg) {
    console.error("No owner SVG element found.");
    editTarget.dataset.editing = 'false';
    return;
  }

  // Helper function to parse transform values
  const parseTransform = (transform) => {
    if (!transform) return { x: 0, y: 0 };

    if (transform.includes('translate')) {
      const match = transform.match(/translate\(([^)]+)\)/);
      if (match) {
        const values = match[1].split(/[,\s]+/).map(Number);
        return { x: values[0] || 0, y: values[1] || 0 };
      }
    } else if (transform.includes('matrix')) {
      const match = transform.match(/matrix\(([^)]+)\)/);
      if (match) {
        const values = match[1].split(' ').map(Number);
        return { x: values[4] || 0, y: values[5] || 0 };
      }
    }
    return { x: 0, y: 0 };
  };

  // Use parent text bbox for multi-line (covers all tspans), single element bbox otherwise
  const bbox = isMultiLine ? parentText.getBBox() : editTarget.getBBox();

  // Calculate position from parent text's coordinate space
  let x = bbox.x;
  let y = bbox.y;

  // Add transforms from element hierarchy (always walk from parentText up)
  let walkElement = parentText;
  while (walkElement && walkElement !== svg) {
    const transform = parseTransform(walkElement.getAttribute('transform'));
    x += transform.x;
    y += transform.y;
    walkElement = walkElement.parentNode;
  }

  // For single tspan (non-multi-line), add tspan relative positioning
  if (isTspan && !isMultiLine) {
    x += parseFloat(textElement.getAttribute('dx') || '0');
    y += parseFloat(textElement.getAttribute('dy') || '0');
  }

  // Apply positioning offset for pixel-perfect alignment
  x -= 3;
  y -= 4;

  const width = Math.max(bbox.width + 20, 80);
  const height = Math.max(bbox.height + 8, 20);

  // Hide the original text during editing
  const originalOpacity = editTarget.style.opacity || '1';
  editTarget.style.opacity = '0';

  // Create subtle outline rect to indicate editing area (2px padding around foreignObject)
  const outlineRect = document.createElementNS(svgNS, "rect");
  outlineRect.setAttribute("x", x - 2);
  outlineRect.setAttribute("y", y - 1);
  outlineRect.setAttribute("width", width + 4);
  outlineRect.setAttribute("height", height + 2);
  outlineRect.setAttribute("rx", "3");
  outlineRect.setAttribute("ry", "3");
  outlineRect.setAttribute("fill", "none");
  outlineRect.setAttribute("stroke", "rgba(66, 133, 244, 0.5)");
  outlineRect.setAttribute("stroke-width", "3");
  outlineRect.setAttribute("pointer-events", "none");
  svg.appendChild(outlineRect);

  // Create foreignObject for inline editing
  const foreignObject = document.createElementNS(svgNS, "foreignObject");
  foreignObject.setAttribute("x", x);
  foreignObject.setAttribute("y", y);
  foreignObject.setAttribute("width", width);
  foreignObject.setAttribute("height", height);

  // Create input/textarea inside foreignObject with matching styling
  const input = isMultiLine ? document.createElement("textarea") : document.createElement("input");
  if (!isMultiLine) input.type = "text";

  // For multi-line, join all tspan contents with newlines
  if (isMultiLine) {
    input.value = tspans.map(t => t.textContent).join('\n');
    input.rows = tspans.length;
    input.wrap = "off";
    input.style.resize = "none";
    input.style.overflow = "hidden";
    input.style.whiteSpace = "pre";
    input.style.lineHeight = "1.2";
  } else {
    input.value = editTarget.textContent;
  }

  input.style.width = "100%";
  input.style.height = "100%";
  input.style.border = "none";
  input.style.padding = "0";
  input.style.margin = "0";
  input.style.textIndent = "3px";
  input.style.background = "transparent";
  input.style.fontSize = parentText.getAttribute("font-size") || parentText.style.fontSize || "16px";
  input.style.fontFamily = parentText.getAttribute("font-family") || parentText.style.fontFamily || "Barlow";
  input.style.fontWeight = parentText.getAttribute("font-weight") || parentText.style.fontWeight || "normal";
  input.style.color = editTarget.getAttribute("fill") || editTarget.style.fill || parentText.getAttribute("fill") || parentText.style.fill || "#000";
  input.style.outline = "none";
  input.style.boxSizing = "border-box";
  input.style.zIndex = "1000";
  input.style.minWidth = `${width}px`;
  input.style.textAlign = parentText.getAttribute("text-anchor") === "middle" ? "center" :
                          parentText.getAttribute("text-anchor") === "end" ? "right" : "left";

  // Auto-resize function: temporarily shrink to min size so scrollWidth/scrollHeight
  // reflect the actual content size, then expand foreignObject + outlineRect to fit.
  // This uses the browser's own text layout, so it works correctly with any font
  // (including Google Fonts still loading) and with bold/italic changes.
  const resizeInput = () => {
    // Shrink to minimum so scroll dimensions reflect content, not container
    foreignObject.setAttribute('width', width);
    foreignObject.setAttribute('height', height);
    void input.offsetWidth; // force reflow before reading scroll dimensions

    const newWidth = Math.max(input.scrollWidth + 10, width);
    const newHeight = Math.max(input.scrollHeight + 4, height);
    foreignObject.setAttribute('width', newWidth);
    foreignObject.setAttribute('height', newHeight);
    outlineRect.setAttribute('width', newWidth + 4);
    outlineRect.setAttribute('height', newHeight + 2);
  };

  let isRemoved = false;

  // Create text format popover if config is provided
  let formatPopover = null;
  if (textFormatConfig) {
    formatPopover = new TextFormatPopover({
      availableFonts: config.availableFonts,
      openColorPicker,
      convertToRgb,
      onChange: (formatting) => {
        // Update the inline input styling to match the SVG changes
        input.style.fontFamily = formatting.fontFamily;
        input.style.fontSize = formatting.fontSize + 'px';
        input.style.fontWeight = formatting.fontWeight;
        input.style.fontStyle = formatting.fontStyle;
        input.style.color = formatting.fill;
        // Re-measure input width after font change
        setTimeout(resizeInput, 0);
      }
    });
  }

  const saveChanges = () => {
    if (isRemoved) return;
    isRemoved = true;
    formatPopover?.destroy();

    try {
      if (stateManager && map) {
        stateManager.saveState(map);
      }

      if (isMultiLine) {
        // Distribute textarea lines back to tspans
        const lines = input.value.split('\n');
        tspans.forEach((tspan, i) => {
          tspan.textContent = lines[i] !== undefined ? lines[i] : '';
          // Preserve fill on each tspan
          const originalFill = tspan.getAttribute("fill") || parentText.getAttribute("fill") || parentText.style.fill;
          if (originalFill) tspan.setAttribute("fill", originalFill);
        });
      } else if (tspans.length === 1) {
        // Single tspan: update the tspan content directly (preserves SVG structure)
        tspans[0].textContent = input.value;
        const originalFill = tspans[0].getAttribute("fill") || parentText.getAttribute("fill") || parentText.style.fill;
        if (originalFill) tspans[0].setAttribute("fill", originalFill);
      } else {
        // No tspans (e.g. plain text element): update text content directly
        editTarget.textContent = input.value;
        const originalFill = editTarget.getAttribute("fill") || editTarget.style.fill || parentText.getAttribute("fill") || parentText.style.fill;
        if (originalFill) {
          editTarget.setAttribute("fill", originalFill);
        }
      }

      onSave?.();
      if (map?.legenda) {
        map.legenda.updateLegenda();
        map.legenda.resize();
      }

      // Station-type legend: keep the legend model in sync with inline edits
      if (map?.stationLegenda && editTarget.closest("#legendaStations")) {
        if (editTarget.classList.contains("legendaStationItemSymbol")) {
          // Symbols are exactly one character — truncate, then cascade the
          // rename so stations of the old type follow the new symbol
          const previousSymbol = originalTextContent;
          const newSymbol = (input.value || "").trim().charAt(0) || previousSymbol;
          editTarget.textContent = newSymbol;
          if (previousSymbol && newSymbol !== previousSymbol) {
            map.remapStationTypes({ [previousSymbol]: newSymbol });
          }
        }
        // Re-render after the editor overlay has been fully cleaned up so the
        // pill resizes to the new content without touching the live overlay
        requestAnimationFrame(() => map.stationLegenda.syncFromDom());
      }
    } catch (error) {
      console.error("Error saving text changes:", error);
    } finally {
      cleanup();
    }
  };

  const cleanup = () => {
    if (originalOpacity === '1' || originalOpacity === '') {
      editTarget.style.opacity = '';
    } else {
      editTarget.style.opacity = originalOpacity;
    }
    if (foreignObject.parentNode) {
      foreignObject.remove();
    }
    if (outlineRect.parentNode) {
      outlineRect.remove();
    }
    document.removeEventListener('mousedown', onDocumentMouseDown, true);
    editTarget.dataset.editing = 'false';
  };

  const cancelChanges = () => {
    if (isRemoved) return;
    isRemoved = true;
    formatPopover?.revert();
    formatPopover?.destroy();
    cleanup();
  };

  // Event listeners
  // Close editor when clicking anywhere outside the input, popover, or color picker.
  // This handles the case where the input already lost focus (e.g. after popover interaction)
  // and a canvas click wouldn't trigger a new blur.
  const onDocumentMouseDown = (event) => {
    if (isRemoved) return;
    // Ignore clicks inside the input/foreignObject
    if (foreignObject.contains(event.target)) return;
    // Ignore clicks inside the format popover
    if (formatPopover?.element?.contains(event.target)) return;
    // Ignore clicks inside the Coloris color picker
    const colorPicker = document.querySelector('.clr-picker');
    if (colorPicker?.contains(event.target)) return;
    saveChanges();
  };
  document.addEventListener('mousedown', onDocumentMouseDown, true);

  input.addEventListener("mousedown", (event) => event.stopPropagation());
  input.addEventListener("click", (event) => event.stopPropagation());
  input.addEventListener("blur", () => {
    // Defer save to allow all synchronous event handlers to complete first.
    // Then check if focus moved to a related UI element (popover, color picker, select dropdown).
    setTimeout(() => {
      if (isRemoved) return;
      if (formatPopover) {
        const popoverHasFocus = formatPopover.element.contains(document.activeElement);
        const colorPickerOpen = document.querySelector('.clr-picker.open');
        if (popoverHasFocus || colorPickerOpen) return;
      }
      saveChanges();
    }, 0);
  });
  input.addEventListener("input", resizeInput);
  input.addEventListener("keydown", (event) => {
    if (isMultiLine) {
      // In textarea: Shift+Enter saves, plain Enter adds newline (but cap at tspan count)
      if (event.key === "Enter" && event.shiftKey) {
        event.preventDefault();
        saveChanges();
      } else if (event.key === "Enter") {
        // Prevent adding more lines than there are tspans
        if (input.value.split('\n').length >= tspans.length) {
          event.preventDefault();
        }
      } else if (event.key === "Escape") {
        event.preventDefault();
        cancelChanges();
      }
    } else {
      if (event.key === "Enter") {
        event.preventDefault();
        saveChanges();
      } else if (event.key === "Escape") {
        event.preventDefault();
        cancelChanges();
      }
    }
    event.stopPropagation();
    setTimeout(resizeInput, 0);
  });

  try {
    foreignObject.appendChild(input);
    svg.appendChild(foreignObject);

    input.focus();
    if (!isMultiLine) input.select();
    resizeInput();

    // Show text format popover after input is ready
    if (formatPopover) {
      formatPopover.show(parentText);
    }
  } catch (error) {
    console.error("Error creating inline text editor:", error);
    cleanup();
  }
}

/**
 * Creates an SVG element with specified attributes.
 *
 * @param {string} tag - The SVG tag name to create.
 * @param {Object} attributes - The attributes to set on the SVG element.
 * @returns {SVGElement} The created SVG element.
 */
export function createSvgElement(tag, attributes) {
    const element = document.createElementNS(svgNS, tag);
    for (const [attribute, value] of Object.entries(attributes)) {
      element.setAttribute(attribute, value);
    }
    return element;
  }

/**
 * Creates a custom text SVG element with tspan children for each line.
 *
 * @param {number} x - X position in SVG coordinates.
 * @param {number} y - Y position in SVG coordinates.
 * @param {string[]} lines - Array of text lines.
 * @param {Object} formatting - Text formatting (fontFamily, fontSize, fontWeight, fontStyle, fill).
 * @returns {SVGTextElement} The created text element.
 */
export function createCustomTextElement(x, y, lines, formatting) {
  const id = `customText_${Date.now()}`;
  const textEl = createSvgElement("text", {
    id,
    class: "customText",
    transform: `translate(${x}, ${y})`,
    "font-family": formatting.fontFamily || "Barlow",
    "font-size": (formatting.fontSize || 16) + "px",
    "font-weight": formatting.fontWeight || "400",
    "font-style": formatting.fontStyle || "normal",
    fill: formatting.fill || "rgb(0, 0, 0)",
  });

  const lineHeight = Math.round((formatting.fontSize || 16) * 1.2);
  lines.forEach((line, i) => {
    const tspan = createSvgElement("tspan", {
      x: "0",
      y: String(i * lineHeight),
    });
    tspan.textContent = line;
    textEl.appendChild(tspan);
  });

  return textEl;
}

/**
 * Checks if an SVG element is part of a specific group.
 *
 * @param {SVGElement} element - The SVG element to check.
 * @param {string} groupName - The ID or class name of the group.
 * @returns {boolean} True if the element is part of the group, false otherwise.
 */
export function elementIsPartOfGroup(element, groupName) {
    while (element) {
      if (element.nodeName === "g" && (element.id === groupName || element.classList.contains(groupName))) {
        return true;
      }
      element = element.parentNode;
    }
    return false;
  }
  
/**
 * Retrieves the current translation values (x, y) of an SVG element.
 *
 * @param {SVGElement} element - The SVG element to retrieve the translation from.
 * @returns {Array<number>} An array with x and y translation values.
 */
export function getTranslate(element) {
  const transformString = element.getAttribute("transform");
  if (!transformString) return [0, 0];
  let match = /translate\(\s*(-?\d+(\.\d+)?)[ ,]+(-?\d+(\.\d+)?)\s*\)/.exec(transformString);
  return match ? [+match[1], +match[3]] : [0, 0];
}
  
/**
 * Sets the translation (x, y) of an SVG element.
 *
 * @param {SVGElement} element - The SVG element to translate.
 * @param {number} x - The x translation value.
 * @param {number} y - The y translation value.
 */
export function setTranslate(element, x, y) {
    if (element instanceof SVGElement) {
      // Get the current transform attribute
      let transform = element.getAttribute("transform");
      let newTransform = "";
  
      // Check if there's an existing transform attribute
      if (transform) {
        // Attempt to find an existing translate transformation
        let translateRegex = /translate\(\s*(-?\d+(\.\d+)?)\s*,?\s*(-?\d+(\.\d+)?)\s*\)/;
        let hasTranslate = translateRegex.test(transform);
  
        if (hasTranslate) {
          // If there is an existing translate, replace it
          newTransform = transform.replace(translateRegex, `translate(${x}, ${y})`);
        } else {
          // If there is no translate, add it to the existing transformations
          newTransform = `${transform} translate(${x}, ${y})`;
        }
      } else {
        // If there is no transform attribute, just set the translate
        newTransform = `translate(${x}, ${y})`;
      }
  
      // Set the updated transform attribute
      element.setAttribute("transform", newTransform);
    }
  }
  
/**
 * Updates only the translation component of an SVG element's transform attribute.
 *
 * @param {SVGElement} element - The SVG element to update.
 * @param {number} newTranslateX - The new x translation value.
 * @param {number} newTranslateY - The new y translation value.
 */
export function updateTranslate(element, newTranslateX, newTranslateY) {
    const transform = element.getAttribute("transform") || "";
    let translate = `translate(${newTranslateX},${newTranslateY})`;
    let otherTransforms = "";
  
    // Extract and preserve other transformations
    const transforms = transform.match(/(\w+\([^)]+\))/g);
    if (transforms) {
      transforms.forEach(function (t) {
        if (!t.startsWith("translate")) {
          otherTransforms += " " + t;
        }
      });
    }
  
    // Set the new transform attribute
    element.setAttribute("transform", translate + otherTransforms);
  }
  
/**
 * Parses the transformation attribute of an SVG element into components.
 *
 * @param {string} transformStr - The transform attribute string.
 * @returns {Object} An object containing translate and rotate components.
 */
export function parseTransform(transformStr) {
    let translate = "";
    let rotate = "";
    const matches = transformStr.match(/(\w+)\(([^)]+)\)/g);
  
    if (matches) {
      matches.forEach(function (match) {
        if (match.startsWith("translate")) {
          translate = match;
        } else if (match.startsWith("rotate")) {
          rotate = match;
        }
      });
    }
  
    return { translate, rotate };
  }

  /**
   * Converts a screen rectangle (`getBoundingClientRect()`) to the SVG's own
   * coordinate space. Zoom is a CSS `scale()` on the canvas container, so screen
   * pixels and SVG units only coincide at 100%. Uses the SVG's screen CTM (the same
   * source `getMousePos` relies on), which covers every CSS transform above it.
   *
   * @param {{x: number, y: number, width: number, height: number}} rect - Element rectangle in screen pixels.
   * @param {{a: number, d: number, e: number, f: number}|null} screenCtm - `svg.getScreenCTM()`.
   * @param {{x: number, y: number}} svgRect - The SVG's own `getBoundingClientRect()`, used
   *   as an unscaled fallback when no CTM is available.
   * @returns {{x: number, y: number, width: number, height: number}} The rectangle in SVG units.
   */
  export function clientRectToSvgUnits(rect, screenCtm, svgRect) {
    const usable = screenCtm && screenCtm.a > 0 && screenCtm.d > 0;
    const scaleX = usable ? screenCtm.a : 1;
    const scaleY = usable ? screenCtm.d : 1;
    const originX = usable ? screenCtm.e : svgRect.x;
    const originY = usable ? screenCtm.f : svgRect.y;
    return {
      x: (rect.x - originX) / scaleX,
      y: (rect.y - originY) / scaleY,
      width: rect.width / scaleX,
      height: rect.height / scaleY,
    };
  }

  /**
   * Retrieves the pointer position relative to an SVG element.
   *
   * Works with PointerEvent and MouseEvent (clientX/clientY) and falls back to
   * changedTouches/touches for raw TouchEvents. Browser default behavior is
   * deliberately NOT prevented here — gesture handling is controlled via the
   * `touch-action` CSS property on the canvas instead, so derived events
   * (like `click`) keep working on touch devices.
   *
   * @param {PointerEvent|MouseEvent|TouchEvent} evt - The event object.
   * @param {Object} map - The map object containing the SVG element.
   * @returns {Object} An object with x and y coordinates.
   */
  let lastKnownPosition = { x: 0, y: 0 }; // Store last known position to avoid circular dependency
  const isValidCoord = (n) => typeof n === 'number' && !isNaN(n);

  export function getMousePos(evt, map) {
      let x, y;
      let svgElement = map.getCanvas();
      if (!svgElement) {
          console.warn('getMousePos: No SVG element found, returning last known position');
          return { ...lastKnownPosition }; // Return copy of last known position
      }

      if (typeof evt.clientX === "number") {
        // PointerEvent / MouseEvent
        x = evt.clientX;
        y = evt.clientY;
      } else {
        // Raw TouchEvent fallback — touchend/touchcancel only carry changedTouches
        const touch = evt.changedTouches?.[0] ?? evt.touches?.[0];
        x = touch ? touch.clientX : lastKnownPosition.x;
        y = touch ? touch.clientY : lastKnownPosition.y;
      }

      // Validate coordinates
      if (!isValidCoord(x) || !isValidCoord(y)) {
          console.warn('getMousePos: Invalid coordinates detected, using last known position');
          return { ...lastKnownPosition };
      }
    
      try {
          var point = svgElement.createSVGPoint();
          point.x = x;
          point.y = y;
        
          // Get screen CTM with null check
          var screenCTM = svgElement.getScreenCTM();
          if (!screenCTM) {
              console.warn('getMousePos: getScreenCTM returned null, using fallback calculation');
              // Fallback: try to get bounding rect and calculate relative position
              const rect = svgElement.getBoundingClientRect();
              const relativeX = x - rect.left;
              const relativeY = y - rect.top;
              
              // Store and return the position
              lastKnownPosition = { x: relativeX, y: relativeY };
              return { ...lastKnownPosition };
          }
        
          var transform = point.matrixTransform(screenCTM.inverse());
          
          // Validate transform result
          if (!isValidCoord(transform.x) || !isValidCoord(transform.y)) {
              console.warn('getMousePos: Transform resulted in invalid coordinates');
              return { ...lastKnownPosition };
          }
          
          // Store successful position for future fallbacks
          lastKnownPosition = { x: transform.x, y: transform.y };
        
          return {
            x: transform.x,
            y: transform.y,
          };
      } catch (error) {
          console.error('getMousePos: Error during coordinate transformation:', error);
          // Return last known good position
          return { ...lastKnownPosition };
      }
  }

  /**
   * Creates a <tspan> SVG element with the specified text and attributes.
   *
   * @param {string} text - The text content for the <tspan>.
   * @param {number} x - The x-coordinate for the <tspan>.
   * @param {number} y - The y-coordinate for the <tspan>.
   * @param {number} ruleNumber - The unique rule number for the <tspan>.
   * @returns {SVGElement} The created <tspan> element.
   */
  export function createTspanElement(text, x, y, ruleNumber) {
    const tspan = document.createElementNS("http://www.w3.org/2000/svg", "tspan");
    tspan.setAttribute("class", "stationNameRule");
    tspan.setAttribute("id", `stationNameRule${ruleNumber}`);
    tspan.setAttribute("font-size", `${config.stationVisualConfig.stationFontSize}px`);
    tspan.setAttribute("font-weight", config.stationVisualConfig.stationNameFontWeight);
    tspan.setAttribute("font-family", config.stationVisualConfig.stationFont);
    tspan.setAttribute("fill", config.stationVisualConfig.stationNameFontColor);
    tspan.setAttribute("x", x);
    tspan.setAttribute("y", y);
    tspan.textContent = text.trim();
    return tspan;
  }

  /**
   * Parses an RGB string like "rgb(227, 32, 23)" into an object with R, G, and B properties.
   * @param {string} rgbString - The RGB string to parse.
   * @returns {Object} An object with r, g, and b properties.
   */
  export function parseRGBString(rgbString) {
    const match = rgbString.match(/^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/);
    if (!match) {
        throw new Error(`Invalid RGB string: ${rgbString}`);
    }
    return {
        r: parseInt(match[1], 10),
        g: parseInt(match[2], 10),
        b: parseInt(match[3], 10)
    };
  }

  /**
   * Adds colors to a palette unless an equal color is already in it. Colors are
   * compared spacing-insensitively ("rgb(1,2,3)" equals "rgb(1, 2, 3)"), because
   * the palette and the map store the same color in both spellings. Invalid colors
   * are skipped.
   *
   * @param {string[]} palette - Palette to extend in place (rgb or hex strings).
   * @param {string[]} colors - Colors to add.
   * @returns {number} How many colors were added.
   */
  export function mergeColorsIntoPalette(palette, colors) {
    const normalize = (color) => {
      try {
        return convertToRgb(color).replace(/\s+/g, "");
      } catch {
        return null;
      }
    };

    const known = new Set(palette.map(normalize));
    let added = 0;
    colors.forEach(color => {
      const key = typeof color === "string" ? normalize(color) : null;
      if (!key || known.has(key)) return;
      known.add(key);
      palette.push(key.replace(/,/g, ", "));
      added++;
    });
    return added;
  }

  /**
   * Position for a newly added image: the traditional top-right logo spot
   * (1100, 60), pulled left/up when the canvas is too small for the image to fit
   * there — the SVG clips everything outside it, so the image would seem not to
   * have been added at all. An unknown canvas size (0) keeps the default spot.
   *
   * @param {number} canvasWidth - Canvas width in SVG units.
   * @param {number} canvasHeight - Canvas height in SVG units.
   * @param {number} imageWidth - Rendered image width in SVG units.
   * @param {number} imageHeight - Rendered image height in SVG units.
   * @returns {{x: number, y: number}} Top-left position for the image.
   */
  export function initialImagePosition(canvasWidth, canvasHeight, imageWidth, imageHeight) {
    const margin = 20;
    const preferred = { x: 1100, y: 60 };
    const fit = (size, canvas, wanted) =>
      canvas > 0 ? Math.max(0, Math.min(wanted, canvas - size - margin)) : wanted;
    return {
      x: fit(imageWidth, canvasWidth, preferred.x),
      y: fit(imageHeight, canvasHeight, preferred.y),
    };
  }

  /**
   * Converts a color from hex to RGB format if necessary.
   *
   * @param {string} color - The color string (hex or RGB).
   * @returns {string} The color in RGB format.
   */
  export function convertToRgb(color) {
    // Function to check HEX color (3 or 6 digits)
    const isHexColor = (s) => /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(s);

    // Already RGB, just return normalized string
    if (isRgb(color)) {
      return color.replace(/\s+/g, "");
    }

    // Convert hexadecimal to RGB
    if (isHexColor(color)) {
      let r, g, b;
      if (color.length === 4) {
        // 3 digit hex (#abc => #aabbcc)
        r = parseInt(color[1] + color[1], 16);
        g = parseInt(color[2] + color[2], 16);
        b = parseInt(color[3] + color[3], 16);
      } else {
        r = parseInt(color.slice(1, 3), 16);
        g = parseInt(color.slice(3, 5), 16);
        b = parseInt(color.slice(5, 7), 16);
      }

      return `rgb(${r}, ${g}, ${b})`;
    }

    throw new Error("convertToRgb: Invalid color format. Expected RGB or Hexadecimal.");
  }

  /**
   * Checks if a color string is in RGB format.
   *
   * @param {string} color - The color string to check.
   * @returns {boolean} True if the color is in RGB format, false otherwise.
   */
  export function isRgb(color) {
    const regex = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/;
    const matches = color.match(regex);

    return matches
      ? matches.slice(1).every((n) => Number(n) >= 0 && Number(n) <= 255)
      : false;
  }

  /**
   * Determines whether a given SVG element or its ancestors are editable within the application.
   * Traverses up the DOM tree to find the nearest editable element based on specific criteria.
   *
   * @param {SVGElement} element - The starting SVG element to check for editability.
   * @returns {SVGElement|null} - The nearest editable SVG element, or `null` if none is found.
   */
  export function determineEditableElement(element) {
    // Traverse up the DOM tree
    while (element instanceof SVGElement) {
        const elementClass = element.getAttribute("class");
        const tagName = element.tagName.toLowerCase();

        // Check for editable element types (uses cached Set for O(1) lookup)
        if (elementClass === "stationGroup" ||
            tagName === "image" ||
            (tagName === "polyline" && elementClass !== "legendaPolyline") ||
            (elementClass && elementClass.includes("customText")) ||
            config.applicationConfig.EDITABLE_ELEMENT_IDS.has(element.id)) {
            return element;
        }

        // Move up one level in the DOM
        element = element.parentNode;
    }

    return null;
  }

  /**
   * Determines whether a given SVG element or its ancestors are editable within the application.
   * Traverses up the DOM tree to find the nearest editable element based on specific criteria.
   *
   * @param {SVGElement} element - The starting SVG element to check for editability.
   * @returns {SVGElement|null} - The nearest editable SVG element, or `null` if none is found.
   */
  export function determineEditableTextElement(element) {
    // Traverse up the DOM tree
    while (element instanceof SVGElement) {
        // Check for known IDs (O(1) lookup)
        if (config.applicationConfig.EDITABLE_TEXT_IDS.has(element.id)) return element;

        // Check for known classes (O(n) where n = number of classes on element)
        const elClass = element.getAttribute("class");
        if (elClass) {
            const classes = elClass.split(" ");
            for (const cls of classes) {
                if (config.applicationConfig.EDITABLE_TEXT_CLASSES.has(cls)) return element;
            }
        }

        // Move up one level in the DOM
        element = element.parentNode;
    }

    return null;
  }

  /**
   * Throttles a function to ensure it runs at most once in the specified interval.
   * 
   * @param {Function} func - The function to throttle.
   * @param {number} limit - The time interval in milliseconds.
   * @returns {Function} - The throttled function.
   */
  export function throttle(func, limit) {
    let inThrottle;
    return function (...args) {
        if (!inThrottle) {
            func.apply(this, args);
            inThrottle = true;
            setTimeout(() => (inThrottle = false), limit);
        }
    };
  }

  /**
   * DOM Update Batching System
   * Collects multiple DOM operations and executes them in batches for better performance
   */
  class DOMBatcher {
    constructor() {
        this.pendingUpdates = new Map();
        this.isScheduled = false;
        this.frameId = null;
    }

    /**
     * Adds a DOM update operation to the batch queue
     * @param {string} key - Unique identifier for the operation
     * @param {Function} operation - The DOM operation to execute
     * @param {string} priority - 'high', 'medium', 'low'
     */
    batch(key, operation, priority = 'medium') {
        this.pendingUpdates.set(key, {
            operation,
            priority,
            timestamp: performance.now()
        });

        if (!this.isScheduled) {
            this.scheduleBatch();
        }
    }

    scheduleBatch() {
        this.isScheduled = true;
        this.frameId = requestAnimationFrame(() => {
            this.executeBatch();
        });
    }

    executeBatch() {
        if (this.pendingUpdates.size === 0) {
            this.isScheduled = false;
            return;
        }

        // Sort by priority: high > medium > low
        const operations = Array.from(this.pendingUpdates.entries())
            .sort(([, a], [, b]) => {
                const priorities = { high: 3, medium: 2, low: 1 };
                return priorities[b.priority] - priorities[a.priority];
            });

        const startTime = performance.now();
        const maxBatchTime = 16; // ~60fps budget

        for (const [key, { operation }] of operations) {
            try {
                operation();
                this.pendingUpdates.delete(key);

                // Yield if taking too long
                if (performance.now() - startTime > maxBatchTime) {
                    break;
                }
            } catch (error) {
                console.error(`DOM batch operation failed for key: ${key}`, error);
                this.pendingUpdates.delete(key);
            }
        }

        this.isScheduled = false;
        if (this.pendingUpdates.size > 0) {
            this.scheduleBatch();
        }
    }

    flush() {
        if (this.frameId) {
            cancelAnimationFrame(this.frameId);
        }
        this.isScheduled = false;
        this.executeBatch();
    }

    clear() {
        if (this.frameId) {
            cancelAnimationFrame(this.frameId);
        }
        this.pendingUpdates.clear();
        this.isScheduled = false;
    }
  }

  // Global DOM batcher instance
  const domBatcher = new DOMBatcher();

  /**
   * Batches DOM operations for better performance
   * @param {string} key - Unique identifier for the operation
   * @param {Function} operation - The DOM operation to execute
   * @param {string} priority - 'high', 'medium', 'low'
   */
  export function batchDOMUpdate(key, operation, priority = 'medium') {
    domBatcher.batch(key, operation, priority);
  }

  /**
   * Checks if a point lies on or near a line segment within a specified tolerance.
   *
   * @param {number} x1 - The x-coordinate of the first endpoint of the line segment.
   * @param {number} y1 - The y-coordinate of the first endpoint of the line segment.
   * @param {number} x2 - The x-coordinate of the second endpoint of the line segment.
   * @param {number} y2 - The y-coordinate of the second endpoint of the line segment.
   * @param {number} px - The x-coordinate of the point to check.
   * @param {number} py - The y-coordinate of the point to check.
   * @param {number} tolerance - The maximum distance allowed for the point to be considered "on" the line segment.
   * @returns {boolean} - Returns `true` if the point is on or near the line segment, otherwise `false`.
   *
   * @description
   * This function determines if a point `(px, py)` lies on or near a line segment defined by two endpoints `(x1, y1)` and `(x2, y2)` within a specified `tolerance`.
   * 
   * The function uses vector projection to calculate the closest point on the infinite line passing through `(x1, y1)` and `(x2, y2)`, then checks if that point lies within
   * the bounds of the segment and whether its distance to `(px, py)` is within the `tolerance`.
   *
   * - Handles edge cases where the line segment is of zero length (`x1 === x2` and `y1 === y2`).
   * - Ensures robust floating-point comparison with the `tolerance`.
   */
  export function isPointOnLineSegment(x1, y1, x2, y2, px, py, tolerance) {
    const A = x1 - x2; // Horizontal difference of the line segment
    const B = y1 - y2; // Vertical difference of the line segment
    const C = px - x2; // Horizontal difference of the point to one endpoint
    const D = py - y2; // Vertical difference of the point to one endpoint

    // Calculate the projection parameter `param` using vector dot product
    const dot = C * A + D * B; // Dot product of the vectors
    const lenSq = A * A + B * B; // Squared length of the line segment
    let param = -1;

    // Avoid division by zero in case of zero-length line
    if (lenSq !== 0) {
        param = dot / lenSq;
    }

    // Determine the closest point on the line segment
    let xx, yy;
    if (param < 0 || (x1 === x2 && y1 === y2)) {
        // Closest point is the second endpoint
        xx = x2;
        yy = y2;
    } else if (param > 1) {
        // Closest point is the first endpoint
        xx = x1;
        yy = y1;
    } else {
        // Closest point is within the segment
        xx = x2 + param * A;
        yy = y2 + param * B;
    }

    // Calculate the distance from the point to the closest point
    const dx = px - xx;
    const dy = py - yy;
    const distance = Math.sqrt(dx * dx + dy * dy);

    // Return true if the distance is within the tolerance
    return distance < tolerance;
  }

  /**
   * Snaps a line end point to the nearest metro map direction: horizontal,
   * 45 degrees, or vertical.
   *
   * The decision is made on the angle between the line and the horizontal axis,
   * so the tolerance scales with the line length — a long line allows more
   * vertical drift before it flips to a diagonal than a short one does. With
   * the default boundary of 22.5 degrees the three directions are divided
   * evenly, which makes the snap simply "whichever direction is closest".
   *
   * For a diagonal the longest axis determines the length, so the coordinate
   * the user is furthest along is preserved exactly.
   *
   * @param {number} startX - X-coordinate of the fixed start point.
   * @param {number} startY - Y-coordinate of the fixed start point.
   * @param {number} endX - X-coordinate of the requested end point.
   * @param {number} endY - Y-coordinate of the requested end point.
   * @param {number} [snapAngleDeg=22.5] - Boundary in degrees between the
   *   straight and diagonal zones. Clamped to [0, 45): at 45 the diagonal zone
   *   would disappear entirely.
   * @returns {{x: number, y: number}} The snapped end point.
   */
  export function snapToMetroDirection(startX, startY, endX, endY, snapAngleDeg = 22.5) {
    const dx = endX - startX;
    const dy = endY - startY;
    const ax = Math.abs(dx);
    const ay = Math.abs(dy);

    // Zero-length: nothing to snap, and Math.sign(0) would collapse the point
    if (ax === 0 && ay === 0) {
      return { x: endX, y: endY };
    }

    const boundary = Math.min(Math.max(snapAngleDeg, 0), 44.999);
    const angle = Math.atan2(ay, ax) * (180 / Math.PI); // 0–90, quadrant-independent

    if (angle < boundary) {
      return { x: endX, y: startY }; // horizontal
    }
    if (angle > 90 - boundary) {
      return { x: startX, y: endY }; // vertical
    }

    const length = Math.max(ax, ay);
    return {
      x: startX + Math.sign(dx) * length,
      y: startY + Math.sign(dy) * length,
    };
  }

  /**
 * Samples points along a line segment at a given interval.
 *
 * @param {Object} start - The starting point of the line segment.
 * @param {number} start.x - The x-coordinate of the start point.
 * @param {number} start.y - The y-coordinate of the start point.
 * @param {Object} end - The ending point of the line segment.
 * @param {number} end.x - The x-coordinate of the end point.
 * @param {number} end.y - The y-coordinate of the end point.
 * @param {number} step - The interval between sampled points.
 * @returns {Array<Object>} - An array of points along the line.
 */
export function samplePointsOnLine (start, end, step) {
  const points = [];
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const distance = Math.sqrt(dx * dx + dy * dy);
  const steps = Math.floor(distance / step);

  for (let i = 0; i <= steps; i++) {
      const t = i / steps; // Linear interpolation factor
      points.push({
          x: start.x + t * dx,
          y: start.y + t * dy
      });
  }

  return points;
}

/**
 * Determines if a point lies inside a polygon using the ray-casting algorithm.
 *
 * @param {Object} point - The point to check.
 * @param {number} point.x - The x-coordinate of the point.
 * @param {number} point.y - The y-coordinate of the point.
 * @param {Array<Object>} vertices - The vertices of the polygon, each with `x` and `y` properties.
 * @returns {boolean} - Returns `true` if the point is inside the polygon, otherwise `false`.
 */
export function pointInPolygon(point, vertices) {
  let inside = false;
  for (let i = 0, j = vertices.length - 1; i < vertices.length; j = i++) {
      const xi = vertices[i].x, yi = vertices[i].y;
      const xj = vertices[j].x, yj = vertices[j].y;

      const intersect =
          yi > point.y !== yj > point.y &&
          point.x < ((xj - xi) * (point.y - yi)) / (yj - yi) + xi;
      if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Checks if two line segments intersect.
 *
 * @param {Object} p1 - The start point of the first line segment.
 * @param {number} p1.x - The x-coordinate of the first point.
 * @param {number} p1.y - The y-coordinate of the first point.
 * @param {Object} p2 - The end point of the first line segment.
 * @param {number} p2.x - The x-coordinate of the second point.
 * @param {number} p2.y - The y-coordinate of the second point.
 * @param {Object} q1 - The start point of the second line segment.
 * @param {number} q1.x - The x-coordinate of the first point of the second line.
 * @param {number} q1.y - The y-coordinate of the first point of the second line.
 * @param {Object} q2 - The end point of the second line segment.
 * @param {number} q2.x - The x-coordinate of the second point of the second line.
 * @param {number} q2.y - The y-coordinate of the second point of the second line.
 * @returns {boolean} - Returns `true` if the line segments intersect, otherwise `false`.
 */
export function lineIntersectsLine(p1, p2, q1, q2) {
  const det = (p2.x - p1.x) * (q2.y - q1.y) - (p2.y - p1.y) * (q2.x - q1.x);
  if (det === 0) return false; // Parallel lines

  const lambda = ((q2.y - q1.y) * (q2.x - p1.x) + (q1.x - q2.x) * (q2.y - p1.y)) / det;
  const gamma = ((p1.y - p2.y) * (q2.x - p1.x) + (p2.x - p1.x) * (q2.y - p1.y)) / det;

  return 0 <= lambda && lambda <= 1 && 0 <= gamma && gamma <= 1;
}

/**
 * Calculates the vertices of a rotated rectangle.
 *
 * @param {number} x - The x-coordinate of the top-left corner of the rectangle.
 * @param {number} y - The y-coordinate of the top-left corner of the rectangle.
 * @param {number} width - The width of the rectangle.
 * @param {number} height - The height of the rectangle.
 * @param {number} angle - The rotation angle in degrees.
 * @param {Object} center - The center point of rotation.
 * @param {number} center.x - The x-coordinate of the center of rotation.
 * @param {number} center.y - The y-coordinate of the center of rotation.
 * @returns {Array<Object>} - An array of the rotated rectangle's vertices, each with `x` and `y` properties.
 */
export function getRotatedRectangleVertices(x, y, width, height, angle, center) {
  const radians = (Math.PI / 180) * angle;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);

  const corners = [
      { x, y }, // Top-left
      { x: x + width, y }, // Top-right
      { x: x + width, y: y + height }, // Bottom-right
      { x, y: y + height } // Bottom-left
  ];

  return corners.map(({ x: px, y: py }) => {
      const dx = px - center.x;
      const dy = py - center.y;
      return {
          x: center.x + dx * cos - dy * sin,
          y: center.y + dx * sin + dy * cos
      };
  });
}

/**
 * Samples points along the edges of a polygon.
 *
 * @param {Array<Object>} vertices - The vertices of the polygon, each with `x` and `y` properties.
 * @param {number} step - The interval between sampled points along the edges.
 * @returns {Array<Object>} - An array of points sampled along the edges of the polygon.
 */
export function samplePointsOnPolygonEdges(vertices, step) {
  const sampledPoints = [];

  for (let i = 0; i < vertices.length; i++) {
      const start = vertices[i];
      const end = vertices[(i + 1) % vertices.length]; // Wrap around to the first vertex
      const pointsOnEdge = samplePointsOnLine(start, end, step);
      sampledPoints.push(...pointsOnEdge);
  }

  return sampledPoints;
}


/**
 * Removes polyline elements without valid coordinates (points) from SVG content.
 * A polyline is considered empty if it has no 'points' attribute or if the points attribute is empty/whitespace.
 *
 * @param {string} svgContent - The SVG content to clean.
 * @returns {string} - The SVG content with empty polylines removed.
 */
export function removeEmptyPolylines(svgContent) {
  if (typeof svgContent !== "string" || svgContent.length === 0) return svgContent;

  // Fast path: avoid parsing if there are no polylines at all
  if (!svgContent.includes("<polyline")) return svgContent;

  try {
    const doc = new DOMParser().parseFromString(svgContent, "image/svg+xml");

    // More defensive parse error detection across browsers
    if (doc.getElementsByTagName("parsererror").length) {
      console.warn("removeEmptyPolylines: SVG parsing error, returning original content");
      return svgContent;
    }

    const polylines = doc.getElementsByTagName("polyline"); // live HTMLCollection
    // Iterate backwards because this collection is live (removals affect indices)
    for (let i = polylines.length - 1; i >= 0; i--) {
      const el = polylines[i];
      const points = el.getAttribute("points");
      if (!points || !points.trim()) el.remove();
    }

    return new XMLSerializer().serializeToString(doc.documentElement);
  } catch (error) {
    console.error("removeEmptyPolylines: Error processing SVG:", error);
    return svgContent;
  }
}

/**
 * Sanitizes SVG content to allow only specific tags and attributes safe for metro maps.
 * Prevents XSS attacks while preserving legitimate SVG functionality.
 * Also removes polylines without valid coordinates.
 *
 * @param {string} content - The raw SVG content to sanitize.
 * @returns {string} - The sanitized SVG content safe for innerHTML.
 * @throws {Error} - Throws an error if DOMPurify is not available or sanitization fails.
 */
export function sanitizeMapContent(content) {
    // Check if DOMPurify is available
    if (typeof DOMPurify === 'undefined') {
        console.error('DOMPurify is not available. SVG content cannot be sanitized.');
        throw new Error('Security library not available. Cannot load untrusted SVG content.');
    }

    try {
        const sanitized = DOMPurify.sanitize(content, {
            ALLOWED_TAGS: config.applicationConfig.METROMAP_DESIGNER_MAP_TAGS,
            ALLOWED_ATTR: config.applicationConfig.METROMAP_DESIGNER_MAP_ATTRIBUTES
        });

        // Validate the sanitized result
        if (!sanitized || sanitized.trim().length === 0) {
            throw new Error('SVG content was completely removed during sanitization');
        }

        // Remove polylines without valid coordinates (sanity check)
        const cleaned = removeEmptyPolylines(sanitized);

        return cleaned;
    } catch (error) {
        console.error('Error sanitizing SVG content:', error);
        throw new Error(`Failed to sanitize SVG content: ${error.message}`);
    }
}

//############################################################################################
// ## GLOBAL COLOR PICKER (Coloris)
//

let colorPickerInitialized = false;
let colorPickerInput = null;
let colorPickerCallback = null;

/**
 * Initialize the global Coloris color picker.
 * Creates a shared hidden input and configures Coloris once.
 * Safe to call multiple times — only initializes once.
 */
export function initGlobalColorPicker() {
  if (colorPickerInitialized || !window.Coloris) return;

  // Create a shared hidden input for Coloris
  colorPickerInput = document.createElement('input');
  colorPickerInput.type = 'text';
  colorPickerInput.id = 'globalColorPicker';
  colorPickerInput.setAttribute('data-coloris', '');
  colorPickerInput.value = '#000000';
  colorPickerInput.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;pointer-events:none;z-index:-1';
  document.body.appendChild(colorPickerInput);

  Coloris({
    el: '#globalColorPicker',
    format: 'hex',
    themeMode: 'dark',
    alpha: false,
    closeButton: true,
    closeLabel: 'OK',
  });

  // When a color is confirmed, invoke the active callback
  colorPickerInput.addEventListener('change', () => {
    if (colorPickerCallback) {
      colorPickerCallback(colorPickerInput.value);
      colorPickerCallback = null;
    }
  });

  colorPickerInitialized = true;
}

/**
 * Open the color picker positioned near an anchor element.
 *
 * @param {HTMLElement} anchor - The element to position the picker near.
 * @param {string} currentColor - The initial color (hex, e.g. '#ff0000').
 * @param {function(string): void} callback - Called with the chosen hex color.
 */
export function openColorPicker(anchor, currentColor, callback) {
  if (!colorPickerInitialized) initGlobalColorPicker();
  if (!colorPickerInput) return;

  // Position the hidden input near the anchor so Coloris opens in the right spot
  const rect = anchor.getBoundingClientRect();
  colorPickerInput.style.position = 'fixed';
  colorPickerInput.style.top = `${rect.top}px`;
  colorPickerInput.style.left = `${rect.left}px`;

  // Set the starting color and store the callback
  colorPickerInput.value = currentColor || '#000000';
  colorPickerCallback = callback;

  // Open the picker
  colorPickerInput.dispatchEvent(new Event('click', { bubbles: true }));
}

//############################################################################################
// ## SPATIAL INDEXING FOR PERFORMANCE OPTIMIZATION
//

/**
 * SpatialGrid class for efficient spatial indexing of metroline segments.
 * Optimizes metroline detection by organizing segments into a spatial grid structure.
 * 
 * Performance benefits:
 * - Reduces O(n) search to O(1) average case for spatial queries
 * - Dramatically improves performance for large metro maps with many lines
 * - Optimizes connection station detection and intersection testing
 */
export class SpatialGrid {
    /**
     * Creates a new SpatialGrid for metroline segment indexing.
     * 
     * @param {number} cellSize - Size of each grid cell in pixels (default: 50)
     * @param {number} mapWidth - Width of the map canvas (default: 2000)
     * @param {number} mapHeight - Height of the map canvas (default: 2000)
     */
    constructor(cellSize = 50, mapWidth = 2000, mapHeight = 2000) {
        this.cellSize = cellSize;
        this.mapWidth = mapWidth;
        this.mapHeight = mapHeight;
        this.grid = new Map(); // Key: "x,y", Value: Set of segments
        this.segmentToMetroline = new Map(); // Maps segments to their parent metroline
        
        // Performance metrics
        this.totalSegments = 0;
        this.lastQueryTime = 0;
    }

    /**
     * Converts world coordinates to grid cell coordinates.
     * 
     * @param {number} x - World x coordinate
     * @param {number} y - World y coordinate
     * @returns {Object} Grid cell coordinates {gridX, gridY}
     */
    worldToGrid(x, y) {
        return {
            gridX: Math.floor(x / this.cellSize),
            gridY: Math.floor(y / this.cellSize)
        };
    }

    /**
     * Generates a unique key for a grid cell.
     * 
     * @param {number} gridX - Grid x coordinate
     * @param {number} gridY - Grid y coordinate
     * @returns {string} Grid cell key
     */
    getCellKey(gridX, gridY) {
        return `${gridX},${gridY}`;
    }

    /**
     * Gets all grid cells that a line segment intersects.
     * Uses Bresenham-like algorithm for efficient line traversal.
     * 
     * @param {Object} segment - Line segment with start and end points
     * @returns {Array<string>} Array of cell keys the segment intersects
     */
    getSegmentCells(segment) {
        const { start, end } = segment;
        const startGrid = this.worldToGrid(start.x, start.y);
        const endGrid = this.worldToGrid(end.x, end.y);
        
        const cells = new Set();
        
        // Use Bresenham-like algorithm to find all cells the line passes through
        const dx = Math.abs(endGrid.gridX - startGrid.gridX);
        const dy = Math.abs(endGrid.gridY - startGrid.gridY);
        const sx = startGrid.gridX < endGrid.gridX ? 1 : -1;
        const sy = startGrid.gridY < endGrid.gridY ? 1 : -1;
        
        let err = dx - dy;
        let currentX = startGrid.gridX;
        let currentY = startGrid.gridY;
        
        while (true) {
            cells.add(this.getCellKey(currentX, currentY));
            
            if (currentX === endGrid.gridX && currentY === endGrid.gridY) break;
            
            const e2 = 2 * err;
            if (e2 > -dy) {
                err -= dy;
                currentX += sx;
            }
            if (e2 < dx) {
                err += dx;
                currentY += sy;
            }
        }
        
        return Array.from(cells);
    }

    /**
     * Adds a metroline segment to the spatial index.
     * 
     * @param {Object} segment - Line segment with start, end points and metadata
     * @param {Object} metroline - The metroline object this segment belongs to
     */
    addSegment(segment, metroline) {
        const cells = this.getSegmentCells(segment);
        
        cells.forEach(cellKey => {
            if (!this.grid.has(cellKey)) {
                this.grid.set(cellKey, new Set());
            }
            this.grid.get(cellKey).add(segment);
        });
        
        this.segmentToMetroline.set(segment, metroline);
        this.totalSegments++;
    }

    /**
     * Removes a segment from the spatial index.
     * 
     * @param {Object} segment - The segment to remove
     */
    removeSegment(segment) {
        const cells = this.getSegmentCells(segment);
        
        cells.forEach(cellKey => {
            const cellSegments = this.grid.get(cellKey);
            if (cellSegments) {
                cellSegments.delete(segment);
                if (cellSegments.size === 0) {
                    this.grid.delete(cellKey);
                }
            }
        });
        
        this.segmentToMetroline.delete(segment);
        this.totalSegments--;
    }

    /**
     * Queries segments within a bounding box.
     * Returns only segments that are spatially close to the query area.
     * 
     * @param {Object} bounds - Bounding box {x, y, width, height}
     * @returns {Array<Object>} Array of candidate segments with their metrolines
     */
    query(bounds) {
        const startTime = performance.now();
        
        const { x, y, width, height } = bounds;
        const startGrid = this.worldToGrid(x, y);
        const endGrid = this.worldToGrid(x + width, y + height);
        
        const candidateSegments = new Set();
        const results = [];
        
        // Check all grid cells that intersect with the bounding box
        for (let gridX = startGrid.gridX; gridX <= endGrid.gridX; gridX++) {
            for (let gridY = startGrid.gridY; gridY <= endGrid.gridY; gridY++) {
                const cellKey = this.getCellKey(gridX, gridY);
                const cellSegments = this.grid.get(cellKey);
                
                if (cellSegments) {
                    cellSegments.forEach(segment => {
                        if (!candidateSegments.has(segment)) {
                            candidateSegments.add(segment);
                            const metroline = this.segmentToMetroline.get(segment);
                            if (metroline) {
                                results.push({ segment, metroline });
                            }
                        }
                    });
                }
            }
        }
        
        this.lastQueryTime = performance.now() - startTime;
        return results;
    }

    /**
     * Adds all segments from a metroline to the spatial index.
     * 
     * @param {Object} metroline - Metroline object with polylines property
     */
    addMetroline(metroline) {
        if (!metroline.polylines) return;
        
        metroline.polylines.forEach(polyline => {
            const points = Array.from(polyline.points);
            
            for (let i = 0; i < points.length - 1; i++) {
                const segment = {
                    start: { x: points[i].x, y: points[i].y },
                    end: { x: points[i + 1].x, y: points[i + 1].y },
                    polyline,
                    metrolineId: metroline.getId()
                };
                
                this.addSegment(segment, metroline);
            }
        });
    }

    /**
     * Removes all segments from a metroline from the spatial index.
     * 
     * @param {Object} metroline - Metroline object to remove
     */
    removeMetroline(metroline) {
        // Find and remove all segments belonging to this metroline
        const segmentsToRemove = [];
        this.segmentToMetroline.forEach((ml, segment) => {
            if (ml === metroline) {
                segmentsToRemove.push(segment);
            }
        });
        
        segmentsToRemove.forEach(segment => this.removeSegment(segment));
    }

    /**
     * Rebuilds the entire spatial index from scratch.
     * Call this when the map dimensions change or after major updates.
     * 
     * @param {Array<Object>} metrolines - Array of all metrolines to index
     */
    rebuild(metrolines, mapWidth = null, mapHeight = null) {
        // Clear existing index
        this.clear();
        
        // Update dimensions if provided
        if (mapWidth !== null) this.mapWidth = mapWidth;
        if (mapHeight !== null) this.mapHeight = mapHeight;
        
        // Re-add all metrolines
        metrolines.forEach(metroline => this.addMetroline(metroline));
    }

    /**
     * Clears the entire spatial index.
     */
    clear() {
        this.grid.clear();
        this.segmentToMetroline.clear();
        this.totalSegments = 0;
    }

    /**
     * Gets performance statistics for the spatial index.
     * 
     * @returns {Object} Performance metrics
     */
    getStats() {
        return {
            totalSegments: this.totalSegments,
            totalCells: this.grid.size,
            avgSegmentsPerCell: this.grid.size > 0 ? this.totalSegments / this.grid.size : 0,
            lastQueryTime: this.lastQueryTime,
            memoryUsage: this.grid.size * 50 // Rough estimate in bytes
        };
    }
}


