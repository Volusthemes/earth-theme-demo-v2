/**
 * Product media gallery (snippets/product-gallery.liquid) and the sticky column
 * of the Product information section.
 *
 * Phones and tablets: the media list is a CSS scroll-snap carousel. This script
 * keeps the "2 / 6" counter and the thumbnails in step with it, scrolls it when
 * a thumbnail or a color is picked (never the page), and pauses a video that
 * was swiped away.
 * Desktop: the media sit in a grid; a picked color's image moves to the front.
 * The quick view (data-slider) is a carousel on every screen.
 *
 * - Variant change (vt:variant:change from assets/product.js): jump to the
 *   variant's image. With "Show only the selected variant's media", the other
 *   variants' media hide (groups come from data-media-group, see the snippet).
 * - Images open the lightbox (assets/product-lightbox.js, loaded on first use).
 *   Closing it leaves the gallery on the image seen last.
 * - Videos start from a play button; the browser's controls show from then on, and
 *   the counter steps aside for them.
 * - 3D models load the model viewer on demand; "View in your space" uses Shopify XR.
 * - Sticky column (desktop): whichever column is shorter stays in view, if it fits.
 *
 * Loaded as a module, so it runs once however many galleries a page has.
 */

/** @type {WeakMap<Element, { play?: () => void, pause?: () => void }>} */
const modelViewers = new WeakMap();

const desktop = window.matchMedia('(min-width: 990px)');
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

/** @type {WeakMap<HTMLElement, ReturnType<typeof setupGallery>>} */
const galleries = new WeakMap();

const behavior = () => (reducedMotion.matches ? 'auto' : 'smooth');

/* ---------- Gallery ---------- */

