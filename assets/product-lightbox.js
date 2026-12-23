/**
 * Product image lightbox (zoom view), opened by assets/product-gallery.js on the
 * first click on a gallery image. Markup: the <template data-vt-lightbox-template>
 * in snippets/product-gallery.liquid. Styles: assets/product-lightbox.css.
 *
 * - Built on the theme's Swiper (already on every page) and its Zoom module:
 *   pinch and double-tap on touch screens, click and move the mouse on desktop.
 * - Images only: videos and 3D models play on the page. Images hidden on the
 *   page (another variant's media) are left out.
 * - A sharper image (up to 3000px) loads for the image on screen only, with a
 *   "Loading detail" note if it takes a moment.
 * - <dialog> with showModal(): Esc closes, focus stays inside, the page behind
 *   doesn't scroll (scroll-lock, theme.css). The phone's Back button closes it
 *   too, and so does swiping the image down.
 * - Closing hands the last image back to the gallery, so the page shows it.
 */

import { loadStylesheet } from '@theme/modal';

const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)');
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const HINT_KEY = 'vt-lightbox-hint';

/**
 * @param {{ gallery: HTMLElement, mediaId: string, onClose?: (mediaId: string) => void }} options
 */
export async function openLightbox({ gallery, mediaId, onClose }) {
  const template = gallery.querySelector('[data-vt-lightbox-template]');
  if (!template || gallery.querySelector('.vt-lightbox[open]')) return;

  await loadStylesheet(gallery.dataset.lightboxStyle);

  const dialog = /** @type {HTMLDialogElement} */ (template.content.firstElementChild.cloneNode(true));
  const wrapper = dialog.querySelector('.swiper-wrapper');
  const thumbList = dialog.querySelector('.vt-lightbox__thumbs');

  // Same images, same order as the page (a color pick may have moved one to the front)
  const order = [...gallery.querySelectorAll('.vt-product-gallery__item--image:not([hidden])')].map(
    (item) => item.dataset.mediaId
  );
  const pick = (container) =>
    order.map((id) => container.querySelector(`:scope > [data-media-id="${id}"]`)).filter(Boolean);
  wrapper.replaceChildren(...pick(wrapper));
  thumbList.replaceChildren(...pick(thumbList));

  const slides = [...wrapper.children];
  const count = slides.length;
  if (!count) return;
  const start = Math.max(0, order.indexOf(String(mediaId)));

  dialog.classList.toggle('is-single', count < 2);
  // Past 15 images the dots no longer fit a small phone: the counter is enough
  dialog.classList.toggle('is-many', count > 15);
  dialog.querySelector('[data-vt-lightbox-total]').textContent = String(count);
  // The image the shopper tapped is likely in the browser cache already
  slides[start].querySelector('img')?.setAttribute('loading', 'eager');

  const current = dialog.querySelector('[data-vt-lightbox-current]');
  const loading = dialog.querySelector('[data-vt-lightbox-loading]');
  const hint = dialog.querySelector('[data-vt-lightbox-hint]');
  const prev = dialog.querySelector('[data-vt-lightbox-prev]');
  const next = dialog.querySelector('[data-vt-lightbox-next]');
  const thumbButtons = [...dialog.querySelectorAll('[data-vt-lightbox-thumb]')];
  const slideLabel = (dialog.dataset.slideLabel || '%i / %t').replace('%i', '{{index}}').replace('%t', '{{slidesLength}}');

  gallery.append(dialog);
  dialog.showModal();
  dialog.querySelector('[data-vt-lightbox-close]').focus();

  const swiper = new window.Swiper(dialog.querySelector('.swiper'), {
    initialSlide: start,
    spaceBetween: 16,
    speed: reducedMotion.matches ? 0 : 300,
    grabCursor: false,
    zoom: {
      maxRatio: 3,
      // Desktop zooms on a single click (below) and follows the mouse
      toggle: !finePointer.matches,
      panOnMouseMove: finePointer.matches,
    },
    keyboard: { enabled: true },
    navigation: { prevEl: prev, nextEl: next },
    pagination: { el: dialog.querySelector('[data-vt-lightbox-dots]') },
    a11y: {
      slideLabelMessage: slideLabel,
      prevSlideMessage: prev.getAttribute('aria-label'),
      nextSlideMessage: next.getAttribute('aria-label'),
    },
  });

  /* ----- Sharper image for the slide on screen ----- */

  let loadingTimer = 0;
  function loadDetail() {
    const slide = swiper.slides[swiper.activeIndex];
    const img = slide?.querySelector('img[data-vt-hires]');
    clearTimeout(loadingTimer);
    loading.hidden = true;
    if (!img || img.dataset.vtLoaded) return;

    const url = img.dataset.vtHires;
    const detail = new Image();
    // Only say "Loading detail" when it takes a moment
    loadingTimer = window.setTimeout(() => {
      if (swiper.slides[swiper.activeIndex] === slide) loading.hidden = false;
    }, 300);
    const done = () => {
      clearTimeout(loadingTimer);
      if (swiper.slides[swiper.activeIndex] === slide) loading.hidden = true;
    };
    detail.onload = () => {
      img.removeAttribute('srcset');
      img.removeAttribute('sizes');
      img.src = url;
      img.dataset.vtLoaded = 'true';
      done();
    };
    detail.onerror = done;
    detail.src = url;
  }

  /* ----- Counter and thumbnails ----- */

  function update() {
    const index = swiper.activeIndex;
    current.textContent = String(index + 1);
    thumbButtons.forEach((button, i) => {
      if (i === index) {
        button.setAttribute('aria-current', 'true');
        const item = button.parentElement;
        thumbList.scrollTo({
          left: item.offsetLeft - (thumbList.clientWidth - item.offsetWidth) / 2,
          behavior: reducedMotion.matches ? 'auto' : 'smooth',
        });
      } else {
        button.removeAttribute('aria-current');
      }
    });
    loadDetail();
  }

  thumbButtons.forEach((button, i) => button.addEventListener('click', () => swiper.slideTo(i)));
  swiper.on('slideChange', update);
  update();

  swiper.on('zoomChange', (_, scale) => {
    dialog.classList.toggle('is-zoomed', scale > 1);
    hideHint();
  });

  // Desktop: one click zooms in where the pointer is, the next one zooms out
  swiper.on('click', (_, event) => {
    if (!finePointer.matches) return;
    if (!(event.target instanceof Element) || !event.target.closest('.swiper-zoom-container')) return;
    swiper.zoom.toggle(event);
  });

  /* ----- "Pinch or double-tap to zoom", once per visit on touch screens ----- */

  let hintTimer = 0;
  function hideHint() {
    clearTimeout(hintTimer);
    hint.hidden = true;
  }
  let hintSeen = true;
  try {
    hintSeen = sessionStorage.getItem(HINT_KEY) === '1';
    sessionStorage.setItem(HINT_KEY, '1');
  } catch (error) {
    // Storage blocked: show it every time
    hintSeen = false;
  }
  if (!finePointer.matches && !hintSeen) {
    hint.hidden = false;
    hintTimer = window.setTimeout(hideHint, 3500);
  }

  /* ----- Swipe down to close (touch, not zoomed) ----- */

  const swiperEl = dialog.querySelector('.swiper');
  let drag = null;
  dialog.addEventListener(
    'touchstart',
    (event) => {
      hideHint();
      drag =
        event.touches.length === 1 && swiper.zoom.scale === 1
          ? { x: event.touches[0].clientX, y: event.touches[0].clientY, dy: 0, axis: '' }
          : null;
    },
    { passive: true }
  );
  dialog.addEventListener(
    'touchmove',
    (event) => {
      if (!drag || event.touches.length !== 1) return;
      const dx = event.touches[0].clientX - drag.x;
      const dy = event.touches[0].clientY - drag.y;
      if (!drag.axis && Math.hypot(dx, dy) > 10) drag.axis = Math.abs(dy) > Math.abs(dx) * 1.2 ? 'y' : 'x';
      if (drag.axis !== 'y') return;
      drag.dy = Math.max(0, dy);
      swiperEl.style.transition = 'none';
      swiperEl.style.transform = `translateY(${drag.dy}px)`;
      dialog.style.setProperty('--vt-lightbox-drag', String(Math.min(drag.dy / 300, 1)));
    },
    { passive: true }
  );
  const endDrag = () => {
    if (!drag || drag.axis !== 'y') {
      drag = null;
      return;
    }
    const closing = drag.dy > 100;
    drag = null;
    swiperEl.style.transition = '';
    if (closing) {
      dialog.close();
    } else {
      swiperEl.style.transform = '';
      dialog.style.removeProperty('--vt-lightbox-drag');
    }
  };
  dialog.addEventListener('touchend', endDrag);
  dialog.addEventListener('touchcancel', endDrag);

  /* ----- Closing: button, Esc, Back button ----- */

  // Back on a phone closes the zoom view instead of leaving the product page
  let closedByBack = false;
  window.history.pushState({ ...(window.history.state || {}), vtLightbox: true }, '');
  const onPopState = () => {
    if (!dialog.open) return;
    closedByBack = true;
    dialog.close();
  };
  window.addEventListener('popstate', onPopState);

  dialog.addEventListener('click', (event) => {
    if (event.target instanceof Element && event.target.closest('[data-vt-lightbox-close]')) dialog.close();
  });

  dialog.addEventListener(
    'close',
    () => {
      const lastId = swiper.slides[swiper.activeIndex]?.dataset.mediaId || String(mediaId);
      window.removeEventListener('popstate', onPopState);
      clearTimeout(loadingTimer);
      hideHint();
      if (!closedByBack && window.history.state?.vtLightbox) window.history.back();
      onClose?.(lastId);
      // Let the fade-out finish (product-lightbox.css), then clean up
      window.setTimeout(() => {
        swiper.destroy(true, true);
        dialog.remove();
      }, 250);
    },
    { once: true }
  );
}
