/**
 * Search suggestions, the theme's predictive search (snippets/search-suggestions.liquid).
 *
 * One dialog per page (layout/theme.liquid), opened from:
 * - the header's search icon, [data-vt-suggest-open]: a link to the search
 *   page, so it still works without JavaScript or with Ctrl/Cmd-click. The
 *   panel opens under the header.
 * - a search field, input[data-vt-suggest] (the search page): a plain form.
 *   Clicking it, typing in it or pressing Down opens the dialog with its own
 *   field right over the page's field. Closing copies the words back.
 *
 * - Empty field: recent searches (this browser only, localStorage), Popular
 *   searches, and the collections and products from Theme settings.
 * - While typing: "Search for …", recent searches that start with the words,
 *   suggested searches, collections, articles and pages, and products from the
 *   Predictive Search API (sections/predictive-search.liquid), and "View all N
 *   results" with the number from sections/search-count.liquid. Requests wait
 *   for a short pause in typing, older ones are cancelled, and answers are
 *   kept per search.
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
const SKELETON_QUERIES = 3;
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
    // Optional groups: present only when Theme settings show them
    this.collectionList = dialog.querySelector('[data-vt-suggest-collection-list]');
    this.pageList = dialog.querySelector('[data-vt-suggest-page-list]');
    this.empty = dialog.querySelector('[data-vt-suggest-empty]');
    // No results: heading, Popular searches, and Trending now moved in from the start
    this.none = dialog.querySelector('[data-vt-suggest-none]');
    this.noneTitle = dialog.querySelector('[data-vt-suggest-none-title]');
    this.trending = dialog.querySelector('[data-vt-suggest-trending]');
    this.viewAll = dialog.querySelector('[data-vt-suggest-view-all]');
    this.productCount = dialog.querySelector('[data-vt-suggest-product-count]');
    // The Enter hint moves to the suggestion that Enter would open
    this.enterKey = dialog.querySelector('.vt-search-suggestions__key');
    this.status = dialog.querySelector('[data-vt-suggest-status]');
    this.progress = dialog.querySelector('[data-vt-suggest-progress]');
    this.recentGroup = dialog.querySelector('[data-vt-suggest-recent]');
    this.recentList = dialog.querySelector('[data-vt-suggest-recent-list]');
    this.templates = {
      recent: dialog.querySelector('template[data-vt-suggest-recent-row]'),
      match: dialog.querySelector('template[data-vt-suggest-match-row]'),
      skeleton: dialog.querySelector('template[data-vt-suggest-skeleton]'),
      skeletonRow: dialog.querySelector('template[data-vt-suggest-skeleton-row]'),
    };
    this.showRecent = dialog.hasAttribute('data-recent');
    this.cache = new Map();
    this.controller = null;
    this.timer = 0;
    // What the panel shows: 'start' (before typing), 'results' or 'none' (No results)
    this.state = 'start';
    this.optionCount = 0;
    this.source = null;
    this.field = null;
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
   * The customer is about to open the panel (pointer over or focus on the
   * opener): fetch its styles and its images now, so the panel opens complete
   * instead of images popping in. Images stay lazy until then, so pages that
   * never open it don't pay for them.
   */
  warm() {
    this.preload();
    for (const image of this.start.querySelectorAll('img[loading="lazy"]')) image.loading = 'eager';
  }

  /**
   * @param {HTMLElement} source - A page's search field, or the header's search icon
   * @param {{ x: number, y: number }} [pointer]
   */
  async open(source, pointer) {
    if (this.dialog.open) return;
    this.source = source;
    this.field = source instanceof HTMLInputElement ? source : null;
    // Synchronous when the styles are in, so phones keep the keyboard up
    if (!this.ready) await this.preload();

    // From the header the panel keeps the words of the last search
    if (this.field) this.input.value = this.field.value;
    this.dialog.classList.toggle('vt-search-suggestions--header', !this.field);
    this.modal.open({ pointer });
    this.place();
    if (pointer) this.markHeader(pointer.y);
    this.input.focus();
    const end = this.input.value.length;
    this.input.setSelectionRange(end, end);
    this.update({ immediate: true });
  }

  /**
   * Desktop: under the header (from the icon), or the dialog's field over the
   * page's field, same width. Phones: top of the screen (CSS).
   */
  place() {
    if (!this.source) return;
    const style = this.dialog.style;
    if (this.field) {
      const rect = this.field.closest('form').getBoundingClientRect();
      style.setProperty('--vt-suggest-top', `${Math.max(rect.top, 0)}px`);
      style.setProperty('--vt-suggest-left', `${rect.left}px`);
      style.setProperty('--vt-suggest-width', `${rect.width}px`);
    } else {
      const header = this.source.closest('.vt-header');
      const bottom = header ? header.getBoundingClientRect().bottom : 0;
      style.setProperty('--vt-suggest-top', `${Math.max(bottom, 0)}px`);
    }

    // Phones: the part of the screen the on-screen keyboard leaves visible
    const viewport = window.visualViewport;
    if (viewport) {
      style.setProperty('--vt-suggest-viewport', `${viewport.height}px`);
      style.setProperty('--vt-suggest-offset', `${viewport.offsetTop}px`);
    }
  }

  /**
   * From the header: the header above the panel isn't dimmed, so the round close
   * that follows the mouse shows only over the dimmed backdrop under the panel
   * @param {number} y - The pointer's position from the top of the screen
   */
  markHeader(y) {
    const top = parseFloat(this.dialog.style.getPropertyValue('--vt-suggest-top')) || 0;
    this.dialog.classList.toggle('is-over-header', !this.field && y < top);
  }

  listen() {
    this.dialog.addEventListener('pointermove', (event) => this.markHeader(event.clientY));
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
      const terms = this.input.value.trim();
      if (!terms) {
        event.preventDefault();
        return;
      }
      rememberSearch(this.input.value);
      // Products found (the count of a product search): straight to the Products tab
      const typeInput = this.form.querySelector('[data-vt-suggest-type]');
      if (typeInput) typeInput.disabled = !(this.cache.get(terms.toLowerCase())?.count > 0);
    });

    this.dialog.addEventListener('click', (event) => this.onClick(event));
    this.dialog.addEventListener('keydown', (event) => this.onPanelKey(event));
    this.results.addEventListener('pointermove', (event) => {
      // The option, or the row around it (its padding, the fill arrow)
      const option =
        event.target.closest('[role="option"]') ||
        event.target
          .closest('.vt-search-suggestions__row, .vt-search-suggestions__product-item, .vt-search-suggestions__view-all-item')
          ?.querySelector('[role="option"]');
      if (option && !option.hidden) this.setActive(option, { scroll: false });
    });

    this.dialog.addEventListener('close', () => {
      clearTimeout(this.timer);
      this.controller?.abort();
      this.stopLoading(false);
      if (this.field) {
        this.field.value = this.input.value;
        this.field.dispatchEvent(new Event('change', { bubbles: true }));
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
      const link = active.matches('a[href]') ? active : active.querySelector('a[href]');
      if (!link) return;
      event.preventDefault();
      this.rememberFrom(link);
      window.location.href = link.href;
    }
  }

  /** Before typing and under No results: Up and Down move between the panel's links and buttons */
  onPanelKey(event) {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    if (!this.linkArea().contains(event.target)) return;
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
    return [...this.linkArea().querySelectorAll('a[href], button')].filter(
      (element) => !element.closest('[hidden]') && element.getClientRects().length > 0
    );
  }

  /** The part of the panel made of ordinary links: the start, or No results */
  linkArea() {
    return this.none && !this.none.hidden ? this.none : this.start;
  }

  /** Options on screen (a wide panel shows three of the four products) @returns {HTMLElement[]} */
  options() {
    return [...this.results.querySelectorAll('[role="option"]')].filter(
      (option) => !option.closest('[hidden]') && option.getClientRects().length > 0
    );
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

    // Text rows show "Enter" at their end; collections and products have no room for it
    const row = option.closest('.vt-search-suggestions__row:not(.vt-search-suggestions__row--media)');
    const link = row ? row.querySelector('.vt-search-suggestions__row-link') : null;
    if (link) link.after(this.enterKey);
    else this.enterKey?.remove();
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

    const cached = this.cache.get(terms.toLowerCase());
    if (cached) {
      this.apply(terms, cached);
      return;
    }

    // The line under the field runs until the results are in
    this.startLoading();
    if (this.state === 'results') {
      // Typing on: the results of the words before stay, faded, until the new
      // ones replace them (no placeholders flashing at every letter)
      this.showResults(terms);
      this.results.classList.add('is-stale');
    } else if (this.state === 'start') {
      // First search: placeholders where the results will be
      this.showResults(terms);
      this.loading();
    }
    // After No results it stays up until the new answer replaces it
    this.timer = setTimeout(() => this.load(terms), immediate ? 0 : DELAY);
  }

  startLoading() {
    this.results.setAttribute('aria-busy', 'true');
    const bar = this.progress;
    if (!bar || bar.classList.contains('is-loading')) return;
    bar.getAnimations().forEach((animation) => animation.cancel());
    bar.classList.remove('is-done');
    bar.style.removeProperty('transform');
    bar.classList.add('is-loading');
  }

  /** @param {boolean} [finish] - Fill the line before it fades (results came in), or just drop it */
  stopLoading(finish = true) {
    this.results.removeAttribute('aria-busy');
    this.results.classList.remove('is-stale');
    const bar = this.progress;
    if (!bar || !bar.classList.contains('is-loading')) return;
    // Go on from where the line is, to the end
    bar.style.transform = getComputedStyle(bar).transform;
    bar.classList.remove('is-loading');
    if (!finish) {
      bar.style.removeProperty('transform');
      return;
    }
    bar.getBoundingClientRect();
    bar.classList.add('is-done');
    bar.style.removeProperty('transform');
  }

  showStart() {
    this.state = 'start';
    this.stopLoading(false);
    this.showNone(false);
    this.results.hidden = true;
    this.start.hidden = false;
    this.input.setAttribute('aria-expanded', 'false');
    this.setActive(null);
    this.status.textContent = '';
    this.renderRecent();
    this.box.hidden = !this.start.querySelector('.vt-search-suggestions__group:not([hidden])');
  }

  /** @param {string} terms */
  showResults(terms) {
    this.showNone(false);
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
    // Suggestions of the previous words no longer fit
    for (const row of this.queryList.querySelectorAll('[data-vt-suggest-query]')) row.remove();
    this.fillGroup(this.collectionList, '');
    this.fillGroup(this.pageList, '');
    this.empty.hidden = true;
    this.viewAll.hidden = true;
    if (this.productCount) this.productCount.textContent = '';
    const queries = Array.from({ length: SKELETON_QUERIES }, () => this.templates.skeletonRow.content.cloneNode(true));
    this.queryList.append(...queries);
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
    suggestUrl.searchParams.set('resources[type]', this.dialog.dataset.types || 'query,product');
    suggestUrl.searchParams.set('resources[limit]', '4');
    suggestUrl.searchParams.set('resources[limit_scope]', 'each');
    // Sold-out products after the ones customers can buy (also the API's default)
    suggestUrl.searchParams.set('resources[options][unavailable_products]', 'last');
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
        collections: doc.querySelector('[data-vt-suggest-collections]')?.innerHTML || '',
        pages: doc.querySelector('[data-vt-suggest-pages]')?.innerHTML || '',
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
      this.stopLoading(false);
      if (this.state !== 'results') this.showResults(terms);
      this.state = 'results';
      for (const row of this.queryList.querySelectorAll('[data-vt-suggest-query]')) row.remove();
      this.productList.replaceChildren();
      this.productList.removeAttribute('aria-busy');
      this.productList.closest('[data-vt-suggest-products-group]').hidden = true;
      this.fillGroup(this.collectionList, '');
      this.fillGroup(this.pageList, '');
    }
  }

  /**
   * @param {string} terms
   * @param {{ queries: string, collections: string, pages: string, products: string, status: string, count: number | null, viewAll: string }} result
   */
  apply(terms, result) {
    // The customer has typed on since this was asked for
    if (this.input.value.trim().toLowerCase() !== terms.toLowerCase()) return;

    const active = this.activeOption();
    this.stopLoading();
    this.showResults(terms);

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

    // Collections, articles and pages: each group shows only with something in it
    this.fillGroup(this.collectionList, result.collections);
    this.fillGroup(this.pageList, result.pages);

    // Products
    template.innerHTML = result.products;
    this.productList.replaceChildren(template.content);
    this.productList.removeAttribute('aria-busy');
    const hasProducts = this.productList.childElementCount > 0;
    this.empty.hidden = hasProducts;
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
    // Products (24): the number from the same request as View all
    if (this.productCount) {
      this.productCount.textContent =
        hasProducts && result.count ? ` ${this.dialog.dataset.productCount.replace('[count]', String(result.count))}` : '';
    }

    // Nothing at all: no suggested or recent searches, collections, pages or products
    const hasAny =
      hasProducts ||
      this.queryList.querySelector('[data-vt-suggest-term]') ||
      this.collectionList?.childElementCount ||
      this.pageList?.childElementCount;
    if (!hasAny) {
      const noneText = fill(this.dialog.dataset.noResults, terms);
      this.noneTitle.textContent = noneText;
      this.state = 'none';
      this.showNone(true);
      this.status.textContent = noneText;
      return;
    }

    this.state = 'results';
    this.numberOptions();
    this.setActive(active && active.isConnected && !active.closest('[hidden]') ? active : this.searchOption, {
      scroll: false,
    });
    this.status.textContent = hasProducts ? result.status : emptyText;
  }

  /**
   * No results in place of the results, or back. Trending now moves between the
   * start and No results, so its markup (and its images) exist once.
   * @param {boolean} show
   */
  showNone(show) {
    if (!this.none || this.none.hidden === !show) return;
    this.none.hidden = !show;
    this.results.hidden = show;
    this.input.setAttribute('aria-expanded', String(!show));
    if (show) this.setActive(null);
    if (this.trending) (show ? this.none : this.start).append(this.trending);
  }

  /**
   * @param {HTMLElement | null} list - The list of an optional group
   * @param {string} html - Its rows from sections/predictive-search.liquid
   */
  fillGroup(list, html) {
    if (!list) return;
    const template = document.createElement('template');
    template.innerHTML = html;
    list.replaceChildren(template.content);
    list.closest('.vt-search-suggestions__group').hidden = list.childElementCount === 0;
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

/** @param {string | undefined} id @returns {SearchSuggestions | null} */
function suggestionsFor(id) {
  const dialog = id ? document.getElementById(id) : null;
  if (!(dialog instanceof HTMLDialogElement)) return null;
  return (dialog.vtSuggestions ??= new SearchSuggestions(dialog));
}

/* ---------- The header's search icon ---------- */

for (const trigger of document.querySelectorAll('[data-vt-suggest-open]')) {
  const suggestions = suggestionsFor(trigger.dataset.vtSuggestOpen);
  if (!suggestions) continue;

  // Styles load in the background, so the first tap opens at once (phones keep the keyboard up)
  for (const type of ['pointerenter', 'focus', 'touchstart']) {
    trigger.addEventListener(type, () => suggestions.warm(), { once: true, passive: true });
  }
  if ('requestIdleCallback' in window) window.requestIdleCallback(() => suggestions.preload(), { timeout: 4000 });

  trigger.addEventListener('click', (event) => {
    // Ctrl/Cmd/Shift-click and middle click still open the search page
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const pointer = event.detail > 0 ? { x: event.clientX, y: event.clientY } : undefined;
    suggestions.open(trigger, pointer);
  });
}

/* ---------- Search fields (the search page) ---------- */

for (const source of document.querySelectorAll('input[data-vt-suggest]')) {
  const suggestions = suggestionsFor(source.dataset.vtSuggest);
  if (!suggestions) continue;
  const dialog = suggestions.dialog;

  // Searches sent from the page's own field count as recent searches too
  source.form?.addEventListener('submit', () => rememberSearch(source.value));
  // Popular searches in the No results state
  for (const link of document.querySelectorAll('[data-vt-search-term]')) {
    if (!dialog.contains(link)) link.addEventListener('click', () => rememberSearch(link.dataset.vtSearchTerm));
  }

  // Styles start loading as soon as the field may be used
  source.addEventListener('focus', () => suggestions.warm(), { once: true });
  source.addEventListener('pointerenter', () => suggestions.warm(), { once: true });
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
