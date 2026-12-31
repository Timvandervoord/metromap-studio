/**
 * @fileoverview Core metro map data model class. Manages the complete state of a metro map
 * including metrolines, stations, legend, grid, SVG layers, spatial indexing, selection state,
 * and serialization (toJSON/fromJSON). Acts as the single source of truth for all map data
 * and provides the public API consumed by the interface layer (application.js).
 *
 * @module metromapdesigner/classes/metromap
 */

import * as helpers from '../common.js?v=1.2.35';
import * as config from '../config.js?v=1.2.35';
import { getTextFormatting, applyTextFormatting, loadGoogleFont } from '../../interfacemodules/textformat.js?v=1.2.35';
import metromapLegenda from './legenda.js?v=1.2.35';
import metromapStationLegenda from './stationlegenda.js?v=1.2.35';
import metromapMetroline from './metroline.js?v=1.2.35';
import metromapStation from './station.js?v=1.2.35';
import { SpatialGrid } from '../common.js?v=1.2.35';

/**
 * @class metromap
 * @description Manages all interactions and manipulations related to the metro map, including stations, metrolines, grid, and layers.
 *              Provides utilities for adding, removing, selecting, and updating metro map elements, as well as exporting the map state.
 */
export default class metromap {
    /**
     * @property {Object} metromapdesigner
     * @description Reference to the application managing the metro map.
     */
    metromapdesigner;

    /**
     * @property {SVGElement} svgMap
     * @description Reference to the SVG element containing the metro map.
     */
    svgMap;

    /**
     * @property {SVGGElement} metroLineLayer
     * @description SVG `<g>` element representing the layer containing all metrolines.
     */
    metroLineLayer;

    /**
     * @property {SVGGElement} stationLayer
     * @description SVG `<g>` element representing the layer containing all stations.
     */
    stationLayer;

    /**
     * @property {SVGGElement} overlayLayer
     * @description SVG `<g>` element representing the overlay layer.
     */
    overlayLayer;

    /**
     * @property {SVGGElement} legendaLayer
     * @description SVG `<g>` element representing the legend layer.
     */
    legendaLayer;

    /**
     * @property {SVGGElement} legendaStationsLayer
     * @description SVG `<g>` element representing the legend layer for station types.
     */
    legendaStationsLayer;

    /**
     * @property {metromapStationLegenda} stationLegenda
     * @description Station-type legend component managing the `#legendaStations` group.
     */
    stationLegenda;

    /**
     * @property {SVGGElement|null} gridLayer
     * @description SVG `<g>` element representing the grid layer, or `null` if the grid is not drawn.
     */
    gridLayer;

    /**
     * @property {SVGTextElement} titleText
     * @description SVG `<text>` element displaying the title of the map.
     */
    titleText;

    /**
     * @property {SVGTextElement} subTitle
     * @description SVG `<text>` element displaying the subtitle off the map.
     */
    subTitle;

    /**
     * @property {Object[]} stations
     * @description Array of station objects on the map.
     */
    stations = [];

    /**
     * @property {Object[]} lines
     * @description Array of metroline objects on the map.
     */
    lines = [];

    /**
     * @property {Object} legenda
     * @description Reference to the `metromapLegenda` instance managing the legend.
     */
    legenda;

    /**
     * @property {SpatialGrid} spatialIndex
     * @description Spatial index for optimized metroline detection and intersection queries.
     */
    spatialIndex;

    /**
     * @property {Object|null} stationEdited
     * @description The station currently being edited, or `null` if no station is selected.
     */
    stationEdited = null;

    /**
     * @property {boolean} isDraggingStation
     * @description Indicates whether a station is currently being dragged.
     */
    isDraggingStation = false;

    /**
     * @property {boolean} stationMoved
     * @description Whether the current station drag changed its position; a plain click does not.
     */
    stationMoved = false;

    /**
     * The line segment being dragged, with the stations that move along; null when none is.
     * @property {Object|null} segmentDrag
     */
    segmentDrag = null;

    /**
     * @property {Object} draggingOffset
     * @description Object storing the offset between the mouse position and the station's position during dragging.
     * @property {number} draggingOffset.offSetX - Horizontal offset.
     * @property {number} draggingOffset.offSetY - Vertical offset.
     */
    draggingOffset = { offSetX : 0, offSetY : 0} // To store difference mouseposition to X and Y of station

    /**
     * @property {SVGElement[]} elementsDragged
     * @description Array of elements currently being dragged.
     */
    elementsDragged = [];

    /**
     * @property {Object[]} draggingOffsets
     * @description Array of objects storing offsets for each dragged element.
     */
    draggingOffsets = [];

    /**
     * @property {Object|null} metrolineEdited
     * @description The metroline currently being edited, or `null` if no metroline is selected.
     */
    metrolineEdited = null;

    /**
     * @property {Object|null} metrolineEditedSegment
     * @description The segment of the metroline currently being edited, or `null` if no segment is being edited.
     */
    metrolineEditedSegment = null;

    /**
     * @property {string[]} metrolineColors
     * @description Array of colors used for metrolines on the map.
     */
    metrolineColors = [];

    /**
     * @property {string} externalUniqueID
     * @description External unique identifier for the metro map.
     */
    externalUniqueID;

    /**
     * @property {Object} hooks
     * @description Collection of event hooks for different state changes on the map.
     * @property {Function[]} hooks.newStation - Hooks for when a new station is added.
     * @property {Function[]} hooks.movingStation - Hooks for when a station is being moved.
     * @property {Function[]} hooks.movedStation - Hooks for when a station has been moved.
     * @property {Function[]} hooks.removeStation - Hooks for when a station is removed.
     * @property {Function[]} hooks.newLine - Hooks for when a new line is added.
     * @property {Function[]} hooks.movingLine - Hooks for when a line is being moved.
     * @property {Function[]} hooks.movedLine - Hooks for when a line has been moved.
     * @property {Function[]} hooks.removeLine - Hooks for when a line is removed.
     * @property {Function[]} hooks.selectStation - Hooks for when a station is selected.
     * @property {Function[]} hooks.unSelectStation - Hooks for when a station is deselected.
     * @property {Function[]} hooks.selectLine - Hooks for when a line is selected.
     */
    hooks = {
        newStation: [],
        movingStation: [],
        movedStation: [],
        removeStation: [],
        newLine: [],
        movingLine: [],
        movedLine: [],
        removeLine: [],
        selectStation: [],
        unSelectStation: [],
        selectLine: []
    };

    // INITIALIZATION AND HOOKS

    /**
     * @constructor
     * @param {Object} app - Reference to the application managing the metro map.
     * @param {SVGElement} map - Reference to the SVG element containing the map.
     * @throws {Error} Throws an error if required SVG layers are missing.
     */
    constructor(app, map) {
        // Reference to the SVG element containing the map where working on
        this.svgMap = map; // SVG HTML ELEMENT REFERENCE
        this.externalUniqueID = helpers.readExternalId(map) ?? "";
        this.metromapdesigner = app;

        // For checking of layers
        const throwLayerError = (layerId) => {
            throw new Error(`Layer with ID "${layerId}" not found in the SVG map.`);
        };

         // Layers of the metromap file
        this.metroLineLayer = map.getElementById("metrolines") || throwLayerError("metrolines");
        this.stationLayer = map.getElementById("stations") || throwLayerError("stations");
        this.overlayLayer = map.getElementById("overlay") || throwLayerError("overlay");
        this.legendaLayer = map.getElementById("legenda") || throwLayerError("legenda");
        this.legendaStationsLayer = map.getElementById("legendaStations") || throwLayerError("legendaStations");
        this.gridLayer = map.getElementById("gridLayer");
        this.titleText = map.getElementById("titleText") || throwLayerError("titleText");
        this.subTitle = map.getElementById("academyName") || throwLayerError("academyName");

         // Draw the grid
         this.gridDraw();

         // Select all lines on map
         this.updateLines();

         // Recreate the color table
         this.metroMapRecreateColorTable();

         // Select all stations on map
         this.updateStations();

         // Remove any red strokes from previously selected stations
         this.unselectAllStations();

         // Create legenda object
         this.legenda = new metromapLegenda(this, this.legendaLayer);

         // Create station-type legenda object (adopts hand-drawn or generated markup)
         this.stationLegenda = new metromapStationLegenda(this, this.legendaStationsLayer);

         // Initialize spatial index for performance optimization
         const cellSize = config.gridConfig.size * 2; // Use 2x grid size for optimal performance
         this.spatialIndex = new SpatialGrid(cellSize, this.getWidth(), this.getHeight());
         this.buildSpatialIndex();

         // Remove legend items that have no corresponding lines on the map
         this.removeOrphanedLegendaItems();
    }

    /**
     * @method removeOrphanedLegendaItems
     * @description Removes legend items for metrolines that have no polylines.
     * @returns {number} The number of legend items removed.
     */
    removeOrphanedLegendaItems() {
        if (!this.legenda) return 0;

        let removedCount = 0;

        for (const line of this.lines) {
            // If the metroline has no polylines, remove its legend item
            if (line.polylines.length === 0) {
                const removed = this.legenda.remove(line.getId());
                if (removed) removedCount++;
            }
        }

        return removedCount;
    }

    /**
     * @method remapStationTypes
     * @description Applies a station-type rename mapping to all stations in a
     * single pass, so swapping two symbols (e.g. `{w: "e", e: "w"}`) works
     * without intermediate collisions. Stations whose type is not in the
     * mapping are left untouched.
     * @param {Object<string, string>} mapping - Old symbol → new symbol pairs.
     * @returns {number} The number of stations whose type was changed.
     */
    remapStationTypes(mapping) {
        if (!mapping || typeof mapping !== "object") return 0;

        let changedCount = 0;
        this.stations.forEach((station) => {
            const currentType = station.getType();
            if (Object.prototype.hasOwnProperty.call(mapping, currentType) && mapping[currentType] !== currentType) {
                station.setType(mapping[currentType]);
                changedCount++;
            }
        });
        return changedCount;
    }

    // HOOKS 

    /**
     * @method addHook
     * @description Registers a callback function for a specific event.
     * @param {string} event - The event name.
     * @param {Function} callback - The callback function to register.
     * @throws {Error} Throws an error if the event name is invalid.
     */
    addHook(event, callback) {
        if (this.hooks[event]) {
            this.hooks[event].push(callback);
        } else {
            throw new Error(`Invalid event name: ${event}`);
        }
    }
  
    /**
     * @method runHooks
     * @description Executes all registered hooks for a specific event.
     * @param {string} event - The event name.
     * @param {any} data - Data to pass to the hooks.
     */
    runHooks(event, data) {
          if (this.hooks[event]) {
              this.hooks[event].forEach((hook) => hook(data));
          }
    }


    // MAP CANVAS MANIPULATION

    /**
     * @method getCanvas
     * @description Retrieves the SVG element representing the map canvas.
     * @returns {SVGElement} The SVG element of the map.
     */
    getCanvas()
    {
        return this.svgMap;
    }

    /**
     * @method getCanvasSize
     * @description Retrieves the dimensions of the SVG map canvas.
     * @returns {Object} An object containing the height and width of the map.
     */
    getCanvasSize()
    {
        return { "height" : this.svgMap.clientHeight, "width" : this.svgMap.clientWidth }
    }

