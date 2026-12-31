/**
 * Product page: variant picker, quantity and buy buttons (sections/product.liquid).
 * Also runs Quick add and the quick view (sections/quick-add.liquid, quick-view.liquid),
 * which use the same hooks.
 *
 * - Picking an option value asks the Section Rendering API for this section with
 *   the chosen option values (?option_values=…&section_id=…), then swaps every
 *   [data-vt-product-region] (price, picker, Add to cart…) with the fresh markup.
 *   The server works out availability, prices and quantity rules, so the page
 *   never shows a state Liquid wouldn't.
 * - The hidden variant id in each product form follows, the URL gets ?variant=,
 *   and a vt:variant:change event lets other parts (gallery, sticky bar) follow.
 * - Quantity buttons respect the variant's quantity rules; Add to cart shows the
 *   running total (price × quantity).
 * - Sticky Add to cart bar: shows while the buy buttons are off screen.
 * - Gift cards: the recipient fields are sent only when "send as a gift" is on.
 *
 * Loaded as a module, so it runs once however many product sections a page has.
 */

const controllers = new WeakMap();

/* ---------- Money ---------- */

/**
 * Shopify money format ("${{amount}}", "{{amount_with_comma_separator}} €"…).
 * @param {number} cents
 * @param {string} format
 */
function formatMoney(cents, format) {
  const group = (amount, decimals, thousands, decimal) => {
    const [whole, fraction] = (amount / 100).toFixed(decimals).split('.');
    const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, thousands);
    return fraction ? `${grouped}${decimal}${fraction}` : grouped;
  };

  return format.replace(/\{\{\s*(\w+)\s*\}\}/, (_, key) => {
    switch (key) {
      case 'amount_no_decimals':
        return group(cents, 0, ',', '.');
      case 'amount_with_comma_separator':
        return group(cents, 2, '.', ',');
      case 'amount_no_decimals_with_comma_separator':
        return group(cents, 0, '.', ',');
      case 'amount_with_apostrophe_separator':
        return group(cents, 2, "'", '.');
      case 'amount_no_decimals_with_space_separator':
        return group(cents, 0, ' ', '.');
      case 'amount_with_space_separator':
        return group(cents, 2, ' ', ',');
      case 'amount_with_period_and_space_separator':
        return group(cents, 2, ' ', '.');
      default:
        return group(cents, 2, ',', '.');
    }
  });
}

/* ---------- Quantity and total ---------- */

/** @param {HTMLInputElement} input */
function clampQuantity(input) {
  const min = Number(input.min) || 1;
  const max = input.max ? Number(input.max) : Infinity;
  const step = Number(input.step) || 1;
  let value = Math.round(Number(input.value));
  if (!Number.isFinite(value) || value < min) value = min;
  if (value > max) value = max;
  // Quantity rules: a multiple of the increment, counted from the minimum
  value = min + Math.round((value - min) / step) * step;
  if (value > max) value -= step;
  input.value = String(Math.max(min, value));
}

/** @param {HTMLElement} root a [data-vt-product] section */
function updateTotals(root) {
  const format = root.dataset.moneyFormat || '${{amount}}';
  root.querySelectorAll('[data-vt-product-form]').forEach((form) => {
    const button = form.querySelector('[data-vt-add-button]');
    const total = button?.querySelector('[data-vt-total]');
    if (!total) return;
    const quantity = Number(form.querySelector('[data-vt-quantity-input]')?.value) || 1;
    total.textContent = formatMoney(Number(button.dataset.price) * quantity, format);
  });
}

/* ---------- Tooltips of the option values ---------- */

/**
 * A tooltip sits centered over its swatch or button. Near an edge that would cut it
 * off (the screen, or the box of Quick add and the quick view) it moves just enough.
 * @param {Element | null | undefined} label
 */
function placeTooltip(label) {
  const tooltip = label?.querySelector(':scope > .vt-tooltip');
  if (!tooltip) return;
  const box = label.closest('.vt-quick-view__scroll, .vt-modal__panel')?.getBoundingClientRect();
  const from = Math.max(0, box?.left ?? 0) + 4;
  const to = Math.min(document.documentElement.clientWidth, box?.right ?? Infinity) - 4;
  const { left, width } = label.getBoundingClientRect();
  const center = left + width / 2;
  // offsetWidth: its real width, also while it is still growing in
  const half = tooltip.offsetWidth / 2;
  const shift = Math.max(from - (center - half), Math.min(0, to - (center + half)));
  tooltip.style.setProperty('--vt-tooltip-shift', `${Math.round(shift)}px`);
}

document.addEventListener('pointerover', (event) => {
  if (event.target instanceof Element) placeTooltip(event.target.closest('[data-vt-option] label'));
});
document.addEventListener('focusin', (event) => {
  if (event.target instanceof Element && event.target.matches('[data-vt-option] input')) {
    placeTooltip(event.target.nextElementSibling);
  }
});

/* ---------- Variant change ---------- */

