/**
 * Filters drawer for collection (and later search) results.
 * Markup: sections/collection.liquid, snippets/facets-form.liquid,
 * snippets/facets-active.liquid. Styles: assets/modal.css, assets/drawer.css,
 * assets/facets.css (loaded when the drawer first opens).
 *
 * - Every change applies at once: the section is fetched through the Section
 *   Rendering API and the regions marked [data-vt-facets-region] are swapped,
 *   so the page doesn't reload. Price fields wait until typing pauses.
 * - The URL follows the filters (shareable, Back and Forward work).
 * - "View results" only closes the drawer: the results are already there.
 * - Without JavaScript the form, chips and pagination are plain links and a
 *   GET form, and command="show-modal" opens the drawer where supported.
 *
 * https://shopify.dev/docs/api/section-rendering
 */

import { loadStylesheet, setupModal } from '@theme/modal';

const PRICE_DELAY = 400;
const SPINNER_DELAY = 100;
const SPINNER_MIN = 300;

class Facets extends HTMLElement {
  #controller = null;
  #cache = new Map();
  #priceTimer = 0;
  #spinnerTimer = 0;
  #spinnerShownAt = 0;
  #styles = null;

  connectedCallback() {
    this.sectionId = this.dataset.sectionId;
    this.dialog = this.querySelector('dialog.vt-drawer');
    if (!this.sectionId || !this.dialog) return;

    this.addEventListener('click', this.#onClick);
    this.addEventListener('change', this.#onChange);
    this.addEventListener('input', this.#onInput);
    this.addEventListener('submit', this.#onSubmit);
    // Start loading the drawer styles as soon as the visitor heads for the button
    this.addEventListener('pointerover', this.#preload);
    this.addEventListener('focusin', this.#preload);
    window.addEventListener('popstate', this.#onPopState);
  }

  disconnectedCallback() {
    window.removeEventListener('popstate', this.#onPopState);
    this.#controller?.abort();
  }

  get form() {
    return this.dialog.querySelector('form[data-vt-facets-form]');
  }

  /* ---------- Drawer ---------- */

  #preload = (event) => {
    if (event.target.closest?.('[data-vt-facets-open]')) this.#loadStyles();
  };

  #loadStyles() {
    this.#styles ??= Promise.all((this.dataset.styles || '').split(' ').filter(Boolean).map(loadStylesheet));
    return this.#styles;
  }

  async #open(event) {
    // Cancel command="show-modal": open once the styles are in, through the modal shell
    event.preventDefault();
    const pointer = event.detail > 0 ? { x: event.clientX, y: event.clientY } : undefined;
    await this.#loadStyles();
    setupModal(this.dialog).open({ pointer });
  }

  /* ---------- Events ---------- */

  #onClick = (event) => {
    const opener = event.target.closest('[data-vt-facets-open]');
    if (opener) {
      this.#open(event);
      return;
    }

    const link = event.target.closest('a[href]');
    if (!link || event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;

    const isChip = link.closest('[data-vt-facets-region="active"]');
    const isClear = link.matches('[data-vt-facets-clear]');
    const isPage = link.closest('.vt-pagination');
    if (!isChip && !isClear && !isPage) return;

    const url = new URL(link.href, window.location.href);
    if (url.origin !== window.location.origin) return;

    event.preventDefault();
    this.#apply(url.searchParams.toString(), { scroll: Boolean(isPage), focusAfter: isChip ? link : null });
  };

  #onChange = (event) => {
    const field = event.target;

    // Sort dropdown in the toolbar: keep it in step with the drawer, no reload
    if (field instanceof HTMLSelectElement && field.name === 'sort_by') {
      event.stopPropagation();
      this.#setSort(field.value);
      this.#apply();
      return;
    }

    if (!this.form?.contains(field)) return;

    if (field.matches('[data-vt-facets-price-input]')) {
      // Leaving the field (or Enter) applies at once
      this.#syncRange(field);
      this.#apply();
      return;
    }

    if (field.matches('[data-vt-facets-range]')) return;
    if (field.name === 'sort_by') this.#syncSortLabel();
    this.#apply();
  };

  #onInput = (event) => {
    const field = event.target;
    if (field.matches('[data-vt-facets-range]')) {
      this.#rangeToField(field);
    } else if (field.matches('[data-vt-facets-price-input]')) {
      this.#syncRange(field);
    } else {
      return;
    }

    clearTimeout(this.#priceTimer);
    this.#priceTimer = setTimeout(() => this.#apply(), PRICE_DELAY);
  };

  #onSubmit = (event) => {
    if (event.target !== this.form) return;
    event.preventDefault();

    // A price still waiting to apply goes now; either way the results are on the page
    if (this.#priceTimer) this.#apply();
    this.dialog.close();
  };

  #onPopState = () => {
    this.#apply(window.location.search.slice(1), { push: false });
  };

  /* ---------- Price ---------- */

  #priceParts(element) {
    const box = element.closest('[data-vt-facets-price]');
    return {
      box,
      max: Number(box.dataset.max),
      fields: {
        min: box.querySelector('[data-vt-facets-price-input="min"]'),
        max: box.querySelector('[data-vt-facets-price-input="max"]'),
      },
      ranges: {
        min: box.querySelector('[data-vt-facets-range="min"]'),
        max: box.querySelector('[data-vt-facets-range="max"]'),
      },
    };
  }

  /** Slider moved: the thumbs can't cross, and the matching field follows */
  #rangeToField(range) {
    const { max, fields, ranges } = this.#priceParts(range);
    const side = range.dataset.vtFacetsRange;
    const low = Number(ranges.min.value);
    const high = Number(ranges.max.value);

    if (low > high) range.value = side === 'min' ? high : low;

    const value = Number(range.value);
    // The ends of the slider mean "no limit"
    fields[side].value = (side === 'min' && value === 0) || (side === 'max' && value === max) ? '' : String(value);
    this.#paintRange(range);
  }

  /** Field typed: the slider follows */
  #syncRange(field) {
    const { max, ranges } = this.#priceParts(field);
    const side = field.dataset.vtFacetsPriceInput;
    const value = field.value === '' ? (side === 'min' ? 0 : max) : Math.min(Math.max(Number(field.value), 0), max);
    ranges[side].value = String(value);
    this.#paintRange(field);
  }