    /**
     * @method getTitle
     * @description Retrieves the map title by joining all tspan elements, with whitespace normalized.
     * @returns {string} The cleaned title string.
     */
    getTitle() {
        if (!this.titleText) return '';
        // Extract all tspans inside the titleText
        const tspans = Array.from(this.titleText.querySelectorAll('tspan'));
        if (tspans.length === 0) return this.titleText.textContent?.trim() || '';
        // Map tspans to their trimmed text content
        let name = tspans.map(tspan => tspan.textContent.trim()).join(' ');
        // Replace newlines and trim whitespace
        name = name.replace(/\s+/g, " ").trim();
        return name;
    }

    /**
     * @method getSubTitle
     * @description Retrieves the subtitle (academy name) from the map, with whitespace normalized.
     * @returns {string} The cleaned subtitle string.
     */
    getSubTitle() {
        if (!this.subTitle) return '';
        let name = this.subTitle.textContent || '';
        // Replace newlines and trim whitespace
        name = name.replace(/\s+/g, " ").trim();
        return name;
    }

    /**
     * @method setTitle
     * @description Sets the map title, splitting into up to two tspan lines (max 40 chars each).
     * Clears the title element if an empty string is provided.
     * @param {string} title - The new title for the map.
     * @throws {Error} If the title is not a string.
     */
    setTitle(title) {
        if (typeof title !== "string") {
            throw new Error("Invalid title: Title must be a string.");
        }

        // Empty title: remove all child tspan elements
        if (title.trim() === "") {
            while (this.titleText.firstChild) {
                this.titleText.removeChild(this.titleText.firstChild);
            }
            return;
        }

        const maxLineLength = 40;
        const words = title.trim().split(/\s+/); // Split the title into words
        const lines = [];
        let currentLine = "";

        // Split the title into lines, ensuring no line exceeds the max length
        words.forEach((word) => {
            const testLine = currentLine.length > 0 ? `${currentLine} ${word}` : word;
            if (testLine.length <= maxLineLength) {
                currentLine = testLine;
            } else {
                lines.push(currentLine); // Save the current line
                currentLine = word; // Start a new line
            }
        });

        if (currentLine) {
            lines.push(currentLine); // Add the last line
        }

        // Ensure a maximum of two lines
        if (lines.length > 2) {
            lines[1] += ` ...`; // Add ellipsis to the second line if the title is too long
            lines.splice(2); // Trim to two lines
        }

        // Update the titleText element with two <tspan> elements
        const titleTextElement = this.titleText;

        // Clear existing content
        titleTextElement.innerHTML = "";

        // Add each line as a <tspan>
        const currentFill = titleTextElement.getAttribute("fill");
        lines.forEach((line, index) => {
            const tspan = document.createElementNS("http://www.w3.org/2000/svg", "tspan");
            tspan.setAttribute("y", `${index * 60}`); // Set y-offset for each line
            tspan.setAttribute("x", "0"); // Align text to the left
            tspan.setAttribute("id", `titleText${index + 1}`);
            // Propagate fill to tspan for consistent rendering
            if (currentFill) {
                tspan.setAttribute("fill", currentFill);
            }
            tspan.textContent = line;
            titleTextElement.appendChild(tspan);
        });
    }

    /**
     * @method setSubTitle
     * @description Sets the map subtitle (academy name).
     * @param {string} subTitle - The new subtitle for the map.
     * @throws {Error} If the subtitle is not a string.
     */
    setSubTitle(subTitle) {
        if (typeof subTitle !== "string") {
            throw new Error("Invalid title: Academy must be a string.");
        }

        // Update the text content of the title element
        this.subTitle.textContent = subTitle.trim();
    }

    /**
     * @method getHeight
     * @description Retrieves the rendered height of the SVG map.
     * @returns {number} The height in pixels.
     */
    getHeight() {
        return this.svgMap.clientHeight;
    }

    /**
     * @method getWidth
     * @description Retrieves the rendered width of the SVG map.
     * @returns {number} The width in pixels.
     */
    getWidth() {
        return this.svgMap.clientWidth;
    }

    /**
     * @method prepareMoveCanvasElement
     * @description Sets up dragging state for one or more SVG elements by calculating initial offsets.
     * @param {SVGElement|SVGElement[]} elements - The element(s) to be dragged.
     * @param {Object} currentPosition - The current mouse or touch position.
     * @param {number} currentPosition.x - The x-coordinate.
     * @param {number} currentPosition.y - The y-coordinate.
     */
    prepareMoveCanvasElement(elements, currentPosition) {

        if (!Array.isArray(elements)) {
            elements = [elements];
        }

        this.elementsDragged = elements;

        // Calculate and store the dragging offsets for all elements
        this.draggingOffsets = elements.map(element => {
            let translate = helpers.getTranslate(element);
            element.classList.add("dragging");
            return {
                element,
                offset: {
                    x: currentPosition.x - translate[0],
                    y: currentPosition.y - translate[1]
                }
            };
        });
    }

    /**
     * @method moveCanvasElement
     * @description Updates the position of currently dragged element(s), snapping to grid.
     * Triggers `movingElement` hooks after each position update.
     * @param {Object} newPosition - The new mouse or touch position.
     * @param {number} newPosition.x - The x-coordinate.
     * @param {number} newPosition.y - The y-coordinate.
     * @throws {Error} If `newPosition` is not valid or missing.
     */
    moveCanvasElement(newPosition) {
        if (this.elementsDragged && this.draggingOffsets) {
            if (!newPosition || typeof newPosition.x !== 'number' || typeof newPosition.y !== 'number') {
                throw new Error("moveStation: Invalid new position information.");
            }

            this.draggingOffsets.forEach(({ element, offset }) => {
                // Calculate the new position for each element
                let newX = newPosition.x - offset.x;
                let newY = newPosition.y - offset.y;

                // Align position to the grid
                const alignedPosition = this.getGridAlignedPosition(newX, newY);

                // Update the element's translation
                helpers.updateTranslate(element, alignedPosition.x, alignedPosition.y);

                // Trigger hooks for the `movingElement` event
                this.runHooks('movingElement', element);
            });
        }
    }

    /**
     * @method endMoveCanvasElement
     * @description Finalizes the dragging operation, removes the `dragging` CSS class,
     * triggers `endMoveElement` hooks, and resets the drag state.
     */
    endMoveCanvasElement() {
        if (this.elementsDragged) {
            this.elementsDragged.forEach(element => {
                // Trigger hooks for the `endMoveElement` event
                this.runHooks('endMoveElement', element);

                // Reset the drag state for each element
                element.classList.remove("dragging");
            });
        }

        // Reset the drag state
        this.elementsDragged = null;
        this.draggingOffsets = null;
    }

    /**
     * @method moveStationsAndLinesByOffset
     * @description Moves all stations and metrolines on the map by the specified offset.
     * 
     * @param {number} offsetX - The horizontal offset by which to move stations and lines.
     * @param {number} offsetY - The vertical offset by which to move stations and lines.
     * 
     * @throws {Error} Throws an error if the provided offsets are not valid numbers.
     * 
     */
    moveStationsAndLinesByOffset(offsetX, offsetY)
    {
        if (typeof offsetX !== "number" || typeof offsetY !== "number") {
            throw new Error("Metroline metroLineContinueDragging: Invalid coordinates provided for dragging lines.");
        }

        // Move everything
        this.moveAllStationsByOffset(offsetX, offsetY);
        this.moveAllMetrolinesByOffset(offsetX, offsetY);
    }

    /**
     * @method metroMapRecreateColorTable
     * @description Parses the current metro map to update the list of metroline colors.
     */
    metroMapRecreateColorTable() {
        // Use DOM batching for better performance when updating legend
        helpers.batchDOMUpdate('colorTable', () => {
            this.metrolineColors = []; // Empty array

            // Use Set for better performance with unique colors
            const colorSet = new Set();
            this.lines.forEach((line) => {
                colorSet.add(line.getColor());
            });
            
            this.metrolineColors = Array.from(colorSet);
        }, 'medium');
    }

    /**
     * @method setDimensions
     * @description Resizes the SVG map and repositions legend elements, redraws the grid,
     * and rebuilds the spatial index to match the new dimensions.
     * @param {number} width - The new width in pixels.
     * @param {number} height - The new height in pixels.
     */
    setDimensions(width, height) {
        // Get the current dimensions of the SVG map
        let oldWidth = this.getWidth();
        let oldHeight = this.getHeight();

        // Update the SVG map's dimensions
        this.svgMap.setAttribute("height", height);
        this.svgMap.setAttribute("width", width);

        // Update positions of default elements based on new dimensions
        this.updateDefaultElementPositions(oldWidth, oldHeight);

        // Redraw the grid (remove old one first to prevent duplicates)
        this.gridRemove();
        this.gridDraw();

        // Rebuild spatial index with new dimensions
        if (this.spatialIndex) {
            this.spatialIndex.rebuild(this.lines, width, height);
        }

        // Keep images inside the new canvas: the SVG root has no viewBox, so
        // anything beyond width/height is clipped away and appears to be gone
        this.clampImagesToCanvas();
    }

