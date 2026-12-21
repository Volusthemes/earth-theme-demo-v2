/**
 * Search suggestions (snippets/search-suggestions.liquid).
 *
 * The search field on the page is a plain form. Clicking it, typing in it or
 * pressing Down opens the dialog: its own field sits exactly over the page's
 * field and takes focus, so the backdrop can dim everything else. Closing
 * copies the words back to the page's field.
 *
 * - Empty field: recent searches (this browser only, localStorage), Popular
 *   searches, and the collections and products from Theme settings.
 * - While typing: "Search for …", recent searches that start with the words,
 *   suggested searches and products from the Predictive Search API
 *   (sections/predictive-search.liquid), and "View all N results" with the
 *   number from sections/search-count.liquid. Requests wait for a short pause
 *   in typing, older ones are cancelled, and answers are kept per search.
 * - Combobox: the field keeps focus; Up and Down move aria-activedescendant
 *   through the options and Enter opens the active one.
 *
 * Modal shell (backdrop, round close, Esc, focus): assets/modal.js.
 */

import { loadStylesheet, setupModal } from '@theme/modal';

const STORAGE_KEY = 'vt-recent-searches';
const RECENT_SAVED = 5;
const RECENT_SHOWN = 3;
const MATCHES_SHOWN = 3;
const SKELETON_ROWS = 4;
const DELAY = 200;
const desktop = window.matchMedia('(min-width: 750px)');

/** @returns {string[]} */
function readRecent() {
  try {
    const list = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
    return Array.isArray(list) ? list.filter((term) => typeof term === 'string' && term.trim()) : [];
  } catch {
    return [];
  }
}

/** @param {string[]} list */
function writeRecent(list) {
  try {
    if (list.length) localStorage.setItem(STORAGE_KEY, JSON.stringify(list.slice(0, RECENT_SAVED)));
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Private browsing or storage turned off: recent searches just aren't kept
  }
}

/** @param {string} term */
function rememberSearch(term) {
  const clean = term.trim().replace(/\s+/g, ' ');
  if (!clean) return;
  const key = clean.toLowerCase();
  writeRecent([clean, ...readRecent().filter((item) => item.toLowerCase() !== key)]);
}

/** @param {string} template @param {string} terms */
const fill = (template, terms) => template.replace('[terms]', terms);

class SearchSuggestions {
  /** @param {HTMLDialogElement} dialog */
  constructor(dialog) {
    this.dialog = dialog;
    this.form = dialog.querySelector('form');
    this.input = dialog.querySelector('[data-vt-suggest-input]');
    this.clearButton = dialog.querySelector('[data-vt-suggest-clear]');
    this.clearLabel = this.clearButton?.getAttribute('aria-label');
    this.box = dialog.querySelector('[data-vt-suggest-box]');
    this.start = dialog.querySelector('[data-vt-suggest-start]');
    this.results = dialog.querySelector('[data-vt-suggest-results]');
    this.queryList = dialog.querySelector('[data-vt-suggest-query-list]');
    this.searchOption = dialog.querySelector('[data-vt-suggest-search]');
    this.productList = dialog.querySelector('[data-vt-suggest-product-list]');
    this.empty = dialog.querySelector('[data-vt-suggest-empty]');
    this.none = dialog.querySelector('[data-vt-suggest-none]');
    this.viewAll = dialog.querySelector('[data-vt-suggest-view-all]');
    this.status = dialog.querySelector('[data-vt-suggest-status]');
    this.recentGroup = dialog.querySelector('[data-vt-suggest-recent]');
    this.recentList = dialog.querySelector('[data-vt-suggest-recent-list]');
    this.templates = {
      recent: dialog.querySelector('template[data-vt-suggest-recent-row]'),
      match: dialog.querySelector('template[data-vt-suggest-match-row]'),
      skeleton: dialog.querySelector('template[data-vt-suggest-skeleton]'),
    };
    this.showRecent = dialog.hasAttribute('data-recent');
    this.cache = new Map();
    this.controller = null;
    this.timer = 0;
    this.optionCount = 0;
    this.source = null;
    this.ready = false;
    this.styles = null;

    this.modal = setupModal(dialog);
    this.listen();
  }

  /** Stylesheets for the dialog, loaded once. Opening waits for them only the first time. */
  preload() {
    this.styles ??= Promise.all((this.dialog.dataset.styles || '').split(' ').filter(Boolean).map(loadStylesheet)).then(
      () => {
        this.ready = true;
      }
    );
    return this.styles;
  }