/** @param {HTMLElement} root [data-vt-gallery] */
export function setupGallery(root) {
  if (galleries.has(root)) return galleries.get(root);

  const viewport = root.querySelector('[data-vt-gallery-viewport]');
  const list = viewport?.querySelector('ul');
  const thumbs = root.querySelector('[data-vt-gallery-thumbs]');
  const current = root.querySelector('[data-vt-gallery-current]');
  const total = root.querySelector('[data-vt-gallery-total]');

  /** @returns {HTMLElement[]} */
  const items = () => [...(list?.children || [])].filter((item) => !item.hidden);
  const thumbFor = (id) => thumbs?.querySelector(`[data-media-id="${id}"]`);
  const itemFor = (id) => list?.querySelector(`:scope > [data-media-id="${id}"]`);

  let active = items()[0] || null;
  const isGrid = () => desktop.matches && !root.hasAttribute('data-slider');

  /** @param {HTMLElement} item */
  function setActive(item) {
    if (!item) return;
    const visible = items();
    active = item;
    if (current) current.textContent = String(visible.indexOf(item) + 1);
    if (total) total.textContent = String(visible.length);

    thumbs?.querySelectorAll('a').forEach((link) => link.removeAttribute('aria-current'));
    const thumb = thumbFor(item.dataset.mediaId);
    const link = thumb?.querySelector('a');
    if (link) {
      link.setAttribute('aria-current', 'true');
      // Center the thumbnail inside its own row; the browser stops at the ends,
      // so the row stays filled. The page doesn't move.
      thumbs.scrollTo({
        left: thumb.offsetLeft - (thumbs.clientWidth - thumb.offsetWidth) / 2,
        behavior: behavior(),
      });
    }

    pauseOthers(item);
    updateCounter();
  }

  /** The counter sits on the controls of a started or embedded video: hide it there. */
  function updateCounter() {
    root.classList.toggle('has-video-controls', Boolean(active?.querySelector('video[controls], iframe')));
  }

  /** Play button over each video, in place of the browser's controls until it starts. */
  function setupVideos() {
    list?.querySelectorAll('[data-vt-video-play]').forEach((button) => {
      const video = button.parentElement.querySelector('video');
      if (!video) return;

      /** @param {boolean} started */
      const setStarted = (started) => {
        const hadFocus = document.activeElement === (started ? button : video);
        video.controls = started;
        button.hidden = started;
        if (hadFocus) (started ? video : button).focus({ preventScroll: true });
        updateCounter();
      };

      button.addEventListener('click', () => {
        setStarted(true);
        pauseOthers(video);
        video.play().catch(() => {});
      });
      video.addEventListener('ended', () => {
        if (!document.fullscreenElement) setStarted(false);
      });
      setStarted(false);
    });
  }

  /**
   * Scroll the carousel to an item (phones/tablets).
   * @param {HTMLElement} item
   * @param {ScrollBehavior} [how]
   */
  function goTo(item, how = behavior()) {
    if (!item || !list) return;
    // offsetLeft is measured from the list (position: relative), whatever its scroll;
    // less the first item's, for a list with padding
    list.scrollTo({ left: item.offsetLeft - items()[0].offsetLeft, behavior: how });
    setActive(item);
  }

  /** Pause videos outside the active item, so sound doesn't play off screen, and put
      3D models back to their preview, so the carousel can be swiped past them. */
  function pauseOthers(keep) {
    list?.querySelectorAll('[data-vt-gallery-model]').forEach((model) => {
      const viewer = modelViewers.get(model);
      if (!viewer || keep?.contains(model)) return;
      viewer.pause?.();
      model.classList.remove('is-loaded');
    });
    list?.querySelectorAll('[data-vt-gallery-video]').forEach((video) => {
      if (keep && (keep.contains(video) || video.contains(keep))) return;
      video.querySelector('video')?.pause();
      const frame = video.querySelector('iframe');
      if (frame?.contentWindow) {
        frame.contentWindow.postMessage(JSON.stringify({ event: 'command', func: 'pauseVideo', args: '' }), '*');
        frame.contentWindow.postMessage(JSON.stringify({ method: 'pause' }), '*');
      }
    });
  }

  // The item most in view of the carousel is the active one
  const observer = new IntersectionObserver(
    (entries) => {
      if (isGrid()) return;
      const seen = entries.filter((entry) => entry.isIntersecting && entry.intersectionRatio >= 0.6);
      if (seen.length) setActive(/** @type {HTMLElement} */ (seen[seen.length - 1].target));
    },
    { root: list, threshold: [0.6] }
  );
  if (root.hasAttribute('data-slider')) {
    // Quick view: phones show several items at once. The active one is at the start,
    // or the last one when the list can't scroll further.
    let settled;
    list?.addEventListener(
      'scroll',
      () => {
        clearTimeout(settled);
        settled = setTimeout(() => {
          const visible = items();
          if (!visible.length) return;
          const position = Math.abs(list.scrollLeft);
          const atEnd = position > 2 && position >= list.scrollWidth - list.clientWidth - 2;
          const distance = (item) => Math.abs(Math.abs(item.offsetLeft - visible[0].offsetLeft) - position);
          const item = atEnd ? visible.at(-1) : visible.reduce((a, b) => (distance(b) < distance(a) ? b : a));
          if (item !== active) setActive(item);
        }, 80);
      },
      { passive: true }
    );
  } else {
    [...(list?.children || [])].forEach((item) => observer.observe(item));
  }

  thumbs?.addEventListener('click', (event) => {
    const link = event.target instanceof Element ? event.target.closest('a') : null;
    if (!link) return;
    event.preventDefault();
    const item = itemFor(link.closest('[data-media-id]').dataset.mediaId);
    goTo(item);
  });

  /**
   * Show the variant's media group only ("Show only the selected variant's media").
   * @param {HTMLElement} featured
   */
  function filterGroups(featured) {
    if (!root.hasAttribute('data-hide-variant-media')) return;
    const group = featured.dataset.mediaGroup;
    [...list.children].forEach((item) => {
      const hide = item.dataset.mediaGroup !== '0' && item.dataset.mediaGroup !== group;
      item.hidden = hide;
      const thumb = thumbFor(item.dataset.mediaId);
      if (thumb) thumb.hidden = hide;
    });
  }

  /** @param {string|number|null} mediaId */
  function showVariantMedia(mediaId) {
    const item = mediaId ? itemFor(mediaId) : null;
    if (!item) return;
    filterGroups(item);

    // The variant's image moves to the front, as on page load: always on
    // desktop, and on phones when only its media show. Otherwise phones keep
    // the order and the carousel jumps to it.
    const toFront = isGrid() || root.hasAttribute('data-hide-variant-media');
    if (toFront && list.firstElementChild !== item) {
      list.prepend(item);
      const thumb = thumbFor(item.dataset.mediaId);
      if (thumb) thumbs.prepend(thumb);
    }

    if (!isGrid()) {
      goTo(item);
      return;
    }
    setActive(item);

    // The shopper is down at the picker with the details pinned beside a long
    // gallery: bring the gallery's top into view so the change is visible.
    const layout = root.closest('.vt-product__layout');
    const top = root.getBoundingClientRect().top;
    if (layout?.dataset.sticky === 'details' && top < 0) {
      window.scrollBy({ top: top - headerOffset(layout) - 24, behavior: behavior() });
    }
  }

  /**
   * After the lightbox closes: the gallery shows the image seen last.
   * @param {string} mediaId
   */
  function returnFrom(mediaId) {
    const item = itemFor(mediaId);
    if (!item) return;
    if (desktop.matches) {
      const rect = item.getBoundingClientRect();
      if (rect.bottom < 0 || rect.top > window.innerHeight) item.scrollIntoView({ block: 'center' });
      setActive(item);
    } else {
      goTo(item, 'auto');
    }
    item.querySelector('[data-vt-lightbox-open]')?.focus({ preventScroll: true });
  }

  const api = { goTo, setActive, showVariantMedia, returnFrom, pauseOthers };
  galleries.set(root, api);
  if (active) setActive(active);
  setupVideos();
  setupModels(root);
  // Quick view: a YouTube or Vimeo player takes its poster's place
  list?.addEventListener('click', (event) => {
    const button = event.target instanceof Element ? event.target.closest('[data-vt-embed-play]') : null;
    if (!button) return;
    const player = button.nextElementSibling.content.cloneNode(true);
    const video = button.parentElement;
    video.replaceChildren(player);
    video.querySelector('iframe')?.focus({ preventScroll: true });
    updateCounter();
  });
  return api;
}

