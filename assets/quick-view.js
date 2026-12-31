/**
 * Quick view: a product in a large dialog, opened from a product card.
 *
 * - The dialog and its loading state come from snippets/quick-view-shell.liquid; it
 *   opens at once and sections/quick-view.liquid (Section Rendering API) fills it.
 * - Inside it, assets/product.js runs the options, price and quantity,
 *   assets/product-gallery.js the media and assets/quick-add.js the cart, as on
 *   the product page.
 * - Phones: a bottom sheet that also closes with a swipe down on its handle (assets/modal.js).
 *
 * Imported by assets/quick-add.js on first use, so it costs a page nothing.
 */

import { loadStylesheet, setupModal, styleUrl } from '@theme/modal';

const SECTION_ID = 'quick-view';
const STYLES = ['modal.css', 'product-card.css', 'product.css', 'quick-view.css'];
/** A prepared product is used within this time: stock and prices stay fresh */
const FRESH_MS = 30000;

/** @type {Map<string, { time: number, content: Promise<Element> }>} */
const prepared = new Map();

let dialog;
let body;
let skeleton;
let lastTrigger;
/** Counts openings, so a slow answer never fills a later one */
let opening = 0;

const loadStyles = () => Promise.all(STYLES.map((file) => loadStylesheet(styleUrl(file))));
const loadBehavior = () => Promise.all([import('@theme/product-gallery'), import('@theme/product')]);

/** @param {string} productUrl */
async function fetchContent(productUrl) {
  const url = new URL(productUrl, window.location.origin);
  url.searchParams.set('section_id', SECTION_ID);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Quick view request failed: ${response.status}`);
  const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
  const content = doc.querySelector('[data-vt-quick-view-content]');
  if (!content) throw new Error('Quick view content missing');
  return content;
}

/** @param {string} productUrl */
function getContent(productUrl) {
  const known = prepared.get(productUrl);
  if (known && Date.now() - known.time < FRESH_MS) return known.content;
  const content = fetchContent(productUrl);
  prepared.set(productUrl, { time: Date.now(), content });
  // A failed request is tried again next time
  content.catch(() => prepared.delete(productUrl));
  return content;
}

/** @param {string} productUrl */
export function prepareQuickView(productUrl) {
  loadStyles();
  loadBehavior().catch(() => {});
  getContent(productUrl).catch(() => {});
}

function getDialog() {
  if (dialog) return dialog;
  const template = document.querySelector('template[data-vt-quick-view-shell]');
  dialog = document.importNode(template.content, true).querySelector('dialog');
  body = dialog.querySelector('[data-vt-quick-view-body]');
  skeleton = [...body.children];

  dialog.addEventListener('close', async () => {
    opening += 1;
    const gallery = body.querySelector('[data-vt-gallery]');
    // Sound stops at once, not when the fade is over
    if (gallery) import('@theme/product-gallery').then(({ setupGallery }) => setupGallery(gallery).pauseOthers(null));
    const closed = opening;
    setTimeout(() => {
      if (closed === opening && !dialog.open) body.replaceChildren();
    }, 250);
    lastTrigger?.focus();
  });

  document.body.append(dialog);
  setupModal(dialog);
  return dialog;
}

/**
 * @param {HTMLElement} trigger
 * @param {{ x: number, y: number } | null} pointer
 */
export async function openQuickView(trigger, pointer) {
  const { productUrl } = trigger.dataset;
  const content = getContent(productUrl);
  const behavior = loadBehavior();
  const styles = loadStyles();
  opening += 1;
  const current = opening;

  try {
    await styles;
    if (current !== opening) return;

    const modal = getDialog();
    // The product's name until its title is there
    modal.removeAttribute('aria-labelledby');
    modal.setAttribute('aria-label', trigger.getAttribute('aria-label') ?? '');
    body.replaceChildren(...skeleton);
    body.setAttribute('aria-busy', 'true');
    lastTrigger = trigger;
    setupModal(modal).open({ pointer: pointer ?? undefined });

    const [element, [{ setupGallery }]] = await Promise.all([content, behavior]);
    prepared.delete(productUrl);
    if (current !== opening) return;

    body.replaceChildren(document.importNode(element, true));
    body.removeAttribute('aria-busy');
    modal.setAttribute('aria-labelledby', 'vt-quick-view-title');
    modal.removeAttribute('aria-label');
    const gallery = body.querySelector('[data-vt-gallery]');
    if (gallery) setupGallery(gallery);
  } catch {
    // Anything goes wrong: the product page
    if (current === opening) window.location.href = productUrl;
  }
}
