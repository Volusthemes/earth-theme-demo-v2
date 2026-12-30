/**
 * Product card actions: quick add / quick view modal and AJAX add to cart.
 *
 * - [data-vt-quick-add][data-product-url] buttons open a <dialog> whose content is
 *   server-rendered by sections/quick-add.liquid (Section Rendering API).
 * - form[data-vt-cart-form] (card buttons and the modal) add to cart without a
 *   page load; without JS they still submit normally.
 *
 * Loaded as a module, so it runs once however many cards include it.
 */

import { loadStylesheet, setupModal } from '@theme/modal';

const SECTION_ID = 'quick-add';
const DONE_MS = 2000;

let dialog;
let lastTrigger;
let fetchController;

/* ---------- Styles: loaded on first use only ---------- */

/**
 * Versioned URL from the import map (layout/theme.liquid), so a theme update
 * never gets a stale cached stylesheet; the plain asset URL as a fallback.
 * @param {string} file
 */
function styleUrl(file) {
  try {
    return import.meta.resolve(`@theme/${file}`);
  } catch {
    return new URL(file, import.meta.url).href;
  }
}

function ensureStyles() {
  // modal.css: the shared dialog shell; quick-add.css: the content
  return Promise.all([loadStylesheet(styleUrl('modal.css')), loadStylesheet(styleUrl('quick-add.css'))]);
}

/* ---------- Screen reader announcements for card buttons ---------- */

function announce(message) {
  let region = document.getElementById('vt-cart-announcer');
  if (!region) {
    region = document.createElement('div');
    region.id = 'vt-cart-announcer';
    region.setAttribute('role', 'status');
    region.style.cssText =
      'position:absolute;width:1px;height:1px;margin:-1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0;';
    document.body.append(region);
  }
  // Clear first so repeating the same message is announced again
  region.textContent = '';
  requestAnimationFrame(() => {
    region.textContent = message;
  });
}

/* ---------- Dialog ---------- */

/*
 * The shared modal shell (assets/modal.js): a viewport-sized transparent
 * <dialog>, the visible box in .vt-modal__panel, close on backdrop click and
 * the round close control outside the box.
 */
let panel;

function getDialog() {
  if (dialog) return dialog;

  dialog = document.createElement('dialog');
  dialog.className = 'vt-modal vt-quick-add';
  // Theme settings > Drawers > Style: Floating applies here too (class set in layout/theme.liquid)
  if (document.body.classList.contains('vt-panels-floating')) dialog.classList.add('vt-modal--floating');
  dialog.setAttribute('aria-labelledby', 'vt-quick-add-title');

  const sheet = document.createElement('div');
  sheet.className = 'vt-modal__sheet';
  panel = document.createElement('div');
  panel.className = 'vt-modal__panel';
  sheet.append(panel);
  dialog.append(sheet);

  dialog.addEventListener('close', () => {
    // A playing video stops at once, not when the fade is over
    panel.querySelectorAll('[data-vt-qa-stage] video').forEach((video) => video.pause());
    panel.querySelectorAll('[data-vt-qa-stage] iframe').forEach((frame) => frame.remove());
    // Empty the box once the close fade (assets/modal.css) has finished
    setTimeout(() => {
      if (!dialog.open) panel.replaceChildren();
    }, 250);
    // Return focus to the button that opened the modal
    lastTrigger?.focus();
  });

  document.body.append(dialog);
  setupModal(dialog);
  return dialog;
}

async function openQuickAdd(trigger, pointer) {
  const stylesReady = ensureStyles();
  fetchController?.abort();
  fetchController = new AbortController();

  const productUrl = trigger.dataset.productUrl;
  trigger.setAttribute('aria-busy', 'true');

  try {
    const url = new URL(productUrl, window.location.origin);
    url.searchParams.set('section_id', SECTION_ID);

    const response = await fetch(url, { signal: fetchController.signal });
    if (!response.ok) throw new Error(`Quick add request failed: ${response.status}`);

    const html = await response.text();
    const content = new DOMParser().parseFromString(html, 'text/html').querySelector('[data-vt-qa-content]');
    if (!content) throw new Error('Quick add content missing');

    await stylesReady;
    const modal = getDialog();
    panel.replaceChildren(content);
    lastTrigger = trigger;
    setupModal(modal).open({ pointer });
    initVariantPicker(content);
    initRichMedia(content);
  } catch (error) {
    if (error.name === 'AbortError') return;
    // Anything goes wrong: fall back to the product page
    window.location.href = productUrl;
  } finally {
    trigger.removeAttribute('aria-busy');
  }
}

/* ---------- Variant picker inside the modal ---------- */

