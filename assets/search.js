/**
 * Search page (sections/search.liquid).
 *
 * - The × in the search field clears it.
 * - Fills in the number of results of the other tabs. Each number is a small
 *   Section Rendering API request (sections/search-count.liquid); the tabs work
 *   without it.
 * - Nothing in the current tab: links to the types that do have results.
 */

for (const button of document.querySelectorAll('[data-vt-search-clear]')) {
  const input = button.form?.querySelector('input[type="search"]');
  if (!input) continue;
  button.hidden = false;
  button.addEventListener('click', () => {
    input.value = '';
    input.focus();
  });
}

async function loadCount(tab) {
  const url = new URL(tab.href);
  url.searchParams.set('section_id', 'search-count');
  const response = await fetch(url);
  if (!response.ok) return;

  const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
  const result = doc.querySelector('[data-count]');
  if (!result) return;

  const { count, linkLabel } = result.dataset;
  tab.querySelector('.vt-search__tab-count')?.replaceChildren(...result.childNodes);

  const suggestions = document.querySelector('[data-vt-search-suggestions]');
  const link = suggestions?.querySelector(`[data-type="${tab.dataset.vtSearchCount}"]`);
  if (link && Number(count) > 0) {
    link.textContent = linkLabel;
    link.hidden = false;
    suggestions.hidden = false;
  }
}

const tabs = document.querySelector('[data-vt-search-tabs]');
if (tabs) {
  const scroller = window.vtTabsScroller?.init(tabs, tabs.querySelector('ul'));
  scroller?.scrollIntoView(tabs.querySelector('[aria-current="page"]'));

  for (const tab of tabs.querySelectorAll('[data-vt-search-count]')) {
    // A number that doesn't load is left out
    loadCount(tab).catch(() => {});
  }
}
