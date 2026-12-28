/**
 * Size guide modal (blocks/_size-guide.liquid).
 *
 * - Tabs: Size chart and How to measure (arrow keys move between them).
 * - Units: converts the number columns between cm and in (kg and lb). Always
 *   from the merchant's own number, so switching back and forth never drifts.
 * - Marks the row of the size picked on the page.
 *
 * assets/drawer-open.js opens the modal from its link. Delegated listeners:
 * they keep working when the section is rendered again.
 */

const NUMBER = /\d+(?:[.,]\d+)?/g;

// To the other system: factor, and the step to round to
const CONVERT = {
  cm: { to: 'in', factor: 1 / 2.54, step: 0.5 },
  in: { to: 'cm', factor: 2.54, step: 1 },
  kg: { to: 'lb', factor: 2.20462, step: 1 },
  lb: { to: 'kg', factor: 1 / 2.20462, step: 1 },
};
const IMPERIAL = ['in', 'lb'];

/** @param {string} text "84–88" @param {{ factor: number, step: number }} rule */
function convertText(text, { factor, step }) {
  return text.replace(NUMBER, (number) => {
    const value = Number(number.replace(',', '.')) * factor;
    return String(Math.round(value / step) * step);
  });
}

/** Show every number column in the chosen system @param {HTMLElement} guide */
function showUnits(guide) {
  const chosen = guide.querySelector('[data-vt-size-unit]:checked')?.value;
  const names = guide.querySelector('[data-vt-size-units]');
  if (!chosen || !names) return;
  const labels = JSON.parse(names.content.textContent);

  guide.querySelectorAll('thead th[data-unit]').forEach((heading) => {
    const base = heading.dataset.unit;
    const convert = IMPERIAL.includes(base) !== (chosen === 'in');
    heading.querySelector('[data-vt-unit]').textContent = labels[convert ? CONVERT[base].to : base];

    heading.closest('table').querySelectorAll('tbody tr').forEach((row) => {
      const cell = row.cells[heading.cellIndex];
      if (!cell) return;
      cell.dataset.original ??= cell.textContent;
      cell.textContent = convert ? convertText(cell.dataset.original, CONVERT[base]) : cell.dataset.original;
    });
  });
}

/** @param {HTMLElement} tab @param {boolean} [focus] */
function selectTab(tab, focus = false) {
  const guide = tab.closest('[data-vt-size-guide]');
  guide.querySelectorAll('[role="tab"]').forEach((other) => {
    const selected = other === tab;
    other.setAttribute('aria-selected', String(selected));
    other.tabIndex = selected ? 0 : -1;
    document.getElementById(other.getAttribute('aria-controls')).inert = !selected;
  });
  guide.querySelector('.vt-drawer__body').scrollTop = 0;
  if (focus) tab.focus();
}

/** @param {HTMLElement} guide @param {string} [size] */
function markSize(guide, size) {
  const picked = size?.trim().toLowerCase();
  guide.querySelectorAll('tr[data-size]').forEach((row) => {
    if (picked && row.dataset.size === picked) row.setAttribute('aria-current', 'true');
    else row.removeAttribute('aria-current');
  });
}

const init = (scope) => scope.querySelectorAll('[data-vt-size-guide]').forEach(showUnits);
init(document);
document.addEventListener('shopify:section:load', (event) => init(event.target));

document.addEventListener('click', (event) => {
  const target = event.target instanceof Element ? event.target : null;

  const tab = target?.closest('[data-vt-size-guide] [role="tab"]');
  if (tab) {
    selectTab(tab);
    return;
  }

  const link = target?.closest('[data-vt-drawer-open]');
  const guide = link && document.getElementById(link.getAttribute('aria-controls') || '');
  if (!guide?.matches('[data-vt-size-guide]')) return;
  const option = link.closest('[data-vt-option]');
  markSize(guide, option?.querySelector('select, input:checked')?.value);
});

document.addEventListener('keydown', (event) => {
  const tab = event.target instanceof Element ? event.target.closest('[data-vt-size-guide] [role="tab"]') : null;
  if (!tab) return;
  const tabs = [...tab.parentElement.children];
  const next = { ArrowRight: 1, ArrowLeft: -1, Home: -tabs.length, End: tabs.length }[event.key];
  if (!next) return;
  event.preventDefault();
  const step = document.dir === 'rtl' && event.key.startsWith('Arrow') ? -next : next;
  const index = Math.abs(next) === 1 ? (tabs.indexOf(tab) + step + tabs.length) % tabs.length : next > 0 ? tabs.length - 1 : 0;
  selectTab(tabs[index], true);
});

document.addEventListener('change', (event) => {
  if (!(event.target instanceof Element) || !event.target.matches('[data-vt-size-unit]')) return;
  showUnits(event.target.closest('[data-vt-size-guide]'));
});

// Tables with many columns scroll sideways on phones: keyboards need to reach them
const sizes = new ResizeObserver((entries) => {
  entries.forEach(({ target }) => {
    if (target.scrollWidth > target.clientWidth + 1) target.tabIndex = 0;
    else target.removeAttribute('tabindex');
  });
});
document.querySelectorAll('[data-vt-size-table]').forEach((table) => sizes.observe(table));
