/**
 * Modal shell shared by Quick add (assets/quick-add.js), the Email signup
 * popup (assets/email-signup-popup.js) and drawers (assets/drawer.css, e.g.
 * the collection filters in assets/facets.js). Styles: assets/modal.css.
 *
 * Markup:
 *   <dialog class="vt-modal">
 *     <div class="vt-modal__sheet">
 *       <div class="vt-modal__panel"> … <button class="vt-modal__close" data-vt-modal-close> … </div>
 *     </div>
 *   </dialog>
 *
 * - Closes on a backdrop click and on any [data-vt-modal-close].
 * - open({ modal: false }) shows it without a backdrop (dialog.show()): the
 *   page stays usable, focus stays where it is, and Esc closes it while focus
 *   is inside. Used by the popup's corner positions (.vt-modal--corner).
 * - Adds the round close control outside the box: with a mouse it replaces the
 *   pointer over the backdrop and follows it; on touch it is a static button
 *   above the sheet. It is aria-hidden: the box's own close button serves
 *   keyboard and screen reader users, and Esc closes the dialog too.
 * - Bottom sheets on phones (data-vt-modal-swipe on the dialog) get a drag handle
 *   at the top: a swipe down on it closes them. Not for drawers, which come from the side.
 *
 * Imported through the import map in layout/theme.liquid as "@theme/modal".
 */

const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)');

/**
 * Versioned URL from the import map (layout/theme.liquid), so a theme update
 * never gets a stale cached stylesheet; the plain asset URL as a fallback.
 * @param {string} file
 */
export function styleUrl(file) {
  try {
    return import.meta.resolve(`@theme/${file}`);
  } catch {
    return new URL(file, import.meta.url).href;
  }
}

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

const CLOSE_DISTANCE = 96;
const CLOSE_SPEED = 0.5; // px per ms

/**
 * The drag handle of a bottom sheet (shown on phones only, assets/modal.css).
 * Decorative for screen readers: the close button does the same.
 * @param {HTMLDialogElement} dialog
 * @param {HTMLElement} sheet
 * @param {HTMLElement} panel
 */
function setupSwipe(dialog, sheet, panel) {
  let handle = panel.querySelector('[data-vt-modal-handle]');
  if (!handle) {
    handle = document.createElement('span');
    handle.className = 'vt-modal__handle';
    handle.setAttribute('aria-hidden', 'true');
    panel.prepend(handle);
  }

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let start = null;
  let distance = 0;

  handle.addEventListener('pointerdown', (event) => {
    start = { y: event.clientY, time: event.timeStamp };
    distance = 0;
    handle.setPointerCapture(event.pointerId);
  });
  handle.addEventListener('pointermove', (event) => {
    if (!start) return;
    distance = Math.max(0, event.clientY - start.y);
    // translate, not transform: the sheets' own opening motion uses transform
    sheet.style.translate = `0 ${distance}px`;
  });

  const end = (event) => {
    if (!start) return;
    const speed = distance / Math.max(1, event.timeStamp - start.time);
    start = null;
    const closing =
      event.type === 'pointerup' && (distance > CLOSE_DISTANCE || (distance > 24 && speed > CLOSE_SPEED));
    const motion = sheet.animate([{ translate: `0 ${distance}px` }, { translate: closing ? '0 100%' : '0 0' }], {
      duration: reducedMotion.matches ? 0 : 200,
      easing: 'ease-out',
      fill: 'forwards',
    });
    sheet.style.translate = '';
    if (closing) dialog.close();
    // Back in place once the dialog has faded out, ready for the next time
    setTimeout(() => motion.cancel(), closing ? 350 : 200);
  };
  handle.addEventListener('pointerup', end);
  handle.addEventListener('pointercancel', end);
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

  let last = { x: 0, y: 0 };
  const moveCursor = (x, y) => {
    last = { x, y };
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

  // A non-modal dialog doesn't close on Esc by itself
  dialog.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && dialog.open && !dialog.matches(':modal')) {
      event.preventDefault();
      dialog.close();
    }
  });

  const api = {
    /**
     * @param {{ pointer?: { x: number, y: number }, modal?: boolean }} [options]
     *   pointer: where the click that opened the modal happened, so the cursor
     *   shows before the mouse moves. modal: false for no backdrop (see above).
     */
    open({ pointer, modal = true } = {}) {
      if (!modal) {
        dialog.classList.remove('is-cursor');
        cursor.remove();
        if (!dialog.open) {
          // show() moves focus into the dialog like showModal(); without a
          // backdrop the visitor may be busy on the page, so put it back
          const previous = document.activeElement;
          dialog.show();
          if (previous && previous !== document.body) previous.focus({ preventScroll: true });
          else document.activeElement?.blur();
        }
        return;
      }

      // Same icon as the box's close button. A close button that shows text
      // instead (drawers) supplies the icon in <template data-vt-modal-icon>.
      const icon =
        panel.querySelector('.vt-modal__close svg') ||
        panel.querySelector('template[data-vt-modal-icon]')?.content.querySelector('svg');
      cursor.replaceChildren(...(icon ? [icon.cloneNode(true)] : []));

      if (!dialog.open) dialog.showModal();

      const follow = finePointer.matches;
      dialog.classList.toggle('is-cursor', follow);

      if (follow) {
        dialog.append(cursor);
        if (pointer) {
          moveCursor(pointer.x, pointer.y);
          const check = () =>
            cursor.classList.toggle('is-visible', !panel.contains(document.elementFromPoint(last.x, last.y)));
          check();
          // The box is still moving in, by animation (modals) or transition
          // (drawers): check again once it is in place
          Promise.allSettled(sheet.getAnimations().map((animation) => animation.finished)).then(() => {
            if (dialog.open) check();
          });
        }
      } else {
        sheet.prepend(cursor);
      }
    },
  };

  if (dialog.hasAttribute('data-vt-modal-swipe')) setupSwipe(dialog, sheet, panel);

  dialog.vtModal = api;
  return api;
}
