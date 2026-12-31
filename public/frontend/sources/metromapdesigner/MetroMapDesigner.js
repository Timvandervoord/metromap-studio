/**
 * @fileoverview Main engine class for the MetroMap Design Studio SVG drawing tool.
 *
 * Manages the SVG canvas lifecycle, tool selection, undo/redo state, unified
 * pointer event routing (mouse, touch and pen), image and custom-text
 * manipulation, map loading/saving, and an extensible hook system for
 * responding to engine events.
 *
 * This module is the single entry point consumed by both the legacy standalone
 * interface (`loadInterface()`) and the fullstack orchestrator (`MetroMapEngine.mount()`).
 *
 * @module MetroMapDesigner
 */

import metromap from './classes/metromap.js?v=1.2.35';
import MetromapImportExport from './classes/importexport.js?v=1.2.35';
import stateManager from './classes/stateManager.js?v=1.2.35';
import * as helpers from './common.js?v=1.2.35';
import * as config from './config.js?v=1.2.35';
import { enableInlineTextEditing as enableTextEditing, createCustomTextElement, openColorPicker, convertToRgb } from './common.js?v=1.2.35';
import { TextFormatPopover } from '../interfacemodules/textformat.js?v=1.2.35';

/**
 * @class
 * @description
 * The `metromapdesigner` class provides tools for creating and managing metro maps using an SVG-based interface.
 * It supports state management, event handling, metroline and station customization, and import/export operations.
 *
 * The class facilitates intuitive interactions with the map by supporting various tools such as drawing, erasing,
 * and editing elements. It also offers hooks for responding to specific application events like state changes
 * or map loading.
 *
 * @example
 * // Create a new instance of metromapdesigner
 * const container = document.getElementById('map-container');
 * const designer = new metromapdesigner(container);
 *
 * // Load a default map
 * designer.loadMap('<svg>...</svg>');
 *
 * @property {Object} map - Reference to the current map being worked on.
 * @property {HTMLElement} container - Reference to the container element containing the metromap SVG.
 * @property {string} currentMetrolineColor - The default color for new metro lines.
 * @property {string} currentStationShape - The default shape for new stations ("normal", "connection", "end", or "start").
 * @property {string} selectedTool - The currently selected tool (e.g., "metrolineTool", "eraserTool").
 * @property {Object} mousePosition - The current mouse position on the canvas.
 * @property {boolean} draggingStation - Indicates whether a station is being dragged.
 * @property {boolean} draggingElement - Indicates whether a canvas element is being dragged.
 * @property {boolean} draggingMetroline - Indicates whether a metroline is being dragged.
 * @property {boolean} drawingLine - Indicates whether a metroline is being drawn.
 * @property {Object} hooks - A collection of event hooks to notify state changes (`draggingStation`, `draggingLine`, `mapLoaded`).
 * @property {metromapImportExport} importExport - Instance for importing and exporting metro maps.
 * @property {stateManager} stateManager - Instance for managing state changes (undo/redo functionality).
 */
export default class MetroMapDesigner {

    // References to objects and classes
    map; // Reference to the current map we're workin on
    container; // Reference to the container element containing the metromap SVG
    defaultMap; // Contains svg code of a default map for clearing of the map
    importExport; // Reference to importExport instance
    stateManager; // Refernece to the statemanager
    currentSvgElement; // Reference to current SVG element for event cleanup

    // Working data
    currentMetrolineColor     = "rgb(240, 137, 0)";
    currentStationShape       = "normal";
    currentMetrolineDrawing   = null;
    selectedTool              = "metrolineTool";
    mousePosition             = {};
    
    // Loading state management
    isLoadingMap              = false;
    loadingOperations         = new Set(); // Track concurrent operations

    // Keep track of what item we are dragging or drawing around the canvas
    draggingStation = false;
    draggingElement = false;
    draggingMetroline = false;
    drawingLine = false;
    scalingImage = null;
    movingImage = null;
    currentSelectedImage = null;
    resizeHandles = null;
    currentResizeHandle = null;
    initialMousePosition = null;
    imageTransform = null;
    imageCenter = null;

    // Bound handlers for cleanup (Escape and right-click cancel drawing)
    handleKeyDown = null;
    handleContextMenu = null;
    _redoStackBackup = null; // Saved redo stack for cancel-drawing restore
    _drawSnapshotPushed = false; // Whether starting the current line pushed an undo snapshot
    _pointerSnapshotTracked = false; // Whether the current press is a move-tool press to settle on release
    _pointerSnapshotPushed = false; // Whether that press pushed an undo snapshot
    _pointerMovedNothing = false;   // Whether that press dragged a line back to where it was
    _pointerRedoBackup = null; // Redo stack from before that press, restored if nothing changed

    // Pointer interaction state (single unified path for mouse, touch and pen).
    // A "tap" is a press released within TAP_MOVE_TOLERANCE px (client coords)
    // and TAP_MAX_DURATION ms — the touch/pen equivalent of a mouse click.
    static TAP_MOVE_TOLERANCE = 8;   // px, screen coordinates
    static TAP_MAX_DURATION   = 700; // ms
    activePointerId = null;      // pointerId of the pointer that started on the canvas
    pointerDownClient = null;    // {x, y} client coords at pointerdown (tap detection)
    pointerDownSvgPos = null;    // {x, y} SVG coords at pointerdown (drag-draw start)
    pointerDownTarget = null;    // event target at pointerdown (tap routing)
    pointerDownTime = 0;         // timestamp of pointerdown
    pointerMoved = false;        // true once movement exceeds TAP_MOVE_TOLERANCE

    /**
     * @property {Function|null} onEditStationLegend
     * @description Callback invoked when the station legend block is tapped.
     * Set once by the interface layer (application.js) — unlike map hooks it
     * survives map reloads and undo restores because it lives on the designer
     * singleton, not on the map instance.
     */
    onEditStationLegend = null;

    /**
     * @property {Function|null} onEditMetrolineLegend
     * @description Callback invoked when the metroline legend block is tapped.
     * Set once by the interface layer (application.js), same lifetime reasoning
     * as {@link onEditStationLegend}.
     */
    onEditMetrolineLegend = null;

    /**
     * Shows a short message to the user, set by the interface layer so the engine
     * does not depend on it. Called as `onNotice(i18nKey, alertType)`.
     * @property {Function|null} onNotice
     */
    onNotice = null;

    // CONSTRUCTOR AND INITIALIZATION

    /**
     * @constructor
     * @description
     * Initializes a new instance of the `metromapdesigner` class. Sets up the container element,
     * import/export utility, and state manager for managing map design operations.
     *
     * @param {HTMLElement} containerElement - The DOM element that will serve as the container for the metromap SVG.
     */
    constructor(containerElement) {
          this.container = containerElement;
          this.importExport = new MetromapImportExport();
          this.stateManager = new stateManager(config.applicationConfig.maxStateStackSize, true);
          this.currentMetrolineColor = config.metrolineConfig.defaultColor;
          this.currentSvgElement = null;
    }

    /**
     * Tears down the instance: removes SVG event listeners, nullifies object references,
     * and empties all hook arrays. Call this before discarding the instance to prevent
     * memory leaks (e.g. when the orchestrator unmounts the engine).
     *
     * @returns {void}
     */
    destroy() {
        // Remove event listeners
        this.removeMapEventListeners();
        
        // Clear references
        this.map = null;
        this.stateManager = null;
        this.importExport = null;
        this.container = null;
        this.defaultMap = null;
        
        // Clear hooks
        if (this.hooks) {
            Object.keys(this.hooks).forEach(key => {
                this.hooks[key] = [];
            });
        }
    }

    /**
     * Attaches Pointer Event listeners to the container's `<svg>` element.
     * One unified input path for mouse, touch and pen — tap/drag detection
     * happens in the pointer handlers, so no gesture depends on the browser
     * synthesizing a `click` (which iOS suppresses in various situations).
     * Automatically removes any existing listeners first to prevent duplicates.
     *
     * @returns {void}
     * @throws {Error} If no `<svg>` element is found inside the container.
     */
    setMapEventListeners() {
      // View-only mode (shared links): render without any editing interaction.
      // Pan/zoom lives on the scroll wrapper (canvasgestures.js), not on the SVG,
      // so skipping these listeners disables editing but keeps navigation.
      if (config.applicationConfig.viewOnly) {
        this.container.addEventListener("click", this.suppressEmptyLinkClick);
        this.container.addEventListener("auxclick", this.suppressEmptyLinkClick); // middle click: new tab
        return;
      }

      // Remove existing event listeners first to prevent memory leaks
      this.removeMapEventListeners();

      // Set SVG element reference
      const svgelement = this.container.querySelector("svg");
      if (!svgelement) {
        throw new Error("SVG element not found in the container.");
      }

      // Store reference for cleanup
      this.currentSvgElement = svgelement;

      // Attach pointer event listeners (mouse, touch and pen)
      svgelement.addEventListener("pointerdown", this.pointerDownCanvas);
      svgelement.addEventListener("pointermove", this.pointerMoveCanvas);
      svgelement.addEventListener("pointerup", this.pointerUpCanvas);
      svgelement.addEventListener("pointercancel", this.pointerCancelCanvas);
      // Suppress navigation on embedded station links while editing
      svgelement.addEventListener("click", this.suppressLinkClick);

      // Escape cancels in-progress metroline drawing
      this.handleKeyDown = (e) => {
        if (e.key === "Escape" && this.drawingLine) {
          this.cancelDrawMetroline();
        }
      };
      document.addEventListener("keydown", this.handleKeyDown);

      // Right-click cancels in-progress metroline drawing
      this.handleContextMenu = (e) => {
        if (this.drawingLine) {
          e.preventDefault();
          this.cancelDrawMetroline();
        }
      };
      svgelement.addEventListener("contextmenu", this.handleContextMenu);
    }