/** @param {HTMLElement} picker */
function selectedOptionValueIds(picker) {
  return [...picker.querySelectorAll('[data-vt-option]')]
    .map((option) => {
      const select = option.querySelector('select');
      const chosen = select ? select.selectedOptions[0] : option.querySelector('input:checked');
      return chosen?.dataset.optionValueId;
    })
    .filter(Boolean);
}

/**
 * Swap each marked region for its fresh version, keeping keyboard focus on the
 * same control (the radio the shopper just picked is replaced too).
 * @param {HTMLElement} root
 * @param {Document} doc
 */
function swapRegions(root, doc) {
  const focusedId = root.contains(document.activeElement) ? document.activeElement.id : '';

  root.querySelectorAll('[data-vt-product-region]').forEach((region) => {
    const key = region.dataset.vtProductRegion;
    const fresh = doc.querySelector(`[data-vt-product-region="${CSS.escape(key)}"]`);
    if (!fresh) return;

    // An open tooltip stays open on the replaced control until the pointer moves
    const hoveredId = region.querySelector('label:hover > .vt-tooltip')?.parentElement.htmlFor;
    const next = document.importNode(fresh, true);
    const hovered = hoveredId ? next.querySelector(`label[for="${CSS.escape(hoveredId)}"]`) : null;
    if (hovered) {
      hovered.setAttribute('data-vt-tooltip-hold', '');
      document.addEventListener('pointermove', () => hovered.removeAttribute('data-vt-tooltip-hold'), { once: true });
    }
    region.replaceWith(next);
    placeTooltip(hovered);
  });

  const target = focusedId ? document.getElementById(focusedId) : null;
  if (target && document.activeElement !== target) target.focus({ preventScroll: true });
}

/**
 * @param {HTMLElement} root
 * @param {Document} doc
 */
function syncQuantityRules(root, doc) {
  root.querySelectorAll('[data-vt-quantity-input]').forEach((input) => {
    const fresh = doc.getElementById(input.id);
    if (!fresh) return;
    for (const attribute of ['min', 'max', 'step']) {
      if (fresh.hasAttribute(attribute)) input.setAttribute(attribute, fresh.getAttribute(attribute));
      else input.removeAttribute(attribute);
    }
    clampQuantity(input);
  });
}

/**
 * Screen readers: say the new price or status, only when it differs from the previous
 * variant's. The option value itself is already read out by the picker.
 * @param {HTMLElement} root
 * @param {{ announcement: string }} variant
 */
function announceChange(root, variant) {
  const status = root.querySelector('[data-vt-product-status]');
  const previous = JSON.parse(root.querySelector('[data-vt-product-variant]').textContent);
  if (status && variant.announcement !== previous.announcement) status.textContent = variant.announcement;
}

/**
 * @param {HTMLElement} root
 * @param {HTMLElement} picker
 */
async function changeVariant(root, picker) {
  controllers.get(root)?.abort();
  const controller = new AbortController();
  controllers.set(root, controller);

  const url = new URL(root.dataset.productUrl, window.location.origin);
  url.searchParams.set('option_values', selectedOptionValueIds(picker).join(','));
  url.searchParams.set('section_id', root.dataset.sectionId);

  const details = root.querySelector('.vt-product__details');
  details?.setAttribute('aria-busy', 'true');

  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error(`Variant request failed: ${response.status}`);
    const doc = new DOMParser().parseFromString(await response.text(), 'text/html');

    const variantData = doc.querySelector('[data-vt-product-variant]');
    const variant = variantData ? JSON.parse(variantData.textContent) : null;
    if (!variant) throw new Error('Variant data missing');

    swapRegions(root, doc);
    syncQuantityRules(root, doc);

    const canBuy = variant.available && !variant.unavailable;

    // Every product form in the section (buy buttons, Shop Pay Installments)
    root.querySelectorAll('form input[type="hidden"][name="id"]').forEach((input) => {
      // Combine with: those forms add other products
      if (input.closest('[data-vt-combine]')) return;
      if (input.value === String(variant.id)) return;
      input.value = String(variant.id);
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });

    root.querySelectorAll('[data-vt-payment-button]').forEach((payment) => {
      payment.hidden = !canBuy;
    });

    // An error in the sticky bar was about the previous variant
    const barStatus = root.querySelector('[data-vt-sticky-bar] [data-vt-cart-status]');
    if (barStatus) barStatus.textContent = '';

    announceChange(root, variant);
    root.querySelector('[data-vt-product-variant]').textContent = variantData.textContent;
    updateTotals(root);

    // Quick add and the quick view leave the address of the page behind them alone
    if (!variant.unavailable && !root.closest('dialog')) {
      const pageUrl = new URL(window.location.href);
      pageUrl.searchParams.set('variant', variant.id);
      window.history.replaceState(window.history.state, '', pageUrl);
    }

    document.dispatchEvent(
      new CustomEvent('vt:variant:change', { detail: { sectionId: root.dataset.sectionId, variant } })
    );
  } catch (error) {
    if (error.name === 'AbortError') return;
    // Anything goes wrong: load the page for the chosen values
    url.searchParams.delete('section_id');
    window.location.href = url.href;
  } finally {
    if (controllers.get(root) === controller) details?.removeAttribute('aria-busy');
  }
}