/* ---------- 3D models ---------- */

/** @param {HTMLElement} root */
function setupModels(root) {
  const data = root.querySelector('[data-vt-gallery-models]');
  if (!data || !window.Shopify?.loadFeatures) return;

  const addModels = () => {
    window.ShopifyXR.addModels(JSON.parse(data.textContent));
    window.ShopifyXR.setupXRElements();
  };

  // "View in your space" (augmented reality on supported phones)
  window.Shopify.loadFeatures([
    {
      name: 'shopify-xr',
      version: '1.0',
      onLoad: (errors) => {
        if (errors) return;
        // The script can be loaded but still starting up: it says when it is ready
        if (window.ShopifyXR) addModels();
        else document.addEventListener('shopify_xr_initialized', addModels, { once: true });
      },
    },
  ]);
}

document.addEventListener('click', async (event) => {
  const button = event.target instanceof Element ? event.target.closest('[data-vt-model-load]') : null;
  if (!button) return;
  const model = button.closest('[data-vt-gallery-model]');
  // Seen before: back to it
  const opened = model && modelViewers.get(model);
  if (opened) {
    model.classList.add('is-loaded');
    opened.play?.();
    model.querySelector('model-viewer')?.focus({ preventScroll: true });
    return;
  }

  const template = model?.querySelector('[data-vt-model-template]');
  if (!template || !window.Shopify?.loadFeatures || model.classList.contains('is-loaded')) return;

  model.append(template.content.cloneNode(true));
  model.classList.add('is-loaded');
  const viewer = model.querySelector('model-viewer');
  if (!viewer) return;

  const { startModel } = await import('@theme/product-model');
  const ui = await startModel(viewer);
  if (!ui) return;
  modelViewers.set(model, ui);
  viewer.focus({ preventScroll: true });
});

