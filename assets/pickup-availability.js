/**
 * Pickup in store drawer (blocks/pickup-availability.liquid): the "Change"
 * button closes the drawer and takes the shopper to the variant picker, so
 * they can pick another size or color. The block is refreshed with the new
 * variant by assets/product.js. Opening the drawer is assets/drawer-open.js.
 *
 * The block is replaced on every variant change, so the listener is delegated.
 */

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

document.addEventListener('click', (event) => {
  const target = event.target instanceof Element ? event.target : null;
  const change = target?.closest('[data-vt-pickup-change]');
  if (!change) return;

  const dialog = change.closest('dialog');
  const picker = change.closest('[data-vt-product]')?.querySelector('[data-vt-variant-picker]');
  dialog?.close();
  if (!picker) return;
  picker.scrollIntoView({ block: 'center', behavior: reducedMotion.matches ? 'auto' : 'smooth' });
  const control = picker.querySelector('input:checked, select, input');
  control?.focus({ preventScroll: true });
});
