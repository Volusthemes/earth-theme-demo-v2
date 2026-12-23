/**
 * Pickup availability drawer (blocks/pickup-availability.liquid).
 *
 * "Check other stores" opens the drawer next to it. The modal and drawer
 * styles load on first open; the shell (Esc, backdrop, focus, round close)
 * comes from assets/modal.js. The block itself is refreshed by
 * assets/product.js on a variant change, so a delegated listener keeps working.
 */

import { loadStylesheet, setupModal } from '@theme/modal';

document.addEventListener('click', async (event) => {
  const button = event.target instanceof Element ? event.target.closest('[data-vt-pickup-open]') : null;
  if (!button) return;
  const dialog = document.getElementById(button.getAttribute('aria-controls'));
  if (!(dialog instanceof HTMLDialogElement)) return;

  const styles = (button.dataset.styles || '').split(' ').filter(Boolean);
  await Promise.all(styles.map(loadStylesheet));

  // A keyboard click has no pointer position (0, 0): don't place the round close there
  const pointer = event.detail > 0 ? { x: event.clientX, y: event.clientY } : undefined;
  setupModal(dialog).open({ pointer });
});
