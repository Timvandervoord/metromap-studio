/**
 * @fileoverview Station-type legend component for metro maps. Manages the
 * `#legendaStations` SVG group: a rounded "pill" listing the station types
 * (one-character symbol + label) available on the map. Unlike the hand-drawn
 * block it replaces, this class renders the legend programmatically so items
 * can be added, removed, and renamed, and serializes its state to the map JSON.
 *
 * The DOM is the source of truth: the class can fully reconstruct itself from
 * an existing `#legendaStations` group — both the legacy hand-drawn block from
 * defaultCanvas.svg (and org canvases derived from it) and a previously
 * generated block (e.g. restored from an undo snapshot).
 *
 * @module metromapdesigner/classes/stationlegenda
 * @see metromapdesigner/classes/legenda — the equivalent class for metrolines
 */
import * as helpers from '../common.js?v=1.2.35';
import * as config from '../config.js?v=1.2.35';

/**
 * Class representing the station-type legend of a metro map.
 * Handles adopting existing legend markup, rendering items dynamically,
 * and (de)serializing legend state for persistence.
 */
export default class metromapStationLegenda {
    metromap;      // Reference to the map object
    group;         // Reference to the SVG group element (#legendaStations)
    title;         // Legend header text
    items = [];    // Legend items: [{ symbol, label }]
    anchorX = 0;   // X position of the pill's top-left corner on the canvas
    anchorY = 0;   // Y position of the pill's top-left corner on the canvas

    /**
     * Constructor for metromapStationLegenda. Adopts whatever legend markup is
     * present in the given group (hand-drawn or generated) and re-renders it.
     *
     * @param {Object} map - Reference to the metro map object.
     * @param {SVGGElement} legendaStationsGroup - Reference to the `#legendaStations` group element.
     */
    constructor(map, legendaStationsGroup) {
        this.metromap = map;
        this.group = legendaStationsGroup;

        this.adopt();
        this.render();
    }

    /**
     * Reads title, items, and anchor position from the current DOM content of
     * the legend group. Handles both the legacy hand-drawn block (absolute
     * coordinates, no transform) and generated blocks (relative coordinates
     * plus a translate transform): the anchor is the group's translate offset
     * plus the pill position derived from the header text in local coordinates.
     */
    adopt() {
        const cfg = config.stationLegendConfig;

        // Title
        this.title = this.group.querySelector(".legendaText")?.textContent ?? cfg.title;

        // Items — empty result means a canvas without a legend: use defaults
        this.items = [...this.group.querySelectorAll(".legendaStationItem")].map((item) => ({
            symbol: item.querySelector(".legendaStationItemSymbol")?.textContent ?? "",
            label: item.querySelector(".legendaStationItemName")?.textContent ?? "",
        }));
        if (this.items.length === 0) {
            this.items = cfg.defaultItems.map((item) => ({ ...item }));
        }

        // Anchor = group translate (0,0 when absent) + pill top-left in local coordinates
        const [translateX, translateY] = helpers.getTranslate(this.group);
        const local = this.deriveLocalAnchor();
        this.anchorX = translateX + local.x;
        this.anchorY = translateY + local.y;
    }

    /**
     * Derives the pill's top-left corner in the group's local coordinate
     * system from the header (or first label) text position. Works on a
     * detached SVG because it only parses attributes. For generated blocks
     * this returns (0,0) since their content is drawn relative to the anchor.
     *
     * @private
     * @returns {{x: number, y: number}} Pill top-left in local coordinates.
     */
    deriveLocalAnchor() {
        const cfg = config.stationLegendConfig;

        // Preferred: the header text position minus its configured offset
        const headerPosition = this.getTextPosition(this.group.querySelector(".legendaText"));
        if (headerPosition) {
            return { x: headerPosition.x - cfg.headerX, y: headerPosition.y - cfg.headerY };
        }

        // Fallback: the first item label position minus its configured offset
        const labelPosition = this.getTextPosition(this.group.querySelector(".legendaStationItemName"));
        if (labelPosition) {
            return {
                x: labelPosition.x - cfg.labelX,
                y: labelPosition.y - cfg.paddingY - cfg.baselineOffset,
            };
        }

        // Last resort: bounding box (requires a rendered SVG; zeros when detached)
        try {
            const bbox = this.group.getBBox();
            if (bbox.width > 0 || bbox.height > 0) {
                return { x: bbox.x, y: bbox.y };
            }
        } catch {
            // Detached SVG — no layout information available
        }
        return { x: 0, y: 0 };
    }

