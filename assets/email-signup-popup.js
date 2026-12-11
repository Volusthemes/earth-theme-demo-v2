/**
 * Email signup popup (sections/email-signup-popup.liquid).
 *
 * When it opens
 * - After the section's delay, or sooner when the visitor scrolls halfway down
 *   the page. It waits while another dialog is open or the visitor is typing.
 * - Not again for N days after it is closed (localStorage), never again after
 *   a signup, never for customers who already accept marketing.
 * - Theme editor: only while the section is selected, never on a timer.
 *
 * Submitting
 * - The customer form submits normally (no fetch), so Shopify's spam
 *   protection can run. The page reloads at #<form id>; the section marks the
 *   result and this script reopens the popup on the thank-you step or on the
 *   error.
 * - Email checks use the browser's validation with the theme's own messages.
 */

import { loadStylesheet, setupModal } from '@theme/modal';

const STORAGE_KEY = 'vt-email-popup';
const DAY_MS = 24 * 60 * 60 * 1000;
const RETRY_MS = 5000;
const COPIED_MS = 2000;

const readState = () => {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY)) || {};
  } catch {
    return {};
  }
};

const writeState = (state) => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...readState(), ...state }));
  } catch {
    // Storage blocked (private mode): the popup can show again next visit
  }
};

