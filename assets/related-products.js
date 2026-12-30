/**
 * Related products (sections/related-products.liquid).
 *
 * Fetches the recommended products when the shopper starts to scroll (or right away if
 * the section is already near the screen), so they cost nothing while the page loads and
 * are in place before a fast scroll reaches them. Then shows the section and starts its carousel
 * (assets/slider.js). The cards are rendered by the section itself through the
 * product recommendations route. No products: the section stays hidden.
 */

const NEAR = '1000px 0px';

/** @param {HTMLElement} section */
async function fetchList(section) {
  try {
    const response = await fetch(section.dataset.url);
    if (!response.ok) return null;
    const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
    return doc.querySelector('[data-vt-related-list]');
  } catch {
    // Offline or blocked: the product page works without it
    return null;
  }
}

/** @param {HTMLElement} section */
async function load(section) {
  const list = await fetchList(section);
  if (!section.isConnected) return;
  const carousel = section.querySelector('[data-swiper]');

  if (list) {
    section.querySelector('[data-vt-related-notice]')?.remove();
    carousel.querySelector('[data-vt-related-list]')?.remove();
    carousel.prepend(document.importNode(list, true));
    section.querySelector('[data-vt-related-content]').hidden = false;
  }

  // In the theme editor, the example products move like the real ones
  if (carousel.querySelector('[data-vt-related-list]')) window.vtSlider?.init(carousel);
}

/** Sections still waiting for their products */
const waiting = new Set();

/** @param {HTMLElement} section */
function start(section) {
  if (!waiting.delete(section)) return;
  near.unobserve(section);
  load(section);
}

const near = new IntersectionObserver(
  (entries) => entries.forEach(({ isIntersecting, target }) => isIntersecting && start(target)),
  { rootMargin: NEAR }
);

const init = (scope) =>
  scope.querySelectorAll('[data-vt-related]').forEach((section) => {
    waiting.add(section);
    near.observe(section);
  });
init(document);

document.addEventListener('scroll', () => waiting.forEach(start), { once: true, passive: true });

// Theme editor: the section was rendered again
document.addEventListener('shopify:section:load', (event) => init(event.target));
