/**
 * Modal shell shared by Quick add (assets/quick-add.js) and the Email signup
 * popup (assets/email-signup-popup.js). Styles: assets/modal.css.
 *
 * Markup:
 *   <dialog class="vt-modal">
 *     <div class="vt-modal__sheet">
 *       <div class="vt-modal__panel"> … <button class="vt-modal__close" data-vt-modal-close> … </div>
 *     </div>
 *   </dialog>
 *
 * - Closes on a backdrop click and on any [data-vt-modal-close].
 * - Adds the round close control outside the box: with a mouse it replaces the
 *   pointer over the backdrop and follows it; on touch it is a static button
 *   above the sheet. It is aria-hidden: the box's own close button serves
 *   keyboard and screen reader users, and Esc closes the dialog too.
 *
 * Imported through the import map in layout/theme.liquid as "@theme/modal".
 */

const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)');

/**
 * Adds a stylesheet once and resolves when it has loaded, so a modal never
 * opens unstyled.
 * @param {string} href
 * @returns {Promise<void>}
 */
export function loadStylesheet(href) {
  const url = new URL(href, window.location.href).href;
  let link = [...document.querySelectorAll('link[rel="stylesheet"]')].find((el) => el.href === url);

  if (link?.sheet) return Promise.resolve();

  if (!link) {
    link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = url;
    document.head.append(link);
  }

  return new Promise((resolve) => {
    link.addEventListener('load', () => resolve(), { once: true });
    // A failed stylesheet should not block the modal forever
    link.addEventListener('error', () => resolve(), { once: true });
  });
}

/**
 * @param {HTMLDialogElement} dialog
 * @returns {{ open: (options?: { pointer?: { x: number, y: number } }) => void }}
 */
export function setupModal(dialog) {
  if (dialog.vtModal) return dialog.vtModal;

  const sheet = dialog.querySelector('.vt-modal__sheet');
  const panel = dialog.querySelector('.vt-modal__panel');

  const cursor = document.createElement('div');
  cursor.className = 'vt-modal__cursor';
  cursor.setAttribute('aria-hidden', 'true');
  cursor.dataset.vtModalClose = '';

  const moveCursor = (x, y) => {
    cursor.style.setProperty('--vt-modal-x', `${x}px`);
    cursor.style.setProperty('--vt-modal-y', `${y}px`);
  };

  dialog.addEventListener('click', (event) => {
    // The backdrop (outside the box) or a close control
    if (event.target === dialog || event.target === sheet || event.target.closest('[data-vt-modal-close]')) {
      dialog.close();
    }
  });

  // Mouse: show the round close cursor only while the pointer is over the backdrop
  dialog.addEventListener('pointermove', (event) => {
    if (!dialog.classList.contains('is-cursor')) return;
    moveCursor(event.clientX, event.clientY);
    cursor.classList.toggle('is-visible', !panel.contains(event.target));
  });
  dialog.addEventListener('pointerleave', () => cursor.classList.remove('is-visible'));
  dialog.addEventListener('close', () => cursor.classList.remove('is-visible'));

  const api = {
    /**
     * @param {{ pointer?: { x: number, y: number } }} [options] where the click
     *   that opened the modal happened, so the cursor shows before the mouse moves
     */
    open({ pointer } = {}) {
      // Same icon as the box's close button
      const icon = panel.querySelector('.vt-modal__close svg');
      cursor.replaceChildren(...(icon ? [icon.cloneNode(true)] : []));

      if (!dialog.open) dialog.showModal();

      const follow = finePointer.matches;
      dialog.classList.toggle('is-cursor', follow);

      if (follow) {
        dialog.append(cursor);
        if (pointer) {
          moveCursor(pointer.x, pointer.y);
          cursor.classList.toggle('is-visible', !panel.contains(document.elementFromPoint(pointer.x, pointer.y)));
        }
      } else {
        sheet.prepend(cursor);
      }
    },
  };

  dialog.vtModal = api;
  return api;
}
