/**
 * @fileoverview Import/export functionality for metro map data. Supports JSON
 * serialization/deserialization with validation, SVG extraction, PNG conversion
 * via canvas rendering, share link generation, and remote content retrieval.
 */
import * as config from '../config.js?v=1.2.35';
import { sanitizeMapContent } from '../common.js?v=1.2.35';

/**
 * Cache of fetched Google Fonts CSS with embedded base64 woff2 data.
 * Keyed by font family name. Persists for the page lifetime to avoid re-fetching.
 * @type {Map<string, string>}
 */
const fontCssCache = new Map();

/**
 * Embed @font-face rules directly into an SVG string for self-contained rendering.
 *
 * Detects all font-family attributes used in the SVG, fetches their Google Fonts
 * CSS with woff2 URLs, downloads each woff2 file as base64, and injects the
 * complete @font-face rules into a <defs><style> block in the SVG.
 *
 * This ensures fonts render correctly when the SVG is loaded as an image
 * (via data: URL) in Safari and other browsers that don't inherit the parent
 * document's CSS fonts in canvas rendering.
 *
 * @param {string} svgString - The raw SVG markup string.
 * @returns {Promise<string>} The SVG string with embedded @font-face rules.
 */
export async function embedFontsInSvg(svgString) {
  // Extract all font-family values from the SVG
  const fontMatches = svgString.matchAll(/font-family="([^"]+)"/g);
  const fonts = new Set();
  for (const match of fontMatches) {
    // Clean up font name (remove quotes, fallback fonts)
    const font = match[1].replace(/['"]/g, '').split(',')[0].trim();
    if (font && font !== 'serif' && font !== 'sans-serif' && font !== 'monospace') {
      fonts.add(font);
    }
  }

  if (fonts.size === 0) return svgString;

  const fontFaceRules = [];

  for (const fontFamily of fonts) {
    try {
      // Check cache first
      if (fontCssCache.has(fontFamily)) {
        fontFaceRules.push(fontCssCache.get(fontFamily));
        continue;
      }

      // Fetch Google Fonts CSS with woff2 format
      const cssUrl = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(fontFamily)}:ital,wght@0,400;0,600;0,700;1,400;1,600;1,700&display=swap`;
      const cssRes = await fetch(cssUrl);
      if (!cssRes.ok) continue;

      let css = await cssRes.text();

      // Replace each url() with base64-encoded font data
      const urlMatches = [...css.matchAll(/url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\)/g)];
      for (const urlMatch of urlMatches) {
        try {
          const fontRes = await fetch(urlMatch[1]);
          if (!fontRes.ok) continue;
          const buffer = await fontRes.arrayBuffer();
          const bytes = new Uint8Array(buffer);
          let binary = '';
          for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
          const base64 = btoa(binary);
          const mimeType = urlMatch[1].includes('.woff2') ? 'font/woff2' : 'font/woff';
          css = css.replace(urlMatch[0], `url(data:${mimeType};base64,${base64})`);
        } catch {
          // Skip individual font file failures
        }
      }

      fontCssCache.set(fontFamily, css);
      fontFaceRules.push(css);
    } catch {
      // Skip fonts that can't be fetched (e.g. system fonts)
    }
  }

  if (fontFaceRules.length === 0) return svgString;

  // Inject @font-face rules into existing <defs> or create a new one
  const styleContent = `<style type="text/css">${fontFaceRules.join('\n')}</style>`;
  if (svgString.includes('<defs>')) {
    return svgString.replace('<defs>', `<defs>${styleContent}`);
  }
  return svgString.replace(/(<svg[^>]*>)/, `$1<defs>${styleContent}</defs>`);
}

/**
 * Class for handling the import and export functionalities of a metromap design.
 */
export default class MetromapImportExport {

  /**
   * Fetches canvas content from a given URL.
   * 
   * @param {string} url - The URL of the canvas.
   * @returns {Promise<string>} - A promise resolving to the sanitized SVG content.
   * @throws Will throw an error if the request fails.
   */
  async getCanvasFromUrl(url) {
    try {
      let response = await fetch(url);
      if (!response.ok) {
        // Create specific error based on status code
        const errorMessage = this.getErrorMessageForStatus(response.status, response.statusText, url);
        const error = new Error(errorMessage);
        error.name = 'NetworkError';
        error.status = response.status;
        error.url = url;
        throw error;
      }

      let svgContent = await response.text();
      try {
        return sanitizeMapContent(svgContent);
      } catch (sanitizeError) {
        const error = new Error(`Invalid SVG content from URL: ${url}. ${sanitizeError.message}`);
        error.name = 'SanitizationError';
        error.url = url;
        error.cause = sanitizeError;
        throw error;
      }
    } catch (error) {
      // Re-throw with additional context if it's a network/fetch error
      if (error.name === 'TypeError' && error.message.includes('fetch')) {
        const networkError = new Error(`Network error loading map from: ${url}. Check internet connection or file path.`);
        networkError.name = 'NetworkError';
        networkError.url = url;
        networkError.cause = error;
        throw networkError;
      }
      
      // Re-throw our custom errors as-is
      if (error.name === 'NetworkError' || error.name === 'SanitizationError') {
        throw error;
      }
      
      // Unknown error - wrap with context
      const unknownError = new Error(`Unexpected error loading map from: ${url}. ${error.message}`);
      unknownError.name = 'UnknownError';
      unknownError.url = url;
      unknownError.cause = error;
      throw unknownError;
    }
  }

  /**
   * Gets a user-friendly error message based on HTTP status code.
   * @private
   * @param {number} status - The HTTP status code.
   * @param {string} statusText - The HTTP status text.
   * @param {string} url - The URL that produced the error.
   * @returns {string} A human-readable error message.
   */
  getErrorMessageForStatus(status, statusText, url) {
    switch (status) {
      case 404:
        return `Map file not found: ${url}. Please check the file path.`;
      case 403:
        return `Access denied to map file: ${url}. Check file permissions.`;
      case 500:
      case 502:
      case 503:
        return `Server error loading map from: ${url}. Try again later.`;
      case 0:
        return `Network error: Cannot reach ${url}. Check internet connection.`;
      default:
        return `HTTP ${status} error loading map from: ${url}. ${statusText}`;
    }
  }

  /**
   * Extracts and sanitizes the SVG content of the map.
   * 
   * @param {Object} map - The map object containing the canvas content.
   * @returns {string} - The sanitized SVG content.
   */
  getSVG(map) {
    let metrokaartContent = map.getCanvasContent(true);
    return sanitizeMapContent(metrokaartContent);
  }

  /**
   * Converts the map content to a PNG image.
   * 
   * @param {Object} map - The map object containing the canvas content.
   * @returns {Promise<string>} - A promise resolving to the PNG data URL.
   */
  getPng(map) {
    return new Promise(async (resolve, reject) => {
      let canvas = null;
      let img = null;

      try {
        const svgData = this.getSVG(map);
        if (!svgData) {
          throw new Error("No SVG data available for PNG conversion");
        }

        // Embed @font-face rules directly in the SVG for cross-browser support
        // (Safari doesn't inherit parent document CSS fonts in canvas rendering)
        const svgWithFonts = await embedFontsInSvg(svgData);

        img = new Image();

        const svgBase64 = btoa(unescape(encodeURIComponent(svgWithFonts)));
        const dataUrl = `data:image/svg+xml;base64,${svgBase64}`;

        // Set up cleanup timeout as fallback
        const cleanupTimeout = setTimeout(() => {
          reject(new Error("PNG conversion timeout"));
        }, 30000); // 30 second timeout

        img.onload = () => {
          try {
            clearTimeout(cleanupTimeout);
            canvas = document.createElement("canvas");
            const context = canvas.getContext("2d");

            if (!context) {
              throw new Error("Could not get canvas 2D context");
            }

            context.imageSmoothingQuality = "high";
            context.textRendering = "geometricPrecision";

            canvas.width = img.width * 2;
            canvas.height = img.height * 2;

            context.fillStyle = "white";
            context.fillRect(0, 0, canvas.width, canvas.height);
            context.drawImage(img, 0, 0, canvas.width, canvas.height);

            const pngDataUrl = canvas.toDataURL("image/png");

            // Clean up resources
            canvas = null;
            img = null;

            resolve(pngDataUrl);
          } catch (error) {
            reject(error);
          }
        };

        img.onerror = (error) => {
          clearTimeout(cleanupTimeout);
          reject(new Error("Failed to load SVG image for PNG conversion: " + error));
        };

        img.src = dataUrl;
      } catch (error) {
        reject(error);
      }
    });
  }

  /**
   * Downloads the metro map as a JSON file with proper resource cleanup.
   *
   * @param {Object} map - The metromap object.
   * @param {string} [filename="metromap.json"] - The desired filename for the downloaded JSON file.
   */
  getJSON(map, filename = "metromap") {
    let blob = null;
    let url = null;
    let link = null;
    
    try {
      // Generate the JSON data from the map
      const jsonData = map.toJSON();
      if (!jsonData) {
        throw new Error("No JSON data available from map");
      }

      // Convert JSON object to a string
      const jsonString = JSON.stringify(jsonData, null, 2); // Pretty-print with 2 spaces
      if (!jsonString || jsonString === '{}') {
        throw new Error("Generated JSON data is empty");
      }

      // Create a Blob with JSON content
      blob = new Blob([jsonString], { type: "application/json" });
      url = URL.createObjectURL(blob);

      // Create a download link
      link = document.createElement("a");
      link.href = url;
      link.download = filename + ".json";
      link.style.display = 'none'; // Hide the link
      document.body.appendChild(link);

      // Programmatically click the link to trigger the download
      link.click();

      // Clean up with proper timing to ensure download starts
      setTimeout(() => {
        if (link && link.parentNode) {
          document.body.removeChild(link);
        }
        if (url) {
          URL.revokeObjectURL(url);
        }
      }, 100);
    } catch (error) {
      // Clean up resources on error
      if (link && link.parentNode) {
        document.body.removeChild(link);
      }
      if (url) {
        URL.revokeObjectURL(url);
      }
      console.error("Error downloading the JSON file:", error);
      throw new Error("Could not generate the JSON file for download: " + error.message);
    }
  }

  /**
   * Imports a JSON string, validates it, and updates the provided map object.
   * 
   * @param {Object} map - The metromap object to be updated.
   * @param {string} jsonString - The JSON string representing the metro map.
   * @returns {boolean} - True if the import succeeds.
   * @throws Will throw an error if the JSON string is invalid, the validation fails, or the map cannot be updated.
   */
  importJSON(map, jsonString) {
    try {
      // Parse the JSON string into an object
      const jsonData = JSON.parse(jsonString);

      // Validate the parsed JSON data
      this.validateJSON(jsonData);

      // Pass the validated JSON data to the map's import method
      if (typeof map.fromJSON !== "function") {
        throw new Error("The map object does not support importing from JSON.");
      }

      map.fromJSON(jsonData); // Update the map with the imported data
      return true; // Indicate success
    } catch (error) {
      console.error("Error importing JSON:", error);
      throw new Error(`Failed to import JSON. Validation or parsing error: ${error.message}`);
    }
  }

  /**
   * Validates the structure and content of a metro map JSON.
   *
   * @param {Object} map - The metro map JSON object.
   * @throws Will throw an error if validation fails, with details about all issues.
   * @returns {boolean} - Returns true if the map is valid.
   */
  validateJSON(map) {
    const errors = [];
    const validOrientations = [0, 45, 90, 135, 180, 225, 270, 315]; // Allowed orientations

    // Validate general map structure
    if (!map.title || typeof map.title !== "string") {
      errors.push("The map must have a 'title'.");
    }
    if (!map.dimensions || typeof map.dimensions.width !== "number" || typeof map.dimensions.height !== "number") {
      errors.push("The map must have valid 'dimensions' with 'width' and 'height'.");
    }

    // An exported empty map has a size and an empty list of lines. Anything else without
    // stations and lines is not a map, and importing it would replace the user's drawing.
    const hasStations = Array.isArray(map.stations) && map.stations.length > 0;
    const hasMetrolines = Array.isArray(map.metroLines) && map.metroLines.length > 0;
    const hasDimensions = typeof map.dimensions?.width === "number" && typeof map.dimensions?.height === "number";
    if (!hasStations && !hasMetrolines) {
      if (hasDimensions && Array.isArray(map.metroLines)) return true;
      throw new Error("The file does not contain a metro map.");
    }

    // Validate metrolines if stations are present
    const metrolineIDs = new Set();
    if (hasStations && !hasMetrolines) {
      errors.push("The map must have at least one metroline if stations are present.");
    } else {
      map.metroLines.forEach((metroline, index) => {
        if (!metroline.metroLineId) errors.push(`Metroline at index ${index} must have an 'id'.`);
        // Name and target group may be empty (the target group is optional in the
        // legend editor) or missing (fromJSON falls back to a placeholder), so an
        // export of our own always imports again
        if (metroline.name !== undefined && typeof metroline.name !== "string") {
          errors.push(`Metroline at index ${index} must have a text 'name'.`);
        }
        if (metroline.targetGroup !== undefined && typeof metroline.targetGroup !== "string") {
          errors.push(`Metroline at index ${index} must have a text 'target group'.`);
        }
        if (!metroline.color || typeof metroline.color.r !== "number" || typeof metroline.color.g !== "number" || typeof metroline.color.b !== "number") {
          errors.push(`Metroline at index ${index} must have a valid 'color' (R, G, B).`);
        }
        if (!Array.isArray(metroline.segments) || metroline.segments.length === 0) {
          errors.push(`Metroline at index ${index} must have at least one 'segment'.`);
        } else {
          metroline.segments.forEach((segment, segIndex) => {
            if (!segment.start || typeof segment.start.x !== "number" || typeof segment.start.y !== "number") {
              errors.push(`Segment at index ${segIndex} of metroline at index ${index} must have valid 'start' coordinates.`);
            }
            if (!segment.end || typeof segment.end.x !== "number" || typeof segment.end.y !== "number") {
              errors.push(`Segment at index ${segIndex} of metroline at index ${index} must have valid 'end' coordinates.`);
            }
          });
        }
        if (metroline.metroLineId) metrolineIDs.add(metroline.metroLineId);
      });
    }

    // Validate stations
    if (hasStations) {
      map.stations.forEach((station, index) => {
        if (!station.name) errors.push(`Station at index ${index} must have a 'name'.`);
        if (!station.type) errors.push(`Station at index ${index} must have a 'type'.`);
        if (!station.position || typeof station.position.x !== "number" || typeof station.position.y !== "number") {
          errors.push(`Station at index ${index} must have valid 'position' coordinates.`);
        }
        if (typeof station.orientation !== "number" || !validOrientations.includes(station.orientation)) {
          errors.push(`Station at index ${index} must have a valid 'orientation' (one of ${validOrientations.join(", ")}).`);
        }
        if (!station.shape) errors.push(`Station at index ${index} must have a 'shape'.`);
        if (station.shape === "connection" && (typeof station.width !== "number" || station.width <= 0)) {
          errors.push(`Station at index ${index} with 'connection' shape must have a valid 'width'.`);
        }
        if (!Array.isArray(station.metroLines) || station.metroLines.length === 0) {
          errors.push(`Station at index ${index} must have at least one associated 'metroline'.`);
        } else {
          station.metroLines.forEach((id) => {
            if (!metrolineIDs.has(id)) {
              errors.push(`Station at index ${index} references non-existent metroline ID '${id}'.`);
            }
          });
        }
      });
    }

    // Final validation results
    if (errors.length > 0) {
      throw new Error(`Validation failed with the following issues:\n- ${errors.join("\n- ")}`);
    }
    return true;
  }


}