  /** The filled part of the track, between the thumbs */
  #paintRange(element) {
    const { box, max, ranges } = this.#priceParts(element);
    if (!max) return;
    box.style.setProperty('--vt-range-start', `${(Number(ranges.min.value) / max) * 100}%`);
    box.style.setProperty('--vt-range-end', `${(Number(ranges.max.value) / max) * 100}%`);
  }

  /* ---------- Sort ---------- */

  #setSort(value) {
    const form = this.form;
    const radio = [...form.querySelectorAll('input[name="sort_by"]')].find((input) => input.value === value);
    if (radio) {
      radio.checked = true;
      this.#syncSortLabel();
    } else {
      const hidden = form.querySelector('input[type="hidden"][name="sort_by"]');
      if (hidden) hidden.value = value;
      else form.insertAdjacentHTML('afterbegin', '<input type="hidden" name="sort_by">');
      form.querySelector('input[type="hidden"][name="sort_by"]').value = value;
    }
  }

  #syncSortLabel() {
    const checked = this.form.querySelector('input[name="sort_by"]:checked');
    const summary = checked?.closest('details')?.querySelector('.vt-facets__summary-value');
    if (summary) summary.textContent = checked.dataset.label || '';

    const select = this.querySelector('.vt-collection__toolbar select[name="sort_by"]');
    if (select && checked) select.value = checked.value;
  }

  /* ---------- Request ---------- */

  /** Query string from the form; empty fields and the default sort order are left out */
  #params() {
    const form = this.form;
    const params = new URLSearchParams();
    for (const [name, value] of new FormData(form)) {
      if (value === '') continue;
      if (name === 'sort_by' && value === form.dataset.defaultSort) continue;
      params.append(name, String(value));
    }
    return params.toString();
  }

  #sectionUrl(search) {
    const params = new URLSearchParams(search);
    params.set('section_id', this.sectionId);
    return `${window.location.pathname}?${params}`;
  }

  /**
   * @param {string} [search] Query string without "?"; defaults to the form
   * @param {{ push?: boolean, scroll?: boolean, focusAfter?: Element | null }} [options]
   */
  async #apply(search = this.#params(), { push = true, scroll = false, focusAfter = null } = {}) {
    clearTimeout(this.#priceTimer);
    this.#priceTimer = 0;

    this.#controller?.abort();
    const controller = new AbortController();
    this.#controller = controller;

    const pageUrl = `${window.location.pathname}${search ? `?${search}` : ''}`;
    if (push && pageUrl !== `${window.location.pathname}${window.location.search}`) {
      window.history.pushState({ vtFacets: true }, '', pageUrl);
    }

    const focusIndex = focusAfter ? this.#chipIndex(focusAfter) : -1;
    this.#setLoading(true);

    try {
      const url = this.#sectionUrl(search);
      let html = this.#cache.get(url);
      if (!html) {
        const response = await fetch(url, { signal: controller.signal });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        html = await response.text();
        this.#cache.set(url, html);
      }
      if (controller.signal.aborted) return;

      this.#render(html);
      if (focusIndex > -1) this.#focusChip(focusIndex);
      if (scroll) this.#scrollToResults();
    } catch (error) {
      if (error.name === 'AbortError') return;
      // Network or server trouble: load the page the normal way
      window.location.assign(pageUrl);
    } finally {
      if (this.#controller === controller) {
        this.#controller = null;
        this.#setLoading(false);
      }
    }
  }

  /**
   * Spinner beside Close: only for slower responses (after 100ms), and then for
   * at least 300ms so it doesn't flicker. The results dim while busy.
   */
  #setLoading(loading) {
    const results = this.querySelector('[data-vt-facets-region="results"]');
    clearTimeout(this.#spinnerTimer);

    if (loading) {
      results?.setAttribute('aria-busy', 'true');
      if (!this.dialog.hasAttribute('data-loading')) {
        this.#spinnerTimer = setTimeout(() => {
          this.dialog.setAttribute('data-loading', '');
          this.#spinnerShownAt = performance.now();
        }, SPINNER_DELAY);
      }
      return;
    }

    results?.removeAttribute('aria-busy');
    if (!this.dialog.hasAttribute('data-loading')) return;
    const wait = Math.max(0, SPINNER_MIN - (performance.now() - this.#spinnerShownAt));
    this.#spinnerTimer = setTimeout(() => this.dialog.removeAttribute('data-loading'), wait);
  }

  /* ---------- Render ---------- */

  #render(html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');

    // Replaced content shows at once: no scroll-in animation on every filter change
    doc.querySelectorAll('[class*="vt-animate"]').forEach((element) => {
      element.classList.remove(...[...element.classList].filter((name) => name.startsWith('vt-animate')));
    });

    for (const current of this.querySelectorAll('[data-vt-facets-region]')) {
      const name = current.dataset.vtFacetsRegion;
      const next = doc.querySelector(`[data-vt-facets-region="${name}"]`);
      if (!next) continue;
      if (name === 'status') {
        current.dataset.text = next.dataset.text || '';
        continue;
      }
      current.replaceChildren(...next.childNodes);
    }

    this.#syncForm(doc.querySelector('form[data-vt-facets-form]'));
    this.#announce();
  }

  /**
   * Updates the drawer's fields in place, so focus, open groups and scroll
   * stay where they are. If the filters themselves changed, the form is
   * replaced and the groups the visitor closed stay closed.
   */
  #syncForm(next) {
    const form = this.form;
    if (!next || !form) return;

    const ids = (root) => [...root.querySelectorAll('[id]')].map((element) => element.id).join('|');
    if (ids(form) !== ids(next)) {
      const closed = [...form.querySelectorAll('details:not([open])')].map((details) => details.id);
      const open = [...form.querySelectorAll('details[open]')].map((details) => details.id);
      form.replaceChildren(...next.childNodes);
      for (const details of form.querySelectorAll('details')) {
        if (closed.includes(details.id)) details.open = false;
        if (open.includes(details.id)) details.open = true;
      }
      return;
    }

    for (const nextField of next.querySelectorAll('input[id]')) {
      const field = form.querySelector(`#${CSS.escape(nextField.id)}`);
      if (!field) continue;
      if (field.type === 'checkbox' || field.type === 'radio') {
        field.checked = nextField.hasAttribute('checked');
        field.disabled = nextField.hasAttribute('disabled');
      } else if (field !== document.activeElement) {
        field.value = nextField.getAttribute('value') ?? '';
      }
    }

    for (const nextText of next.querySelectorAll('[data-vt-facets-sync]')) {
      const text = form.querySelector(`[data-vt-facets-sync="${CSS.escape(nextText.dataset.vtFacetsSync)}"]`);
      if (text) text.textContent = nextText.textContent;
    }

    // Sliders follow the fields
    for (const field of form.querySelectorAll('[data-vt-facets-price-input]')) {
      if (field !== document.activeElement) this.#syncRange(field);
    }
    this.#syncSortLabel();
  }

  /** Live region inside the drawer while it's open (the page is inert then), else on the page */
  #announce() {
    const page = this.querySelector('[data-vt-facets-region="status"]');
    const text = page?.dataset.text || '';
    const target = this.dialog.open ? this.dialog.querySelector('[data-vt-facets-status]') : page;
    if (!target) return;
    // Cleared first, so the same count is announced again
    target.textContent = '';
    requestAnimationFrame(() => {
      target.textContent = text;
    });
  }

  /* ---------- Focus and scroll ---------- */

  #chipIndex(link) {
    return [...this.querySelectorAll('[data-vt-facets-region="active"] a')].indexOf(link);
  }

  /** After removing a chip: the chip now in its place, else the Filters button */
  #focusChip(index) {
    const links = [...this.querySelectorAll('[data-vt-facets-region="active"] .vt-facets__chip')];
    const target = links[Math.min(index, links.length - 1)] || this.querySelector('[data-vt-facets-open]');
    target?.focus();
  }

  #scrollToResults() {
    const target = this.querySelector('.vt-collection__toolbar') || this;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    target.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
  }
}

if (!customElements.get('vt-facets')) {
  customElements.define('vt-facets', Facets);
}