    /**
     * Removes all event listeners previously attached by {@link setMapEventListeners}.
     * Safe to call when no SVG element is present (no-op).
     *
     * @returns {void}
     */
    removeMapEventListeners() {
      if (!this.currentSvgElement) {
        return; // No SVG element to clean up
      }

      // Remove all event listeners that were added in setMapEventListeners
      this.currentSvgElement.removeEventListener("pointerdown", this.pointerDownCanvas);
      this.currentSvgElement.removeEventListener("pointermove", this.pointerMoveCanvas);
      this.currentSvgElement.removeEventListener("pointerup", this.pointerUpCanvas);
      this.currentSvgElement.removeEventListener("pointercancel", this.pointerCancelCanvas);
      this.currentSvgElement.removeEventListener("click", this.suppressLinkClick);
      if (this.handleContextMenu) {
        this.currentSvgElement.removeEventListener("contextmenu", this.handleContextMenu);
        this.handleContextMenu = null;
      }

      // Remove document-level keydown listener
      if (this.handleKeyDown) {
        document.removeEventListener("keydown", this.handleKeyDown);
        this.handleKeyDown = null;
      }

      // Clear the reference
      this.currentSvgElement = null;
    }

    // Hooks and state management

    /**
     * Registry of event hooks. Each key maps to an array of callback functions.
     *
     * @type {Object<string, Function[]>}
     * @property {Function[]} draggingStation  - Fired when a station drag starts/stops.
     * @property {Function[]} draggingLine     - Fired when a line drag starts/stops.
     * @property {Function[]} mapLoaded        - Fired after a map is successfully loaded — also by undo
     *   and clearMap, which reload a snapshot.
     * @property {Function[]} mapImported      - Fired only when outside content replaced the map (an
     *   uploaded SVG or JSON file, a share code) — not by undo. The orchestrator uses it to start a new map.
     * @property {Function[]} loadingStateChanged - Fired with `{loading, operation, success?, error?, url}` during async loads.
     */
    hooks = {
          draggingStation: [],
          draggingLine: [],
          mapLoaded: [],
          mapImported: [],
          loadingStateChanged: []
    };

    /**
     * Registers a callback for an engine event.
     *
     * @param {string} event - One of: "draggingStation", "draggingLine", "mapLoaded", "loadingStateChanged".
     * @param {Function} callback - Invoked with event-specific data when the event fires.
     * @returns {void}
     * @throws {Error} If the event name does not match a known hook.
     *
     * @example
     * designer.addHook('mapLoaded', (map) => {
     *   console.log('Map loaded with title:', map.getTitle());
     * });
     */
    addHook(event, callback) {
      if (this.hooks[event]) {
          this.hooks[event].push(callback);
      } else {
          throw new Error(`Invalid event name: ${event}`);
      }
    }

    /**
     * Executes all registered callbacks for a given event name.
     * Silently skips if no hooks are registered for the event.
     *
     * @param {string} event - The event name to trigger.
     * @param {*} data - Payload passed to each callback.
     * @returns {void}
     */
    runHooks(event, data) {
        if (this.hooks[event]) {
            this.hooks[event].forEach((hook) => hook(data));
        }
    }

    /**
     * Reverts the map to its previous state using the stateManager.
     * If no previous state exists, this is a no-op.
     *
     * @returns {void}
     */
    undo() {
      const prevState = this.stateManager.revertState(this.map);
      if (prevState) {
        // Undo state is trusted - no sanitization needed
        this.loadMap(prevState, true);
      }
    }

    /**
     * Cancels an in-progress metroline drawing. Removes the preview polyline
     * segment from the SVG and discards the saved undo state (since no real
     * change was made). Called by Escape, right-click, and tool switching.
     *
     * @returns {void}
     */
    cancelDrawMetroline() {
      if (!this.drawingLine) return;
      if (this.map) this.map.cancelDrawMetroline();
      // Discard the saved state and restore redo stack (saveState cleared it).
      // Only pop when the draw start really pushed a snapshot: an identical one
      // is skipped by saveState, and popping then would drop an earlier step.
      if (this.stateManager) {
        if (this._drawSnapshotPushed && this.stateManager.stateStack.length > 0) {
          this.stateManager.stateStack.pop();
        }
        if (this._redoStackBackup) {
          this.stateManager.redoStack = this._redoStackBackup;
        }
      }
      this._redoStackBackup = null;
      this._drawSnapshotPushed = false;
      this.drawingLine = false;
    }

    // TOOL MANAGEMENT

    /**
     * Adds a color to the global metroline palette if not already present.
     *
     * @param {string} color - CSS rgb string, e.g. `"rgb(255, 0, 0)"`.
     * @returns {boolean} `true` if added, `false` if it already existed.
     */
    addMetrolineColor(color) {
      const colors = config.applicationConfig.metrolineColors;

      if (colors.includes(color)) {
        return false;
      }

      colors.push(color);
      return true;
    }

    /**
     * Returns all available metroline colors: the configured palette, extended
     * with the color of every line on the map. A color added with "+" is not
     * stored on its own, so after a reload its line could otherwise no longer be
     * extended.
     *
     * @returns {string[]} Array of CSS rgb color strings.
     */
    getAllMetrolineColors() {
      const palette = config.applicationConfig.metrolineColors;
      if (this.map?.lines) {
        helpers.mergeColorsIntoPalette(palette, this.map.lines.map(line => line.getColor()));
      }
      return palette;
    }

    /**
     * Sets the active drawing color for new metro lines.
     *
     * @param {string} [newColor="rgb(0, 0, 0)"] - CSS rgb string.
     * @returns {void}
     * @throws {Error} If the color is not in valid RGB format.
     */
    setMetrolineColor(newColor = "rgb(0, 0, 0)") {
      if (!helpers.isRgb(newColor)) {
        throw new Error("Color not in RGB format");
      }
      this.currentMetrolineColor = newColor;
    }

    /**
     * @returns {string} The current default station shape ("normal", "connection", "end", or "start").
     */
    getDefaultStationShape() {
      return this.currentStationShape;
    }

    /**
     * Sets the default shape used when placing new stations.
     *
     * @param {"normal"|"connection"|"end"|"start"} shape - Station shape identifier.
     * @returns {void}
     * @throws {Error} If shape is not one of the valid values.
     */
    setDefaultStationShape(shape) {
      if (shape === "normal" || shape === "connection" || shape === "end" || shape === "start") {
        this.currentStationShape = shape;
      } else {
        throw new Error("setDefaultStationShape: Invalid station shape");
      }
    }

    /**
     * Sets the active drawing/editing tool by name.
     *
     * Retrieves tool settings (shape, cursor) from `config.applicationConfig.toolSettings`,
     * updates the default station shape if applicable, deselects all stations, and applies
     * the tool-specific cursor to the container.
     *
     * @param {string} name - Tool identifier (e.g. "metrolineTool", "eraserTool", "moveTool",
     *   "textEditTool", "stationTool", "transferStationTool").
     * @returns {void}
     */
    setTool(name) {
      // Cancel in-progress metroline drawing when switching tools
      if (this.drawingLine) {
        this.cancelDrawMetroline();
      }

      // Retrieve tool settings from configuration
      const { shape, cursor = "pen" } = config.applicationConfig.toolSettings[name] || {};

      // Update the default station shape if applicable
      if (shape) this.setDefaultStationShape(shape);

      // Deselect all stations on the map
      if (this.map) {
        this.map.unselectAllStations();
      }

      // Clean up resize handles when switching away from moveTool
      if (name !== "moveTool") {
        this.removeResizeHandles();
      }

      // Update the selected tool
      this.selectedTool = name;

      // Change the cursor style with fallbacks for better browser compatibility
      this.setCursor(cursor);
    }

    /**
     * Sets the cursor style with multiple fallback options for better browser compatibility.
     *
     * @param {string} cursorName - The name of the cursor (e.g., "eraser", "pen", "move").
     */
    setCursor(cursorName) {
      // Define cursor mappings with fallbacks
      const cursorMap = {
        eraser: ['url("images/tools/eraser.png") 8 8', 'url("images/tools/eraser.cur")', 'crosshair'],
        pen: ['url("images/tools/pen.cur")', 'crosshair'],
        move: ['url("images/tools/move.cur")', 'move'],
        arrow: ['url("images/tools/arrow.cur")', 'pointer'],
        text: ['url("images/tools/text.cur")', 'text'],
        default: ['default']
      };

      // Get cursor options with fallbacks
      const cursorOptions = cursorMap[cursorName] || ['crosshair'];
      
      // Set cursor with all fallback options
      const cursorValue = cursorOptions.join(', ');
      this.container.style.cursor = cursorValue;
    }

    /**
     * Removes the style attribute from the loaded SVG element to prevent cursor conflicts.
     * This ensures tool cursors work correctly without interfering with SVG content styling.
     */
    cleanSvgCursorStyles() {
      const svgElement = this.container.querySelector("svg");
      if (!svgElement) return;

      // Remove the style attribute from the SVG element
      if (svgElement.hasAttribute('style')) {
        svgElement.removeAttribute('style');
      }
    }

    /**
     * @returns {string} The name of the currently active tool.
     */
    getTool() {
      return this.selectedTool;
    }

    // GRID AND MAP MANIPULATION


    /**
     * Clears the map by reloading the default canvas SVG (stored at init time).
     * Treated as trusted content — no sanitization is applied.
     *
     * @returns {void}
     */
    clearMap() {
      // Default map is trusted - no sanitization needed
      this.loadMap(this.defaultMap, true);
    }