    /**
     * Extracts the (x, y) position of an SVG text element from its transform
     * attribute (`matrix(...)` or `translate(...)`) or its x/y attributes.
     *
     * @private
     * @param {SVGTextElement|null} element - The text element to inspect.
     * @returns {{x: number, y: number}|null} The position, or null if none found.
     */
    getTextPosition(element) {
        if (!element) return null;

        const transform = element.getAttribute("transform") || "";

        const matrixMatch = /matrix\(([^)]+)\)/.exec(transform);
        if (matrixMatch) {
            const values = matrixMatch[1].trim().split(/[\s,]+/).map(Number);
            if (values.length >= 6 && values.every((value) => !Number.isNaN(value))) {
                return { x: values[4], y: values[5] };
            }
        }

        const translateMatch = /translate\(([^)]+)\)/.exec(transform);
        if (translateMatch) {
            const values = translateMatch[1].trim().split(/[\s,]+/).map(Number);
            if (values.length >= 1 && !Number.isNaN(values[0])) {
                return { x: values[0], y: values[1] || 0 };
            }
        }

        if (element.hasAttribute("x") || element.hasAttribute("y")) {
            const x = Number(element.getAttribute("x") || 0);
            const y = Number(element.getAttribute("y") || 0);
            if (!Number.isNaN(x) && !Number.isNaN(y)) {
                return { x, y };
            }
        }

        return null;
    }

    /**
     * Renders the legend from its current state (title, items, anchor).
     * Clears the group and rebuilds it with coordinates relative to a
     * translate transform, so the whole block stays draggable and survives
     * canvas resizes via updateDefaultElementPositions(). The pill width is
     * fitted to the longest label via getBBox() (falls back to the configured
     * minimum width when the SVG is not rendered).
     */
    render() {
        const cfg = config.stationLegendConfig;

        // Clear all children
        while (this.group.firstChild) {
            this.group.removeChild(this.group.firstChild);
        }

        // Anchor the group; data-generated marks the block as programmatically rendered
        helpers.updateTranslate(this.group, this.anchorX, this.anchorY);
        this.group.setAttribute("data-generated", "1");

        const itemCount = this.items.length;
        const height = 2 * cfg.paddingY + itemCount * cfg.itemSpacing;
        const rounding = Math.min(height / 2, cfg.maxRounding);

        // Pill background — width is fitted after the labels are measured below
        const pill = helpers.createSvgElement("rect", {
            x: 0,
            y: 0,
            width: cfg.minWidth,
            height: height,
            rx: rounding,
            ry: rounding,
            fill: "none",
            stroke: cfg.strokeColor,
            "stroke-width": cfg.strokeWidth,
            class: "legendaStationsBox",
        });
        this.group.appendChild(pill);

        // Header
        const header = helpers.createSvgElement("text", {
            x: cfg.headerX,
            y: cfg.headerY,
            "font-family": cfg.fontFamily,
            "font-weight": cfg.fontWeight,
            "font-size": `${cfg.headerFontSize}px`,
            class: "legendaText",
        });
        header.textContent = this.title;
        this.group.appendChild(header);

        // Items
        const labelElements = [];
        this.items.forEach((item, index) => {
            const baseline = cfg.paddingY + index * cfg.itemSpacing + cfg.baselineOffset;
            const itemGroup = helpers.createSvgElement("g", { class: "legendaStationItem" });

            const symbolBox = helpers.createSvgElement("rect", {
                x: cfg.symbolBoxX,
                y: baseline - cfg.symbolBoxBaselineOffset,
                width: cfg.symbolBoxWidth,
                height: cfg.symbolBoxHeight,
                rx: cfg.symbolBoxRounding,
                ry: cfg.symbolBoxRounding,
                fill: cfg.symbolBoxFill,
                class: "legendaStationItemBox",
            });

            const symbol = helpers.createSvgElement("text", {
                x: cfg.symbolBoxX + cfg.symbolBoxWidth / 2,
                y: baseline,
                "text-anchor": "middle",
                fill: cfg.symbolColor,
                "font-family": cfg.fontFamily,
                "font-weight": cfg.fontWeight,
                "font-size": `${cfg.itemFontSize}px`,
                class: "legendaStationItemSymbol",
            });
            symbol.textContent = item.symbol;

            const label = helpers.createSvgElement("text", {
                x: cfg.labelX,
                y: baseline,
                "font-family": cfg.fontFamily,
                "font-weight": cfg.fontWeight,
                "font-size": `${cfg.itemFontSize}px`,
                class: "legendaStationItemName",
            });
            label.textContent = item.label;
            labelElements.push(label);

            itemGroup.appendChild(symbolBox);
            itemGroup.appendChild(symbol);
            itemGroup.appendChild(label);
            this.group.appendChild(itemGroup);
        });

        // Fit the pill width to the longest label
        let maxLabelWidth = 0;
        labelElements.forEach((label) => {
            try {
                maxLabelWidth = Math.max(maxLabelWidth, label.getBBox().width);
            } catch {
                // Detached SVG — keep the minimum width
            }
        });
        const width = Math.max(cfg.minWidth, cfg.labelX + maxLabelWidth + cfg.labelPaddingRight + rounding);
        pill.setAttribute("width", width);
    }

    /**
     * Re-reads title, items, and anchor from the DOM and re-renders.
     * Used after inline SVG text edits so the pill resizes to the new content
     * and the class state stays in sync with what the user typed.
     */
    syncFromDom() {
        this.adopt();
        this.render();
    }

    /**
     * Gets a copy of the legend items.
     * @returns {Array<{symbol: string, label: string}>} The legend items.
     */
    getItems() {
        return this.items.map((item) => ({ ...item }));
    }

    /**
     * Replaces the legend items and re-renders. Items are sanitized: symbols
     * are truncated to one character, completely empty rows are dropped, and
     * the list is capped at the configured maximum.
     *
     * @param {Array<{symbol: string, label: string}>} items - The new legend items.
     */
    setItems(items) {
        this.items = (Array.isArray(items) ? items : [])
            .map((item) => ({
                symbol: String(item?.symbol ?? "").charAt(0),
                label: String(item?.label ?? ""),
            }))
            .filter((item) => item.symbol !== "" || item.label !== "")
            .slice(0, config.stationLegendConfig.maxItems);
        this.render();
    }

    /**
     * Gets the legend header text.
     * @returns {string} The legend title.
     */
    getTitle() {
        return this.title;
    }

    /**
     * Sets the legend header text and re-renders.
     * @param {string} title - The new legend title.
     */
    setTitle(title) {
        this.title = String(title ?? "");
        this.render();
    }

    /**
     * Adds a legend item and re-renders.
     *
     * @param {string} symbol - One-character symbol shown on stations of this type.
     * @param {string} label - Descriptive label for the type.
     * @returns {boolean} True if added, false when the maximum item count is reached.
     */
    add(symbol, label) {
        if (this.items.length >= config.stationLegendConfig.maxItems) {
            return false;
        }
        this.items.push({
            symbol: String(symbol ?? "").charAt(0),
            label: String(label ?? ""),
        });
        this.render();
        return true;
    }

    /**
     * Removes the legend item at the given index and re-renders.
     * Stations that use the removed type keep their type value.
     *
     * @param {number} index - Index of the item to remove.
     * @returns {boolean} True if the item existed and was removed.
     */
    remove(index) {
        if (!Number.isInteger(index) || index < 0 || index >= this.items.length) {
            return false;
        }
        this.items.splice(index, 1);
        this.render();
        return true;
    }

    /**
     * Serializes the legend to a plain object for persistence in the map JSON.
     * Reads from the DOM so inline text edits and drag repositioning are
     * always captured, even without an explicit setItems()/render() call.
     *
     * @returns {{title: string, position: {x: number, y: number}, items: Array<{symbol: string, label: string}>}}
     */
    toJSON() {
        const [x, y] = helpers.getTranslate(this.group);
        return {
            title: this.group.querySelector(".legendaText")?.textContent ?? this.title,
            position: { x, y },
            items: [...this.group.querySelectorAll(".legendaStationItem")].map((item) => ({
                symbol: item.querySelector(".legendaStationItemSymbol")?.textContent ?? "",
                label: item.querySelector(".legendaStationItemName")?.textContent ?? "",
            })),
        };
    }

    /**
     * Restores the legend from a serialized object (as produced by {@link toJSON})
     * and re-renders. Ignores invalid input; missing fields keep current values.
     * An empty items array is valid (the user removed every type).
     *
     * @param {Object} data - Serialized legend data.
     * @param {string} [data.title] - Legend header text.
     * @param {{x: number, y: number}} [data.position] - Pill top-left position on the canvas.
     * @param {Array<{symbol: string, label: string}>} [data.items] - Legend items.
     */
    fromJSON(data) {
        if (!data || typeof data !== "object") return;

        if (typeof data.title === "string") {
            this.title = data.title;
        }
        if (Number.isFinite(data.position?.x) && Number.isFinite(data.position?.y)) {
            this.anchorX = data.position.x;
            this.anchorY = data.position.y;
        }
        // setItems() re-renders — pass current items when the field is absent
        this.setItems(Array.isArray(data.items) ? data.items : this.items);
    }
}