function initPopup(dialog) {
  if (dialog.vtPopup) return;
  dialog.vtPopup = true;

  const data = dialog.dataset;
  const designMode = 'designMode' in data;
  const modal = setupModal(dialog);

  const steps = {
    form: dialog.querySelector('[data-vt-popup-step="form"]'),
    success: dialog.querySelector('[data-vt-popup-step="success"]'),
  };
  const form = dialog.querySelector('form');
  const email = form.querySelector('input[type="email"]');
  const error = dialog.querySelector('.vt-popup__error');
  const errorText = dialog.querySelector('[data-vt-popup-error-text]');
  const image = dialog.querySelector('.vt-popup__image');

  // Name the dialog after the step's main heading: the highest level, so an
  // eyebrow Subheading above the Heading block isn't picked
  const nameFrom = (step) => {
    const heading = [...steps[step].querySelectorAll('h1, h2, h3, h4, h5, h6')].sort(
      (a, b) => a.tagName.localeCompare(b.tagName),
    )[0];
    if (!heading) return;
    heading.id ||= `${dialog.id}-${step}-title`;
    dialog.setAttribute('aria-labelledby', heading.id);
  };

  const showStep = (step) => {
    Object.entries(steps).forEach(([name, el]) => {
      el.hidden = name !== step;
    });
    nameFrom(step);
  };

  let stylesReady;
  const prepare = () => {
    stylesReady ||= Promise.all((data.styles || '').split(' ').filter(Boolean).map(loadStylesheet));

    // The image is lazy and the dialog hidden: start it now on desktop, where it shows
    if (image && window.matchMedia('(min-width: 750px)').matches) {
      image.loading = 'eager';
      const decoded = image.decode?.().catch(() => {}) ?? Promise.resolve();
      return Promise.all([stylesReady, Promise.race([decoded, new Promise((r) => setTimeout(r, 1500))])]);
    }
    return stylesReady;
  };

  const open = async (step = 'form') => {
    await prepare();
    showStep(step);
    modal.open();

    if (step === 'success') {
      dialog.querySelector('.vt-popup__success-title')?.focus();
    }
  };

  /* ---------- Remember a dismissal ---------- */

  dialog.addEventListener('close', () => {
    if (designMode) return;
    if (!readState().subscribed) writeState({ dismissed: Date.now() });
  });

  /* ---------- Email validation ---------- */

  const showError = (message) => {
    errorText.textContent = message;
    error.hidden = !message;
    if (message) email.setAttribute('aria-invalid', 'true');
    else email.removeAttribute('aria-invalid');
  };

  const messageFor = () =>
    email.validity.valueMissing ? email.dataset.errorEmpty : email.dataset.errorInvalid;

  // The browser's own bubble is replaced by the theme's message under the field
  email.addEventListener('invalid', (event) => {
    event.preventDefault();
    showError(messageFor());
    email.focus();
  });

  email.addEventListener('input', () => {
    if (email.getAttribute('aria-invalid') === 'true' && email.checkValidity()) showError('');
  });

  form.addEventListener('submit', () => {
    // Only fires when valid: the browser submits the form normally
    form.querySelector('[type="submit"]').setAttribute('aria-busy', 'true');
  });

  /* ---------- Copy the discount code ---------- */

  const copyButton = dialog.querySelector('[data-vt-popup-copy]');
  if (copyButton) {
    const code = dialog.querySelector('[data-vt-popup-code]');
    const label = copyButton.querySelector('[data-vt-popup-copy-label]');
    const status = dialog.querySelector('[data-vt-popup-copy-status]');
    const defaultLabel = label.textContent;
    let timer;

    copyButton.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(code.textContent.trim());
      } catch {
        // No clipboard access: select the code so it can be copied by hand
        window.getSelection()?.selectAllChildren(code);
        return;
      }

      copyButton.classList.add('is-copied');
      label.textContent = label.dataset.copied;
      status.textContent = '';
      requestAnimationFrame(() => {
        status.textContent = status.dataset.message;
      });

      clearTimeout(timer);
      timer = setTimeout(() => {
        copyButton.classList.remove('is-copied');
        label.textContent = defaultLabel;
      }, COPIED_MS);
    });
  }

  // Theme editor: opened and closed by the section select events below
  dialog.vtPopupOpen = open;
  if (designMode) return;

  /* ---------- Back from a submit ---------- */

  const posted = form.querySelector('[data-vt-popup-posted]')?.dataset.vtPopupPosted;
  if (posted && window.location.hash === `#${form.id}`) {
    const url = new URL(window.location.href);
    url.searchParams.delete('customer_posted');
    url.hash = '';
    history.replaceState(history.state, '', url);

    if (posted === 'success') {
      writeState({ subscribed: true });
      open('success');
    } else {
      open('form').then(() => email.focus());
    }
    return;
  }

  /* ---------- Timing ---------- */

  const state = readState();
  if ('subscribed' in data || state.subscribed) return;
  if (state.dismissed && Date.now() - state.dismissed < Number(data.days || 30) * DAY_MS) return;

  let timer;
  const cleanup = () => {
    clearTimeout(timer);
    window.removeEventListener('scroll', onScroll);
  };

  const trigger = () => {
    cleanup();
    const busy =
      document.querySelector('dialog[open]') ||
      document.activeElement?.matches('input, textarea, select, [contenteditable="true"]');
    // Don't interrupt: another modal is open or the visitor is typing
    if (busy) {
      timer = setTimeout(trigger, RETRY_MS);
      return;
    }
    open('form');
  };

  function onScroll() {
    const scrollable = document.documentElement.scrollHeight - window.innerHeight;
    if (scrollable > 0 && window.scrollY / scrollable >= 0.5) trigger();
  }

  timer = setTimeout(trigger, Number(data.delay || 15) * 1000);
  if (data.scroll === 'true') window.addEventListener('scroll', onScroll, { passive: true });
}

const initAll = (root = document) => root.querySelectorAll('[data-vt-email-popup]').forEach(initPopup);

initAll();

/* ---------- Theme editor: show the popup while its section is selected ---------- */

const selectedSections = new Set();
const popupIn = (event) => event.target.querySelector('[data-vt-email-popup]');

document.addEventListener('shopify:section:select', (event) => {
  const dialog = popupIn(event);
  if (!dialog) return;
  selectedSections.add(event.detail.sectionId);
  dialog.vtPopupOpen?.(dialog.dataset.preview);
});

document.addEventListener('shopify:section:deselect', (event) => {
  const dialog = popupIn(event);
  if (!dialog) return;
  selectedSections.delete(event.detail.sectionId);
  dialog.close();
});

// Re-rendered after a settings change: keep showing it while selected
document.addEventListener('shopify:section:load', (event) => {
  const dialog = popupIn(event);
  if (!dialog) return;
  initPopup(dialog);
  if (selectedSections.has(event.detail.sectionId)) dialog.vtPopupOpen?.(dialog.dataset.preview);
});
