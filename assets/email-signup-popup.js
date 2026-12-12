/**
 * <vt-email-popup>: Email signup popup (sections/email-signup-popup.liquid).
 *
 * A custom element wrapped around the <dialog>: the dialog keeps the native
 * modal behaviour (focus trap, Esc, backdrop, inert page); the element adds
 * the timing and steps, and sets itself up and cleans up as it enters and
 * leaves the page (theme editor re-renders included).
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
 *   result and the popup reopens on the thank-you step or on the error.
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

// Theme editor: sections currently selected, kept across re-renders
const selectedSections = new Set();

class EmailPopup extends HTMLElement {
  /** @type {AbortController} removes every listener when the element leaves the page */
  #abort;
  #timer;
  #copyTimer;
  #stylesReady;

  connectedCallback() {
    this.#abort = new AbortController();
    const signal = this.#abort.signal;

    this.dialog = this.querySelector('dialog');
    this.form = this.querySelector('form');
    this.email = this.form.querySelector('input[type="email"]');
    this.steps = {
      form: this.querySelector('[data-vt-popup-step="form"]'),
      success: this.querySelector('[data-vt-popup-step="success"]'),
    };
    this.modal = setupModal(this.dialog);

    this.dialog.addEventListener('close', () => this.#onClose(), { signal });
    this.#initValidation(signal);
    this.#initCopy(signal);

    if (this.designMode) {
      this.#initEditor(signal);
      return;
    }

    if (this.#resumeAfterSubmit()) return;
    this.#schedule(signal);
  }

  disconnectedCallback() {
    this.#abort?.abort();
    clearTimeout(this.#timer);
    clearTimeout(this.#copyTimer);
  }

  get designMode() {
    return 'designMode' in this.dataset;
  }

  /**
   * @param {'form' | 'success'} [step]
   */
  async open(step = 'form') {
    await this.#prepare();
    if (!this.isConnected) return;

    this.#showStep(step);
    // Corner positions without "Dim page": no backdrop, focus stays on the page
    this.modal.open({ modal: this.dataset.modal !== 'false' });

    if (step === 'success') this.querySelector('.vt-popup__success-title')?.focus();
  }

  close() {
    this.dialog.close();
  }

  /* ---------- Opening ---------- */

  #prepare() {
    this.#stylesReady ||= Promise.all(
      (this.dataset.styles || '').split(' ').filter(Boolean).map(loadStylesheet),
    );

    // The image is lazy and the dialog hidden: start it now on desktop, where it shows
    const image = this.querySelector('.vt-popup__image');
    if (image && window.matchMedia('(min-width: 750px)').matches) {
      image.loading = 'eager';
      const decoded = image.decode?.().catch(() => {}) ?? Promise.resolve();
      const timeout = new Promise((resolve) => setTimeout(resolve, 1500));
      return Promise.all([this.#stylesReady, Promise.race([decoded, timeout])]);
    }
    return this.#stylesReady;
  }

  #showStep(step) {
    Object.entries(this.steps).forEach(([name, el]) => {
      el.hidden = name !== step;
    });

    // Entrance order for the staggered animation (assets/email-signup-popup.css):
    // each block of the text, then the form, note and links
    const items = this.steps[step].querySelectorAll(
      ':scope > .vt-popup__content > *, :scope > :not(.vt-popup__content)',
    );
    items.forEach((item, index) => item.style.setProperty('--vt-popup-index', index));

    // Name the dialog after the step's main heading: the highest level, so an
    // eyebrow Subheading above the Heading block isn't picked
    const heading = [...this.steps[step].querySelectorAll('h1, h2, h3, h4, h5, h6')].sort((a, b) =>
      a.tagName.localeCompare(b.tagName),
    )[0];
    if (!heading) return;
    heading.id ||= `${this.dialog.id}-${step}-title`;
    this.dialog.setAttribute('aria-labelledby', heading.id);
  }

  #onClose() {
    if (this.designMode) return;
    if (!readState().subscribed) writeState({ dismissed: Date.now() });
  }

  /* ---------- When to open ---------- */

  #schedule(signal) {
    const state = readState();
    if ('subscribed' in this.dataset || state.subscribed) return;
    if (state.dismissed && Date.now() - state.dismissed < Number(this.dataset.days || 30) * DAY_MS) return;

    const stop = () => {
      clearTimeout(this.#timer);
      window.removeEventListener('scroll', onScroll);
    };

    const trigger = () => {
      stop();
      const busy =
        document.querySelector('dialog[open]') ||
        document.activeElement?.matches('input, textarea, select, [contenteditable="true"]');
      // Don't interrupt: another modal is open or the visitor is typing
      if (busy) {
        this.#timer = setTimeout(trigger, RETRY_MS);
        return;
      }
      this.open('form');
    };

    const onScroll = () => {
      const scrollable = document.documentElement.scrollHeight - window.innerHeight;
      if (scrollable > 0 && window.scrollY / scrollable >= 0.5) trigger();
    };

    this.#timer = setTimeout(trigger, Number(this.dataset.delay || 15) * 1000);
    if (this.dataset.scroll === 'true') window.addEventListener('scroll', onScroll, { passive: true, signal });
  }

  /** Back from a submit: reopen on the thank-you step or on the error */
  #resumeAfterSubmit() {
    const posted = this.form.querySelector('[data-vt-popup-posted]')?.dataset.vtPopupPosted;
    if (!posted || window.location.hash !== `#${this.form.id}`) return false;

    const url = new URL(window.location.href);
    url.searchParams.delete('customer_posted');
    url.hash = '';
    history.replaceState(history.state, '', url);

    if (posted === 'success') {
      writeState({ subscribed: true });
      this.open('success');
    } else {
      this.open('form').then(() => this.email.focus());
    }
    return true;
  }

  /* ---------- Email validation ---------- */

  #initValidation(signal) {
    const { email, form } = this;
    const error = this.querySelector('.vt-popup__error');
    const errorText = this.querySelector('[data-vt-popup-error-text]');

    const showError = (message) => {
      errorText.textContent = message;
      error.hidden = !message;
      if (message) email.setAttribute('aria-invalid', 'true');
      else email.removeAttribute('aria-invalid');
    };

    // The browser's own bubble is replaced by the theme's message under the field
    email.addEventListener(
      'invalid',
      (event) => {
        event.preventDefault();
        showError(email.validity.valueMissing ? email.dataset.errorEmpty : email.dataset.errorInvalid);
        email.focus();
      },
      { signal },
    );

    email.addEventListener(
      'input',
      () => {
        if (email.getAttribute('aria-invalid') === 'true' && email.checkValidity()) showError('');
      },
      { signal },
    );

    // Only fires when valid: the browser submits the form normally
    form.addEventListener('submit', () => form.querySelector('[type="submit"]').setAttribute('aria-busy', 'true'), {
      signal,
    });
  }

  /* ---------- Copy the discount code ---------- */

  #initCopy(signal) {
    const button = this.querySelector('[data-vt-popup-copy]');
    if (!button) return;

    const code = this.querySelector('[data-vt-popup-code]');
    const label = button.querySelector('[data-vt-popup-copy-label]');
    const status = this.querySelector('[data-vt-popup-copy-status]');
    const defaultLabel = label.textContent;

    button.addEventListener(
      'click',
      async () => {
        try {
          await navigator.clipboard.writeText(code.textContent.trim());
        } catch {
          // No clipboard access: select the code so it can be copied by hand
          window.getSelection()?.selectAllChildren(code);
          return;
        }

        button.classList.add('is-copied');
        label.textContent = label.dataset.copied;
        status.textContent = '';
        requestAnimationFrame(() => {
          status.textContent = status.dataset.message;
        });

        clearTimeout(this.#copyTimer);
        this.#copyTimer = setTimeout(() => {
          button.classList.remove('is-copied');
          label.textContent = defaultLabel;
        }, COPIED_MS);
      },
      { signal },
    );
  }

  /* ---------- Theme editor: shown while its section is selected ---------- */

  #initEditor(signal) {
    const { sectionId, preview } = this.dataset;

    document.addEventListener(
      'shopify:section:select',
      (event) => {
        if (event.detail.sectionId !== sectionId) return;
        selectedSections.add(sectionId);
        this.open(preview);
      },
      { signal },
    );

    document.addEventListener(
      'shopify:section:deselect',
      (event) => {
        if (event.detail.sectionId !== sectionId) return;
        selectedSections.delete(sectionId);
        this.close();
      },
      { signal },
    );

    // Re-rendered after a settings change while selected: show it again
    if (selectedSections.has(sectionId)) this.open(preview);
  }
}

if (!customElements.get('vt-email-popup')) customElements.define('vt-email-popup', EmailPopup);
