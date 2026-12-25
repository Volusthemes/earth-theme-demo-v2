/*
  Share: the Copy link button and the device's share sheet for
  snippets/share-buttons.liquid. The network links are plain links and work
  without this file. Loaded as a module, so it runs once per page.
*/

if (!customElements.get('vt-share')) {
  const RESET_DELAY = 2000;

  // Browsers block the Clipboard API without HTTPS and inside some embedded pages
  const copyFallback = (text) => {
    const field = document.createElement('textarea');
    field.value = text;
    field.setAttribute('readonly', '');
    field.style.cssText = 'position:fixed;top:0;opacity:0';
    document.body.append(field);
    field.select();
    const copied = document.execCommand('copy');
    field.remove();
    return copied;
  };

  const copyText = async (text) => {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return copyFallback(text);
    }
  };

  class VtShare extends HTMLElement {
    #timer;

    connectedCallback() {
      this.addEventListener('click', this.#onClick);

      // Touch devices only: desktop share sheets are rarely used. The CSS shows the button on phones
      this.classList.toggle('has-native', Boolean(navigator.share) && window.matchMedia('(pointer: coarse)').matches);
    }

    disconnectedCallback() {
      this.removeEventListener('click', this.#onClick);
      clearTimeout(this.#timer);
    }

    #onClick = (event) => {
      if (event.target.closest('[data-vt-share-native]')) {
        // Rejects when the shopper closes the sheet: nothing to do
        navigator.share({ title: this.dataset.title, url: this.dataset.url }).catch(() => {});
        return;
      }

      const copy = event.target.closest('[data-vt-share-copy]');
      if (copy) this.#copy(copy);
    };

    async #copy(button) {
      const copied = await copyText(this.dataset.url);
      // The fallback moves focus to its text field
      button.focus({ preventScroll: true });
      button.classList.toggle('is-copied', copied);

      const status = this.querySelector('[data-vt-share-status]');
      const tooltip = button.querySelector('[data-vt-share-tooltip]');
      const result = copied ? button.dataset.copied : button.dataset.failed;
      status.textContent = result;
      if (tooltip) tooltip.textContent = result;

      clearTimeout(this.#timer);
      this.#timer = setTimeout(() => {
        button.classList.remove('is-copied');
        status.textContent = '';
        if (tooltip) tooltip.textContent = button.getAttribute('aria-label');
      }, RESET_DELAY);
    }
  }

  customElements.define('vt-share', VtShare);
}