    /**
     * Toggles the visibility of the grid overlay on the map canvas.
     *
     * @returns {void}
     */
    gridToggle()
    {
      if (!this.map) {
        console.warn('gridToggle: No map available');
        return;
      }
      this.map.gridToggle();
    }

    /**
     * Returns the title of the current map canvas, or "Untitled Map" if no map is loaded.
     *
     * @returns {string} The map title.
     */
    getCanvasName() {
          if (!this.map) {
            console.warn('getCanvasName: No map available');
            return 'Untitled Map';
          }
          return this.map.getTitle();
    }

    /**
     * Resizes the map canvas to the given dimensions. Removes the grid before resizing.
     *
     * Shrinking the canvas moves images back inside its bounds, so the resize is
     * recorded on the undo stack.
     *
     * @param {number} width - New canvas width in SVG units.
     * @param {number} height - New canvas height in SVG units.
     * @returns {void}
     * @throws {Error} If width or height is not a number.
     */
    canvasChangeSize(width, height) {

      if (typeof width !== "number" || typeof height !== "number")
        throw new Error("Invalid height and width supplied for GLOBAL_METROMAP_DESIGNER_WORKING_DATA.canvas");

      if (!this.map) {
        console.warn('canvasChangeSize: No map available');
        return;
      }

      if (this.stateManager) this.stateManager.saveState(this.map);

      this.map.gridRemove();

      // Set new width and height
      this.map.setDimensions(width, height);

      // A selected image may have been clamped; keep its handles on the image
      this.updateResizeHandles();
    }

