/**
 * @fileoverview Configuration constants for the MetroMap Designer engine.
 *
 * Defines default values for metroline colors, tool settings, canvas sizes,
 * station appearance, grid layout, legend formatting, text styles, and
 * SVG sanitization allowlists. These values can be overridden per-organization
 * via `configOverrides` in {@link MetroMapEngine.mount}.
 *
 * @module config
 * @copyright 2024 Tim van der Voord
 * @license AGPL-3.0-only
 */

// Copyright (C) 2024 Tim van der Voord
//
// This file may be distributed under the terms of the GNU AGPLv3 license.

/**
 * Global application configuration.
 * Contains metroline color palette, tool definitions, canvas sizes, i18n settings,
 * SVG sanitization allowlists, and editable element lookups.
 * @type {Object}
 */
export let applicationConfig = {
    metrolineColors : [
        "rgb(240, 137, 0)",
        "rgb(227, 32, 23)",
        "rgb(0, 120, 42)",
        "rgb(0, 152, 212)",
        "rgb(0, 54, 136)",
        "rgb(243, 169, 187)",
        "rgb(255, 211, 0)",
        "rgb(160, 165, 169)",
        "rgb(105, 80, 161)",
        "rgb(155, 0, 86)",
        "rgb(0, 164, 167)",
        "rgb(164, 90, 42)",
      ],
    toolSettings : {
        stationTool: { shape: "normal", cursor: "arrow" },
        textEditTool: { cursor: "text" },
        transferStationTool: { shape: "connection", cursor: "arrow" },
        normalStationTool: { shape: "normal", cursor: "arrow" },
        startStationTool: { shape: "start", cursor: "arrow" },
        endStationTool: { shape: "end", cursor: "arrow" },
        connectionStationTool: { shape: "connection", cursor: "arrow" },
        eraserTool: { cursor: "eraser" },
        moveTool: { cursor: "default" },
      },
      maxStateStackSize : 30,
      toleranceMetrolineDetection : 10,
      // View-only mode (shared map links): the map renders but no editing
      // listeners are attached. Set via MetroMapEngine.mount() overrides.
      viewOnly: false,
      appName: "MetroMap design studio",
      appVersion: "release 2026.12.31.2",
      defaultLanguage: "nl",
      languageSelector: "languageSelector",
      canvasSizes: [
        { width: 1440, height: 960 },
        { width: 1920, height: 1440 },
        { width: 2560, height: 1920 },
      ],
      METROMAP_DESIGNER_MAP_TAGS : [
        "svg", "animate", "circle", "clippath", "cursor", "defs", "desc", "ellipse", "filter",
        "font-face", "g", "glyph", "image", "line", "marker", "mask", "metadata",
        "path", "pattern", "polygon", "polyline", "rect", "stop", "symbol", "text", "textpath",
        "tspan", "style", "view", "a", "title"
      ],
      METROMAP_DESIGNER_MAP_ATTRIBUTES : [
        "alignment-baseline", "cx", "cy", "class", "d", "dx", "dy", "fill", "font-family", "font-size",
        "font-style", "font-weight", "fx", "fy", "gradientTransform", "gradientUnits", "height", "href", "id",
        "marker-end", "marker-mid", "marker-start", "offset", "opacity", "pathLength",
        "patternContentUnits", "patternUnits", "points", "preserveAspectRatio", "r", "rx", "ry",
        "rotate", "spreadMethod", "stop-color", "stop-opacity", "stroke", "stroke-dasharray",
        "stroke-linecap", "stroke-linejoin", "stroke-miterlimit", "stroke-opacity", "stroke-width",
        "style", "text-anchor", "transform", "version", "viewBox", "width", "x", "x1", "x2", "xmlns",
        "y", "y1", "y2", "xlink:href", "xmlns:xlink", "stationshapesize", "stationshapeorientation",
        "stationshapetype", "metrolineid", "stationorientation", "position", "dominant-baseline",
        "version", "encoding", "metromapversion", "stationshapeorientation", "stationshapelinewidth",
        "data-generated"
      ],
      // Editable element lookups (Sets for O(1) performance)
      EDITABLE_ELEMENT_IDS: new Set(["academyName", "titleText", "legenda", "legendaStations", "svgLogo"]),
      EDITABLE_TEXT_IDS: new Set(["academyName", "titleText1", "titleText2"]),
      EDITABLE_TEXT_CLASSES: new Set(["metroLineName", "metroLineTargetGroup", "legendaStationItemSymbol", "legendaStationItemName", "legendaText", "legendaLineText", "customText"])
}