function initVariantPicker(root) {
  const dataEl = root.querySelector('[data-vt-qa-variants]');
  if (!dataEl) return;

  const variants = JSON.parse(dataEl.textContent);
  const fieldsets = [...root.querySelectorAll('[data-vt-qa-option]')];
  const idInput = root.querySelector('[data-vt-qa-variant-id]');
  const priceEl = root.querySelector('[data-vt-qa-price]');
  const unitEl = root.querySelector('[data-vt-qa-unit]');
  const submit = root.querySelector('[data-vt-qa-submit]');
  const labels = root.querySelector('[data-vt-qa-price-labels]')?.content;
  const saleLabel = labels?.querySelector('[data-sale]')?.textContent ?? '';
  const regularLabel = labels?.querySelector('[data-regular]')?.textContent ?? '';

  const renderPrice = (variant) => {
    priceEl.replaceChildren();
    const sr = (text) => Object.assign(document.createElement('span'), { className: 'vt-quick-add__sr', textContent: text });

    if (variant.compare) {
      const compare = Object.assign(document.createElement('s'), { className: 'vt-quick-add__compare', textContent: variant.compare });
      priceEl.append(sr(saleLabel), document.createTextNode(`${variant.price} `), sr(regularLabel), compare);
    } else {
      priceEl.textContent = variant.price;
    }
  };

  const update = () => {
    const selected = fieldsets.map((fieldset) => {
      const checked = fieldset.querySelector('input:checked');
      const output = fieldset.querySelector('[data-vt-qa-selected]');
      if (checked && output) output.textContent = checked.value;
      return checked?.value;
    });

    const variant = variants.find((v) => v.options.every((value, index) => value === selected[index]));

    if (!variant) {
      submit.disabled = true;
      submit.textContent = submit.dataset.labelUnavailable;
      return;
    }

    idInput.value = variant.id;
    renderPrice(variant);
    // Markup from snippets/unit-price.liquid, empty when the variant has none
    if (unitEl) unitEl.innerHTML = variant.unit;
    submit.disabled = !variant.available;
    submit.textContent = variant.available ? submit.dataset.labelAdd : submit.dataset.labelSoldOut;
  };

  fieldsets.forEach((fieldset) => fieldset.addEventListener('change', update));
}

/* ---------- Videos and 3D models inside the modal ---------- */

/** One player at a time: a button opens its video or model, and closes it when pressed again. */
function initRichMedia(root) {
  const stage = root.querySelector('[data-vt-qa-stage]');
  if (!stage) return;
  const buttons = [...root.querySelectorAll('[data-vt-qa-media]')];

  root.querySelector('[data-vt-qa-rich]').addEventListener('click', async (event) => {
    const button = event.target.closest('[data-vt-qa-media]');
    if (!button) return;

    const opening = button.getAttribute('aria-expanded') !== 'true';
    buttons.forEach((item) => item.setAttribute('aria-expanded', String(opening && item === button)));
    stage.replaceChildren();
    stage.hidden = !opening;
    if (!opening) return;

    stage.dataset.type = button.dataset.vtQaMedia;
    stage.style.setProperty('--vt-media-ratio', button.style.getPropertyValue('--vt-media-ratio'));
    stage.append(button.nextElementSibling.content.cloneNode(true));
    stage.scrollIntoView({ block: 'nearest' });

    stage.querySelector('video')?.play().catch(() => {});
    const viewer = stage.querySelector('model-viewer');
    if (viewer) {
      const { startModel } = await import('@theme/product-model');
      await startModel(viewer);
    }
  });
}

/* ---------- AJAX add to cart ---------- */

/**
 * @param {HTMLFormElement} form
 * @param {HTMLElement | null} [submitter] the button pressed: the product page's
 *   sticky bar has its own button (form="…") and its own message line
 */
async function addToCart(form, submitter) {
  const button = submitter ?? form.querySelector('[type="submit"]');
  const status = (button.closest('[data-vt-sticky-bar]') ?? form).querySelector('[data-vt-cart-status]');
  const say = (message, isError = false) => {
    if (!status) return announce(message);
    status.toggleAttribute('data-error', isError);
    status.textContent = message;
  };

  button.disabled = true;
  button.setAttribute('aria-busy', 'true');

  try {
    // form.action is the localized /cart/add route; ".js" returns JSON
    const response = await fetch(`${form.action}.js`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
      body: new FormData(form),
    });
    const data = await response.json();

    if (!response.ok) {
      say(data.description || data.message || '', true);
      return;
    }

    say(form.dataset.vtAdded || status?.dataset.added || '');
    button.classList.add('is-done');
    setTimeout(() => button.classList.remove('is-done'), DONE_MS);

    // Let a cart drawer / cart count listen and refresh
    document.dispatchEvent(new CustomEvent('vt:cart:added', { detail: { item: data } }));
  } catch {
    // Network error: submit the form the classic way
    form.submit();
  } finally {
    button.disabled = false;
    button.removeAttribute('aria-busy');
  }
}

/* ---------- Event delegation (works for cards added later, e.g. new tab panels) ---------- */

document.addEventListener('click', (event) => {
  const trigger = event.target.closest('[data-vt-quick-add][data-product-url]');
  if (!trigger) return;
  event.preventDefault();
  // Keyboard "clicks" report 0,0: no starting point for the cursor then
  const pointer = event.detail > 0 ? { x: event.clientX, y: event.clientY } : null;
  openQuickAdd(trigger, pointer);
});

document.addEventListener('submit', (event) => {
  const form = event.target.closest('form[data-vt-cart-form]');
  if (!form) return;
  event.preventDefault();
  addToCart(form, event.submitter);
});
