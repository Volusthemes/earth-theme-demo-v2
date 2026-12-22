/**
 * Collection page toolbar (sections/collection.liquid).
 *
 * - Sorting: the sort form is a plain GET form (it works without JavaScript,
 *   with a Sort button). Here it is sent as soon as the choice changes.
 * - Columns (desktop): <vt-collection-columns> sets data-columns on the
 *   section, which the grid CSS follows, and remembers the choice. The
 *   section's inline script applies a remembered choice before the grid paints.
 *   The switch is CSS only (no request). Where the browser supports View
 *   Transitions, the cards on screen glide to their new place and size;
 *   with reduced motion, or without support, the grid changes at once.
 */

const STORAGE_KEY = 'vt-collection-columns';

document.addEventListener('change', (event) => {
  const select = event.target;
  if (!(select instanceof HTMLSelectElement) || select.name !== 'sort_by') return;

  const form = select.closest('form[data-vt-sort-form]');
  if (form) form.requestSubmit();
});

class CollectionColumns extends HTMLElement {
  connectedCallback() {
    this.section = this.closest('.vt-collection');
    if (!this.section || !this.grid) return;

    this.buttons = [...this.querySelectorAll('[data-columns]')];
    this.addEventListener('click', this.#onClick);
    this.#update(this.section.dataset.columns || this.#defaultColumns());
    this.hidden = false;
  }

  /** Looked up each time: filtering (assets/facets.js) replaces the grid */
  get grid() {
    return this.section.querySelector('.vt-products-list');
  }

  disconnectedCallback() {
    this.removeEventListener('click', this.#onClick);
  }

  /** The Products grid block's own desktop setting, capped beside the filter sidebar */
  #defaultColumns() {
    const columns = getComputedStyle(this.grid).getPropertyValue('--vt-cols-desktop').trim() || '4';
    const max = this.section.dataset.maxColumns;
    return max && Number(columns) > Number(max) ? max : columns;
  }

  #onClick = (event) => {
    const button = event.target.closest('[data-columns]');
    if (!button) return;

    const columns = button.dataset.columns;
    if (columns === this.section.dataset.columns) return;

    this.#animate(() => {
      this.section.dataset.columns = columns;
      this.#update(columns);
    });

    try {
      localStorage.setItem(STORAGE_KEY, columns);
    } catch {
      // Private mode or storage disabled: the choice lasts for this page only
    }
  };

  /**
   * Only the cards near the viewport get a view-transition-name: they are the
   * ones the shopper sees move, and fewer snapshots keep the effect cheap.
   * The page itself (root) is not captured, so nothing else crossfades.
   */
  #animate(update) {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!document.startViewTransition || reduced) {
      update();
      return;
    }

    this.transition?.skipTransition();

    const cards = [...(this.grid?.querySelectorAll('.vt-products-list__grid > *') ?? [])];
    const nameVisible = () => {
      const margin = window.innerHeight * 0.25;
      cards.forEach((card, index) => {
        const { top, bottom } = card.getBoundingClientRect();
        if (bottom < -margin || top > window.innerHeight + margin) return;
        card.style.viewTransitionName = `vt-collection-card-${index}`;
      });
    };

    const root = document.documentElement;
    root.classList.add('vt-collection-transition');
    nameVisible();

    const transition = document.startViewTransition(() => {
      update();
      nameVisible();
    });
    this.transition = transition;

    transition.finished.finally(() => {
      if (this.transition !== transition) return;
      this.transition = null;
      root.classList.remove('vt-collection-transition');
      cards.forEach((card) => card.style.removeProperty('view-transition-name'));
    });
  }

  #update(columns) {
    for (const button of this.buttons) {
      button.setAttribute('aria-pressed', String(button.dataset.columns === String(columns)));
    }
  }
}

if (!customElements.get('vt-collection-columns')) {
  customElements.define('vt-collection-columns', CollectionColumns);
}