/** Grid overlay configuration (size, color, visibility) and line direction snapping. */
export const gridConfig = {
  size: 10,
  thickness: 1,
  lineColor: "lightgrey",
  displayed: true,
  // Boundary in degrees between the straight and the 45-degree zone while
  // drawing. At 22.5 the three directions are divided evenly, so a line simply
  // snaps to whichever of horizontal / 45 / vertical is closest. Raise it to
  // make horizontal and vertical stickier; must stay below 45.
  lineDirectionSnapAngle: 22.5
};

/** Metroline drawing defaults (thickness, default color). */
export const metrolineConfig = {
  thickness: 20,
  defaultColor: "rgb(240, 137, 0)"
};

/** Legend box layout and typography settings. Padding values are derived from metroline thickness. */
export const legendaConfig = {
  legendaFontSize         : 14,
  legendaFontWeight       : 600,
  legendaFontColor        : "white",
  legendaFont             : "Barlow",
  numberOfItemsPerColom   : 5,

  // Padding values
  boxPaddingX : metrolineConfig.thickness * 0.75,
  boxPaddingY : metrolineConfig.thickness * 0.625,
  boxHeight : metrolineConfig.thickness * 1.25,
  linePaddingY : metrolineConfig.thickness * 2,
  linePaddingX : 10,
  colomLinePaddingTop : 20,
  textOffset : metrolineConfig.thickness * 0.25
};

/**
 * Station-type legend layout, typography, and default items.
 * Geometry constants are derived from the original hand-drawn block in
 * defaultCanvas.svg so a rendered 4-item legend is visually identical to it.
 * The item list itself is per-map data (see metromapStationLegenda) — these
 * `defaultItems` are only used when a canvas contains no legend to adopt.
 */
export let stationLegendConfig = {
    title: "Legenda",
    maxItems: 12,
    fontFamily: "Barlow",
    fontWeight: 500,
    headerFontSize: 12,
    itemFontSize: 10,
    symbolColor: "#FFFFFF",
    symbolBoxFill: "#000000",
    strokeColor: "#000000",
    strokeWidth: 2,

    // Vertical layout
    paddingY: 8.35,               // top/bottom padding inside the pill
    itemSpacing: 20.35,           // vertical distance between item baselines
    baselineOffset: 12.16,        // text baseline offset from the top of an item row

    // Symbol box (small rounded square behind the one-character symbol)
    symbolBoxX: 41.3,
    symbolBoxWidth: 14.9,
    symbolBoxHeight: 14.9,
    symbolBoxRounding: 3,
    symbolBoxBaselineOffset: 9.9, // box top sits this far above the item baseline

    // Horizontal layout
    labelX: 59.5,
    labelPaddingRight: 12,
    headerX: 44.45,
    headerY: -7.67,               // header baseline sits above the pill top edge
    minWidth: 190.6,
    maxRounding: 49.05,           // pill corner radius cap (half the original 4-item height)

    // Items used when a canvas has no station legend to adopt
    defaultItems: [
        { symbol: "w", label: "Workshop" },
        { symbol: "e", label: "E-learning" },
        { symbol: "m", label: "Masterclass" },
        { symbol: "*", label: "Overig" },
    ],
};