  /**
   * @param {HTMLInputElement} source - The page's search field
   * @param {{ x: number, y: number }} [pointer]
   */
  async open(source, pointer) {
    if (this.dialog.open) return;
    this.source = source;
    // Synchronous when the styles are in, so phones keep the keyboard up
    if (!this.ready) await this.preload();

    this.input.value = source.value;
    this.modal.open({ pointer });
    this.place();
    this.input.focus();
    const end = this.input.value.length;
    this.input.setSelectionRange(end, end);
    this.update({ immediate: true });
  }

  /** Desktop: the dialog's field over the page's field, same width. Phones: top of the screen. */
  place() {
    if (!this.source) return;
    const rect = this.source.closest('form').getBoundingClientRect();
    const style = this.dialog.style;
    style.setProperty('--vt-suggest-top', `${Math.max(rect.top, 0)}px`);
    style.setProperty('--vt-suggest-left', `${rect.left}px`);
    style.setProperty('--vt-suggest-width', `${rect.width}px`);

    // Phones: the part of the screen the on-screen keyboard leaves visible
    const viewport = window.visualViewport;
    if (viewport) {
      style.setProperty('--vt-suggest-viewport', `${viewport.height}px`);
      style.setProperty('--vt-suggest-offset', `${viewport.offsetTop}px`);
    }
  }

  listen() {
    this.input.addEventListener('input', () => this.update());
    this.input.addEventListener('keydown', (event) => this.onInputKey(event));

    // Clears the words; once the field is empty (the × shows then on phones only) it closes the panel
    this.clearButton?.addEventListener('click', () => {
      if (!this.input.value) {
        this.dialog.close();
        return;
      }
      this.input.value = '';
      this.input.focus();
      this.update({ immediate: true });
    });

    this.form.addEventListener('submit', (event) => {
      if (!this.input.value.trim()) {
        event.preventDefault();
        return;
      }
      rememberSearch(this.input.value);
    });

    this.dialog.addEventListener('click', (event) => this.onClick(event));
    this.dialog.addEventListener('keydown', (event) => this.onPanelKey(event));
    this.results.addEventListener('pointermove', (event) => {
      const option = event.target.closest('[role="option"]');
      if (option && !option.hidden) this.setActive(option, { scroll: false });
    });

    this.dialog.addEventListener('close', () => {
      clearTimeout(this.timer);
      this.controller?.abort();
      if (this.source) {
        this.source.value = this.input.value;
        this.source.dispatchEvent(new Event('change', { bubbles: true }));
      }
    });

    const replace = () => {
      if (this.dialog.open) this.place();
    };
    window.addEventListener('resize', replace);
    // The on-screen keyboard resizes only the visual viewport
    window.visualViewport?.addEventListener('resize', replace);
    window.visualViewport?.addEventListener('scroll', replace);
  }

  /** @param {MouseEvent} event */
  onClick(event) {
    const target = /** @type {HTMLElement} */ (event.target);

    const fillButton = target.closest('[data-vt-suggest-fill]');
    if (fillButton) {
      const term = fillButton.closest('[data-vt-suggest-term]')?.dataset.vtSuggestTerm;
      if (term) {
        this.input.value = term;
        this.input.focus();
        this.update();
      }
      return;
    }

    if (target.closest('[data-vt-suggest-search]')) {
      this.form.requestSubmit();
      return;
    }

    const remove = target.closest('[data-vt-suggest-remove]');
    if (remove) {
      this.removeRecent(remove);
      return;
    }

    if (target.closest('[data-vt-suggest-clear-recent]')) {
      writeRecent([]);
      this.renderRecent();
      this.input.focus();
      return;
    }

    const link = target.closest('a[href]');
    if (link) this.rememberFrom(link);
  }

  /** Keep what the customer searched for, whatever they open from the panel */
  rememberFrom(link) {
    const term =
      link.closest('[data-vt-suggest-term]')?.dataset.vtSuggestTerm ||
      link.dataset.vtSearchTerm ||
      this.input.value;
    rememberSearch(term);
  }

  /** @param {KeyboardEvent} event */
  onInputKey(event) {
    const typing = !this.results.hidden;

    // A search field clears itself on Esc; here Esc closes the panel and keeps the words
    if (event.key === 'Escape') {
      event.preventDefault();
      this.dialog.close();
      return;
    }

    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (typing) {
        this.move(event.key === 'ArrowDown' ? 1 : -1);
      } else if (event.key === 'ArrowDown') {
        this.focusables()[0]?.focus();
      }
      return;
    }

