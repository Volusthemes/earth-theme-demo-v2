/**
 * Opens a product page drawer from a button: pickup availability, Trade-in…
 *
 * Markup:
 *   <button type="button" aria-haspopup="dialog" aria-controls="DRAWER_ID"
 *     data-vt-drawer-open data-styles="modal.css-url drawer.css-url">
 *   <dialog class="vt-modal vt-drawer" id="DRAWER_ID"> … </dialog>
 *
 * The listed stylesheets load on first open, so the drawer never opens
 * unstyled and pages that never open one don't pay for them. The shell (Esc,
 * backdrop, focus, round close) comes from assets/modal.js.
 *
 * Delegated: blocks refreshed on a variant change keep working. A module
 * runs once however many blocks load it.
 */

import { loadStylesheet, setupModal } from '@theme/modal';

document.addEventListener('click', async (event) => {
  const target = event.target instanceof Element ? event.target : null;
  const button = target?.closest('[data-vt-drawer-open]');
  if (!button) return;

  const dialog = document.getElementById(button.getAttribute('aria-controls') || '');
  if (!(dialog instanceof HTMLDialogElement)) return;

  const styles = (button.dataset.styles || '').split(' ').filter(Boolean);
  await Promise.all(styles.map(loadStylesheet));

  // A keyboard click has no pointer position (0, 0): don't place the round close there
  const pointer = event.detail > 0 ? { x: event.clientX, y: event.clientY } : undefined;
  setupModal(dialog).open({ pointer });
});