/* ---------- Event delegation ---------- */

document.addEventListener('change', (event) => {
  const target = event.target;
  if (!(target instanceof HTMLElement)) return;
  const root = target.closest('[data-vt-product]');
  if (!root) return;

  // Variant picker
  // (only its options: the size guide and Find my size sit inside it too)
  const picker = target.closest('[data-vt-option]')?.closest('[data-vt-variant-picker]');
  if (picker) {
    const chosen = target instanceof HTMLSelectElement ? target.selectedOptions[0] : target;
    // Combined listings: another product page holds this value
    const productUrl = chosen?.dataset.productUrl;
    if (productUrl && productUrl !== root.dataset.productUrl) {
      window.location.href = productUrl;
      return;
    }
    // Show the picked value right away; the server render follows
    const output = target.closest('[data-vt-option]')?.querySelector('[data-vt-option-selected]');
    if (output && target instanceof HTMLInputElement) output.textContent = target.value;
    changeVariant(root, picker);
    return;
  }

  // Quantity typed in
  if (target.matches('[data-vt-quantity-input]')) {
    clampQuantity(target);
    updateTotals(root);
    return;
  }

  if (target.matches('[data-vt-gift-card-toggle]')) syncGiftCard(target);
});

/**
 * Gift card recipient: the fields go with the form only while "send as a gift"
 * is ticked, and the email is required then. Without JavaScript the fields
 * always post and Shopify ignores them unless the box is ticked.
 * @param {HTMLInputElement} toggle
 */
function syncGiftCard(toggle) {
  const fields = toggle.closest('[data-vt-gift-card-recipient]')?.querySelector('[data-vt-gift-card-fields]');
  if (!fields) return;
  fields.querySelectorAll('input, textarea').forEach((field) => {
    field.disabled = !toggle.checked;
  });
  const email = fields.querySelector('input[type="email"]');
  if (email) email.required = toggle.checked;
  const offset = fields.querySelector('[data-vt-timezone-offset]');
  if (offset) offset.value = String(new Date().getTimezoneOffset());
}

function initGiftCards(scope = document) {
  scope.querySelectorAll('[data-vt-gift-card-toggle]').forEach(syncGiftCard);
}

/* ---------- Sticky Add to cart bar ---------- */

/**
 * Shows the bar while the buttons it stands in for are off screen, until the last
 * part of the footer comes into view: it would cover the links there. It moves to
 * the end of the section: the details column can be sticky, which would trap the
 * bar under the sections that follow.
 */
function initStickyBars(scope = document) {
  scope.querySelectorAll('[data-vt-sticky-bar]').forEach((bar) => {
    const root = bar.closest('[data-vt-product]');
    // The row stays in the page on a variant change; the button in it is replaced
    const row = bar.previousElementSibling?.querySelector('.vt-buy-buttons__row');
    if (!root || !row) return;
    root.append(bar);

    // The footer's Bottom bar, or whatever comes last when the footer has none
    const pageEnd =
      document.querySelector('.vt-footer-bottom') ??
      [...document.querySelectorAll('.shopify-section-group-footer-group')].pop();

    let offScreen = false;
    let atEnd = false;
    // Never hide the bar under the keyboard focus
    const update = () =>
      bar.classList.toggle('is-visible', (offScreen && !atEnd) || Boolean(bar.querySelector(':focus-visible')));
    bar.addEventListener('focusout', () => requestAnimationFrame(update));

    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.target === row) offScreen = !entry.isIntersecting;
        else atEnd = entry.isIntersecting;
      });
      update();
    });
    observer.observe(row);
    if (pageEnd) observer.observe(pageEnd);
  });
}

function init(scope = document) {
  initGiftCards(scope);
  initStickyBars(scope);
}

init();
// Theme editor: a section re-rendered after a setting change
document.addEventListener('shopify:section:load', (event) => init(event.target));

document.addEventListener('input', (event) => {
  const target = event.target;
  if (!(target instanceof HTMLInputElement) || !target.matches('[data-vt-quantity-input]')) return;
  const root = target.closest('[data-vt-product]');
  if (root) updateTotals(root);
});

document.addEventListener('click', (event) => {
  const button = event.target instanceof Element ? event.target.closest('[data-vt-quantity-step]') : null;
  if (!button) return;
  const input = button.closest('[data-vt-quantity]')?.querySelector('[data-vt-quantity-input]');
  const root = button.closest('[data-vt-product]');
  if (!input || !root) return;

  if (Number(button.dataset.vtQuantityStep) > 0) input.stepUp();
  else input.stepDown();
  clampQuantity(input);
  updateTotals(root);
});