    /**
     * Adds an image to the metro map.
     * 
     * This method validates the provided image data and creates a new image element
     * in the imageLayer. If the provided data is invalid, it logs an error.
     * 
     * @param {string} data - The image data (URL or base64 string) to add as an image.
     */
    metroMapAddImage(data) {
      if (!data || typeof data !== "string") {
          console.error("Invalid data provided for image.");
          return;
      }

      // Create a new Image object to validate the image data
      const img = new Image();

      // Handle successful image load
      img.onload = () => {
          try {
              // Save the current map state before changes
              this.stateManager.saveState(this.map);

              // Find the imageLayer
              const imagesLayer = this.container.querySelector("#imageLayer");
              if (!imagesLayer) {
                  console.error("ImageLayer not found in the SVG.");
                  return;
              }

              // Create new image element: a unique id per image (it used to be
              // "imgLogo" for every one), placed where the canvas can show it
              const height = 80;
              const width = img.naturalHeight > 0 ? img.naturalWidth * height / img.naturalHeight : height;
              const { x, y } = helpers.initialImagePosition(this.map.getWidth(), this.map.getHeight(), width, height);
              const newLogo = document.createElementNS("http://www.w3.org/2000/svg", "image");
              newLogo.setAttribute("id", `image_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
              newLogo.setAttribute("href", data);
              newLogo.setAttribute("transform", `translate(${x}, ${y})`);
              newLogo.setAttribute("height", `${height}px`);
              
              // Add the new logo to the imageLayer
              imagesLayer.appendChild(newLogo);

              // Select the newly added image with resize handles
              this.selectedTool = "moveTool";
              this.createResizeHandles(newLogo);

          } catch (error) {
              console.error("Error updating the metro map logo:", error);
          }
      };

      // Handle image loading error
      img.onerror = () => {
          console.error("Invalid image data. Unable to update the logo.");
      };

      // Start loading the image data
      img.src = data;
    }

    /**
     * Migrates old logo layer to new imageLayer structure.
     * 
     * This method checks for the old <g id="logo"> structure and converts it to the new
     * <g id="imageLayer"> structure to maintain backward compatibility with old metro maps.
     */
    migrateLogoLayerToImages() {

        if (!this.container) {
            return;
        }

        const svg = this.container.querySelector("svg");
        if (!svg) {
            return;
        }

        const overlay = svg.querySelector("#overlay");
        if (!overlay) {
            return;
        }

        // Check if old logo layer exists
        const oldLogoLayer = overlay.querySelector("#logo");
        if (!oldLogoLayer) {
            return; // No migration needed
        }

        // Rename the logo layer to imageLayer
        oldLogoLayer.setAttribute("id", "imageLayer");
        
        // Convert any image children from x/y to transform
        const imageChildren = oldLogoLayer.querySelectorAll('image');
        imageChildren.forEach(child => {
            const x = child.getAttribute('x');
            const y = child.getAttribute('y');
            
            if (x !== null && y !== null) {
                child.setAttribute('transform', `translate(${x}, ${y})`);
                child.removeAttribute('x');
                child.removeAttribute('y');
            }
        });

        console.log("Migrated old logo layer to new imageLayer structure");
    }

    /**
     * Migrates old metroline ID format to new format.
     *
     * Old format: metrolineid="rgb2401370" (without "metroline" prefix)
     * New format: metrolineid="metrolinergb2401370" (with "metroline" prefix)
     *
     * This method also removes invalid polylines that have no points attribute,
     * which can occur from interrupted drawing operations in older versions.
     */
    migrateOldMetrolineIds() {
        if (!this.container) {
            return;
        }

        const svg = this.container.querySelector("svg");
        if (!svg) {
            return;
        }

        let migrationCount = 0;
        let removedCount = 0;

        // Find all elements with metrolineid attribute
        const elementsWithMetrolineId = svg.querySelectorAll("[metrolineid]");

        elementsWithMetrolineId.forEach(element => {
            const currentId = element.getAttribute("metrolineid");

            // Check if it's old format (starts with "rgb" but not "metroline")
            // Handle comma-separated IDs for connection stations
            if (currentId && !currentId.startsWith("metroline")) {
                const oldIds = currentId.split(",").map(id => id.trim());
                const newIds = oldIds.map(id => {
                    // Only convert if it starts with "rgb" and doesn't already have prefix
                    if (id.startsWith("rgb") && !id.startsWith("metroline")) {
                        return "metroline" + id;
                    }
                    return id;
                });

                const newId = newIds.join(",");
                element.setAttribute("metrolineid", newId);

                // Also update class attribute if it matches old format
                const currentClass = element.getAttribute("class");
                if (currentClass) {
                    let newClass = currentClass;
                    oldIds.forEach((oldId, index) => {
                        if (oldId.startsWith("rgb") && !oldId.startsWith("metroline")) {
                            // Replace class like "metrolinergb2401370" stays the same
                            // But if class is just "rgb2401370", convert it
                            newClass = newClass.replace(
                                new RegExp(`\\b${oldId}\\b`, 'g'),
                                newIds[index]
                            );
                        }
                    });
                    if (newClass !== currentClass) {
                        element.setAttribute("class", newClass);
                    }
                }

                migrationCount++;
            }
        });

        // Remove polylines without points attribute (invalid/corrupted elements)
        const polylines = svg.querySelectorAll("polyline");
        polylines.forEach(polyline => {
            const points = polyline.getAttribute("points");
            if (!points || points.trim() === "") {
                console.warn("Removing invalid polyline without points:", polyline);
                polyline.remove();
                removedCount++;
            }
        });

        if (migrationCount > 0 || removedCount > 0) {
            console.log(`Migration complete: ${migrationCount} metroline IDs updated, ${removedCount} invalid polylines removed`);
        }
    }

    /**
     * Moves all elements on the map (stations and lines) along the grid by a specified direction and amount.
     * 
     * This function saves the current state of the map before making changes and moves all elements 
     * by an offset based on the grid size and the specified amount. The direction determines the axis and direction 
     * of the movement.
     * 
     * @param {string} direction - The direction to move elements on the grid. Must be one of: "up", "down", "left", "right".
     * @param {number} [amount=1] - The number of grid units to move. Defaults to 1 if not specified.
     * 
     * @throws {Error} If no direction is provided or if the direction is invalid.
     */
    moveEveryThingAlongGrid(direction, amount = 1) {
      if (!direction) {
          throw new Error('moveEveryThingAlongGrid called without a given direction');
      }

      if (!this.map) {
        console.warn('moveEveryThingAlongGrid: No map available');
        return;
      }

      // Save the current state of the map for undo/redo functionality
      if (this.stateManager) {
        this.stateManager.saveState(this.map);
      }

      // Get the size of one grid unit
      const gridSize = config.gridConfig.size;
      const moveAmount = gridSize * amount;

      // Compute offsets based on the direction
      const offsets = {
          up: [0, -moveAmount],
          down: [0, moveAmount],
          left: [-moveAmount, 0],
          right: [moveAmount, 0],
      };

      const offset = offsets[direction];
      if (!offset) {
          throw new Error(`moveEveryThingAlongGrid called with an invalid direction: ${direction}`);
      }

      // Move stations and lines by the calculated offset
      this.map.moveStationsAndLinesByOffset(...offset);
    }

  /**
   * Enables inline text editing for an SVG <text> or <tspan> element.
   * Uses the utility function from common.js for simplified and maintainable code.
   *
   * @param {SVGTextElement|SVGTSpanElement} textElement - The <text> or <tspan> element to edit.
   * @param {Function} onSave - Callback function to call after saving changes.
   */
  enableInlineTextEditing(textElement, onSave) {
    // All non-station editable text gets the format popover (font, size, bold, italic, color).
    // Station text is excluded — it goes through the station editor panel.
    enableTextEditing(textElement, {
      onSave,
      stateManager: this.stateManager,
      map: this.map,
      textFormatConfig: true
    });
  }

  /**
   * Creates a new custom text element at the given position.
   * Opens a textarea for immediate typing (Figma-style).
   * On save: converts to SVG text element. On cancel/empty: nothing is created.
   *
   * @param {number} x - X position in SVG coordinates.
   * @param {number} y - Y position in SVG coordinates.
   */
  createNewCustomText(x, y) {
    const svg = this.map?.svgMap;
    if (!svg) return;

    const defaults = { ...config.customTextDefaults };
    const svgNS = "http://www.w3.org/2000/svg";

    // Create textarea overlay at click position
    const width = 200;
    const height = Math.round(defaults.fontSize * 1.2 + 8);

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

    const foreignObject = document.createElementNS(svgNS, "foreignObject");
    foreignObject.setAttribute("x", x);
    foreignObject.setAttribute("y", y);
    foreignObject.setAttribute("width", width);
    foreignObject.setAttribute("height", height);

    const textarea = document.createElement("textarea");
    textarea.wrap = "off";
    textarea.style.cssText = `
      width: 100%; height: 100%; border: none; padding: 0; margin: 0;
      text-indent: 3px; background: transparent; outline: none;
      box-sizing: border-box; z-index: 1000; resize: none;
      overflow: hidden; white-space: pre; line-height: 1.2;
      font-size: ${defaults.fontSize}px; font-family: ${defaults.fontFamily};
      font-weight: ${defaults.fontWeight}; font-style: ${defaults.fontStyle};
      color: ${defaults.fill};
    `;

    let isRemoved = false;

    // Create text format popover for styling during creation
    const formatPopover = new TextFormatPopover({
      availableFonts: config.availableFonts,
      openColorPicker,
      convertToRgb,
      onChange: (formatting) => {
        textarea.style.fontFamily = formatting.fontFamily;
        textarea.style.fontSize = formatting.fontSize + 'px';
        textarea.style.fontWeight = formatting.fontWeight;
        textarea.style.fontStyle = formatting.fontStyle;
        textarea.style.color = formatting.fill;
        // Track current formatting for save
        defaults.fontFamily = formatting.fontFamily;
        defaults.fontSize = formatting.fontSize;
        defaults.fontWeight = formatting.fontWeight;
        defaults.fontStyle = formatting.fontStyle;
        defaults.fill = formatting.fill;
        setTimeout(resizeTextarea, 0);
      }
    });

    const cleanup = () => {
      formatPopover.destroy();
      if (foreignObject.parentNode) foreignObject.remove();
      if (outlineRect.parentNode) outlineRect.remove();
      document.removeEventListener('mousedown', onDocumentMouseDown, true);
    };

    const save = () => {
      if (isRemoved) return;
      isRemoved = true;

      const text = textarea.value.trim();
      if (!text) {
        cleanup();
        return;
      }

      // Save state for undo ONLY when actually creating an element
      if (this.stateManager) {
        this.stateManager.saveState(this.map);
      }

      const lines = text.split('\n');
      const formatting = {
        fontFamily: defaults.fontFamily,
        fontSize: defaults.fontSize,
        fontWeight: defaults.fontWeight,
        fontStyle: defaults.fontStyle,
        fill: defaults.fill,
      };

      const textEl = createCustomTextElement(x, y, lines, formatting);
      const overlayText = svg.querySelector('#overlayText');
      if (overlayText) {
        overlayText.appendChild(textEl);
      } else {
        svg.appendChild(textEl);
      }

      cleanup();
    };

    const cancel = () => {
      if (isRemoved) return;
      isRemoved = true;
      cleanup();
    };

    // Auto-resize textarea as user types
    const resizeTextarea = () => {
      foreignObject.setAttribute('width', width);
      foreignObject.setAttribute('height', height);
      void textarea.offsetWidth;
      const newWidth = Math.max(textarea.scrollWidth + 10, width);
      const newHeight = Math.max(textarea.scrollHeight + 4, height);
      foreignObject.setAttribute('width', newWidth);
      foreignObject.setAttribute('height', newHeight);
      outlineRect.setAttribute('width', newWidth + 4);
      outlineRect.setAttribute('height', newHeight + 2);
    };

    // Close on click outside (but not on popover or color picker)
    const onDocumentMouseDown = (event) => {
      if (isRemoved) return;
      if (foreignObject.contains(event.target)) return;
      if (formatPopover.element?.contains(event.target)) return;
      const colorPicker = document.querySelector('.clr-picker');
      if (colorPicker?.contains(event.target)) return;
      save();
    };
    document.addEventListener('mousedown', onDocumentMouseDown, true);

    textarea.addEventListener("mousedown", (e) => e.stopPropagation());
    textarea.addEventListener("click", (e) => e.stopPropagation());
    textarea.addEventListener("blur", () => {
      setTimeout(() => {
        if (isRemoved) return;
        const popoverHasFocus = formatPopover.element?.contains(document.activeElement);
        const colorPickerOpen = document.querySelector('.clr-picker.open');
        if (popoverHasFocus || colorPickerOpen) return;
        save();
      }, 0);
    });
    textarea.addEventListener("input", resizeTextarea);
    textarea.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && event.shiftKey) {
        event.preventDefault();
        save();
      } else if (event.key === "Escape") {
        event.preventDefault();
        cancel();
      }
      event.stopPropagation();
      setTimeout(resizeTextarea, 0);
    });

    foreignObject.appendChild(textarea);
    svg.appendChild(foreignObject);
    textarea.focus();
    resizeTextarea();

    // Show popover with defaults — manually set formatting and position
    // (can't use show() because there's no SVG text element yet)
    formatPopover.currentFormatting = { ...defaults };
    formatPopover.originalFormatting = { ...defaults };
    formatPopover._syncUI();
    formatPopover.textElement = foreignObject; // for positioning only
    formatPopover.element.style.visibility = 'hidden';
    formatPopover.element.classList.add('open');
    formatPopover._position();
    formatPopover.element.style.visibility = '';
  }

    // POINTER EVENT HANDLERS

    /**
     * Attempts to capture the active pointer on the SVG element so drag
     * operations keep receiving events when the pointer leaves the element.
     * Safe no-op when capture is not possible (e.g. pointer already lifted).
     *
     * @param {number} pointerId - The pointer to capture.
     * @private
     */
    capturePointer(pointerId) {
      try {
        this.currentSvgElement?.setPointerCapture(pointerId);
      } catch {
        // Pointer no longer active — nothing to capture
      }
    }

    /**
     * Handles `pointerdown` on the SVG canvas. Records tap/drag detection state
     * and routes to the appropriate action based on the active tool: initiates
     * drag, erases elements, or begins image/text move/resize. Metroline drawing
     * and station placement are tap-driven and handled in {@link pointerUpCanvas}.
     *
     * @param {PointerEvent} e - The triggering event.
     */
    pointerDownCanvas = (e) => {
      // A second simultaneous pointer means a two-finger gesture (pan/zoom):
      // abort whatever interaction the first pointer started and stand down.
      if (this.activePointerId !== null && e.pointerId !== this.activePointerId) {
        this.abortPointerInteraction();
        return;
      }

      // Only react to the primary button — right/middle click pan is handled elsewhere
      if (e.pointerType === "mouse" && e.button !== 0) {
        return;
      }
      // Helper function to check if element is a polyline with a metrolineid attribute
      const isMetroline = (el) =>
        el instanceof SVGElement &&
        el.tagName.toLowerCase() === "polyline" &&
        el.hasAttribute("metrolineid");

      // Helper function to check if element is a station
      const isStationGroup = (el) =>
        el instanceof SVGElement && el.getAttribute("class") === "stationGroup";

      // Helper function to check if element is an image
      const isImage = (el) =>
        el instanceof SVGElement && el.tagName.toLowerCase() === "image";

      // Helper function to check if element is the logo
      const isLogo = (el) =>
        el instanceof SVGElement && el.id === "svgLogo";

      // Helper function to check if element is custom text
      const isCustomText = (el) =>
        el instanceof SVGElement &&
        (el.getAttribute("class")?.includes("customText") ||
         el.closest?.(".customText") !== null);

      // Update mouse position
      if (!this.map) {
        console.warn('pointerDownCanvas: No map available');
        return;
      }

      this.mousePosition = helpers.getMousePos(e, this.map);

      // Record tap/drag detection state for pointerUpCanvas
      this.activePointerId = e.pointerId;
      this.pointerDownClient = { x: e.clientX, y: e.clientY };
      this.pointerDownSvgPos = { ...this.mousePosition };
      this.pointerDownTarget = e.target;
      this.pointerDownTime = Date.now();
      this.pointerMoved = false;
      this._pointerMovedNothing = false;

      // Metroline drawing is tap- or drag-driven, resolved in
      // pointerMoveCanvas (drag-draw) and pointerUpCanvas (tap)
      if (this.selectedTool === "metrolineTool") {
          return;
      }

      // Check if clicked on a resize handle first
      const resizePosition = this.getResizeHandlePosition(e.target);
      if (resizePosition && this.selectedTool === "moveTool") {
        // Find the currently selected image for resize handle
        const currentImage = this.findCurrentSelectedImage();
        if (currentImage) {
          // Start resizing from handle
          this.scalingImage = currentImage;
          this.currentResizeHandle = resizePosition;
          this.initialMousePosition = { ...this.mousePosition };
          
          // Get current transform values
          const transform = currentImage.getAttribute('transform') || '';
          const translateMatch = transform.match(/translate\(([^,]+),\s*([^)]+)\)/);
          const scaleMatch = transform.match(/scale\(([^)]+)\)/);
          
          this.imageTransform = {
            translateX: translateMatch ? parseFloat(translateMatch[1]) : 0,
            translateY: translateMatch ? parseFloat(translateMatch[2]) : 0,
            scale: scaleMatch ? parseFloat(scaleMatch[1]) : 1
          };

          this.capturePointer(e.pointerId);
          return; // Exit early, we're handling resize
        }
      }

      // If no element is selected, exit early
      let selectedElement = helpers.determineEditableElement(e.target);
      if(!selectedElement) {
        // Remove resize handles when clicking on empty space
        this.removeResizeHandles();
        return;
      }

      // What to do?
      switch (this.selectedTool) {
        case "eraserTool":
          if (isStationGroup(selectedElement)) {
              // Save state before changes
              if (this.stateManager) {
                this.stateManager.saveState(this.map);
              }
              // Remove station by groupElement
              this.map.removeStationByGroupElement(selectedElement);
              break;
          }
          if (isMetroline(selectedElement)) {
              if (!this.map.canRemoveLineSegment(selectedElement)) {
                this.onNotice?.("i18n_info_last_line_has_stations", "info");
                break;
              }
              // Save state before changes
              if (this.stateManager) {
                this.stateManager.saveState(this.map);
              }
              this.map.removeLineSegment(selectedElement);
              break;
          }
          if (isImage(selectedElement)) {
              // Save state before changes
              if (this.stateManager) {
                this.stateManager.saveState(this.map);
              }
              // Remove image element
              selectedElement.remove();
              break;
          }
          if (isLogo(selectedElement)) {
              // Save state before changes
              if (this.stateManager) {
                this.stateManager.saveState(this.map);
              }
              // Remove logo element
              selectedElement.remove();
              break;
          }
          if (isCustomText(selectedElement)) {
              if (this.stateManager) {
                this.stateManager.saveState(this.map);
              }
              // Find the parent <text class="customText"> element
              const customTextEl = selectedElement.closest('.customText') || selectedElement;
              customTextEl.remove();
              break;
          }
          break;

        case "moveTool":
        case "textEditTool":

          // Save current state before changes
          if (this.stateManager) {
            this._pointerRedoBackup = [...this.stateManager.redoStack];
            this._pointerSnapshotPushed = this.stateManager.saveState(this.map);
            this._pointerSnapshotTracked = this.selectedTool === "moveTool";
          }

          if (isStationGroup(selectedElement)) {
            // Find and select station
            const station = this.map.findAndSelectStation(selectedElement);
            if(station) {
               // Station found, continue
               this.map.prepareStationMove(this.mousePosition);
               this.draggingStation = true;
            }
            break;
          }

          if (this.selectedTool === "moveTool" && isImage(selectedElement)) {
            // Start moving the image
            this.movingImage = selectedElement;
            this.initialMousePosition = { ...this.mousePosition };
            
            // Get current transform values
            const transform = selectedElement.getAttribute('transform') || '';
            const translateMatch = transform.match(/translate\(([^,]+),\s*([^)]+)\)/);
            const scaleMatch = transform.match(/scale\(([^)]+)\)/);
            
            this.imageTransform = {
              translateX: translateMatch ? parseFloat(translateMatch[1]) : 0,
              translateY: translateMatch ? parseFloat(translateMatch[2]) : 0,
              scale: scaleMatch ? parseFloat(scaleMatch[1]) : 1
            };
            
            // Create resize handles for the selected image (removes old ones automatically)
            this.createResizeHandles(selectedElement);

            break;
          }

          if (this.selectedTool === "moveTool" && isCustomText(selectedElement)) {
            const customTextEl = selectedElement.closest('.customText') || selectedElement;
            this.movingCustomText = customTextEl;
            this.initialMousePosition = { ...this.mousePosition };

            // Parse current translate
            const transform = customTextEl.getAttribute('transform') || '';
            const match = transform.match(/translate\(([^,]+),\s*([^)]+)\)/);
            this.customTextTransform = {
              translateX: match ? parseFloat(match[1]) : 0,
              translateY: match ? parseFloat(match[2]) : 0,
            };
            break;
          }

          if (isMetroline(selectedElement)) {
            // The text tool leaves lines alone
            if (this.selectedTool === "moveTool") {
              this.draggingMetroline = this.map.prepareMoveLineSegment(selectedElement, this.mousePosition);
            }
            break;
          }

          // If neither station nor polyline, move a canvas element
          this.map.prepareMoveCanvasElement(selectedElement, this.mousePosition);
          this.draggingElement = true;
          break;

        default:
          // No action needed for other tools
          break;
      }

      // Capture the pointer for any drag interaction the switch started, so
      // the drag survives the pointer leaving the SVG element (replaces the
      // old mouseleave abort behavior)
      if (this.draggingStation || this.draggingElement || this.draggingMetroline ||
          this.movingImage || this.movingCustomText) {
        this.capturePointer(e.pointerId);
      }
    };

    /**
     * Opens the matching legend editor when the given event target is part of
     * one of the two legend blocks on the canvas: the station-type legend
     * (`#legendaStations`) or the metroline legend (`#legenda`). Driven by the
     * tap detection in {@link pointerUpCanvas}, so a single click, touch tap or
     * pen tap opens the editor while dragging the block still moves it.
     *
     * @param {EventTarget} target - The event target of the tap.
     * @returns {boolean} True if a legend editor was opened.
     */
    handleLegendTap = (target) => {
      const selectedElement = helpers.determineEditableElement(target);

      if (selectedElement?.id === "legendaStations") {
        this.onEditStationLegend?.();
        return true;
      }
      if (selectedElement?.id === "legenda") {
        this.onEditMetrolineLegend?.();
        return true;
      }
      return false;
    };

    /**
     * Handles `click` on the SVG canvas. Only suppresses navigation on
     * embedded links — all tool routing is tap-driven in {@link pointerUpCanvas}.
     *
     * @param {MouseEvent} e - The triggering event.
     */
    suppressLinkClick = (e) => {
      if (e.target.tagName === "a" || e.target.closest("a")) {
        e.preventDefault();
      }
    };

    /**
     * On a view-only map, station links work. A station without a link has an empty `href`, which would open the
     * `<base href>` of the page.
     *
     * @param {MouseEvent} e - The click.
     */
    suppressEmptyLinkClick = (e) => {
      const link = e.target.closest("a");
      if (link && !link.getAttribute("xlink:href")?.trim()) e.preventDefault();
    };

    /**
     * Handles a "tap" on the canvas (press + release without significant
     * movement — a mouse click, a touch tap or a pen tap). Routes to metroline
     * drawing (tap-move-tap), text editing (textEditTool) or station placement
     * (station tools) based on the active tool.
     *
     * @param {PointerEvent} e - The pointerup event that completed the tap.
     */
    handleCanvasTap = (e) => {
      if (!this.map) return;
      switch (this.selectedTool) {
            case "metrolineTool":
              if (!this.drawingLine) {
                // First click: start drawing
                if (this.stateManager) {
                  // Backup redo stack before saveState clears it (restored on cancel)
                  this._redoStackBackup = [...this.stateManager.redoStack];
                  this._drawSnapshotPushed = this.stateManager.saveState(this.map);
                }
                this.map.startDrawMetroline(this.mousePosition, this.currentMetrolineColor);
                this.drawingLine = true;
              } else {
                // Second click: commit line (or cancel if zero-length)
                if (this.map.isZeroLengthSegment()) {
                  this.cancelDrawMetroline();
                } else {
                  this.map.endDrawMetroline(this.mousePosition);
                  this.drawingLine = false;
                  this._redoStackBackup = null;
                }
              }
              break;
            case "textEditTool":
              // Use the pointerdown target: with pointer capture active the
              // pointerup event may be retargeted to the SVG root element
              const tapTarget = this.pointerDownTarget ?? e.target;
              let selectedElement = helpers.determineEditableTextElement(tapTarget);

              if (selectedElement) {
                // Edit existing text element
                if (
                    (selectedElement.tagName.toLowerCase() === "text" || selectedElement.tagName.toLowerCase() === "tspan") &&
                    !helpers.elementIsPartOfGroup(selectedElement, "stationGroup")
                ) {
                    this.stateManager.saveState(this.map);
                    this.enableInlineTextEditing(selectedElement);
                }
              } else if (!helpers.elementIsPartOfGroup(tapTarget, "stationGroup")) {
                // Close station editor if open before creating new custom text
                this.map.unselectAllStations();
                const pos = this.mousePosition;
                this.createNewCustomText(pos.x, pos.y);
              }
              break;
            case "stationTool":
            case "transferStationTool":
            case "normalStationTool":
            case "startStationTool":
            case "endStationTool":
            case "connectionStationTool":
              this.addStationHandler(this.mousePosition);
              break;
            default:
              break;
      }
    }

    /**
     * Handles `pointermove` on the canvas. Throttled to ~60fps.
     * Tracks the tap-vs-drag threshold, starts press-drag metroline drawing
     * once the threshold is crossed, and updates the position of any element
     * currently being dragged, drawn, or resized.
     *
     * @param {PointerEvent} e - The triggering event.
     */
    pointerMoveCanvas = helpers.throttle((e) => {
      // Update mouse position
      if (!this.map) {
        return; // Silently return if no map available during movement
      }

      this.mousePosition = helpers.getMousePos(e, this.map);

      // Tap-vs-drag detection for the pointer that went down on the canvas
      if (this.activePointerId === e.pointerId && !this.pointerMoved && this.pointerDownClient) {
        const dx = e.clientX - this.pointerDownClient.x;
        const dy = e.clientY - this.pointerDownClient.y;
        if ((dx * dx + dy * dy) > MetroMapDesigner.TAP_MOVE_TOLERANCE ** 2) {
          this.pointerMoved = true;

          // Press-drag drawing: crossing the threshold with the metroline tool
          // starts the line at the pointerdown position (the touch equivalent
          // of the first click in tap-move-tap; works with a mouse as well)
          if (this.selectedTool === "metrolineTool" && !this.drawingLine && this.pointerDownSvgPos) {
            if (this.stateManager) {
              // Backup redo stack before saveState clears it (restored on cancel)
              this._redoStackBackup = [...this.stateManager.redoStack];
              this._drawSnapshotPushed = this.stateManager.saveState(this.map);
            }
            this.map.startDrawMetroline(this.pointerDownSvgPos, this.currentMetrolineColor);
            this.drawingLine = true;
            this.capturePointer(e.pointerId);
          }
        }
      }

      // What to do?
      if (this.draggingElement) this.map.moveCanvasElement(this.mousePosition);
      if (this.draggingStation) this.map.moveStation(this.mousePosition);
      if (this.draggingMetroline && this.pointerMoved) this.map.moveLineSegment(this.mousePosition);
      if (this.drawingLine) this.map.drawMetroline(this.mousePosition);
      if (this.scalingImage && this.currentResizeHandle) this.resizeImageWithHandle(this.mousePosition);
      if (this.movingImage) this.moveImage(this.mousePosition);
      if (this.movingCustomText) this.moveCustomText(this.mousePosition);
    }, 16); // Throttle to ~60fps for smooth performance

    /**
     * Scales an image based on mouse movement from the center point.
     * Calculates scale factor based on vertical mouse movement and updates the image transform.
     * 
     * @param {Object} mousePosition - Current mouse position {x, y}
     */
    scaleImage(mousePosition) {
      if (!this.scalingImage || !this.initialMousePosition || !this.imageTransform || !this.imageCenter) {
        return;
      }

      // Calculate distance moved (use Y movement for scaling, like in Illustrator)
      const deltaY = mousePosition.y - this.initialMousePosition.y;
      
      // Scale factor based on movement (make it sensitive but not too fast)
      const scaleFactor = 1 + (deltaY / 200); // 200px movement = 2x scale
      
      // Ensure minimum scale of 0.1 and maximum of 5
      const newScale = Math.max(0.1, Math.min(5, this.imageTransform.scale * scaleFactor));
      
      // Get image original dimensions
      const bbox = this.scalingImage.getBBox();
      const originalWidth = bbox.width;
      const originalHeight = bbox.height;
      
      // Calculate new position to keep image centered on the same point
      const scaleDiff = newScale - this.imageTransform.scale;
      const offsetX = -(originalWidth * scaleDiff) / 2;
      const offsetY = -(originalHeight * scaleDiff) / 2;
      
      const newTranslateX = this.imageTransform.translateX + offsetX;
      const newTranslateY = this.imageTransform.translateY + offsetY;
      
      // Update transform attribute
      let transform = `translate(${newTranslateX}, ${newTranslateY})`;
      if (newScale !== 1) {
        transform += ` scale(${newScale})`;
      }
      
      this.scalingImage.setAttribute('transform', transform);
    }

    /**
     * Creates resize handles for an image element
     * @param {SVGImageElement} imageElement - The image element to create handles for
     */
    createResizeHandles(imageElement) {
      this.removeResizeHandles();
      
      if (!this.map?.svgMap) return;
      
      this.currentSelectedImage = imageElement;
      const bbox = this.getImageBounds(imageElement);
      
      // Create container group for handles
      this.resizeHandles = document.createElementNS("http://www.w3.org/2000/svg", "g");
      this.resizeHandles.setAttribute("class", "resize-handles");

      // Bigger grab targets on touch devices — 8px is unhittable with a finger
      const isCoarsePointer = window.matchMedia?.("(pointer: coarse)").matches ?? false;
      const handleSize = isCoarsePointer ? 20 : 8;
      const offset = handleSize / 2;
      
      // Handle configurations: [position, cursor, x, y]
      const handleConfigs = [
        ["nw", "nw-resize", bbox.x - offset, bbox.y - offset],
        ["ne", "ne-resize", bbox.x + bbox.width - offset, bbox.y - offset],
        ["se", "se-resize", bbox.x + bbox.width - offset, bbox.y + bbox.height - offset],
        ["sw", "sw-resize", bbox.x - offset, bbox.y + bbox.height - offset]
      ];
      
      handleConfigs.forEach(([position, cursor, x, y]) => {
        const handle = document.createElementNS("http://www.w3.org/2000/svg", "rect");
        Object.assign(handle, {
          setAttribute: handle.setAttribute.bind(handle)
        });
        
        const attributes = {
          x, y, 
          width: handleSize,
          height: handleSize,
          fill: "#4a9eff",
          stroke: "#ffffff",
          "stroke-width": "1",
          cursor,
          "data-resize-position": position,
          class: "resize-handle"
        };
        
        Object.entries(attributes).forEach(([key, value]) => 
          handle.setAttribute(key, value)
        );
        
        this.resizeHandles.appendChild(handle);
      });
      
      this.map.svgMap.appendChild(this.resizeHandles);
    }
    
    /**
     * Removes existing resize handles
     */
    removeResizeHandles() {
      if (this.resizeHandles) {
        this.resizeHandles.remove();
        this.resizeHandles = null;
      }
      this.currentSelectedImage = null;
    }
    
    /**
     * Gets the actual bounds of an image including transforms
     * @param {SVGImageElement} imageElement - The image element
     * @returns {Object} Bounding box with x, y, width, height
     */
    getImageBounds(imageElement) {
      const transform = imageElement.getAttribute('transform') || '';
      const translateMatch = transform.match(/translate\(([^,]+),\s*([^)]+)\)/);
      const scaleMatch = transform.match(/scale\(([^)]+)\)/);
      
      const translateX = translateMatch ? parseFloat(translateMatch[1]) : 0;
      const translateY = translateMatch ? parseFloat(translateMatch[2]) : 0;
      const scale = scaleMatch ? parseFloat(scaleMatch[1]) : 1;
      
      const bbox = imageElement.getBBox();
      
      return {
        x: translateX,
        y: translateY,
        width: bbox.width * scale,
        height: bbox.height * scale
      };
    }
    
    /**
     * Checks if a click target is a resize handle
     * @param {SVGElement} target - The clicked element
     * @returns {string|null} The resize position or null
     */
    getResizeHandlePosition(target) {
      if (target && target.classList && target.classList.contains('resize-handle')) {
        return target.getAttribute('data-resize-position');
      }
      return null;
    }
    
    /**
     * Resizes an image based on handle position and mouse movement
     * @param {Object} mousePosition - Current mouse position
     */
    resizeImageWithHandle(mousePosition) {
      if (!this.scalingImage || !this.currentResizeHandle || !this.initialMousePosition || !this.imageTransform) {
        return;
      }
      
      const delta = {
        x: mousePosition.x - this.initialMousePosition.x,
        y: mousePosition.y - this.initialMousePosition.y
      };
      
      const bbox = this.scalingImage.getBBox();
      const currentSize = {
        width: bbox.width * this.imageTransform.scale,
        height: bbox.height * this.imageTransform.scale
      };

      // Guard against division by zero
      if (currentSize.width <= 0 || currentSize.height <= 0) {
        console.warn('resizeImageWithHandle: Invalid image dimensions, skipping resize');
        return;
      }

      // Handle configuration: [xMultiplier, yMultiplier, anchorX, anchorY]
      const handleConfig = {
        se: [1, 1, 0, 0],         // grow right+down, anchor top-left
        sw: [-1, 1, 1, 0],        // grow left+down, anchor top-right
        ne: [1, -1, 0, 1],        // grow right+up, anchor bottom-left
        nw: [-1, -1, 1, 1]        // grow left+up, anchor bottom-right
      };

      const [xMult, yMult, anchorXRatio, anchorYRatio] = handleConfig[this.currentResizeHandle] || [1, 1, 0, 0];

      // Calculate scale factors for both dimensions
      const scaleX = (currentSize.width + delta.x * xMult) / currentSize.width;
      const scaleY = (currentSize.height + delta.y * yMult) / currentSize.height;
      
      // Use minimum scale to maintain aspect ratio
      const scaleFactor = Math.min(scaleX, scaleY);
      const newScale = Math.max(0.1, Math.min(5, this.imageTransform.scale * scaleFactor));
      
      // Calculate anchor point and new position
      const newSize = {
        width: bbox.width * newScale,
        height: bbox.height * newScale
      };
      
      const anchor = {
        x: this.imageTransform.translateX + currentSize.width * anchorXRatio,
        y: this.imageTransform.translateY + currentSize.height * anchorYRatio
      };
      
      const newTranslate = {
        x: anchor.x - newSize.width * anchorXRatio,
        y: anchor.y - newSize.height * anchorYRatio
      };
      
      // Apply transform
      const transform = `translate(${newTranslate.x}, ${newTranslate.y})${newScale !== 1 ? ` scale(${newScale})` : ''}`;
      this.scalingImage.setAttribute('transform', transform);
      
      this.updateResizeHandles();
    }
    
    /**
     * Updates resize handle positions for the current image
     */
    updateResizeHandles() {
      const targetImage = this.scalingImage || this.movingImage || this.currentSelectedImage;
      if (!this.resizeHandles || !targetImage) return;
      
      const bbox = this.getImageBounds(targetImage);
      const offset = 4; // handleSize / 2
      
      // Position mappings for handles in order: nw, ne, se, sw
      const positions = [
        [bbox.x - offset, bbox.y - offset],
        [bbox.x + bbox.width - offset, bbox.y - offset],
        [bbox.x + bbox.width - offset, bbox.y + bbox.height - offset],
        [bbox.x - offset, bbox.y + bbox.height - offset]
      ];
      
      this.resizeHandles.querySelectorAll('.resize-handle').forEach((handle, i) => {
        if (positions[i]) {
          handle.setAttribute('x', positions[i][0]);
          handle.setAttribute('y', positions[i][1]);
        }
      });
    }
    
    /**
     * Finds the currently selected image (the one with resize handles)
     * @returns {SVGImageElement|null} The currently selected image or null
     */
    findCurrentSelectedImage() {
      // Find image that currently has resize handles
      // We can track this by storing it when we create handles
      return this.currentSelectedImage || null;
    }

    /**
     * Moves an image based on mouse movement
     * @param {Object} mousePosition - Current mouse position
     */
    moveImage(mousePosition) {
      if (!this.movingImage || !this.initialMousePosition || !this.imageTransform) {
        return;
      }
      
      const deltaX = mousePosition.x - this.initialMousePosition.x;
      const deltaY = mousePosition.y - this.initialMousePosition.y;
      
      const newTranslateX = this.imageTransform.translateX + deltaX;
      const newTranslateY = this.imageTransform.translateY + deltaY;
      
      let transform = `translate(${newTranslateX}, ${newTranslateY})`;
      if (this.imageTransform.scale !== 1) {
        transform += ` scale(${this.imageTransform.scale})`;
      }
      
      this.movingImage.setAttribute('transform', transform);
      
      // Update resize handles position
      this.updateResizeHandles();
    }

    /**
     * Moves a custom text element by updating its translate transform.
     * @param {Object} mousePosition - Current mouse position {x, y}.
     */
    moveCustomText(mousePosition) {
      if (!this.movingCustomText || !this.initialMousePosition || !this.customTextTransform) return;

      const deltaX = mousePosition.x - this.initialMousePosition.x;
      const deltaY = mousePosition.y - this.initialMousePosition.y;
      const newX = this.customTextTransform.translateX + deltaX;
      const newY = this.customTextTransform.translateY + deltaY;

      this.movingCustomText.setAttribute('transform', `translate(${newX}, ${newY})`);
    }

    /**
     * Finalizes any in-progress drag, move, or resize operation at the current
     * mouse position and resets the associated tracking state. Shared by
     * {@link pointerUpCanvas}, {@link pointerCancelCanvas} and
     * {@link abortPointerInteraction}.
     *
     * @private
     */
    finalizeDragOperations() {
      if (this.draggingElement && this.map) {
        this.map.endMoveCanvasElement();
        this.draggingElement = false;
      }
      if (this.draggingMetroline && this.map) {
        // Movements are throttled: the last one before the release may have been skipped
        if (this.pointerMoved) this.map.moveLineSegment(this.mousePosition);
        this._pointerMovedNothing = this.map.endMoveLineSegment();
        this.draggingMetroline = false;
      }
      if (this.draggingStation && this.map) {
        if (this.pointerMoved) this.map.moveStation(this.mousePosition);
        this.map.endMoveStation(this.mousePosition);
        this.draggingStation = false;
      }
      if (this.scalingImage) {
        // End image scaling
        this.scalingImage = null;
        this.currentResizeHandle = null;
        this.initialMousePosition = null;
        this.imageTransform = null;
        this.imageCenter = null;
      }
      if (this.movingImage) {
        // End image moving
        this.movingImage = null;
        this.initialMousePosition = null;
        this.imageTransform = null;
      }
      if (this.movingCustomText) {
        this.movingCustomText = null;
        this.initialMousePosition = null;
        this.customTextTransform = null;
      }
    }

    /**
     * Clears all pointer tracking state and releases pointer capture.
     *
     * @private
     */
    resetPointerState() {
      if (this.activePointerId !== null) {
        try {
          this.currentSvgElement?.releasePointerCapture(this.activePointerId);
        } catch {
          // Capture already released — fine
        }
      }
      this.activePointerId = null;
      this.pointerDownClient = null;
      this.pointerDownSvgPos = null;
      this.pointerDownTarget = null;
      this.pointerDownTime = 0;
      this.pointerMoved = false;
    }

    /**
     * Aborts the interaction of the currently active pointer, e.g. when a
     * second finger lands and a two-finger pan/zoom gesture takes over.
     * An in-progress metroline drawing is cancelled (with undo-state restore);
     * drags are finalized at their current position.
     *
     * @returns {void}
     */
    abortPointerInteraction() {
      this.cancelDrawMetroline(); // no-op when not drawing
      this.finalizeDragOperations();
      this.settlePointerSnapshot();
      this.resetPointerState();
    }

    /**
     * Ends a move-tool press: the undo snapshot it took on pointerdown is dropped
     * again when the press changed nothing (a click that only selects a station,
     * an image or opens a legend editor), together with the redo stack it
     * cleared. Without this every such click left an undo step that visibly did
     * nothing. The text tool is excluded: its editing starts after pointerup.
     *
     * @returns {void}
     */
    settlePointerSnapshot() {
      const stateManager = this.stateManager;
      if (this._pointerSnapshotTracked && stateManager && this.map) {
        // Pushed: drop the snapshot if the map still equals it. Not pushed (an
        // identical one was already on top): only the redo stack needs restoring.
        // A line dragged there and back counts as unchanged, even if its stations are written a little differently.
        if (this._pointerMovedNothing && this._pointerSnapshotPushed) stateManager.stateStack.pop();
        const unchanged = this._pointerMovedNothing || (this._pointerSnapshotPushed
          ? stateManager.discardIfUnchanged(this.map)
          : stateManager.stateStack[stateManager.stateStack.length - 1] === this.map.getCanvasContent());
        if (unchanged && this._pointerRedoBackup) {
          stateManager.redoStack = this._pointerRedoBackup;
        }
      }
      this._pointerMovedNothing = false;
      this._pointerSnapshotTracked = false;
      this._pointerSnapshotPushed = false;
      this._pointerRedoBackup = null;
    }

    /**
     * Handles `pointerup` on the canvas. Finalizes any in-progress drag, draw,
     * move, or resize operation, commits press-drag metroline drawing, and
     * dispatches tap / double-tap actions.
     *
     * @param {PointerEvent} e - The triggering event.
     */
    pointerUpCanvas = (e) => {
      // Ignore pointers other than the one that started on the canvas
      if (this.activePointerId !== null && e.pointerId !== this.activePointerId) {
        return;
      }

      // Update mouse position
      if (this.map) {
        this.mousePosition = helpers.getMousePos(e, this.map);
      }

      // Tap = same pointer released close to its start, quickly enough
      const wasTap = this.activePointerId === e.pointerId &&
        !this.pointerMoved &&
        (Date.now() - this.pointerDownTime) < MetroMapDesigner.TAP_MAX_DURATION;

      this.finalizeDragOperations();

      // Commit a press-drag drawn metroline (tap-move-tap commits via
      // handleCanvasTap below, so only when the pointer actually moved)
      if (this.drawingLine && this.pointerMoved && this.map) {
        if (this.map.isZeroLengthSegment()) {
          this.cancelDrawMetroline();
        } else {
          this.map.endDrawMetroline(this.mousePosition);
          this.drawingLine = false;
          this._redoStackBackup = null;
        }
      }

      if (wasTap) {
        // A tap on a legend block opens its editor instead of running the tool.
        // Exception: while a metroline is half-drawn the tap must finish that
        // line, otherwise a line ending on the legend could never be committed.
        if (this.drawingLine || !this.handleLegendTap(this.pointerDownTarget)) {
          this.handleCanvasTap(e);
        }
      }

      this.settlePointerSnapshot();
      this.resetPointerState();
    }

    /**
     * Handles `pointercancel` on the canvas (system gesture, incoming call,
     * palm rejection). Same cleanup as an abort: never commits a tap.
     *
     * @param {PointerEvent} e - The triggering event.
     */
    pointerCancelCanvas = (e) => {
      if (this.activePointerId !== null && e.pointerId !== this.activePointerId) {
        return;
      }
      this.abortPointerInteraction();
    }

    // STATION AND METROLINE MANAGEMENT

    /**
     * Adds a new station to the map at the given coordinates using the current default shape.
     * Saves state before the operation for undo support.
     *
     * @param {{x: number, y: number}} mouseposition - SVG coordinates for the new station.
     * @returns {void}
     * @throws {Error} If mouseposition is missing or has non-numeric x/y.
     */
    addStationHandler(mouseposition) {
        // Validate inputs
        if (!mouseposition || typeof mouseposition.x !== 'number' || typeof mouseposition.y !== 'number') {
          throw new Error("Invalid mousePosition: must contain valid x and y properties.");
        }

        if (!this.map) {
          console.warn('addStationHandler: No map available');
          return;
        }

        // Save state
        if (this.stateManager) {
          this.stateManager.saveState(this.map);
        }
        
        // Create station config
        const stationConfig = {
          shape : this.currentStationShape,
          x : mouseposition.x,
          y : mouseposition.y
        }

        // Pass to map try to add station
        this.map.addNewStation(stationConfig);

    }

    /**
     * Updates a property of the currently selected station. Saves state before changing.
     *
     * @param {"name"|"shape"|"rotation"|"date"|"type"|"width"|"description"|"link"} property - Property to update.
     * @param {*} data - New value for the property.
     * @returns {boolean} `true` if the property was recognized and updated, `false` otherwise.
     * @throws {Error} If no property is specified or no station is selected.
     */
    changeSelectedStationProperty(property, data) {
      if(!property) {
        throw new Error('changeStationProperty called without a property specification');
      }

      if (!this.map) {
        console.warn('changeSelectedStationProperty: No map available');
        return false;
      }

      const station = this.map.getSelectedStation();
      if(!station) {
        throw new Error('changeStationProperty called without a station selected');
      }

      if (this.stateManager) {
        this.stateManager.saveState(this.map);
      }

      // What are we changing?
      switch(property) {
          case "name":
            station.setName(data);
            break;
          case "shape":
            station.setShape(data);
            this.map.updateStationMetrolineIds(station);
            break;
          case "rotation":
            station.setOrientation(data);
            if(station.getShape() === "connection") this.map.updateStationMetrolineIds(station);
            break;
          case "date":
            station.setDate(data);
            break;
          case "type":
            station.setType(data);
            break;
          case "width":
            station.setWidth(data);
            this.map.updateStationMetrolineIds(station);
            break;
          case "description":
            station.setDescription(data);
            break;
          case "link":
            station.setLink(data);
            break;
          default:
            // Nothing changed
            return false;
      }

      // Done
      return true;
    }

    // IMPORT EXPORT FUNCTIONS

    /**
     * Loads SVG content into the map container, replacing any existing map.
     *
     * When `trusted` is false (default), the SVG is sanitized via DOMPurify before
     * insertion and legacy metroline IDs are migrated. Trusted content (undo/redo,
     * clearMap, URL-loaded canvases) skips sanitization for performance.
     *
     * On successful load, event listeners are (re)attached, the cursor is restored,
     * and the `mapLoaded` hook is fired.
     *
     * @param {string} [svgcontent=null] - Raw SVG markup. Falls back to `this.defaultMap` when null.
     * @param {boolean} [trusted=false] - If true, skip DOMPurify sanitization and ID migration.
     * @returns {void}
     * @throws {Error} If the content is not well-formed SVG (shows alert to user).
     *
     * @example
     * // Load user-uploaded SVG (sanitized)
     * designer.loadMap(userSvgString);
     *
     * // Load from undo stack (trusted, no sanitization)
     * designer.loadMap(previousState, true);
     */
    loadMap(svgcontent = null, trusted = false) {
        if(!svgcontent) svgcontent = this.defaultMap;

        // Validate SVG content using DOM parsing (more robust than string check)
        try {
            const parser = new DOMParser();
            const doc = parser.parseFromString(svgcontent, 'image/svg+xml');

            // Check for parsing errors
            const parserError = doc.querySelector('parsererror');
            if (parserError) {
                throw new Error('XML parsing failed');
            }

            // Verify root element is SVG
            const svgElement = doc.documentElement;
            if (!svgElement || svgElement.nodeName.toLowerCase() !== 'svg') {
                throw new Error('Root element is not SVG');
            }
        } catch (error) {
            console.error('SVG validation failed:', error);
            alert('Invalid content. Only valid SVG images are accepted.');
            return;
        }

        // Clean up existing event listeners before replacing content
        this.removeMapEventListeners();

        // Sanitize untrusted content to prevent XSS attacks
        let finalSvgContent = svgcontent;
        if (!trusted) {
            try {
                finalSvgContent = helpers.sanitizeMapContent(svgcontent);
            } catch (error) {
                console.error('Failed to sanitize SVG content:', error);
                alert('Invalid or unsafe SVG content. Cannot load map.');
                return;
            }
        }
        
        // An import replaces the whole map: make it undoable like any other edit.
        // Only now, after validation and sanitizing passed, so a rejected file
        // leaves no step behind. Undo/redo snapshots (trusted) never get here.
        if (!trusted && this.map && this.stateManager) {
            this.stateManager.saveState(this.map);
        }

        // The old canvas goes away, so its image selection does too: without this,
        // currentSelectedImage keeps pointing at a detached element after an undo
        this.removeResizeHandles();

        // Load svgcontent in SVG container
        this.container.innerHTML = finalSvgContent;

        // Snapshots and SVG files from before 1.2.26 can still carry dead handles
        this.container.querySelectorAll(".resize-handles").forEach(handles => handles.remove());

        // Migrate old logo layer to new imageLayer if present
        this.migrateLogoLayerToImages();

        // Migrate old metroline IDs (rgb*) to new format (metrolinergb*)
        // Only for untrusted content (uploaded files, shared maps) - not for undo/redo
        if (!trusted) {
            this.migrateOldMetrolineIds();
        }

        // Clean up any cursor styles from the loaded SVG that might interfere
        this.cleanSvgCursorStyles();
        
        this.map = new metromap(this, this.container.querySelector("svg"));
        this.setMapEventListeners();

        // Restore cursor for current tool (loadMap replaces container content, losing cursor style)
        if (this.selectedTool) {
            const { cursor = "pen" } = config.applicationConfig.toolSettings[this.selectedTool] || {};
            this.setCursor(cursor);
        }

        // If there is no defaultmap set this as default map
        if(!this.defaultMap) this.defaultMap = svgcontent;

        this.runHooks('mapLoaded', this.map);
        if (!trusted) this.runHooks('mapImported', this.map);
    }

    /**
     * Replaces the map with one imported from a JSON string (export format).
     * The JSON is validated before the canvas is touched; the import itself is one
     * undo step, and a failing import restores the previous map.
     * Fires `mapLoaded` and `mapImported` on success.
     *
     * @param {string} jsonString - Serialized JSON produced by the import/export module.
     * @returns {void}
     * @throws {Error} If the JSON is malformed or import fails.
     */
    loadJSON(jsonString) {
      // Parse and validate BEFORE touching the canvas. The map used to be
      // cleared first, so a file that was not a valid map wiped the user's work.
      let jsonData;
      try {
          jsonData = JSON.parse(jsonString);
          this.importExport.validateJSON(jsonData);
      } catch (error) {
          console.error("Error loading map from JSON:", error);
          throw new Error(`Failed to load map from JSON: ${error.message}`);
      }

      // Undoable like any other edit; also the way back if the import breaks halfway
      const previous = this.map ? this.map.getCanvasContent() : null;
      if (this.map && this.stateManager) this.stateManager.saveState(this.map);

      try {
          this.clearMap();
          this.map.fromJSON(jsonData);
      } catch (error) {
          console.error("Error loading map from JSON:", error);
          if (previous) {
              this.loadMap(previous, true);
              this.stateManager?.discardIfUnchanged(this.map);
          }
          throw new Error(`Failed to load map from JSON: ${error.message}`);
      }

      this.runHooks('mapLoaded', this.map);
      this.runHooks('mapImported', this.map);
    }

    /**
     * Fetches an SVG map from a URL and loads it into the container.
     *
     * Prevents concurrent loads. When `isDefault` is true and the request fails,
     * automatically falls back to `sources/defaultCanvas.svg`. Fires
     * `loadingStateChanged` hooks with progress/error info for UI spinners.
     *
     * @param {string} url - The URL to fetch the SVG content from.
     * @param {boolean} [isDefault=false] - When true, enables fallback to built-in default canvas on failure.
     * @returns {Promise<void>} Resolves when the map is loaded.
     * @throws {MapLoadError} With a user-friendly `message` and the original error as `cause`.
     *
     * @example
     * await designer.loadMapFromUrl('org-assets/my-school/defaultCanvas.svg', true);
     */
    async loadMapFromUrl(url, isDefault = false) {
      // Prevent concurrent map loading operations
      const operationId = `loadMapFromUrl_${url}_${Date.now()}`;
      
      if (this.isLoadingMap) {
        console.warn(`Map loading in progress, skipping concurrent request for: ${url}`);
        throw new Error('Map loading already in progress. Please wait for current operation to complete.');
      }
      
      this.isLoadingMap = true;
      this.loadingOperations.add(operationId);
      
      try {
        // Emit loading state to UI
        this.runHooks('loadingStateChanged', { loading: true, operation: 'loadMap', url });
        
        const svgContent = await this.importExport.getCanvasFromUrl(url);
        this.loadMap(svgContent, true); // URL content is already sanitized
        
        // Emit success state
        this.runHooks('loadingStateChanged', { loading: false, operation: 'loadMap', success: true, url });
      } catch (error) {
        // For default map loading, try fallback recovery
        if (isDefault && url !== 'sources/defaultCanvas.svg') {
          console.warn(`Failed to load default map from ${url}, trying fallback:`, error.message);
          try {
            await this.loadMapFromUrl('sources/defaultCanvas.svg', true);
            return; // Success with fallback
          } catch (fallbackError) {
            console.error('Fallback default map also failed:', fallbackError.message);
          }
        }
        
        // Create user-friendly error message based on error type
        let userMessage;
        switch (error.name) {
          case 'NetworkError':
            if (error.status === 404) {
              userMessage = `Map file not found. Please check the file path: ${url}`;
            } else if (error.status === 403) {
              userMessage = `Access denied to map file. Check permissions for: ${url}`;
            } else if (error.status >= 500) {
              userMessage = `Server error loading map. Please try again later.`;
            } else {
              userMessage = `Network error: ${error.message}`;
            }
            break;
          case 'SanitizationError':
            userMessage = `Invalid map file format. The file contains unsafe or malformed content.`;
            break;
          default:
            userMessage = `Unable to load map: ${error.message}`;
        }
        
        // Emit error state
        this.runHooks('loadingStateChanged', { loading: false, operation: 'loadMap', success: false, error: userMessage, url });
        
        // Create new error with user-friendly message but preserve original error
        const userError = new Error(userMessage);
        userError.name = 'MapLoadError';
        userError.cause = error;
        userError.url = url;
        
        throw userError;
      } finally {
        // Always cleanup loading state
        this.isLoadingMap = false;
        this.loadingOperations.delete(operationId);
      }
    }

    /**
     * Exports the current map as a raw SVG markup string.
     *
     * @returns {string} Complete SVG document as a string.
     */
    getMapContentSVG() {
      return this.importExport.getSVG(this.map);
    }

    /**
     * Exports the current map as a PNG image blob.
     *
     * @returns {Promise<Blob>} Resolves to a PNG Blob of the rendered map.
     */
    getCanvasContentPng() {
      return this.importExport.getPng(this.map);
    }

}