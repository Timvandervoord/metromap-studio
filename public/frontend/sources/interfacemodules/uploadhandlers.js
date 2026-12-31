/**
 * @fileoverview File upload handlers for the metro map editor.
 * Supports uploading SVG maps, JSON project files, and logo/image files
 * with validation for file type, size, and format.
 */

import * as ui from './uifunctions.js?v=1.2.35';
import * as toolbar from './toolbar.js?v=1.2.35';

/**
 * Generic file upload handler with validation
 * @param {Event} e - File input change event
 * @param {Function} callback - Callback to process file content
 * @param {Object} options - Upload options (maxSize, allowedTypes, allowedExtensions)
 */
function handleFileUpload(e, callback, options = {}) {
  try {
    const fileInput = e.target;
    if (!fileInput || !fileInput.files || !fileInput.files[0]) {
      throw new Error(ui.t('i18n_error_no_file_selected'));
    }

    const file = fileInput.files[0];

    // File size validation (default 10MB limit)
    const maxSize = options.maxSize || 10 * 1024 * 1024; // 10MB
    if (file.size > maxSize) {
      throw new Error(ui.t('i18n_error_file_too_large', { max: `${Math.round(maxSize / 1024 / 1024)}MB` }));
    }

    // File type validation
    if (options.allowedTypes && !options.allowedTypes.includes(file.type)) {
      const allowedExtensions = options.allowedExtensions || ['svg', 'json'];
      const fileExtension = file.name.split('.').pop()?.toLowerCase();
      if (!allowedExtensions.includes(fileExtension)) {
        throw new Error(ui.t('i18n_error_file_type_not_allowed', { types: allowedExtensions.join(', ') }));
      }
    }

    // File name validation
    if (file.name.length > 255) {
      throw new Error(ui.t('i18n_error_file_name_too_long'));
    }

    const reader = new FileReader();

    reader.onerror = () => {
      ui.showAlert(ui.t('i18n_error_file_read_failed'), "danger");
    };

    reader.onload = (event) => {
      try {
        callback(event.target.result);
      } catch (callbackError) {
        ui.showAlert(ui.t('i18n_error_file_processing', { detail: callbackError.message }), "danger");
      }
    };

    reader.readAsText(file);
    fileInput.value = ""; // Reset input for re-upload
  } catch (error) {
    ui.showAlert(error.message, "danger");
  }
}

/**
 * Handles SVG map file uploads
 * @param {Event} e - File input change event
 * @param {Object} metromapApplication - Metro map application instance
 * @param {Function} generateColorButtons - Function to regenerate color buttons
 * @param {Function} addStationEditorHooks - Function to add station editor event hooks
 */
export function uploadMap(e, metromapApplication, generateColorButtons, addStationEditorHooks) {
  handleFileUpload(e, (result) => {
    if (!result || result.trim().length === 0) {
      throw new Error(ui.t('i18n_error_file_empty'));
    }
    metromapApplication.loadMap(result);
    generateColorButtons(metromapApplication);
    addStationEditorHooks();
  }, {
    allowedTypes: ['image/svg+xml', 'text/xml', 'application/xml'],
    allowedExtensions: ['svg', 'xml'],
    maxSize: 5 * 1024 * 1024 // 5MB for SVG files
  });
}

/**
 * Handles JSON file uploads
 * @param {Event} e - File input change event
 * @param {Object} metromapApplication - Metro map application instance
 * @param {Function} generateColorButtons - Function to regenerate color buttons
 * @param {Function} addStationEditorHooks - Function to add station editor event hooks
 */
export function uploadJSON(e, metromapApplication, generateColorButtons, addStationEditorHooks) {
  handleFileUpload(e, (result) => {
    if (!result || result.trim().length === 0) {
      throw new Error(ui.t('i18n_error_file_empty'));
    }

    // Validate JSON format
    try {
      JSON.parse(result);
    } catch (jsonError) {
      throw new Error(ui.t('i18n_error_invalid_json'));
    }
    
    metromapApplication.loadJSON(result);
    generateColorButtons(metromapApplication);
    addStationEditorHooks();
  }, {
    allowedTypes: ['application/json', 'text/json'],
    allowedExtensions: ['json'],
    maxSize: 25 * 1024 * 1024 // 25MB for JSON files (may contain embedded images)
  });
}

/**
 * Handles the map upload field, which takes both an SVG map and a JSON export:
 * a `.json` file (or JSON MIME type) goes to {@link uploadJSON}, anything else to
 * {@link uploadMap}, so one "upload map" entry point covers both formats.
 * @param {Event} e - File input change event
 * @param {Object} metromapApplication - Metro map application instance
 * @param {Function} generateColorButtons - Function to regenerate color buttons
 * @param {Function} addStationEditorHooks - Function to add station editor event hooks
 */