    if (event.key === 'Enter' && typing && !event.isComposing) {
      const active = this.activeOption();
      if (!active || active === this.searchOption) return; // the form submits
      const link = active.querySelector('a[href]');
      if (!link) return;
      event.preventDefault();
      this.rememberFrom(link);
      window.location.href = link.href;
    }
  }

  /** Before typing: Up and Down move between the panel's links and buttons */
  onPanelKey(event) {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    if (!this.start.contains(event.target)) return;
    const items = this.focusables();
    const index = items.indexOf(/** @type {HTMLElement} */ (event.target));
    if (index < 0) return;
    event.preventDefault();
    const next = index + (event.key === 'ArrowDown' ? 1 : -1);
    if (next < 0) this.input.focus();
    else items[Math.min(next, items.length - 1)].focus();
  }

  /** @returns {HTMLElement[]} */
  focusables() {
    return [...this.start.querySelectorAll('a[href], button')].filter(
      (element) => !element.closest('[hidden]') && element.getClientRects().length > 0
    );
  }

  /** @returns {HTMLElement[]} */
  options() {
    return [...this.results.querySelectorAll('[role="option"]')].filter((option) => !option.closest('[hidden]'));
  }

  activeOption() {
    return this.results.querySelector('[role="option"][aria-selected="true"]');
  }

  /** @param {number} step */
  move(step) {
    const options = this.options();
    if (!options.length) return;
    const index = options.indexOf(this.activeOption());
    const next = (index + step + options.length) % options.length;
    this.setActive(options[next]);
  }

  /** @param {Element | null} option */
  setActive(option, { scroll = true } = {}) {
    for (const item of this.results.querySelectorAll('[role="option"][aria-selected="true"]')) {
      if (item !== option) item.setAttribute('aria-selected', 'false');
    }
    if (!option) {
      this.input.removeAttribute('aria-activedescendant');
      return;
    }
    option.setAttribute('aria-selected', 'true');
    this.input.setAttribute('aria-activedescendant', option.id);
    if (scroll) option.scrollIntoView({ block: 'nearest' });
  }

  /** Unique IDs for aria-activedescendant */
  numberOptions() {
    for (const option of this.results.querySelectorAll('[role="option"]')) {
      option.id = `${this.dialog.id}-option-${++this.optionCount}`;
    }
  }

  update({ immediate = false } = {}) {
    const terms = this.input.value.trim();
    clearTimeout(this.timer);
    this.clearButton?.setAttribute(
      'aria-label',
      this.input.value ? this.clearLabel : this.clearButton.dataset.closeLabel
    );

    if (!terms) {
      this.controller?.abort();
      this.showStart();
      return;
    }

    this.showResults(terms);
    const cached = this.cache.get(terms.toLowerCase());
    if (cached) {
      this.apply(terms, cached);
      return;
    }

    this.loading();
    this.timer = setTimeout(() => this.load(terms), immediate ? 0 : DELAY);
  }

  showStart() {
    this.results.hidden = true;
    if (this.none) this.none.hidden = true;
    this.start.hidden = false;
    this.input.setAttribute('aria-expanded', 'false');
    this.setActive(null);
    this.status.textContent = '';
    this.renderRecent();
    this.box.hidden = !this.start.querySelector('.vt-search-suggestions__group:not([hidden])');
  }

  /** @param {string} terms */
  showResults(terms) {
    this.start.hidden = true;
    this.results.hidden = false;
    this.box.hidden = false;
    this.input.setAttribute('aria-expanded', 'true');

    // Search for “<strong>words</strong>”: the words are whatever the customer typed,
    // added as text (never as HTML); the translation decides where they go
    const [before, after = ''] = this.dialog.dataset.searchFor.split('[terms]');
    const strong = document.createElement('strong');
    strong.textContent = terms;
    this.searchOption.querySelector('[data-vt-suggest-search-text]').replaceChildren(before, strong, after);
    this.renderMatches(terms);
    this.numberOptions();
    this.setActive(this.searchOption, { scroll: false });
  }

  loading() {
    // Suggested searches of the previous words no longer fit
    for (const row of this.queryList.querySelectorAll('[data-vt-suggest-query]')) row.remove();
    this.empty.hidden = true;
    if (this.none) this.none.hidden = true;
    this.viewAll.hidden = true;
    this.productList.setAttribute('aria-busy', 'true');
    const rows = Array.from({ length: SKELETON_ROWS }, () => this.templates.skeleton.content.cloneNode(true));
    this.productList.replaceChildren(...rows);
    this.productList.closest('[data-vt-suggest-products-group]').hidden = false;
  }

  /** @param {string} terms */
  async load(terms) {
    this.controller?.abort();
    const controller = new AbortController();
    this.controller = controller;

    const suggestUrl = new URL(this.dialog.dataset.predictiveUrl, window.location.origin);
    suggestUrl.searchParams.set('q', terms);
    suggestUrl.searchParams.set('resources[type]', 'product,query');
    suggestUrl.searchParams.set('resources[limit]', '4');
    suggestUrl.searchParams.set('resources[limit_scope]', 'each');
    suggestUrl.searchParams.set('section_id', 'predictive-search');

    const countUrl = new URL(this.dialog.dataset.searchUrl, window.location.origin);
    countUrl.searchParams.set('q', terms);
    countUrl.searchParams.set('type', 'product');
    countUrl.searchParams.set('section_id', 'search-count');

    const get = (url) => fetch(url, { signal: controller.signal }).then((response) => (response.ok ? response.text() : ''));

    try {
      // The number is a bonus: the suggestions show without it
      const [html, countHtml] = await Promise.all([get(suggestUrl), get(countUrl).catch(() => '')]);
      const parser = new DOMParser();
      const doc = parser.parseFromString(html, 'text/html');
      const count = parser.parseFromString(countHtml, 'text/html').querySelector('[data-count]');
      const products = doc.querySelector('[data-vt-suggest-products]');

      const result = {
        queries: doc.querySelector('[data-vt-suggest-queries]')?.innerHTML || '',
        products: products?.innerHTML || '',
        status: products?.dataset.status || '',
        count: count ? Number(count.dataset.count) : null,
        viewAll: count?.dataset.viewAll || '',
      };
      this.cache.set(terms.toLowerCase(), result);
      this.apply(terms, result);
    } catch (error) {
      if (error.name === 'AbortError') return;
      // Offline or a server error: keep "Search for …", drop the placeholders
      this.productList.replaceChildren();
      this.productList.removeAttribute('aria-busy');
      this.productList.closest('[data-vt-suggest-products-group]').hidden = true;
    }
  }

  /**
   * @param {string} terms
   * @param {{ queries: string, products: string, status: string, count: number | null, viewAll: string }} result
   */
  apply(terms, result) {
    // The customer has typed on since this was asked for
    if (this.input.value.trim().toLowerCase() !== terms.toLowerCase()) return;

    const active = this.activeOption();

    // Suggested searches, minus the ones already shown as recent searches
    for (const row of this.queryList.querySelectorAll('[data-vt-suggest-query]')) row.remove();
    const shown = new Set(
      [...this.queryList.querySelectorAll('[data-vt-suggest-term]')].map((row) => row.dataset.vtSuggestTerm.toLowerCase())
    );
    const template = document.createElement('template');
    template.innerHTML = result.queries;
    for (const row of template.content.querySelectorAll('[data-vt-suggest-term]')) {
      const term = row.dataset.vtSuggestTerm.toLowerCase();
      if (shown.has(term) || term === terms.toLowerCase()) continue;
      row.dataset.vtSuggestQuery = '';
      this.queryList.append(row);
    }

    // Products
    template.innerHTML = result.products;
    this.productList.replaceChildren(template.content);
    this.productList.removeAttribute('aria-busy');
    const hasProducts = this.productList.childElementCount > 0;
    this.empty.hidden = hasProducts;
    if (this.none) this.none.hidden = hasProducts;
    const emptyText = fill(this.dialog.dataset.noProducts, terms);
    if (!hasProducts) this.empty.querySelector('[data-vt-suggest-empty-text]').textContent = emptyText;

    // View all results, with the number when it came back
    const url = new URL(this.dialog.dataset.searchUrl, window.location.origin);
    url.searchParams.set('q', terms);
    url.searchParams.set('type', 'product');
    const link = this.viewAll.querySelector('a');
    link.href = url.pathname + url.search;
    this.viewAll.querySelector('.vt-search-suggestions__view-all-text').textContent =
      result.viewAll || fill(this.dialog.dataset.viewAll, terms);
    this.viewAll.hidden = !hasProducts || result.count === 0;

    this.numberOptions();
    this.setActive(active && active.isConnected && !active.closest('[hidden]') ? active : this.searchOption, {
      scroll: false,
    });
    this.status.textContent = hasProducts ? result.status : emptyText;
  }

  /** Recent searches that start with the words typed, the rest of the word in bold */
  renderMatches(terms) {
    for (const row of this.queryList.querySelectorAll('[data-vt-suggest-recent-match]')) row.remove();
    if (!this.showRecent) return;

    const lower = terms.toLowerCase();
    const matches = readRecent()
      .filter((term) => term.toLowerCase().startsWith(lower) && term.toLowerCase() !== lower)
      .slice(0, MATCHES_SHOWN);

    const rows = matches.map((term) => {
      const row = /** @type {HTMLElement} */ (this.templates.match.content.firstElementChild.cloneNode(true));
      row.dataset.vtSuggestTerm = term;
      row.dataset.vtSuggestRecentMatch = '';
      row.querySelector('a').href = this.searchHref(term);
      const mark = document.createElement('mark');
      mark.textContent = term.slice(0, terms.length);
      row.querySelector('.vt-search-suggestions__row-text').append(mark, term.slice(terms.length));
      return row;
    });
    this.searchOption.after(...rows);
  }

  renderRecent() {
    if (!this.recentGroup) return;
    const list = readRecent().slice(0, RECENT_SHOWN);
    const label = this.dialog.dataset.removeLabel;

    this.recentList.replaceChildren(
      ...list.map((term) => {
        const row = /** @type {HTMLElement} */ (this.templates.recent.content.firstElementChild.cloneNode(true));
        row.dataset.vtSuggestTerm = term;
        row.querySelector('a').href = this.searchHref(term);
        row.querySelector('.vt-search-suggestions__row-text').textContent = term;
        row.querySelector('[data-vt-suggest-remove]').setAttribute('aria-label', fill(label, term));
        return row;
      })
    );
    this.recentGroup.hidden = list.length === 0;
  }

  /** @param {HTMLElement} button */
  removeRecent(button) {
    const row = button.closest('[data-vt-suggest-term]');
    const term = row.dataset.vtSuggestTerm.toLowerCase();
    // Focus goes to the next row's button, else the previous one, else the field
    const buttons = [...this.recentList.querySelectorAll('[data-vt-suggest-remove]')];
    const index = buttons.indexOf(button);

    writeRecent(readRecent().filter((item) => item.toLowerCase() !== term));
    this.renderRecent();
    this.box.hidden = !this.start.querySelector('.vt-search-suggestions__group:not([hidden])');

    const left = [...this.recentList.querySelectorAll('[data-vt-suggest-remove]')];
    (left[index] || left[index - 1] || this.input).focus();
  }

  /** @param {string} term */
  searchHref(term) {
    const url = new URL(this.dialog.dataset.searchUrl, window.location.origin);
    url.searchParams.set('q', term);
    return url.pathname + url.search;
  }
}