    /**
     * @method clampImagesToCanvas
     * @description Moves every image in `#imageLayer` back inside the canvas bounds.
     * Only the translate part of the transform changes; an existing scale is preserved.
     * Images larger than the canvas are pinned to the top-left corner rather than resized.
     * @returns {void}
     */
    clampImagesToCanvas() {
        const imageLayer = this.svgMap.querySelector("#imageLayer");
        if (!imageLayer) return;

        const canvasWidth = this.getWidth();
        const canvasHeight = this.getHeight();

        imageLayer.querySelectorAll("image").forEach((image) => {
            const transform = image.getAttribute("transform") || "";
            const translateMatch = transform.match(/translate\(([^,]+),\s*([^)]+)\)/);
            const scaleMatch = transform.match(/scale\(([^)]+)\)/);
            if (!translateMatch) return;

            const scale = scaleMatch ? parseFloat(scaleMatch[1]) : 1;
            const x = parseFloat(translateMatch[1]);
            const y = parseFloat(translateMatch[2]);
            if (!Number.isFinite(x) || !Number.isFinite(y)) return;

            // Prefer the width/height attributes: during a JSON import the image
            // is not laid out yet, so getBBox() would report zero
            const size = this.getImageSize(image, scale);

            const clampedX = Math.min(Math.max(x, 0), Math.max(0, canvasWidth - size.width));
            const clampedY = Math.min(Math.max(y, 0), Math.max(0, canvasHeight - size.height));
            if (clampedX === x && clampedY === y) return;

            let newTransform = `translate(${clampedX}, ${clampedY})`;
            if (scaleMatch) newTransform += ` scale(${scale})`;
            image.setAttribute("transform", newTransform);
        });
    }

    /**
     * @method getImageSize
     * @description Determines the rendered size of an image element, falling back to
     * its bounding box when the width/height attributes are missing.
     * @param {SVGImageElement} image - The image element to measure.
     * @param {number} scale - The scale factor from the element's transform.
     * @returns {{width: number, height: number}} The scaled size in SVG units.
     * @private
     */
    getImageSize(image, scale) {
        let width = parseFloat(image.getAttribute("width"));
        let height = parseFloat(image.getAttribute("height"));

        if (!Number.isFinite(width) || !Number.isFinite(height)) {
            try {
                const bbox = image.getBBox();
                if (!Number.isFinite(width)) width = bbox.width;
                if (!Number.isFinite(height)) height = bbox.height;
            } catch {
                // Not rendered yet — treat the missing dimension as zero, which
                // clamps the image to the canvas without moving it further
            }
        }

        return {
            width: (Number.isFinite(width) ? width : 0) * scale,
            height: (Number.isFinite(height) ? height : 0) * scale,
        };
    }

    /**
     * @method updateDefaultElementPositions
     * @description Repositions legend and station-type legend elements to maintain their
     * relative positions after a canvas resize.
     * @param {number} oldWidth - The previous canvas width in pixels.
     * @param {number} oldHeight - The previous canvas height in pixels.
     */
    updateDefaultElementPositions(oldWidth, oldHeight) {
            // Get the new dimensions of the SVG map
            let newWidth = this.getWidth();
            let newHeight = this.getHeight();
    
            // Reposition the metroline legenda
            let legendaPoints = helpers.getTranslate(this.legendaLayer);
            let legendaOffsetY = oldHeight - Number(legendaPoints[1]);
            let newLegendaY = newHeight - legendaOffsetY;
            helpers.setTranslate(this.legendaLayer, legendaPoints[0], newLegendaY);
    
            // Reposition the station types legenda
            let legendaStationTypesPoints = helpers.getTranslate(this.legendaStationsLayer);
            let newLegendaStationsX = newWidth - (oldWidth - Number(legendaStationTypesPoints[0]));
            let newLegendaStationsY = newHeight - (oldHeight - Number(legendaStationTypesPoints[1]));
            helpers.setTranslate(this.legendaStationsLayer, newLegendaStationsX, newLegendaStationsY);
    }


    // GRID FUNCTIONS

    /**
     * @method getGridAlignedPosition
     * @description Aligns given coordinates to the nearest grid intersection.
     * @param {number} x - X-coordinate to align.
     * @param {number} y - Y-coordinate to align.
     * @returns {Object} An object with aligned x and y coordinates.
     */
    getGridAlignedPosition(x, y) {
        const alignedX = Math.round(x / config.gridConfig.size) * config.gridConfig.size;
        const alignedY = Math.round(y / config.gridConfig.size) * config.gridConfig.size;
        return { x: alignedX, y: alignedY };
    }

    /**
     * @method getHalfGridAlignedPosition
     * @description Aligns given coordinates to the nearest half-grid intersection.
     * @param {number} x - X-coordinate to align.
     * @param {number} y - Y-coordinate to align.
     * @returns {Object} An object with aligned x and y coordinates.
     */
    getHalfGridAlignedPosition(x, y) {
        const halfGridSize = config.gridConfig.size / 2;
        const alignedX = Math.round(x / halfGridSize) * halfGridSize;
        const alignedY = Math.round(y / halfGridSize) * halfGridSize;
        return { x: alignedX, y: alignedY };
    }

    /**
     * @method gridToggle
     * @description Toggles the visibility of the grid on the SVG map.
     * If the grid is currently displayed, it removes it. Otherwise, it draws the grid.
     */
    gridToggle() {
        this.gridDisplayed ? this.gridRemove() : this.gridDraw();
    }

    /**
     * @method gridRemove
     * @description Removes the grid layer from the SVG map. No-op if grid is already removed.
     */
    gridRemove() {
        if (this.gridLayer && this.gridDisplayed) {
            this.svgMap.removeChild(this.gridLayer);
            this.gridLayer = null;
            this.gridDisplayed = false;
        }
        // Silently return if grid is already removed - not an error condition
    }

    /**
     * @method gridDraw
     * @description Draws a grid on the SVG map based on configured grid size, color, and thickness.
     * Creates a `<g>` layer inserted at the bottom of the SVG child nodes.
     */
    gridDraw() {
        // Create a new layer for the grid
        this.gridLayer = helpers.createSvgElement("g", { id: "gridLayer" });
        const gridSize = config.gridConfig.size;

        // Use DocumentFragment for batch DOM operations
        const fragment = document.createDocumentFragment();

        // Helper function to create an SVG line
        const drawLine = (x1, y1, x2, y2) => {
            return helpers.createSvgElement("line", { 
                x1: x1, 
                y1: y1,
                x2: x2,
                y2: y2,
                stroke: config.gridConfig.lineColor,
                "stroke-width": config.gridConfig.thickness
            });
        };

        // Batch create vertical lines
        const verticalLines = [];
        for (let x = 0; x <= this.svgMap.clientWidth; x += gridSize) {
            verticalLines.push(drawLine(x, 0, x, this.getHeight()));
        }

        // Batch create horizontal lines
        const horizontalLines = [];
        for (let y = 0; y <= this.svgMap.clientHeight; y += gridSize) {
            horizontalLines.push(drawLine(0, y, this.getWidth(), y));
        }

        // Add all lines to fragment in one batch
        [...verticalLines, ...horizontalLines].forEach(line => {
            fragment.appendChild(line);
        });

        // Single DOM append operation
        this.gridLayer.appendChild(fragment);

        // Insert the grid layer at the bottom of the SVG map's child nodes
        this.svgMap.insertBefore(this.gridLayer, this.svgMap.firstChild || null);
        this.gridDisplayed = true;
    }

    // STATIONS
    
    /**
     * @method addNewStation
     * @description Adds a new station to the metro map at the specified coordinates.
     * 
     * @param {Object} configuration - The configuration object for the new station.
     * @param {number} configuration.x - The x-coordinate for the station.
     * @param {number} configuration.y - The y-coordinate for the station.
     * @param {string} [configuration.shape] - The shape of the station (e.g., "connection").
     * 
     * @returns {Object} The created station object.
     * 
     * @throws {Error} Throws an error if the configuration is invalid or a metroline cannot be found/created.
     */
    addNewStation(configuration)
    {
        // Check if X and Y position are present
        if (!configuration || typeof configuration.x !== 'number' || typeof configuration.y !== 'number') {
            throw new Error("Invalid station configuration, should at least contain X and Y position.");
        }

        // The aligment should be along grid when a station is drawn before the first metroline, otherwise we allow halfgrid positioning
        let alignedPosition;
        if (this.lines.length === 0) {
            alignedPosition = this.getGridAlignedPosition(configuration.x, configuration.y);
        } else {
            alignedPosition = this.getHalfGridAlignedPosition(configuration.x, configuration.y);
        }
        configuration.x = alignedPosition.x;
        configuration.y = alignedPosition.y;

         // Get or create a metroline for the station
        const line = this.getOrCreateMetroline(configuration.x, configuration.y);

        if (!line) {
            throw new Error("addNewStation: Could not find or create a metroline. Operation cannot continue.");
        }

        // Check if we have a line
        if(!line) throw new Error("addNewStation: Could not find metroline or create one, can not continue");

        // Set metroline id in configuration
        configuration.metrolineid = line.getId();

        // Get the stationLineLayer we need to add it to
        const stationLineLayer = this.getStationLineLayer(line);

        // Unselect any current stations
        this.unselectAllStations();

        // Create a new station
        const station = new metromapStation(this, stationLineLayer, null, configuration);

        // Add it to the map
        this.stations.push(station);

        // Use requestAnimationFrame for smoother UI updates
        requestAnimationFrame(() => {
            // Allow DOM to update, then process station
            requestAnimationFrame(() => {
                // update connection metroline ids
                if(station.getShape() === "connection") {
                     this.updateStationMetrolineIds(station);
                }
                // Run hooks for the 'newStation' event
                this.runHooks('newStation', station);
                this.selectStation(station);
            });
        });

        return station;
    }

    /**
     * @method selectStation
     * @description Selects a specific station and triggers related hooks.
     * @param {Object} station - The station to select.
     */
    selectStation(station) {

        // Select it
        this.stationEdited = station;
        station.select();

        // Run hooks for the 'save' event
        this.runHooks('selectStation', station);
    }

    /**
     * @method getSelectedStation
     * @description Retrieves the currently selected station, or returns `null` if no station is selected.
     * 
     * @returns {Object|null} The currently selected station object, or `null` if no station is selected.
     */
    getSelectedStation() {
        return this.stationEdited;
    }

    /**
     * @method unSelectStation
     * @description Deselects the currently selected station and triggers related hooks.
     */
    unSelectStation() {
        if (this.stationEdited) {
            this.stationEdited.unSelect();
            this.stationEdited = null;
        }
        this.isDraggingStation = false;

        // Run hooks for the 'save' event
        this.runHooks('unSelectStation');
    }

    /**
     * @method unselectAllStations
     * @description Deselects all stations on the map and triggers related hooks.
     */
    unselectAllStations() {
        this.stationEdited = null;
        this.isDraggingStation = false;
    
        // Unselect all stations
        this.stations.forEach(station => {
            station.unSelect();
        });

        // Run hooks for the 'save' event
        this.runHooks('unSelectStation');
    }

    /**
     * @method removeStationByGroupElement
     * @description Removes a station based on its SVG group element.
     * @param {SVGGElement} svgStationGroup - The group element representing the station.
     * @throws {Error} Throws an error if the station is not found.
     */
    removeStationByGroupElement(svgStationGroup) {
        // Find corresponding station
        const stationRemoving = this.findAndSelectStation(svgStationGroup);
        if(!stationRemoving) throw new Error('removeStationByGroupElement called but station not found? ' + svgStationGroup);

        // Remove it from the map
        this.removeStation(stationRemoving);
    }

    /**
     * @method updateStationMetrolineIds
     * @description Updates the `metrolineIds` property of the given station by detecting which metrolines pass through its position.
     * If no metroline is found, it assigns the first metroline in the `lines` array as a fallback.
     * 
     * @param {Object} station - The station whose `metrolineIds` need to be updated.
     * @param {boolean} [visualFeedback=false] - Whether to highlight detected metrolines during update.
     */
    updateStationMetrolineIds(station, visualFeedback = false) {
        if (!station) {
            throw new Error("updateStationMetrolineIds: Station object is required.");
        }

        // Process based on station type
        if (station.getShape() !== "connection") {
            this.updateNormalStationMetrolineIds(station, visualFeedback);
        } else {
            this.updateConnectionStationMetrolineIds(station, visualFeedback);
        }
    }

    /**
     * @method updateNormalStationMetrolineIds
     * @description Handles metroline detection for normal, start, or end stations.
     * 
     * @param {Object} station - The station to update.
     * @param {boolean} [visualFeedback=false] - Whether to highlight detected metrolines.
     */
    updateNormalStationMetrolineIds(station, visualFeedback = false) {
        const { x, y } = station.getPosition();
        // Where lines overlap the station stays on its own line
        const current = station.metrolines[0];
        const keepsLine = this.lines.includes(current) && current.isPointOnLine(x, y);
        const metroline = keepsLine ? current : this.findMetrolineAt(x, y) || this.getFallbackMetroline();

        if (station.getMetrolineId() !== metroline.getId()) {
            const stationLineLayer = this.getStationLineLayer(metroline);
            station.moveToMetroline(metroline, stationLineLayer);
        }
    }

    /**
     * @method updateConnectionStationMetrolineIds
     * @description Handles metroline detection for connection stations, considering bounding box and rotation.
     * 
     * @param {Object} station - The connection station to update.
     * @param {boolean} [visualFeedback=false] - Whether to highlight detected metrolines.
     */
    updateConnectionStationMetrolineIds(station, visualFeedback = false) {
        if (!station.refSvg.querySelector('.stationShapeConnection')) return;
        const lines = [...this.detectStationMetrolines(station, visualFeedback)];
        const carrier = station.metrolines[0];
        if (lines.length === 0) {
            lines.push(this.getFallbackMetroline());
        } else if (lines.includes(carrier)) {
            // The first line takes the station along when it moves: keep it while the station is on it
            lines.sort((a, b) => (b === carrier) - (a === carrier));
        }
        this.setConnectionMetrolines(station, lines);
    }

    /**
     * @method detectStationMetrolines
     * @description Finds the metrolines that run under a connection station.
     * @param {Object} station - The connection station.
     * @param {boolean} [visualFeedback=false] - Whether to highlight detected metrolines.
     * @returns {Set<metromapMetroline>} The lines under the station.
     */
    detectStationMetrolines(station, visualFeedback = false) {
        if (!station.refSvg.querySelector('.stationShapeConnection')) return new Set();
        const { box, rotation } = this.getDetectionBox(station);
        const detected = this.detectMetrolinesOnBBox(box, rotation, 20, visualFeedback);
        // A linked line within normal reach of the position stays, also when it just misses a narrow station
        const { x, y } = station.getPosition();
        station.metrolines
            .filter(line => this.lines.includes(line) && line.isPointOnLine(x, y))
            .forEach(line => detected.add(line));
        return detected;
    }

    /**
     * @method setConnectionMetrolines
     * @description Links a connection station to exactly these lines. The first one carries the station.
     * @param {Object} station - The connection station.
     * @param {Array<metromapMetroline>} lines - The lines, at least one.
     */
    setConnectionMetrolines(station, lines) {
        const current = station.metrolines;
        if (current.length === lines.length && lines.every((line, index) => line === current[index])) return;

        const [carrier, ...others] = lines;
        station.moveToMetroline(carrier, this.getStationLineLayer(carrier));
        others.forEach(line => station.addMetroline(line));
    }

    /**
     * @method updateLinksWithMetroline
     * @description Updates stations after one line changed. A connection station only gains or loses
     * its link with that line; detection is an estimate, so it never replaces the other links.
     * @param {metromapMetroline} line - The line that was drawn or partly erased.
     * @param {Array<Object>} [stations] - The stations to update, all by default.
     * @param {boolean} [unlink=false] - Whether a connection station loses the line when it is not on it.
     */
    updateLinksWithMetroline(line, stations = this.stations, unlink = false) {
        stations.forEach(station => {
            if (station.getShape() !== "connection") {
                this.updateNormalStationMetrolineIds(station);
                return;
            }
            const detected = this.detectStationMetrolines(station);
            const linked = station.metrolines;
            if (linked.length <= 1 && detected.size > 0 && !detected.has(linked[0])) {
                // Its only line was a fallback, or is gone from under it
                this.setConnectionMetrolines(station, [...detected]);
                return;
            }
            const lines = linked.filter(other => other !== line || !unlink || detected.has(line));
            if (detected.has(line) && !lines.includes(line)) lines.push(line);
            if (lines.length > 0) this.setConnectionMetrolines(station, lines);
        });
    }

    /**
     * @method getDetectionBox
     * @description The rectangle, in SVG units, in which a connection station looks for lines. Calculated from
     * the station's own data: its rotation is drawn a few frames later, so what is on screen can be out of date.
     * @param {Object} station - The connection station.
     * @returns {{box: {x: number, y: number, width: number, height: number}, rotation: number}} The unrotated
     *   box and the angle (degrees) to turn it around its own centre.
     */
    getDetectionBox(station) {
        const shape = station.refSvg.querySelector('.stationShapeConnection');
        const [x, y, length, height] = ['x', 'y', 'width', 'height'].map(name => Number(shape.getAttribute(name)));
        // Drawn upside down the station keeps its shape: setStationRotation() draws 180 as 0, 90 as 270, and so on
        const rotation = { 45: 45, 225: 45, 90: 270, 270: 270, 135: 315, 315: 315 }[station.getOrientation()] ?? 0;

        // Along the grid a line just past the end still counts. A slanted station is cut to what its round ends
        // cover: the corners of the full rectangle reach a neighbouring line that is not under it.
        let extra = -2 * height * (1 - Math.SQRT1_2);
        if (rotation === 0) extra = station.getWidth() * config.metrolineConfig.thickness / 2;
        if (rotation === 270) extra = config.metrolineConfig.thickness;

        // The shape turns around the station's position, not around its own centre
        const angle = rotation * Math.PI / 180;
        const centre = { x: x + length / 2, y: y + height / 2 };
        const position = station.getPosition();
        const centreX = position.x + centre.x * Math.cos(angle) - centre.y * Math.sin(angle);
        const centreY = position.y + centre.x * Math.sin(angle) + centre.y * Math.cos(angle);
        const width = length + extra;

        return { box: { x: centreX - width / 2, y: centreY - height / 2, width, height }, rotation };
    }

    /**
     * @method getFallbackMetroline
     * @description Returns the fallback metroline if none is detected.
     * 
     * @returns {Object} The fallback metroline.
     * @throws {Error} If no metrolines exist.
     */
    getFallbackMetroline() {
        const fallbackMetroline = this.lines[0];
        if (!fallbackMetroline) {
            throw new Error("No metrolines exist in the map.");
        }
        return fallbackMetroline;
    }
    
    /**
     * @method updateAllStationMetrolineIds
     * @description Links all stations to the lines they are on, after an import and before an export.
     * Connection stations with several lines are left alone: detection is an estimate and must not
     * replace stored links. One with a single line may come from a version that lost the others, so
     * those are detected again, without giving up the stored line if the station is on it.
     * @param {boolean} [immediate=false] - Run now instead of on the next animation frame
     *   (needed when the caller reads the result right away, e.g. an export).
     */
    updateAllStationMetrolineIds(immediate = false) {
        if (!this.stations || this.stations.length === 0) {
            return;
        }

        const update = () => this.stations.forEach(station => {
            if (station.getShape() !== "connection" || station.metrolines.length <= 1) {
                this.updateStationMetrolineIds(station);
            }
        });

        if (immediate) {
            // The batched path only logs a failure; an export must not break on it either
            try {
                update();
            } catch (error) {
                console.error("Updating station metrolines failed", error);
            }
            return;
        }

        helpers.batchDOMUpdate('allStationUpdates', update, 'low');
    }

    /**
     * @method updateStations
     * @description Parses all stations in the station layer and updates the internal station array.
     */
    updateStations() {
        // Clear the existing stations array
        this.stations = [];

        // Get all station line groups within the station layer
        const stationLineLayers = this.stationLayer.querySelectorAll("g");

        // Check if any station line layers exist
        if (!stationLineLayers || stationLineLayers.length === 0) {
            return; // Exit early if no layers are found
        }

        // Iterate through each station line group
        stationLineLayers.forEach(stationLineGroup => {
            // Get all station groups within the current station line group
            const mapStations = stationLineGroup.querySelectorAll(".stationGroup");

            // Add each station to the stations array
            mapStations.forEach(station => {
                this.stations.push(new metromapStation(this, stationLineGroup, station));
            });
        });
    }

    /**
     * @method removeStation
     * @description Removes a given station from the canvas and updates the internal station list.
     * 
     * @param {Object} stationRemoved - The station object to be removed.
     * 
     * @throws {Error} Throws an error if no valid station object is provided.
     */
    removeStation(stationRemoved) {
        if(!stationRemoved) throw new Error('removeStation called without valid station');

        // Run hooks for the 'save' event
        this.runHooks('removeStation', stationRemoved);

        // Remove it from canvas
        stationRemoved.unSelect();
        stationRemoved.remove();

        // Remove it from the stations array
        this.stations = this.stations.filter(station => station !== stationRemoved);
    }

    /**
     * @method getStationLineLayer
     * @description Retrieves the station line layer corresponding to a specific metroline. If the layer does not exist, it creates a new one.
     * 
     * @param {Object} metroline - The metroline object for which to retrieve or create the station line layer.
     * @returns {SVGGElement} The station line layer (`<g>` element) associated with the metroline.
     * 
     * @throws {Error} Throws an error if the provided metroline object is invalid.
     */
    getStationLineLayer(metroline) {
        if (!metroline) {
            throw new Error("getLineStationLayer: Invalid metroline object supplied");
        }

        // Get the id
        const metrolineid = metroline.getId();

        // Search for the stationLinelayer
        let stationLineLayer = this.stationLayer.querySelector("."+metrolineid);

        if(!stationLineLayer) {
            // not found create it
            stationLineLayer = this.addLineStationLayer(metrolineid);
        }

        // Return the stationLineLayer
        return stationLineLayer;
    }

    /**
     * @method addLineStationLayer
     * @description Creates a new station line layer (`<g>` element) for a specific metroline ID.
     * 
     * @param {string} metrolineid - The ID of the metroline for which to create the station line layer.
     * @returns {SVGGElement} The newly created station line layer.
     * 
     * @example
     * const newLayer = metroMapInstance.addLineStationLayer("metroline1");
     */
    addLineStationLayer(metrolineid) {
        // It does not exist, create a new group
        const stationLineLayer = helpers.createSvgElement("g", {
            class: metrolineid,
            metrolineid: metrolineid
        });
        this.stationLayer.appendChild(stationLineLayer);

        return stationLineLayer;
    }


    /**
     * @method moveAllStationsByOffset
     * @description Moves all stations on the map by a specified offset.
     * 
     * @param {number} offsetX - The horizontal offset by which to move the stations.
     * @param {number} offsetY - The vertical offset by which to move the stations.
     * 
     * @example
     * metroMapInstance.moveAllStationsByOffset(30, -15);
     */
    moveAllStationsByOffset(offsetX, offsetY) {
        // Iterate over stations, check if there on the linelayer and move if so
        this.stations.forEach(station => {
                station.moveByOffset(offsetX, offsetY);
         });
    }

    //#######################################################################################
    // ### Move station over the canvas

    /**
     * @method prepareStationMove
     * @description Initializes the dragging process for the currently selected station.
     * @param {Object} currentPosition - The current mouse position.
     * @param {number} currentPosition.x - The x-coordinate.
     * @param {number} currentPosition.y - The y-coordinate.
     * @throws {Error} If `currentPosition` is invalid or no station is selected.
     */
    prepareStationMove(currentPosition) {
        if (!currentPosition || typeof currentPosition.x !== 'number' || typeof currentPosition.y !== 'number') {
            throw new Error("prepareStationMove: Invalid position information.");
        }

        if (!this.stationEdited) {
            throw new Error("prepareStationMove: No station selected for moving.");
        }

        this.isDraggingStation = true;
        this.stationMoved = false;

        // Calculate and store the initial offset
        this.draggingOffset = {
            x: currentPosition.x - this.stationEdited.x,
            y: currentPosition.y - this.stationEdited.y
        };
    }


    /**
     * @method moveStation
     * @description Updates the selected station's position during a drag operation, snapping to half-grid.
     * Triggers `movingStation` hooks and throttled metroline re-detection.
     * @param {Object} newPosition - The new mouse position.
     * @param {number} newPosition.x - The x-coordinate.
     * @param {number} newPosition.y - The y-coordinate.
     * @throws {Error} If `newPosition` is invalid.
     */
    moveStation(newPosition) {
        if (!newPosition || typeof newPosition.x !== 'number' || typeof newPosition.y !== 'number') {
            throw new Error("moveStation: Invalid new position information.");
        }

        if (this.isDraggingStation && this.stationEdited) {
            // Adjust new position using the stored offset
            const adjustedPosition = {
                x: newPosition.x - this.draggingOffset.x,
                y: newPosition.y - this.draggingOffset.y
            };

            // Align position to the grid
            const alignedPosition = this.getHalfGridAlignedPosition(adjustedPosition.x, adjustedPosition.y);

            const { x, y } = this.stationEdited.getPosition();
            if (alignedPosition.x === x && alignedPosition.y === y) return;
            this.stationMoved = true;

            // Update the station's position
            this.stationEdited.setPosition(alignedPosition.x, alignedPosition.y);

            // Run hooks for any ongoing "movingStation" event
            this.runHooks('movingStation', this.stationEdited);

            // Reattach the station to surrounding metrolines, throttle (for performance) every half a second
            this.throttledUpdateStationMetrolineIds(this.stationEdited);
        }
    }

    /**
     * @method throttledUpdateStationMetrolineIds
     * @description Throttled version of {@link updateStationMetrolineIds} (500ms interval)
     * to avoid excessive DOM updates during station drag operations.
     * @param {Object} station - The station to update.
     */
    throttledUpdateStationMetrolineIds = helpers.throttle((station) => {
        this.updateStationMetrolineIds(station, true);
    }, 500); // 500ms interval

    /**
     * @method endMoveStation
     * @description Finalizes station movement: resets drag state, updates metroline IDs,
     * de-highlights all lines, and triggers `movedStation` hooks.
     */
    endMoveStation() {
        if (this.isDraggingStation) {
            // Stop dragging state
            this.isDraggingStation = false;

            // Reset offsets
            this.draggingOffset = { x: 0, y: 0 };

            // Update station's metroline IDs based on the final position
            if (this.stationMoved) this.updateStationMetrolineIds(this.stationEdited);

            // DeHighlight all lines
            this.lines.forEach(line => line.highlight(false));

            // Trigger hooks for the "movedStation" event
            this.runHooks('movedStation', this.stationEdited);
        }
    }


    //  METROLINES


    /**
     * @method updateLines
     * @description Parses all metrolines in the metroline layer and updates the internal line array.
     */
    updateLines() {
        this.lines = [];

        // Select all lines
        const mapLines = this.metroLineLayer.querySelectorAll("g");
        mapLines.forEach(line => {
           this.lines.push(new metromapMetroline(this, line));
        });

        // Rebuild spatial index after updating lines
        this.updateSpatialIndex('rebuild');
    }

    /**
     * @method getMetrolineWithId
     * @description Retrieves a metroline with the specified ID.
     * 
     * @param {string} id - The ID of the metroline to retrieve.
     * @returns {Object|null} The metroline object with the specified ID, or `null` if no matching metroline is found.
     * 
     * @throws {Error} Throws an error if the provided ID is invalid.
     */
    getMetrolineWithId(id) {
        if (!id || typeof id !== 'string') {
            throw new Error("Invalid ID provided. It must be a non-empty string.");
        }
    
        // Search for the metroline with the given ID in the lines array
        const metroline = this.lines.find(line => line.getId() === id);
    
        // Return the metroline if found, otherwise return null
        return metroline || null;
    }

    
    /**
     * @method getMetrolineWithColor
     * @description Retrieves a metroline with the specified color.
     * 
     * @param {string} color - The color of the metroline to retrieve (in RGB format).
     * @returns {Object|null} The metroline object with the specified color, or `null` if no matching metroline is found.
     * 
     * @throws {Error} Throws an error if the provided color is not in valid RGB format.
     */
    getMetrolineWithColor(color) {
        if (!helpers.isRgb(color)) throw new Error("getMetrolineWithColor: Color not in RGB format"); // must be RGB
    
        // Search for the metroline with the given ID in the lines array
        const metroline = this.lines.find(line => line.getColor() === color);
    
        // Return the metroline if found, otherwise return null
        return metroline || null;
    }

    /**
     * @method addLineLayer
     * @description Creates a new metroline layer with the specified color.
     * @param {string} color - The color of the new metroline.
     * @returns {Object} The created metroline object.
     */
    addLineLayer(color) {
        const metrolineId = "metroline" + color.replace(/[^a-zA-Z0-9]/g, "");
        let existingMetroline = this.getMetrolineWithId(metrolineId);
        if (existingMetroline) return existingMetroline;

        // It does not exist, create a new group
        const metrolineGroup = helpers.createSvgElement("g", {
            id: metrolineId,
            metrolineid: metrolineId
        });
        this.metroLineLayer.appendChild(metrolineGroup);

        // Create new metromapMetroline and add to array
        const newMetroline = new metromapMetroline(this, metrolineGroup);
        newMetroline.setMetrolineColor(color);
        this.lines.push(newMetroline);

        // Update spatial index
        this.updateSpatialIndex('add', newMetroline);

        return newMetroline;
    }

    /**
     * @method drawLineOnCanvas
     * @description Draws a line on the canvas between two points.
     * @param {Object} startLine - The starting coordinates of the line.
     * @param {Object} endLine - The ending coordinates of the line.
     * @param {string} color - The color of the line.
     */
    drawLineOnCanvas(startLine, endLine, color) {
        this.startDrawMetroline(startLine, color);
        this.endDrawMetroline(endLine);
    }

    /**
     * @method startDrawMetroline
     * @description Initiates the drawing of a new metroline on the map, starting at the specified position and using the provided color.
     * 
     * @param {Object} mousePosition - The starting position of the metroline.
     * @param {number} mousePosition.x - The x-coordinate of the starting position.
     * @param {number} mousePosition.y - The y-coordinate of the starting position.
     * @param {string} color - The color of the new metroline.
     * 
     * @throws {Error} Throws an error if the mouse position or color is invalid.
     */
    startDrawMetroline(mousePosition, color) {
        // Validate inputs
        if (!mousePosition || typeof mousePosition.x !== 'number' || typeof mousePosition.y !== 'number') {
            throw new Error("Invalid mousePosition: must contain valid x and y properties.");
        }

        if (!color || typeof color !== 'string') {
            throw new Error("Invalid color: must be a non-empty string.");
        }

        // Save start position on grid
        const alignedPosition = this.getGridAlignedPosition(mousePosition.x, mousePosition.y);
      
        // Does the metroline group already exist or do we need to create a new one?
        const metrolineId = "metroline" + color.replace(/[^a-zA-Z0-9]/g, "");
        let metroline = this.getMetrolineWithId(metrolineId);
        if(!metroline) {
            // Create a new
            metroline = this.addLineLayer(color);
        }

        // Add line to map with current position as begin and endpoint
        const lineSegment = metroline.draw(alignedPosition.x, alignedPosition.y, alignedPosition.x, alignedPosition.y);
      
        // Add to legenda
        this.legenda.add(color);

        // Save metroline edited for updating new positions
        this.selectMetroline(metroline);
        this.metrolineEditedSegment = lineSegment;
      }

    /**
     * @method drawMetroline
     * @description Updates the preview of the currently edited metroline by adjusting its endpoint.
     * 
     * @param {Object} mousePosition - The new position of the metroline endpoint.
     * @param {number} mousePosition.x - The x-coordinate of the new endpoint position.
     * @param {number} mousePosition.y - The y-coordinate of the new endpoint position.
     * 
     * @throws {Error} Throws an error if the mouse position is invalid.
     * 
     * @example
     * metroMapInstance.drawMetroline({ x: 150, y: 250 });
     */
    drawMetroline(mousePosition) {
        // Validate inputs
        if (!mousePosition || typeof mousePosition.x !== 'number' || typeof mousePosition.y !== 'number') {
            throw new Error("Invalid mousePosition: must contain valid x and y properties.");
        }

        // Is a metroline being edited?
        if(this.metrolineEdited && this.metrolineEditedSegment) {
            // Align x and y values
            const alignedPosition = this.getGridAlignedPosition(mousePosition.x, mousePosition.y);

            // Update endpoints
            this.metrolineEdited.drawNewEndPosition(this.metrolineEditedSegment, alignedPosition.x, alignedPosition.y);
        }
    }
    
    /**
     * @method endDrawMetroline
     * @description Completes the drawing of the current metroline, finalizing its position and updating related data.
     * 
     * @param {Object} mousePosition - The final position of the metroline endpoint.
     * @param {number} mousePosition.x - The x-coordinate of the final position.
     * @param {number} mousePosition.y - The y-coordinate of the final position.
     */
    endDrawMetroline(mousePosition) {
        // Update last position
        this.drawMetroline(mousePosition);

        // Run hooks for the 'newLine' event
        this.runHooks('newLine', this.metrolineEdited);

        // Update spatial index with the modified metroline
        this.updateSpatialIndex('rebuild');

        // Reset working variables
        const line = this.metrolineEdited;
        this.metrolineEdited = null;
        this.metrolineEditedSegment = null;
        this.updateLinksWithMetroline(line);
    }

    /**
     * @method cancelDrawMetroline
     * @description Cancels the in-progress metroline drawing by removing the preview
     * polyline segment from the DOM and resetting internal state.
     */
    cancelDrawMetroline() {
        if (this.metrolineEdited && this.metrolineEditedSegment) {
            this.metrolineEdited.removeSegment(this.metrolineEditedSegment);
        }
        this.metrolineEdited = null;
        this.metrolineEditedSegment = null;
        this.removeOrphanedLegendaItems();
    }

    /**
     * @method isZeroLengthSegment
     * @description Checks whether the currently edited metroline segment has zero length
     * (start point equals end point). Used to discard accidental double-clicks.
     *
     * @returns {boolean} True if the segment has zero length or no segment exists.
     */
    isZeroLengthSegment() {
        if (!this.metrolineEditedSegment) return true;
        const points = this.metrolineEditedSegment.getAttribute("points");
        if (!points) return true;
        const [start, end] = points.trim().split(/\s+/);
        if (!start || !end) return true;
        const [x1, y1] = start.split(",").map(Number);
        const [x2, y2] = end.split(",").map(Number);
        const dx = x2 - x1, dy = y2 - y1;
        return (dx * dx + dy * dy) === 0;
    }

    /**
     * @method selectMetroline
     * @description Selects a specific metroline for editing and triggers related hooks.
     *
     * @param {Object} line - The metroline to select.
     *
     * @example
     * metroMapInstance.selectMetroline(selectedLine);
     */
    selectMetroline(line) {
        this.metrolineEdited = line;

        // Run hooks for the 'selectLine' event
        this.runHooks('selectLine', this.metrolineEdited);
    }

    /**
     * @method canRemoveLineSegment
     * @description Whether erasing this segment is allowed. The last segment of the
     * last line may not go while stations exist: removeMetroline keeps that line
     * anyway (stations need one), which left an invisible line without segments —
     * a legend entry for nothing, and a JSON export that failed its own import
     * validation ("at least one segment").
     * @param {SVGPolylineElement} polylineSegment - The segment the user wants to erase.
     * @returns {boolean} False when the segment is the last piece of line under stations.
     */
    canRemoveLineSegment(polylineSegment) {
        const metrolineId = polylineSegment?.getAttribute?.('metrolineid');
        if (!metrolineId) return true; // removeLineSegment reports the real problem
        const line = this.getMetrolineWithId(metrolineId);
        if (!line) return true;
        const isLastSegmentOfLastLine = this.lines.length === 1 && line.getNumberOfLines() <= 1;
        return !(isLastSegmentOfLastLine && this.stations.length > 0);
    }

    /**
     * @method removeLineSegment
     * @description Removes a polyline segment from its metroline. If the metroline has no
     * remaining segments after removal, the entire metroline is cleaned up.
     * @param {SVGPolylineElement} polylineSegment - The polyline segment to remove.
     * @throws {Error} If `polylineSegment` is not a valid SVGPolylineElement or its metroline is not found.
     */
    removeLineSegment(polylineSegment) {
        // Validate input
        if (!(polylineSegment instanceof SVGPolylineElement)) {
            throw new Error(
                `Invalid polyline segment provided for removal. Expected SVGPolylineElement, got: ${polylineSegment}`
            );
        }

        // Get the line object associated with this segment
        const metrolineId = polylineSegment.getAttribute('metrolineid');
        const line = this.getMetrolineWithId(metrolineId);

        if (!line) {
            throw new Error(`No metroline found with ID: ${metrolineId}`);
        }

        // Only stations that are on the line now can lose it by this
        const stationsOnLine = this.stations.filter(station =>
            station.getShape() === "connection" && this.detectStationMetrolines(station).has(line));

        // Remove the segment from the line
        line.removeSegment(polylineSegment);

        // If there are no segments left, handle cleanup
        if (line.getNumberOfLines() < 1) {
            this.removeMetroline(line);
        } else {
            // Update spatial index after removing segment
            this.updateSpatialIndex('rebuild');
            this.updateLinksWithMetroline(line, stationsOnLine, true);
        }
    }

    /**
     * @method removeMetroline
     * @description Removes a metroline from the map, its legend entry, and updates station assignments.
     * Prevents removal of the last metroline if stations still exist on the canvas.
     * @param {Object} line - The metroline to be removed.
     */
    removeMetroline(line) {
        const isLastLine = this.lines.length === 1;
        const hasStations = this.stations.length >= 1;

        // If it is the last line and there are stations, do not remove it
        if (isLastLine && hasStations) {
            return;
        }

        // Run hooks before removal
        this.runHooks('removeLine', line);

        // Update spatial index before removal
        this.updateSpatialIndex('remove', line);

        // Remove the metroline from legenda and DOM
        this.legenda.remove(line.getId());
        const groupElement = line.getGroupElement();
        this.metroLineLayer.removeChild(groupElement);

        // Remove the line from the list of lines
        this.lines = this.lines.filter(metroline => metroline !== line);

        // Unlink the stations; one that has no other line left gets the lines it is on
        this.stations.forEach(station => {
            const others = station.metrolines.filter(other => other !== line);
            if (station.getShape() === "connection" && others.length > 0) {
                this.setConnectionMetrolines(station, others);
            } else {
                this.updateStationMetrolineIds(station);
            }
        });
    }

    /**
     * @method isStationOnSegment
     * @description Whether a station is attached to a line segment: linked to the line and lying on this piece of it.
     * @param {Object} station - The station.
     * @param {metromapMetroline} line - The line the segment belongs to.
     * @param {SVGPolylineElement} polyline - The segment.
     * @returns {boolean} True if the station is attached to the segment.
     */
    isStationOnSegment(station, line, polyline) {
        if (!station.metrolines.includes(line)) return false;

        const points = Array.from(polyline.points);
        const pieces = points.slice(1).map((end, index) => ({ start: points[index], end }));
        const { x, y } = station.getPosition();
        const tolerance = config.applicationConfig.toleranceMetrolineDetection;
        if (pieces.some(({ start, end }) =>
            helpers.isPointOnLineSegment(start.x, start.y, end.x, end.y, x, y, tolerance))) return true;

        if (station.getShape() !== "connection" || !station.refSvg.querySelector('.stationShapeConnection')) return false;
        const { box, rotation } = this.getDetectionBox(station);
        const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
        const vertices = helpers.getRotatedRectangleVertices(box.x, box.y, box.width, box.height, rotation, centre);
        return pieces.some(piece => this.segmentIntersectsPolygon(piece, vertices));
    }

    /**
     * @method isLinkedBesideSegment
     * @description Whether a connection station is linked to a line that does not run under it, with this segment as
     * the nearest piece of that line. Such a stored link ends when the segment is dragged away.
     * @param {Object} station - The station.
     * @param {metromapMetroline} line - The line the segment belongs to.
     * @param {SVGPolylineElement} polyline - The segment.
     * @returns {boolean} True if the link depends on this segment.
     */
    isLinkedBesideSegment(station, line, polyline) {
        if (station.getShape() !== "connection" || !station.metrolines.includes(line)) return false;
        if (this.detectStationMetrolines(station).has(line)) return false;

        const { x, y } = station.getPosition();
        const distanceTo = segment => {
            const points = Array.from(segment.points);
            return Math.min(...points.slice(1).map((end, index) =>
                helpers.distanceToLineSegment(points[index].x, points[index].y, end.x, end.y, x, y)));
        };
        return line.getLines().every(other => distanceTo(polyline) <= distanceTo(other));
    }

    /**
     * @method prepareMoveLineSegment
     * @description Starts dragging one segment of a line, with the stations attached to it.
     * @param {SVGPolylineElement} polyline - The segment.
     * @param {{x: number, y: number}} currentPosition - The current mouse position.
     * @returns {boolean} False when the segment does not belong to a line of this map.
     */
    prepareMoveLineSegment(polyline, currentPosition) {
        const line = this.getMetrolineWithId(polyline.getAttribute('metrolineid'));
        if (!line) return false;

        this.segmentDrag = {
            line,
            polyline,
            from: { ...currentPosition },
            offset: { x: 0, y: 0 },
            originalPoints: polyline.getAttribute('points'),
            points: Array.from(polyline.points, ({ x, y }) => ({ x, y })),
            stations: this.stations
                .filter(station => this.isStationOnSegment(station, line, polyline))
                .map(station => ({ station, ...station.getPosition() })),
            besideLine: this.stations.filter(station => this.isLinkedBesideSegment(station, line, polyline))
        };
        return true;
    }

    /**
     * @method moveLineSegment
     * @description Moves the dragged segment and its stations in steps of the grid.
     * @param {{x: number, y: number}} newPosition - The new mouse position.
     */
    moveLineSegment(newPosition) {
        const drag = this.segmentDrag;
        if (!drag) return;

        // Snap the distance, not the position: what lies off the grid keeps its place relative to the rest
        const offset = this.getGridAlignedPosition(newPosition.x - drag.from.x, newPosition.y - drag.from.y);
        if (offset.x === drag.offset.x && offset.y === drag.offset.y) return;
        drag.offset = offset;

        const isBack = offset.x === 0 && offset.y === 0;
        drag.polyline.setAttribute('points', isBack
            ? drag.originalPoints
            : drag.points.map(({ x, y }) => `${x + offset.x},${y + offset.y}`).join(' '));
        drag.stations.forEach(({ station, x, y }) => station.setPosition(x + offset.x, y + offset.y));
    }

    /**
     * @method endMoveLineSegment
     * @description Ends the drag and updates the links between stations and lines.
     * @returns {boolean} True when the segment is back where it was, so the drag changed nothing.
     */
    endMoveLineSegment() {
        const drag = this.segmentDrag;
        this.segmentDrag = null;
        if (!drag) return false; // An undo during the drag replaced the map
        if (drag.offset.x === 0 && drag.offset.y === 0) return true;

        this.updateSpatialIndex('rebuild');
        const moved = new Set(drag.stations.map(({ station }) => station));
        moved.forEach(station => this.updateStationMetrolineIds(station));
        this.updateLinksWithMetroline(drag.line, this.stations.filter(station => !moved.has(station)));
        this.updateLinksWithMetroline(drag.line, drag.besideLine.filter(station => !moved.has(station)), true);
        return false;
    }

    /**
     * @method moveAllMetrolinesByOffset
     * @description Moves all metrolines on the map by a specified offset.
     * 
     * @param {number} offsetX - The horizontal offset by which to move the metrolines.
     * @param {number} offsetY - The vertical offset by which to move the metrolines.
     */
    moveAllMetrolinesByOffset(offsetX, offsetY) {
        // Iterate over stations, check if there on the linelayer and move if so
        this.lines.forEach(line => {
                line.moveAllLinesByOffset(offsetX, offsetY);
         });

        // Update spatial index after moving all metrolines
        this.updateSpatialIndex('rebuild');
    }

    /**
     * @method getOrCreateMetroline
     * @description Retrieves an existing metroline at the given position, or creates a new one
     * if no lines exist. Falls back to the first line if no metroline is found at the position.
     * @param {number} x - The x-coordinate.
     * @param {number} y - The y-coordinate.
     * @returns {metromapMetroline} The found or newly created metroline.
     */
    getOrCreateMetroline(x, y) {
        // Find an existing metroline at the given position
        let line = this.findMetrolineAt(x, y);

        if (line) {
            return line; // Return the found line
        }

        // If no line exists, create one
        if (this.lines.length === 0) {
            const startLine = { x: x, y: y };
            const endLine = { x: x + 30, y: y };

            // Draw a new line on the canvas
            this.drawLineOnCanvas(startLine, endLine, this.metromapdesigner.currentMetrolineColor);

            // Return the newly created line
            return this.lines[0];
        }

        // If there are existing lines, use the first one as default
        return this.lines[0];
    }

    // SEARCH AND DETECTION FUNCTIONS

    /**
     * @method buildSpatialIndex
     * @description Builds the spatial index from all current metrolines for optimized detection.
     */
    buildSpatialIndex() {
        if (this.spatialIndex) {
            this.spatialIndex.clear();
            this.lines.forEach(metroline => {
                this.spatialIndex.addMetroline(metroline);
            });
        }
    }

    /**
     * @method updateSpatialIndex
     * @description Updates the spatial index when metrolines are added or removed.
     * 
     * @param {string} operation - The operation type: 'add', 'remove', or 'rebuild'
     * @param {Object} metroline - The metroline object (for add/remove operations)
     */
    updateSpatialIndex(operation, metroline = null) {
        if (!this.spatialIndex) return;

        switch (operation) {
            case 'add':
                if (metroline) {
                    this.spatialIndex.addMetroline(metroline);
                }
                break;
            case 'remove':
                if (metroline) {
                    this.spatialIndex.removeMetroline(metroline);
                }
                break;
            case 'rebuild':
                this.buildSpatialIndex();
                break;
            default:
                console.warn(`Unknown spatial index operation: ${operation}`);
        }
    }

    /**
     * @method getSpatialIndexStats
     * @description Gets performance statistics for the spatial index.
     * 
     * @returns {Object} Performance metrics and statistics
     */
    getSpatialIndexStats() {
        return this.spatialIndex ? this.spatialIndex.getStats() : null;
    }

    /**
     * @method findAndSelectStation
     * @description Finds a station based on its SVG `<g>` element and selects it. Returns the station object if found.
     * 
     * @param {SVGGElement} svgStationGroup - The SVG `<g>` element representing the station to find.
     * @returns {Object|null} The station object if found and selected, or `null` if no matching station is found.
     */
    findAndSelectStation(svgStationGroup) {
        // Find the station that has been selected
        let stationSelected = null;
        for (const station of this.stations) {
          // Check this is the station we selected
          if (station.refSvg === svgStationGroup) {
              stationSelected = station;
              break;
          }
        }

        // Check if it is found
        if(stationSelected) {
            this.unselectAllStations();
            this.selectStation(stationSelected);
            return stationSelected;
        } else {
            return null;
        }
    }

    /**
     * @method findMetrolineAt
     * @description Finds the first metroline that passes through the given (x, y) coordinate.
     * @param {number} x - The x-coordinate to check.
     * @param {number} y - The y-coordinate to check.
     * @returns {metromapMetroline|null} The matching metroline, or `null` if none found.
     */
    findMetrolineAt(x, y) {
        // Return null immediately if there are no lines
        if (!this.lines || this.lines.length === 0) {
            return null;
        }

        // Iterate over each metroline
        for (const line of this.lines) {
            // Check if the point is on this line
            if (line.isPointOnLine(x, y)) {
                return line; // Return the matching metroline
            }
        }

        // Return null if no metroline matches
        return null;
    }

    /**
     * @method detectMetrolinesOnBBox
     * @description Detects metrolines that intersect with a rotated rectangle area.
     * Uses spatial indexing for performance when available, falls back to brute force.
     * @param {Object} rectBBox - The bounding box of the detection rectangle.
     * @param {number} rectBBox.x - The x-coordinate of the top-left corner.
     * @param {number} rectBBox.y - The y-coordinate of the top-left corner.
     * @param {number} rectBBox.width - The width of the rectangle.
     * @param {number} rectBBox.height - The height of the rectangle.
     * @param {number} [rotation=0] - The rotation angle in degrees.
     * @param {number} [step=10] - Sampling distance in pixels along edges.
     * @param {boolean} [visualFeedback=false] - Whether to highlight intersecting metrolines.
     * @param {boolean} [debug=false] - Whether to draw debug points and log timing.
     * @returns {Set<metromapMetroline>} Set of intersecting metrolines.
     */
    detectMetrolinesOnBBox(rectBBox, rotation = 0, step = 10, visualFeedback = false, debug = false) {
        const startTime = performance.now();
        const intersectingMetrolines = new Set();

        // Compute rectangle vertices after rotation
        const rectCenter = {
            x: rectBBox.x + rectBBox.width / 2,
            y: rectBBox.y + rectBBox.height / 2
        };
        const rectVertices = helpers.getRotatedRectangleVertices(
            rectBBox.x,
            rectBBox.y,
            rectBBox.width,
            rectBBox.height,
            rotation,
            rectCenter
        );

        // Generate points along the rectangle edges for intersection testing
        const rectSamplePoints = helpers.samplePointsOnPolygonEdges(rectVertices, step);

        // Draw rectangle sample points if debug mode is enabled
        if (debug) {
            this.clearDebugLayer();
            this.createDebugLayer();
            rectSamplePoints.forEach(point => this.drawDebugPoint(point));
        }
        
        // Unselect all lines if visual feedback is enabled
        if(visualFeedback) {
            this.lines.forEach(line => line.highlight(false));
        }

        // Use spatial indexing for dramatically improved performance
        if (this.spatialIndex) {
            // Search around the rotated rectangle: rectBBox itself is not rotated and misses lines at the
            // ends of a slanted station. One extra cell, because the index stores slanted segments that roughly.
            const xs = rectVertices.map(vertex => vertex.x);
            const ys = rectVertices.map(vertex => vertex.y);
            const margin = this.spatialIndex.cellSize;
            const candidateSegments = this.spatialIndex.query({
                x: Math.min(...xs) - margin,
                y: Math.min(...ys) - margin,
                width: Math.max(...xs) - Math.min(...xs) + 2 * margin,
                height: Math.max(...ys) - Math.min(...ys) + 2 * margin
            });

            if (debug) {
                console.log(`Spatial index optimization: Testing ${candidateSegments.length} segments instead of ${this.getTotalSegmentCount()}`);
            }

            // Test only spatially relevant segments
            candidateSegments.forEach(({ segment, metroline }) => {
                // Early exit if metroline already found
                if (intersectingMetrolines.has(metroline)) return;

                // Test if segment intersects with the rotated rectangle
                if (this.segmentIntersectsPolygon(segment, rectVertices)) {
                    intersectingMetrolines.add(metroline);
                    if (visualFeedback) metroline.highlight(true);
                }
            });

        } else {
            // Fallback to original brute force method if spatial index unavailable
            console.warn('Spatial index not available, using brute force method');
            
            for (const line of this.lines) {
                if (intersectingMetrolines.has(line)) continue; // Skip if already found
                
                for (const polyline of line.polylines) {
                    const points = Array.from(polyline.points);

                    for (let i = 0; i < points.length - 1; i++) {
                        const segment = {
                            start: { x: points[i].x, y: points[i].y },
                            end: { x: points[i + 1].x, y: points[i + 1].y }
                        };

                        if (this.segmentIntersectsPolygon(segment, rectVertices)) {
                            intersectingMetrolines.add(line);
                            if (visualFeedback) line.highlight(true);
                            break; // Move to next polyline
                        }
                    }
                    if (intersectingMetrolines.has(line)) break; // Move to next line
                }
            }
        }

        if (debug) {
            const elapsedTime = performance.now() - startTime;
            console.log(`detectMetrolinesOnBBox completed in ${elapsedTime.toFixed(2)}ms, found ${intersectingMetrolines.size} intersecting metrolines`);
        }

        return intersectingMetrolines;
    }

    /**
     * @method segmentIntersectsPolygon
     * @description Tests if a line segment intersects with a polygon (rotated rectangle).
     * 
     * @param {Object} segment - Line segment with start and end points
     * @param {Array<Object>} polygonVertices - Array of polygon vertices
     * @returns {boolean} True if segment intersects polygon
     */
    segmentIntersectsPolygon(segment, polygonVertices) {
        const { start, end } = segment;

        // Check if either endpoint is inside the polygon
        if (helpers.pointInPolygon(start, polygonVertices) || 
            helpers.pointInPolygon(end, polygonVertices)) {
            return true;
        }

        // Check if the segment intersects any edge of the polygon
        for (let i = 0; i < polygonVertices.length; i++) {
            const edgeStart = polygonVertices[i];
            const edgeEnd = polygonVertices[(i + 1) % polygonVertices.length];

            if (helpers.lineIntersectsLine(start, end, edgeStart, edgeEnd)) {
                return true;
            }
        }

        return false;
    }

    /**
     * @method getTotalSegmentCount
     * @description Gets the total number of line segments across all metrolines.
     * Used for performance debugging and statistics.
     * 
     * @returns {number} Total segment count
     */
    getTotalSegmentCount() {
        let totalSegments = 0;
        this.lines.forEach(line => {
            if (line.polylines) {
                line.polylines.forEach(polyline => {
                    const points = Array.from(polyline.points);
                    totalSegments += Math.max(0, points.length - 1);
                });
            }
        });
        return totalSegments;
    }

    /**
     * @method createDebugLayer
     * @description Creates an SVG `<g>` debug layer for visualizing sampled points. No-op if already exists.
     */
    createDebugLayer() {
        if (!this.debugLayer) {
        this.debugLayer = helpers.createSvgElement("g", { id: "debugLayer" });
        this.svgMap.appendChild(this.debugLayer); // Add it to the overlay layer
        }
    }

    /**
     * @method clearDebugLayer
     * @description Removes all child elements from the debug layer. No-op if debug layer does not exist.
     */
    clearDebugLayer() {
        if (this.debugLayer) {
            while (this.debugLayer.firstChild) {
                this.debugLayer.removeChild(this.debugLayer.firstChild);
            }
        }
    }

    /**
     * @method drawDebugPoint
     * @description Draws a small red circle at the specified position on the debug layer.
     * @param {Object} point - The position of the point.
     * @param {number} point.x - The x-coordinate of the point.
     * @param {number} point.y - The y-coordinate of the point.
     */
    drawDebugPoint(point) {
        const debugPoint = helpers.createSvgElement("circle", {
            cx: point.x,
            cy: point.y,
            r: 2, // Radius of the debug point
            fill: "red", // Color of the point
            "stroke-width": 0
        });
        this.debugLayer.appendChild(debugPoint);
    }

    // IMPORT / EXPORT FUNCTIONS

    /**
     * @method getCanvasContent
     * @description Exports the SVG map as a string, used for undo snapshots and for
     * the SVG/PNG exports. Serializes a cleaned copy: editor-only overlays (grid,
     * image resize handles, the red station selection stroke) are left out, so they
     * never end up in an export and an undo never restores them as dead shapes.
     * The live canvas is not touched.
     * @param {boolean} [updateStations=false] - Whether to update station metroline IDs before export.
     * @returns {string} The SVG content as an HTML string.
     */
    getCanvasContent(updateStations = false) {
        // Update all metroline IDs of stations if required. Immediately, not
        // batched: a batched update would run after the snapshot below.
        if (updateStations) {
            this.updateAllStationMetrolineIds(true);
        }

        this.svgMap.removeAttribute("transform");

        const copy = this.svgMap.cloneNode(true);
        copy.querySelector("#gridLayer")?.remove();
        copy.querySelectorAll(".resize-handles").forEach(handles => handles.remove());
        // classList.add/remove leaves an empty class="" behind; it means nothing,
        // but would make an unchanged map compare as changed (undo bookkeeping)
        copy.querySelectorAll('[class=""]').forEach(el => el.removeAttribute("class"));
        // Highlighting lines under a dragged station sets their opacity; it is not part of the map
        copy.querySelectorAll('polyline[stroke-opacity]').forEach(el => el.removeAttribute("stroke-opacity"));
        copy.querySelectorAll(".stationButton").forEach(button => {
            if (/stroke:\s*red/.test(button.getAttribute("style") || "")) {
                button.setAttribute("style", "stroke: transparent");
            }
        });

        return copy.outerHTML;
    }
  
    /**
     * @method toJSON
     * @description Serializes the entire metro map state to a plain object. Includes title,
     * subtitle, dimensions, metrolines (merged with legend data), stations, images, and custom text elements.
     * @returns {Object} A JSON-serializable object representing the complete map state.
     */
    toJSON() {
        // Map legend items by metrolineID for quick lookup
        const legendItems = this.legenda.toJSON().reduce((map, legendItem) => {
            map[legendItem.metroLineId] = legendItem;
            return map;
        }, {});

        // Merge metroline data with legend info directly
        const metrolinesWithLegend = this.lines.map(line => {
            const metrolineData = line.toJSON();
            const legendData = legendItems[metrolineData.metroLineId] || {};
            return {
                ...legendData,
                ...metrolineData, // Embed legend info directly into the metroline object
            };
        });

        // Serialize images from the imageLayer
        const images = [];
        const imageLayer = this.svgMap.querySelector("#imageLayer");
        if (imageLayer) {
            imageLayer.querySelectorAll("image").forEach(img => {
                const href = img.getAttribute("href") || img.getAttributeNS("http://www.w3.org/1999/xlink", "href");
                if (href) {
                    images.push({
                        href: href,
                        transform: img.getAttribute("transform") || "",
                        height: img.getAttribute("height") || "",
                        width: img.getAttribute("width") || "",
                        id: img.getAttribute("id") || "",
                    });
                }
            });
        }

        // Serialize custom text elements from overlayText
        const customTexts = [];
        const overlayText = this.svgMap.querySelector("#overlayText");
        if (overlayText) {
            overlayText.querySelectorAll(".customText").forEach(el => {
                const transform = el.getAttribute("transform") || "";
                const match = transform.match(/translate\(([^,]+),\s*([^)]+)\)/);
                customTexts.push({
                    id: el.id || "",
                    x: match ? parseFloat(match[1]) : 0,
                    y: match ? parseFloat(match[2]) : 0,
                    lines: Array.from(el.querySelectorAll("tspan")).map(t => t.textContent || ""),
                    formatting: getTextFormatting(el),
                });
            });
        }

        return {
            title: this.getTitle(),
            titleFormatting: getTextFormatting(this.titleText),
            subTitle: this.getSubTitle(),
            subTitleFormatting: getTextFormatting(this.subTitle),
            dimensions: {
                width: this.getWidth(),
                height: this.getHeight(),
            },
            externalUniqueId: this.externalUniqueID || null,
            stationLegend: this.stationLegenda.toJSON(),
            metroLines: metrolinesWithLegend,
            stations: this.stations.map(station => station.toJSON()),
            images: images,
            customTexts: customTexts,
        };
    }

    /**
     * Restores the stored text formatting of a station's name and date.
     * Older maps may lack `dateFormatting`, or both keys; without either the station stays as drawn.
     * @param {metromapStation} station - The freshly drawn station.
     * @param {Object} stationData - Station entry from the map JSON.
     */
    restoreStationFormatting(station, stationData) {
        const defaults = config.stationVisualConfig;
        const textEl = station.stationNameGroupLayer?.querySelector("text.stationName");
        if (textEl && stationData.formatting) {
            const fmt = stationData.formatting;
            applyTextFormatting(textEl, {
                fontFamily: fmt.fontFamily ?? defaults.stationFont,
                fontSize:   fmt.fontSize   ?? defaults.stationFontSize,
                fontWeight: fmt.fontWeight ?? defaults.stationNameFontWeight,
                fontStyle:  fmt.fontStyle  ?? "normal",
                fill:       fmt.fill       ?? defaults.stationNameFontColor,
            }, "tspan.stationNameRule");
            if (fmt.fontFamily && fmt.fontFamily !== "Barlow") {
                loadGoogleFont(fmt.fontFamily);
            }
        }

        // The date sits inside the name's <text> and would inherit its style (italic, for one),
        // so a restored name always needs explicit date values, defaults when none were stored.
        const dateEl = station.stationNameGroupLayer?.querySelector("tspan.stationDate");
        if (dateEl && (stationData.formatting || stationData.dateFormatting)) {
            const fmt = stationData.dateFormatting ?? {};
            applyTextFormatting(dateEl, {
                fontFamily: fmt.fontFamily ?? defaults.stationFont,
                fontSize:   fmt.fontSize   ?? defaults.stationDateFontSize,
                fontWeight: fmt.fontWeight ?? defaults.stationDateFontWeight,
                fontStyle:  fmt.fontStyle  ?? "normal",
                fill:       fmt.fill       ?? defaults.stationNameFontColor,
            });
            if (fmt.fontFamily && fmt.fontFamily !== "Barlow") {
                loadGoogleFont(fmt.fontFamily);
            }
        }
    }

    /**
     * @method fromJSON
     * @description Populates the metro map from a serialized JSON object (as produced by {@link toJSON}).
     * Restores title, subtitle, dimensions, text formatting, metrolines, stations, images,
     * and custom text elements. Clears existing map content before import.
     * @param {Object} jsonData - The JSON object containing metro map data.
     * @throws {Error} If jsonData is not a valid object or contains invalid station/metroline data.
     */
    fromJSON(jsonData) {
        try {
            // Validate required properties
            if (!jsonData || typeof jsonData !== "object") {
                throw new Error("Invalid JSON data provided for map import.");
            }

            // Set the map title (empty string clears the default canvas title)
            this.setTitle(jsonData.title || '');
            // toJSON writes "externalUniqueId"; the "...ID" spelling is what this
            // line used to read, kept in case a hand-made JSON relies on it
            this.externalUniqueID = jsonData.externalUniqueId || jsonData.externalUniqueID || "";
            // Another spelling left by the canvas underneath would win after an undo
            ["externalUniqueID", "externaluniqueid"].forEach(name => this.svgMap.removeAttribute(name));
            this.svgMap.setAttribute("externalUniqueId", this.externalUniqueID);

            // Set the map academy
            this.setSubTitle(jsonData.subTitle || "");

            // Restore title text formatting (fallback to config defaults for older maps)
            const titleFmt = jsonData.titleFormatting || {};
            applyTextFormatting(this.titleText, {
                fontFamily: titleFmt.fontFamily ?? config.titleTextConfig.fontFamily,
                fontSize:   titleFmt.fontSize   ?? config.titleTextConfig.fontSize,
                fontWeight: titleFmt.fontWeight ?? config.titleTextConfig.fontWeight,
                fontStyle:  titleFmt.fontStyle  ?? config.titleTextConfig.fontStyle,
                fill:       titleFmt.fill       ?? config.titleTextConfig.fill,
            });
            if (titleFmt.fontFamily && titleFmt.fontFamily !== "Barlow") {
                loadGoogleFont(titleFmt.fontFamily);
            }

            // Restore subtitle text formatting
            const subFmt = jsonData.subTitleFormatting || {};
            applyTextFormatting(this.subTitle, {
                fontFamily: subFmt.fontFamily ?? config.subTitleTextConfig.fontFamily,
                fontSize:   subFmt.fontSize   ?? config.subTitleTextConfig.fontSize,
                fontWeight: subFmt.fontWeight ?? config.subTitleTextConfig.fontWeight,
                fontStyle:  subFmt.fontStyle  ?? config.subTitleTextConfig.fontStyle,
                fill:       subFmt.fill       ?? config.subTitleTextConfig.fill,
            });
            if (subFmt.fontFamily && subFmt.fontFamily !== "Barlow") {
                loadGoogleFont(subFmt.fontFamily);
            }

            // Set the map dimensions
            if (jsonData.dimensions?.width && jsonData.dimensions?.height) {
                this.setDimensions(jsonData.dimensions.width, jsonData.dimensions.height);
            }

            // Restore the station-type legend AFTER setDimensions(): the saved
            // position must win over the proportional repositioning done by
            // updateDefaultElementPositions(). (Backward compat: older maps
            // won't have this field — the legend adopted from the canvas stays.)
            if (jsonData.stationLegend) {
                this.stationLegenda.fromJSON(jsonData.stationLegend);
            }

            // Import metrolines
            if (Array.isArray(jsonData.metroLines)) {
                jsonData.metroLines.forEach(metrolineData => {
                    const lineColor = `rgb(${metrolineData.color.r},${metrolineData.color.g},${metrolineData.color.b})`;

                    // Create and populate the metroline
                    const newMetroline = this.addLineLayer(lineColor);
                    newMetroline.fromJSON(metrolineData);

                    // Add the metroline to the legend. An empty string is a
                    // deliberate choice (the target group is optional in the
                    // legend editor) — only a missing field gets the placeholder.
                    this.legenda.add(
                        lineColor,
                        typeof metrolineData.name === "string" ? metrolineData.name : "Metrolijn",
                        typeof metrolineData.targetGroup === "string" ? metrolineData.targetGroup : "Doelgroep"
                    );
                });
                // addLineLayer() indexed the lines while they had no segments yet; without this
                // updateAllStationMetrolineIds() finds no lines for a connection station.
                this.updateSpatialIndex('rebuild');
            }

            // Import stations
            if (Array.isArray(jsonData.stations)) {
                jsonData.stations.forEach(stationData => {
                    // One inconsistent station must not make the whole map
                    // unloadable: an unknown or missing line falls back to the
                    // first line (updateAllStationMetrolineIds re-detects the real
                    // one at the end of the import); only a station without a
                    // position, or a map without any line, is skipped.
                    const label = stationData?.name || "unknown";
                    if (!Number.isFinite(stationData?.position?.x) || !Number.isFinite(stationData?.position?.y)) {
                        console.warn(`fromJSON: station "${label}" has no valid position, skipped.`);
                        return;
                    }
                    const requestedLineId = Array.isArray(stationData.metroLines) ? stationData.metroLines[0] : undefined;
                    const metroline = (typeof requestedLineId === "string" && requestedLineId !== ""
                        ? this.getMetrolineWithId(requestedLineId)
                        : null) || this.lines[0];
                    if (!metroline) {
                        console.warn(`fromJSON: station "${label}" skipped, the map has no metrolines.`);
                        return;
                    }
                    if (metroline.getId() !== requestedLineId) {
                        console.warn(`fromJSON: station "${label}" refers to unknown metroline "${requestedLineId}", placed on "${metroline.getId()}".`);
                    }
                    const stationLineLayer = this.getStationLineLayer(metroline);
                    stationData.x = stationData.position.x;
                    stationData.y = stationData.position.y;
                    stationData.metrolineid = metroline.getId();

                    const newStation = new metromapStation(this, stationLineLayer, null, stationData);
                    this.stations.push(newStation);

                    // A connection station keeps every line it was saved with
                    if (newStation.getShape() === "connection" && metroline.getId() === requestedLineId) {
                        new Set(stationData.metroLines.slice(1)).forEach(id => {
                            const line = typeof id === "string" && id !== "" ? this.getMetrolineWithId(id) : null;
                            if (line && line !== metroline) newStation.addMetroline(line);
                        });
                    }

                    this.restoreStationFormatting(newStation, stationData);
                });
            }

            // Restore images to the imageLayer (clear default canvas images first)
            const imageLayer = this.svgMap.querySelector("#imageLayer");
            if (imageLayer) {
                while (imageLayer.firstChild) {
                    imageLayer.removeChild(imageLayer.firstChild);
                }
            }
            if (Array.isArray(jsonData.images) && imageLayer) {
                jsonData.images.forEach(imgData => {
                    if (!imgData.href) return;
                    const img = document.createElementNS("http://www.w3.org/2000/svg", "image");
                    img.setAttribute("href", imgData.href);
                    if (imgData.transform) img.setAttribute("transform", imgData.transform);
                    if (imgData.height) img.setAttribute("height", imgData.height);
                    if (imgData.width) img.setAttribute("width", imgData.width);
                    if (imgData.id) img.setAttribute("id", imgData.id);
                    imageLayer.appendChild(img);
                });
                // The canvas was resized before the images were restored, so the
                // clamp inside setDimensions saw an empty layer
                this.clampImagesToCanvas();
            }

            // Restore custom text elements (backward compat: older maps won't have this field)
            const customTexts = jsonData.customTexts || [];
            if (customTexts.length > 0) {
                const overlayText = this.svgMap.querySelector("#overlayText");
                if (overlayText) {
                    // Remove any existing custom text elements (from default canvas)
                    overlayText.querySelectorAll(".customText").forEach(el => el.remove());

                    customTexts.forEach(data => {
                        const formatting = data.formatting || {};
                        const defaults = config.customTextDefaults;
                        const textEl = helpers.createCustomTextElement(
                            data.x || 0,
                            data.y || 0,
                            data.lines || [''],
                            {
                                fontFamily: formatting.fontFamily ?? defaults.fontFamily,
                                fontSize:   formatting.fontSize   ?? defaults.fontSize,
                                fontWeight: formatting.fontWeight ?? defaults.fontWeight,
                                fontStyle:  formatting.fontStyle  ?? defaults.fontStyle,
                                fill:       formatting.fill       ?? defaults.fill,
                            }
                        );
                        // Preserve original ID if available
                        if (data.id) textEl.id = data.id;
                        // Load non-default fonts
                        if (formatting.fontFamily && formatting.fontFamily !== "Barlow") {
                            loadGoogleFont(formatting.fontFamily);
                        }
                        overlayText.appendChild(textEl);
                    });
                }
            }

            // Recreate color table
            this.metroMapRecreateColorTable();

            // Update metroline ids with RAF for better performance
            requestAnimationFrame(() => {
                requestAnimationFrame(() => {
                    this.updateAllStationMetrolineIds();
                });
            });

        } catch (error) {
            console.error("Error importing metro map from JSON:", error);
            throw new Error(`Failed to import JSON data: ${error.message}`);
        }
    }
}