/** Default property values for newly created stations. */
export let stationDefaultConfig = {
        name : "Stationsnaam",
        type : "w",
        date : "Maandag 1 januari 2000 | 00:00",
        description : "beschrijving",
        link : "",
        metrolineid : "metrolinergb2401370",
        orientation : 315,
        shape : "normal",
        size : 20,
        width : 2,
        x : 0,
        y : 0
}
/** Station visual appearance: fonts, colors, radii, stroke widths, and text/type offset rules. */
export let stationVisualConfig = {

    // Font settings
    stationFont: "Barlow",
    stationFontSize: 14,
    stationDateFontSize: 12,
    stationNameFontWeight: "600",
    stationDateFontWeight: "300",
    stationTypeFontWeight: "600",
    stationTypeFontColor: "rgb(255, 255, 255)",
    stationNameFontColor: "rgb(0, 0, 0)",

    // Station name splitting over multiple lines
    stationMaxNameCharLength: 30, // Maximum characther length of a station before newline
    stationNameLineHeight: 14,  // Distance between station name lines

    // Radius and stroke settings normal, end and start stations
    stationNormalRadius: 10,  // Radius for normal station
    stationStartEndRadius: 20, // Radius for start and endstations
    stationStartEndStrokeWidth: 8, // Stroke size start and endstations
    stationNormalStrokeWidth: 8, // Stroke size normal stations

    // Colors
    stationNormalInsideColor:"rgb(255, 255, 255)",
    stationConnectionColorInside: "rgb(255, 255, 255)",
    stationTypeRectColor: "rgb(0, 0, 0)",
    stationStartEndInsideColor: "rgb(255, 255, 255)",
    stationConnectionColor: "rgb(0, 0, 0)",

    // Margins and offsets for the linkbutton
    stationButtonMarginHeight: 5,
    stationButtonMarginWidth: 65,
    stationButtonOffsetX: metrolineConfig.thickness,

    // Type rectangle settings
    stationTypeTextOffset: { x: 10, y: 14 },
    stationTypeBoxWidth: 20,
    stationTypeBoxHeight: 20,
    stationTypeRounding: 5,

    // Offsets for text and type 
    stationTextOffsetConfig: {
        normal: 60,          // Base offset for normal shapes (default alignment)
        connection: 80,      // Offset for "start" and "end" shapes inversed
        startEnd: 60,      // Offset for "start" and "end" shapes inversed
    },
    stationTypeOffsetConfig: {
        normal: 20,           // Base offset for normal shapes (type position)
        connection: 40,      // Offset for "start" and "end" shapes inversed
        startEnd: 20,      // Offset for "start" and "end" shapes inversed
        yOffset: metrolineConfig.thickness / 2    // by default half the metroline thickness
    },
};

/** Default title text formatting (font, size, weight, color). */
export let titleTextConfig = {
    fontFamily: "Barlow",
    fontSize: 40,
    fontWeight: "600",
    fontStyle: "normal",
    fill: "rgb(0, 0, 0)"
};

/** Default subtitle text formatting (font, size, weight, color). */
export let subTitleTextConfig = {
    fontFamily: "Barlow",
    fontSize: 30,
    fontWeight: "600",
    fontStyle: "normal",
    fill: "rgb(160, 165, 169)"
};

/** Default formatting for custom text elements placed on the canvas. */
export let customTextDefaults = {
    fontFamily: "Barlow",
    fontSize: 16,
    fontWeight: "400",
    fontStyle: "normal",
    fill: "rgb(0, 0, 0)"
};

/** Available fonts for the text format popover (can be overridden per org via configOverrides). */
export let availableFonts = [
    "Arial", "Verdana", "Georgia", "Times New Roman", "Courier New",
    "Trebuchet MS", "Comic Sans MS",
    "Barlow", "Roboto", "Open Sans", "Lato", "Montserrat",
    "Poppins", "Raleway", "Nunito", "Inter", "Work Sans"
];

/** System fonts that don't need to be loaded via Google Fonts. */
export const systemFonts = new Set([
    "Arial", "Verdana", "Georgia", "Times New Roman", "Courier New",
    "Trebuchet MS", "Comic Sans MS"
]);