export function uploadMapOrJSON(e, metromapApplication, generateColorButtons, addStationEditorHooks) {
  const file = e.target?.files?.[0];
  const isJSON = !!file && (
    file.name.toLowerCase().endsWith('.json') || file.type === 'application/json' || file.type === 'text/json'
  );
  const handler = isJSON ? uploadJSON : uploadMap;
  handler(e, metromapApplication, generateColorButtons, addStationEditorHooks);
}

/**
 * Handles logo/image file uploads
 * @param {Event} e - File input change event
 * @param {Object} metromapApplication - Metro map application instance
 */
export function uploadLogo(e, metromapApplication) {
  try {
    const fileInput = e.target;

    if (!fileInput || !fileInput.files || !fileInput.files[0]) {
      throw new Error(ui.t('i18n_error_no_file_selected'));
    }

    const file = fileInput.files[0];

    // File type validation - only allow image files
    const allowedTypes = ['image/jpeg', 'image/jpg', 'image/png', 'image/gif', 'image/webp', 'image/svg+xml'];
    const allowedExtensions = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg'];

    if (!allowedTypes.includes(file.type)) {
      const fileExtension = file.name.split('.').pop()?.toLowerCase();
      if (!allowedExtensions.includes(fileExtension)) {
        throw new Error(ui.t('i18n_error_file_type_not_allowed', { types: allowedExtensions.join(', ') }));
      }
    }

    // File size validation (max 5MB for images)
    const maxSize = 5 * 1024 * 1024; // 5MB
    if (file.size > maxSize) {
      throw new Error(ui.t('i18n_error_file_too_large', { max: '5MB' }));
    }

    const reader = new FileReader();

    reader.onload = function (event) {
      metromapApplication.metroMapAddImage(event.target.result);
      toolbar.useTool('moveTool', metromapApplication);
    };

    reader.readAsDataURL(file);
    fileInput.value = "";
  } catch (error) {
    ui.showAlert(error.message, "danger");
  }
}

/**
 * Sets up upload event listeners
 * @param {Object} metromapApplication - Metro map application instance
 * @param {Function} generateColorButtons - Function to regenerate color buttons
 * @param {Function} addStationEditorHooks - Function to add station editor event hooks
 */
export function setupUploadListeners(metromapApplication, generateColorButtons, addStationEditorHooks) {
  // For upload JSON
  const uploadJSONField = document.getElementById("uploadJSON");
  if (uploadJSONField) {
    uploadJSONField.addEventListener("change", (e) => uploadJSON(e, metromapApplication, generateColorButtons, addStationEditorHooks));
  }
  
  const mapJSONButton = document.getElementById("uploadJSONButton");
  if (mapJSONButton) {
    mapJSONButton.addEventListener("click", () => {
      uploadJSONField?.click();
    });
  }

  // For upload map
  const uploadMapElement = document.getElementById("uploadMap");
  if (uploadMapElement) {
    uploadMapElement.addEventListener("change", (e) => uploadMapOrJSON(e, metromapApplication, generateColorButtons, addStationEditorHooks));
  }

  const mapUploadButton = document.getElementById("mapUploadButton");
  if (mapUploadButton) {
    mapUploadButton.addEventListener("click", () => {
      uploadMapElement?.click();
    });
  }

  const mapUploadButtonNav = document.getElementById("mapUploadButtonNav");
  if (mapUploadButtonNav) {
    mapUploadButtonNav.addEventListener("click", () => {
      uploadMapElement?.click();
    });
  }

  const mapUploadButtonSub = document.getElementById("mapUploadButtonSub");
  if (mapUploadButtonSub) {
    mapUploadButtonSub.addEventListener("click", () => {
      uploadMapElement?.click();
    });
  }

  // For upload button logo
  const logoUploadElement = document.getElementById("logoUpload");
  if (logoUploadElement) {
    logoUploadElement.addEventListener("change", (e) => uploadLogo(e, metromapApplication));
  }

  const logoUploadButton = document.getElementById("logoUploadButton");
  if (logoUploadButton) {
    logoUploadButton.addEventListener("click", () => {
      logoUploadElement?.click();
    });
  }

  const logoUploadButtonMenu = document.getElementById("logoUploadButtonMenu");
  if (logoUploadButtonMenu) {
    logoUploadButtonMenu.addEventListener("click", () => {
      logoUploadElement?.click();
    });
  }
}