/* ---------- Lightbox ---------- */

document.addEventListener('click', async (event) => {
  const link = event.target instanceof Element ? event.target.closest('[data-vt-lightbox-open]') : null;
  if (!link) return;
  const root = link.closest('[data-vt-gallery]');
  if (!root?.dataset.lightboxScript) return;
  // New tab or window: let the link open the large image
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
  event.preventDefault();

  const gallery = setupGallery(root);
  const mediaId = link.closest('[data-media-id]').dataset.mediaId;
  try {
    const { openLightbox } = await import(root.dataset.lightboxScript);
    gallery.pauseOthers(null);
    openLightbox({ gallery: root, mediaId, onClose: (lastId) => gallery.returnFrom(lastId) });
  } catch (error) {
    window.location.href = link.href;
  }
});

/* ---------- Sticky column (desktop) ---------- */

/** @param {HTMLElement} layout */
function headerOffset(layout) {
  return parseFloat(getComputedStyle(layout).getPropertyValue('--vt-header-offset')) || 0;
}

/**
 * The shorter column stays in view, but only if it fits on screen: a pinned
 * column taller than the window would hide its own bottom (the buy buttons).
 * @param {HTMLElement} layout
 */
function updateSticky(layout) {
  const media = layout.querySelector('.vt-product__media');
  const details = layout.querySelector('.vt-product__details');
  let sticky = '';
  if (desktop.matches && media && details) {
    const mediaHeight = media.offsetHeight;
    const detailsHeight = details.offsetHeight;
    const room = window.innerHeight - headerOffset(layout) - 48;
    if (Math.abs(mediaHeight - detailsHeight) > 1) {
      const shorter = mediaHeight < detailsHeight ? 'media' : 'details';
      if (Math.min(mediaHeight, detailsHeight) <= room) sticky = shorter;
    }
  }
  if (layout.dataset.sticky !== sticky) layout.dataset.sticky = sticky;
}

const stickyObserver = new ResizeObserver((entries) => {
  const layouts = new Set(entries.map((entry) => entry.target.closest('.vt-product__layout--sticky')));
  layouts.forEach((layout) => layout && updateSticky(layout));
});

/** @param {HTMLElement} layout */
function setupSticky(layout) {
  const media = layout.querySelector('.vt-product__media');
  const details = layout.querySelector('.vt-product__details');
  if (media) stickyObserver.observe(media);
  if (details) stickyObserver.observe(details);
  updateSticky(layout);
}

const refreshSticky = () => document.querySelectorAll('.vt-product__layout--sticky').forEach(updateSticky);
window.addEventListener('resize', refreshSticky);
desktop.addEventListener('change', refreshSticky);

/* ---------- Start ---------- */

/** @param {ParentNode} scope */
function init(scope = document) {
  scope.querySelectorAll('[data-vt-gallery]').forEach((root) => setupGallery(/** @type {HTMLElement} */ (root)));
  scope.querySelectorAll('.vt-product__layout--sticky').forEach((layout) => setupSticky(/** @type {HTMLElement} */ (layout)));
}

init();

// Theme editor: a section re-rendered after a setting change
document.addEventListener('shopify:section:load', (event) => init(event.target));

document.addEventListener('vt:variant:change', (event) => {
  const { sectionId, variant } = event.detail || {};
  const root = document.querySelector(`[data-vt-gallery][data-section-id="${CSS.escape(String(sectionId))}"]`);
  if (!root || !variant) return;
  setupGallery(root).showVariantMedia(variant.featuredMediaId);
});
