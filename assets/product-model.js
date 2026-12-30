/**
 * Shopify's 3D viewer for a product model, shared by the product gallery
 * (assets/product-gallery.js) and the quick view (assets/quick-add.js).
 * Imported when a shopper opens a model, so it costs nothing before that.
 */

import { loadStylesheet } from '@theme/modal';

/** Shopify's styles for its 3D viewer controls, loaded with the first model */
const MODEL_UI_STYLES = 'https://cdn.shopify.com/shopifycloud/model-viewer-ui/assets/v1.0/model-viewer-ui.css';

/**
 * Add the controls to a <model-viewer> already in the page.
 * @param {HTMLElement} viewer
 * @returns {Promise<{ play?: () => void, pause?: () => void } | null>} null when it can't load
 */
export function startModel(viewer) {
  const stylesReady = loadStylesheet(MODEL_UI_STYLES);

  return new Promise((resolve) => {
    if (!window.Shopify?.loadFeatures) {
      resolve(null);
      return;
    }
    window.Shopify.loadFeatures([
      {
        name: 'model-viewer-ui',
        version: '1.0',
        onLoad: async (errors) => {
          if (errors) {
            resolve(null);
            return;
          }
          // Its controls are plain, full-size boxes until the styles are in
          await stylesReady;
          const ui = new window.Shopify.ModelViewerUI(viewer);
          // Its + and − buttons do nothing in a portrait frame: they cap the field of
          // view below the one the viewer starts with. The viewer's own zoom works.
          ui.zoom = (step) => viewer.zoom?.(step < 0 ? 4 : -4);
          ui.play?.();
          resolve(ui);
        },
      },
    ]);
  });
}
