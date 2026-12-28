/**
 * Opens a product page drawer from a button: pickup availability, Trade-in…
 *
 * Markup:
 *   <button type="button" aria-haspopup="dialog" aria-controls="DRAWER_ID"
 *     data-vt-drawer-open data-styles="modal.css-url drawer.css-url">
 *   <dialog class="vt-modal vt-drawer" id="DRAWER_ID"> … </dialog>
 *
 * data-vt-drawer-swap on a button inside a dialog closes that dialog first, so
 * the size guide and Find my size replace each other instead of piling up.
 *
 * The listed stylesheets load on first open, so the drawer never opens
 * unstyled and pages that never open one don't pay for them. The shell (Esc,
 * backdrop, focus, round close) comes from assets/modal.js.
 *
 * Delegated: blocks refreshed on a variant change keep working. A module
 * runs once however many blocks load it.
 */

import { loadStylesheet, setupModal } from '@theme/modal';

const loadStyles = (button) =>
  Promise.all((button.dataset.styles || '').split(' ').filter(Boolean).map(loadStylesheet));

/** Ready before the click: no wait between the click and the first frame */
const prepare = (event) => {
  const button = event.target instanceof Element ? event.target.closest('[data-vt-drawer-open]') : null;
  if (button) loadStyles(button);
};
document.addEventListener('pointerover', prepare, { passive: true });
document.addEventListener('focusin', prepare);

document.addEventListener('click', async (event) => {
  const target = event.target instanceof Element ? event.target : null;
  const button = target?.closest('[data-vt-drawer-open]');
  if (!button) return;

  const dialog = document.getElementById(button.getAttribute('aria-controls') || '');
  if (!(dialog instanceof HTMLDialogElement)) return;

  await loadStyles(button);

  if (button.hasAttribute('data-vt-drawer-swap')) button.closest('dialog')?.close();

  // A keyboard click has no pointer position (0, 0): don't place the round close there
  const pointer = event.detail > 0 ? { x: event.clientX, y: event.clientY } : undefined;
  setupModal(dialog).open({ pointer });
});

// Theme editor: selecting a block that shows inside a drawer opens the drawer,
// leaving it closes it. The opener button knows the stylesheets to load.
if (window.Shopify?.designMode) {
  const drawerOf = (event) => event.target.closest?.('dialog.vt-drawer, dialog[data-vt-editor-open]');

  document.addEventListener('shopify:block:select', async (event) => {
    const dialog = drawerOf(event);
    const button = dialog?.id && document.querySelector(`[data-vt-drawer-open][aria-controls="${CSS.escape(dialog.id)}"]`);
    if (!button) return;
    await loadStyles(button);
    if (dialog.isConnected) setupModal(dialog).open();
    event.target.scrollIntoView({ block: 'nearest' });
  });

  document.addEventListener('shopify:block:deselect', (event) => drawerOf(event)?.close());
}
