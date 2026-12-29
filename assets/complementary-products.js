/**
 * Combine with (blocks/complementary-products.liquid).
 *
 * Fetches the complementary products once the block comes near the screen, so
 * they cost nothing while the page loads, then turns them into a one-product
 * carousel (assets/slider.js). Swipe, arrows or keyboard; it never moves by
 * itself. The cards are rendered by sections/complementary-products.liquid; the
 * button on them is the product card's (assets/quick-add.js).
 */

const NEAR = '600px 0px';

/** @param {HTMLElement} block */
function startCarousel(block) {
  const carousel = block.querySelector('[data-swiper]');
  const slides = [...carousel.querySelectorAll('.swiper-slide')];
  const position = block.querySelector('[data-vt-combine-position]');
  const swiper = slides.length > 1 ? window.vtSlider?.init(carousel) : null;

  const update = () => {
    const current = swiper?.activeIndex ?? 0;
    position.textContent = position.dataset.text.replace('[current]', current + 1).replace('[total]', slides.length);
    // Products off to the side aren't reachable by keyboard or screen reader
    slides.forEach((slide, index) => {
      slide.inert = Boolean(swiper) && index !== current;
    });
  };
  swiper?.on('slideChange', update);
  update();
}

/** @param {HTMLElement} block */
async function load(block) {
  try {
    const response = await fetch(block.dataset.url);
    if (!response.ok) return;
    const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
    const list = doc.querySelector('[data-vt-combine-list]');
    // No products: the block stays out of the page
    if (!list || !block.isConnected) return;

    block.querySelector('[data-vt-combine-notice]')?.remove();
    const carousel = block.querySelector('[data-swiper]');
    carousel.append(document.importNode(list, true));
    carousel.hidden = false;
    block.removeAttribute('data-empty');
    startCarousel(block);
  } catch {
    // Offline or blocked: the product page works without it
  }
}

const near = new IntersectionObserver(
  (entries) => {
    entries.forEach(({ isIntersecting, target }) => {
      if (!isIntersecting) return;
      near.unobserve(target);
      load(target);
    });
  },
  { rootMargin: NEAR }
);

const init = (scope) => scope.querySelectorAll('[data-vt-combine]').forEach((block) => near.observe(block));
init(document);

// Theme editor: the section or the block was rendered again
document.addEventListener('shopify:section:load', (event) => init(event.target));
