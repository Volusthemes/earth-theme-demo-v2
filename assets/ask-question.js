/**
 * Ask a question drawer (blocks/_ask-question-drawer.liquid).
 *
 * - Checks the fields when the form is sent and shows the theme's own messages
 *   under them instead of the browser's bubbles.
 * - Shows "Sending…" while the form submits. It submits normally (no fetch), so
 *   Shopify's spam protection can run, and the page reloads.
 * - After the reload, opens the drawer again on the thank you message or the error.
 *
 * assets/drawer-open.js opens the drawer from its button. Delegated listeners:
 * they keep working when the section is rendered again, and a module runs once
 * however many blocks load it.
 */

import { loadStylesheet, setupModal } from '@theme/modal';

// Spam protection may ask the shopper something and be closed: let them send again
const SENDING_MS = 10000;

/** @param {Element} field @param {string} message empty to clear it */
function showError(field, message) {
  const error = field.closest('[data-vt-ask-field]').querySelector('[data-vt-ask-error]');
  error.querySelector('[data-vt-ask-error-text]').textContent = message;
  error.hidden = !message;
  if (message) field.setAttribute('aria-invalid', 'true');
  else field.removeAttribute('aria-invalid');
}

/** @param {HTMLElement} drawer @param {boolean} sending */
function setSending(drawer, sending) {
  const button = drawer.querySelector('[data-vt-ask-submit]');
  const label = button.querySelector('[data-vt-ask-label]');
  label.dataset.text ||= label.textContent;
  label.textContent = sending ? label.dataset.sending : label.dataset.text;
  button.toggleAttribute('aria-busy', sending);
  if (sending) button.setAttribute('aria-busy', 'true');
  drawer.querySelector('[data-vt-ask-status]').textContent = sending ? label.dataset.sending : '';
}

const askField = (target) => (target instanceof Element && target.closest('[data-vt-ask-form]') ? target : null);

// "invalid" doesn't bubble: listen while it travels down
document.addEventListener(
  'invalid',
  (event) => {
    const field = askField(event.target);
    if (!field) return;
    event.preventDefault();
    showError(field, field.validity.valueMissing ? field.dataset.errorEmpty : field.dataset.errorInvalid);
    // The first one with an error takes focus
    if (field.form.querySelector('[aria-invalid="true"]') === field) field.focus();
  },
  true
);

document.addEventListener('input', (event) => {
  const field = askField(event.target);
  if (field?.getAttribute('aria-invalid') === 'true' && field.validity.valid) showError(field, '');
});

// Only fires once every field is valid
document.addEventListener('submit', (event) => {
  const form = askField(event.target);
  const drawer = form?.closest('[data-vt-ask]');
  if (!drawer) return;

  if (drawer.querySelector('[data-vt-ask-submit]').getAttribute('aria-busy') === 'true') {
    event.preventDefault();
    return;
  }
  setSending(drawer, true);
  setTimeout(() => setSending(drawer, false), SENDING_MS);
});

// Back button: the browser may restore the page as it was while sending
window.addEventListener('pageshow', (event) => {
  if (event.persisted) document.querySelectorAll('[data-vt-ask]').forEach((drawer) => setSending(drawer, false));
});

// Closed after the thank you message: the next opening starts with the form
document.addEventListener(
  'close',
  (event) => {
    if (event.target instanceof Element && event.target.matches('[data-vt-ask]') && !window.Shopify?.designMode) {
      event.target.dataset.state = 'form';
    }
  },
  true
);

/** Back from sending: the address ends with the form's id */
async function resume() {
  const form = document.getElementById(window.location.hash.slice(1));
  const drawer = form?.matches('[data-vt-ask-form]') ? form.closest('[data-vt-ask]') : null;
  const posted = drawer?.querySelector('[data-vt-ask-posted]');
  if (!posted) return;

  // Reloading the page shouldn't show the message again
  const url = new URL(window.location.href);
  url.searchParams.delete('contact_posted');
  url.hash = '';
  window.history.replaceState(window.history.state, '', url);

  const button = document.querySelector(`[data-vt-drawer-open][aria-controls="${CSS.escape(drawer.id)}"]`);
  await Promise.all((button?.dataset.styles || '').split(' ').filter(Boolean).map(loadStylesheet));

  // Closing returns the shopper to where they were
  button?.scrollIntoView({ block: 'center', behavior: 'instant' });
  button?.focus({ preventScroll: true });

  const success = posted.dataset.vtAskPosted === 'success';
  drawer.dataset.state = success ? 'success' : 'form';
  setupModal(drawer).open();
  (success ? drawer.querySelector('.vt-ask__success-heading') : posted)?.focus();
}

resume();