/* ---------- Page search fields ---------- */

for (const source of document.querySelectorAll('input[data-vt-suggest]')) {
  const dialog = document.getElementById(source.dataset.vtSuggest);
  if (!(dialog instanceof HTMLDialogElement)) continue;
  const suggestions = (dialog.vtSuggestions ??= new SearchSuggestions(dialog));

  // Searches sent from the page's own field count as recent searches too
  source.form?.addEventListener('submit', () => rememberSearch(source.value));
  // Popular searches in the No results state
  for (const link of document.querySelectorAll('[data-vt-search-term]')) {
    if (!dialog.contains(link)) link.addEventListener('click', () => rememberSearch(link.dataset.vtSearchTerm));
  }

  // Styles start loading as soon as the field may be used
  source.addEventListener('focus', () => suggestions.preload(), { once: true });
  source.addEventListener('pointerenter', () => suggestions.preload(), { once: true });
  if ('requestIdleCallback' in window) window.requestIdleCallback(() => suggestions.preload());

  source.addEventListener('click', (event) => {
    const pointer = event.detail > 0 ? { x: event.clientX, y: event.clientY } : undefined;
    suggestions.open(source, pointer);
  });
  source.addEventListener('input', () => suggestions.open(source));
  source.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      suggestions.open(source);
    }
  });
}

// On desktop the panel follows the field; when the layout switches, close it
desktop.addEventListener('change', () => {
  for (const dialog of document.querySelectorAll('dialog[data-vt-suggestions][open]')) dialog.close();
});
