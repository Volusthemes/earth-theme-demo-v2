/**
 * Find my size drawer (snippets/size-finder.liquid).
 *
 * Reads the size chart shown in the size guide (snippets/size-table.liquid), so
 * the merchant's chart is the only source of sizes and numbers:
 * - The shopper's numbers are matched with each column. Exact measurements win
 *   over height and weight.
 * - Columns that point to different sizes: the largest one, so nothing is tight.
 * - A number between two sizes: the fit decides (close: smaller, relaxed: larger,
 *   regular: the nearest).
 * - Above or below the chart: says so instead of forcing a size.
 *
 * "Select size M" does what a click on M in the variant picker does
 * (assets/product.js takes it from there). The picker stays the only place that
 * holds the chosen size: opening, closing or reloading never changes it.
 *
 * The shopper's numbers (never the size) are kept in localStorage, in cm and kg,
 * to fill in the drawer on other products. Nothing is sent anywhere.
 */

const STORAGE_KEY = 'vt-size-profile';
const CELL = /^(\d+(?:[.,]\d+)?)(?:\s*[-–—]\s*(\d+(?:[.,]\d+)?))?$/;
const PER_CM = 1 / 2.54;
const PER_KG = 2.20462;
const FITS = ['close', 'regular', 'relaxed'];
const QUICK = ['height', 'weight'];

/** @type {WeakMap<HTMLDialogElement, ReturnType<typeof readChart>>} */
const charts = new WeakMap();

const toNumber = (text) => Number(String(text).trim().replace(',', '.'));
const round = (value, step) => Math.round(value / step) * step;
const trim = (value) => String(Number(value.toFixed(1)));

/* ---------- The shopper's details ---------- */

/** @returns {{ system?: string, fit: string, values: Record<string, number> }} */
function loadProfile() {
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem(STORAGE_KEY)) || {};
  } catch {
    // Storage blocked or unreadable: start empty
  }
  const values = {};
  Object.entries(saved.values || {}).forEach(([key, value]) => {
    if (Number.isFinite(value) && value > 0) values[key] = value;
  });
  return {
    system: ['metric', 'imperial'].includes(saved.system) ? saved.system : undefined,
    fit: FITS.includes(saved.fit) ? saved.fit : 'regular',
    values,
  };
}

function saveProfile() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(profile));
  } catch {
    // Storage blocked: the details last until the page is left
  }
}

const profile = loadProfile();

/* ---------- The chart ---------- */

/** Chest and Bust are the same measurement under two names @param {string} label */
function measureKey(label) {
  const name = label.trim().toLowerCase();
  return /chest|bust/.test(name) ? 'chest' : name;
}

/**
 * Sizes from small to large, and the columns that hold numbers.
 * @param {HTMLDialogElement} drawer
 */
function readChart(drawer) {
  const table = document.getElementById(drawer.dataset.guide)?.querySelector('[data-vt-size-table] table');
  if (!table) return { sizes: [], columns: [] };

  const rows = [...table.tBodies[0].rows];
  const sizes = rows.map((row) => row.cells[0].textContent.trim());
  const columns = [...table.tHead.rows[0].cells]
    .filter((heading) => heading.dataset.unit)
    .map((heading) => {
      const { unit, measure, label } = heading.dataset;
      const ranges = rows.map((row) => {
        const cell = row.cells[heading.cellIndex];
        // The merchant's own number, not the one converted by the unit switch
        const match = (cell?.dataset.original ?? cell?.textContent ?? '').trim().match(CELL);
        if (!match) return null;
        const ends = [toNumber(match[1]), toNumber(match[2] ?? match[1])];
        return { low: Math.min(...ends), high: Math.max(...ends) };
      });
      return { key: QUICK.includes(measure) ? measure : measureKey(label), measure, label, unit, ranges };
    })
    .filter((column) => column.ranges.some(Boolean));

  // A chart that starts with the largest size
  const first = columns[0]?.ranges.filter(Boolean) ?? [];
  if (first.length > 1 && first[0].low > first.at(-1).low) {
    sizes.reverse();
    columns.forEach((column) => column.ranges.reverse());
  }
  return { sizes, columns };
}

const chartOf = (drawer) => charts.get(drawer) ?? charts.set(drawer, readChart(drawer)).get(drawer);
const bodyColumns = (chart) => chart.columns.filter((column) => column.measure === 'body');
const quickColumns = (chart) => chart.columns.filter((column) => column.measure !== 'body');

/** The shopper's number (cm or kg) in the unit of the column */
function valueIn(column) {
  const value = profile.values[column.key];
  if (value === undefined) return undefined;
  if (column.unit === 'in') return value * PER_CM;
  if (column.unit === 'lb') return value * PER_KG;
  return value;
}

/** Far outside the chart is a typing mistake or the wrong unit, not a body */
function isPlausible(column) {
  const value = valueIn(column);
  const ranges = column.ranges.filter(Boolean);
  const low = Math.min(...ranges.map((range) => range.low));
  const high = Math.max(...ranges.map((range) => range.high));
  const spread = column.measure === 'weight' ? 3 : 2;
  return value >= low / spread && value <= high * spread;
}

/* ---------- The recommendation ---------- */

/**
 * The sizes a number belongs to: one, or the two it falls between.
 * @returns {{ sizes: number[], pick: number, outside?: 'over' | 'under' }}
 */
function matchColumn(column) {
  const value = valueIn(column);
  const all = column.ranges.map((range, index) => ({ ...range, index, empty: !range })).filter((range) => !range.empty);
  let found = all.filter((range) => value >= range.low && value <= range.high);

  if (!found.length) {
    const below = all.filter((range) => range.high < value).at(-1);
    const above = all.find((range) => range.low > value);
    if (!below) return { sizes: [above.index], pick: above.index, outside: 'under' };
    if (!above) return { sizes: [below.index], pick: below.index, outside: 'over' };
    found = [below, above];
  }

  let pick = found[0];
  if (profile.fit === 'relaxed') pick = found.at(-1);
  else if (profile.fit === 'regular') {
    const distance = (range) => Math.abs(value - (range.low + range.high) / 2);
    pick = found.reduce((best, range) => (distance(range) <= distance(best) + 0.001 ? range : best));
  }
  return { sizes: found.map((range) => range.index), pick: pick.index };
}

function recommend(chart) {
  const filled = (column) => profile.values[column.key] !== undefined;
  const exact = bodyColumns(chart).filter(filled);
  const columns = exact.length ? exact : quickColumns(chart).filter(filled);
  const all = columns.map((column) => ({ column, ...matchColumn(column) }));
  // Outside a column that has no number for the smallest or largest size: it
  // says nothing about those sizes, so the other columns decide
  const last = chart.sizes.length - 1;
  const telling = all.filter(({ outside, pick }) => !outside || pick === (outside === 'under' ? 0 : last));
  const matches = telling.length ? telling : all;

  // Too tall for the chart is no reason to refuse a size; too wide or heavy is
  const over = matches.filter((match) => match.outside === 'over');
  if (over.length === matches.length || over.some((match) => match.column.key !== 'height')) {
    return { outside: 'over', index: chart.sizes.length - 1 };
  }
  if (matches.every((match) => match.outside === 'under')) return { outside: 'under', index: 0 };

  const candidates = matches.flatMap((match) => match.sizes);
  return {
    index: Math.max(...matches.map((match) => match.pick)),
    low: Math.min(...candidates),
    high: Math.max(...candidates),
    exact,
  };
}

/**
 * Where a body measurement sits in the size: 0 tight, 0.5 just right, 1 loose.
 * @returns {{ position: number, text: string }}
 */
function fitOf(column, index) {
  const range = column.ranges[index];
  if (!range) return null;
  const value = valueIn(column);
  const next = column.ranges[index + 1] ?? column.ranges[index - 1];
  // A single number instead of a range: half a size either way
  const width = range.high - range.low || Math.abs((next?.low ?? range.low + 4) - range.low) || 4;
  const middle = (range.low + range.high) / 2;
  const room = 0.5 + (middle - value) / width;

  let text = 'fit_right';
  // Charts leave gaps (90-94, 95-99): a little outside still belongs to the size
  if (room < -0.15) text = 'fit_tight';
  else if (room < 0.3) text = 'fit_snug';
  else if (room > 1.15) text = 'fit_loose';
  else if (room > 0.7) text = 'fit_room';
  return { position: Math.min(0.95, Math.max(0.05, 0.2 + room * 0.6)), text };
}

/* ---------- The variant picker ---------- */

/** The size option next to the drawer: a <select> or a <fieldset> of radios */
function sizeOption(drawer) {
  return [...(drawer.closest('[data-vt-variant-picker]')?.querySelectorAll('[data-vt-option]') ?? [])].find((option) =>
    option.querySelector(`[aria-controls="${CSS.escape(drawer.id)}"]`)
  );
}

/** @returns {HTMLInputElement | HTMLOptionElement | undefined} */
function sizeValue(drawer, size) {
  const name = size.trim().toLowerCase();
  return [...(sizeOption(drawer)?.querySelectorAll('input, option') ?? [])].find(
    (value) => value.value.trim().toLowerCase() === name
  );
}

const isChosen = (value) => (value instanceof HTMLOptionElement ? value.selected : value.checked);
const canBuy = (value) => Boolean(value) && !value.dataset.status;

/** Same as the shopper picking it in the variant picker */
function selectSize(drawer, size) {
  const value = sizeValue(drawer, size);
  const control = value instanceof HTMLOptionElement ? value.closest('select') : value;
  drawer.close();
  if (!value) return;
  control.focus({ preventScroll: true });
  control.scrollIntoView({ block: 'nearest' });
  if (isChosen(value)) return;
  if (value instanceof HTMLOptionElement) value.selected = true;
  else value.checked = true;
  control.dispatchEvent(new Event('change', { bubbles: true }));
}

/* ---------- Steps ---------- */

/** The translated texts. Liquid escapes them for HTML ("You&#39;re"): read them back as text */
function strings(drawer) {
  const decode = (text) => new DOMParser().parseFromString(text, 'text/html').body.textContent;
  const texts = Object.entries(JSON.parse(drawer.querySelector('[data-vt-finder-strings]').content.textContent));
  return Object.fromEntries(texts.map(([key, text]) => [key, decode(text)]));
}
const fill = (text, values) => text.replace(/\[(\w+)\]/g, (match, key) => values[key] ?? match);

/** @param {HTMLDialogElement} drawer @param {'details' | 'fit' | 'result'} step */
function showStep(drawer, step, focus = true) {
  drawer.dataset.step = step;
  drawer.querySelectorAll('[data-vt-finder-footer]').forEach((footer) => {
    footer.hidden = footer.dataset.vtFinderFooter !== step;
  });
  drawer.querySelectorAll('[data-vt-finder-step]').forEach((section) => {
    section.hidden = section.dataset.vtFinderStep !== step;
    if (section.hidden) return;
    drawer.querySelector('[data-vt-drawer-subtitle]').textContent = section.dataset.subtitle;
    if (focus) section.focus({ preventScroll: true });
  });
  drawer.querySelector('.vt-drawer__body').scrollTop = 0;
}

/** Fields for the columns the chart has @param {HTMLDialogElement} drawer */
function buildFields(drawer) {
  if (drawer.dataset.ready) return;
  drawer.dataset.ready = 'true';
  const chart = chartOf(drawer);
  const quick = quickColumns(chart).map((column) => column.key);
  QUICK.forEach((key) => {
    drawer.querySelector(`[data-vt-finder-field="${key}"]`).hidden = !quick.includes(key);
  });

  const holder = drawer.querySelector('[data-vt-finder-body-fields]');
  const template = drawer.querySelector('[data-vt-finder-body-field]');
  bodyColumns(chart).forEach((column, index) => {
    const field = template.content.firstElementChild.cloneNode(true);
    const id = `${drawer.id}-body-${index}`;
    const input = field.querySelector('input');
    field.dataset.vtFinderField = column.key;
    field.querySelector('label').textContent = column.label;
    field.querySelector('label').htmlFor = id;
    field.querySelector('[data-vt-finder-unit]').id = `${id}-unit`;
    field.querySelector('[data-vt-finder-error]').id = `${id}-error`;
    input.id = id;
    input.setAttribute('aria-describedby', `${id}-unit ${id}-error`);
    holder.append(field);
  });

  const exact = drawer.querySelector('[data-vt-finder-exact]');
  if (!quick.length) drawer.querySelector('[data-vt-finder-slot]').append(holder);
  exact.hidden = !quick.length || !bodyColumns(chart).length;
}

/** The shopper's numbers, fit and units in the fields @param {HTMLDialogElement} drawer */
function fillFields(drawer) {
  const text = strings(drawer);
  const metric = profile.system === 'metric';
  drawer.dataset.system = profile.system;
  drawer.querySelector(`[data-vt-finder-system][value="${profile.system}"]`).checked = true;
  drawer.querySelector(`[data-vt-finder-fit][value="${profile.fit}"]`).checked = true;
  drawer.querySelectorAll('[data-vt-finder-only]').forEach((part) => {
    part.hidden = part.dataset.vtFinderOnly !== profile.system;
  });

  drawer.querySelectorAll('.vt-finder__body [data-vt-finder-field]').forEach((field) => {
    const key = field.dataset.vtFinderField;
    const value = profile.values[key];
    const input = field.querySelector('[data-vt-finder-input="value"]');
    showError(field, '');

    if (key === 'height') {
      const inches = value === undefined ? undefined : round(value * PER_CM, 0.5);
      field.querySelector('[data-vt-finder-input="ft"]').value = inches === undefined ? '' : Math.floor(inches / 12);
      field.querySelector('[data-vt-finder-input="in"]').value = inches === undefined ? '' : trim(inches % 12);
      field.querySelector('label').htmlFor = metric ? input.id : field.querySelector('[data-vt-finder-input="ft"]').id;
      input.value = value === undefined ? '' : trim(value);
      return;
    }
    const weight = key === 'weight';
    field.querySelector('[data-vt-finder-unit]').textContent = text[weight ? (metric ? 'kg' : 'lb') : metric ? 'cm' : 'in'];
    if (value === undefined) input.value = '';
    else input.value = trim(metric ? value : round(value * (weight ? PER_KG : PER_CM), 0.5));
  });
}

/** One field into the profile @param {HTMLElement} field */
function readField(field) {
  const key = field.dataset.vtFinderField;
  const metric = profile.system === 'metric';
  const read = (name) => field.querySelector(`[data-vt-finder-input="${name}"]`).value.trim();
  let value;

  if (key === 'height' && !metric) {
    const [feet, inches] = [read('ft'), read('in')];
    if (feet || inches) value = (toNumber(feet || 0) * 12 + toNumber(inches || 0)) / PER_CM;
  } else if (read('value')) {
    value = toNumber(read('value')) / (metric ? 1 : key === 'weight' ? PER_KG : PER_CM);
  }

  // Letters typed in: NaN, kept out of storage and caught by checkField
  if (value === undefined) delete profile.values[key];
  else profile.values[key] = value;
}

/** @param {HTMLElement} field @param {'' | 'empty' | 'invalid'} problem */
function showError(field, problem) {
  const error = field.querySelector('[data-vt-finder-error]');
  error.querySelector('[data-vt-finder-error-text]').textContent = problem ? error.dataset[problem] : '';
  error.hidden = !problem;
  field.querySelectorAll('input').forEach((input) => {
    if (problem) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
  });
}

/** @returns {'' | 'empty' | 'invalid'} */
function problemOf(column, required) {
  if (profile.values[column.key] === undefined) return required ? 'empty' : '';
  return isPlausible(column) ? '' : 'invalid';
}

/**
 * Shows what is wrong in a step and moves focus to the first problem.
 * @returns {boolean} whether the step is complete
 */
function checkStep(drawer, step) {
  const chart = chartOf(drawer);
  const quick = quickColumns(chart);
  const body = bodyColumns(chart);
  let columns = step === 'details' ? quick : body;
  let required = step === 'details';

  if (!quick.length) {
    if (step === 'fit') return true;
    // One measurement is enough: ask for the first when all are empty
    columns = body;
    required = false;
    if (body.every((column) => profile.values[column.key] === undefined)) required = 'first';
  }

  const wrong = columns.filter((column, index) => {
    const problem = problemOf(column, required === true || (required === 'first' && index === 0));
    const field = drawer.querySelector(`.vt-finder__body [data-vt-finder-field="${CSS.escape(column.key)}"]`);
    showError(field, problem);
    return problem;
  });
  if (!wrong.length) return true;

  const field = drawer.querySelector(`.vt-finder__body [data-vt-finder-field="${CSS.escape(wrong[0].key)}"]`);
  const holder = field.closest('details');
  if (holder) holder.open = true;
  [...field.querySelectorAll('input')].find((input) => !input.closest('[hidden]'))?.focus();
  return false;
}

/** Enough saved to show a result right away @param {HTMLDialogElement} drawer */
function isComplete(drawer) {
  const chart = chartOf(drawer);
  const quick = quickColumns(chart);
  const body = bodyColumns(chart);
  const known = body.filter((column) => profile.values[column.key] !== undefined);
  if (!quick.length && !known.length) return false;
  return quick.every((column) => !problemOf(column, true)) && known.every((column) => !problemOf(column, false));
}

/* ---------- The result ---------- */

/** "168 cm, 60 kg" @param {HTMLDialogElement} drawer */
function profileText(chart, text) {
  const metric = profile.system === 'metric';
  return quickColumns(chart)
    .map(({ key }) => {
      const value = profile.values[key];
      if (value === undefined) return '';
      if (key === 'weight') return metric ? `${trim(value)} ${text.kg}` : `${Math.round(value * PER_KG)} ${text.lb}`;
      if (metric) return `${trim(value)} ${text.cm}`;
      const inches = round(value * PER_CM, 0.5);
      return `${Math.floor(inches / 12)} ${text.ft} ${trim(inches % 12)} ${text.in}`;
    })
    .filter(Boolean)
    .join(', ');
}

/** @param {HTMLDialogElement} drawer */
function showResult(drawer, focus = true) {
  const chart = chartOf(drawer);
  const text = strings(drawer);
  const result = recommend(chart);
  const { index, low, high, outside } = result;
  const size = chart.sizes[index];
  const find = (name) => drawer.querySelector(`[data-vt-finder-${name}]`);
  const option = sizeValue(drawer, size);

  // The card
  const pill = outside ? text.no_match : text.recommended;
  let message = outside ?? (result.exact?.length ? 'match_exact' : 'match_quick');
  if (!outside && low !== high) {
    if (index === high) message = 'between_larger';
    else if (index === low && profile.fit === 'close') message = 'between_smaller';
    else message = 'between_nearest';
  }
  find('pill').textContent = pill;
  find('pill').classList.toggle('is-neutral', Boolean(outside));
  find('size').textContent = outside ? '' : size;
  find('caption').textContent = outside ? '' : text[`caption_${profile.fit}`];
  find('size').parentElement.hidden = Boolean(outside);
  find('text').textContent = fill(text[message], { size, small: chart.sizes[low], large: chart.sizes[high] });
  drawer
    .querySelector('[data-vt-finder-step="result"]')
    .setAttribute('aria-label', outside ? pill : `${pill}: ${size}`);

  // How it fits: only from measurements the shopper entered
  const list = find('bar-list');
  list.replaceChildren();
  if (!outside) {
    result.exact.forEach((column) => {
      const fit = fitOf(column, index);
      if (!fit) return;
      const bar = find('bar').content.firstElementChild.cloneNode(true);
      bar.querySelector('.vt-finder__bar-name').textContent = column.label;
      bar.querySelector('.vt-finder__bar-text').textContent = text[fit.text];
      bar.style.setProperty('--vt-finder-position', `${Math.round(fit.position * 100)}%`);
      list.append(bar);
    });
  }
  find('bars').hidden = !list.children.length;
  const details = profileText(chart, text);
  find('profile').textContent = details ? fill(text.profile, { value: details }) : '';

  showTip(drawer, chart, result, text);

  // The button: no size to select when the chart and the product use other names
  const button = find('select');
  let state = 'select';
  if (option?.dataset.status) state = option.dataset.status;
  else if (option && isChosen(option)) state = 'selected';
  button.hidden = Boolean(outside) || !option;
  button.disabled = Boolean(option?.dataset.status);
  button.dataset.size = size;
  find('select-label').textContent = fill(text[state], { size });

  showStep(drawer, 'result', focus);
}

/** One suggestion under the result, the most useful first */
function showTip(drawer, chart, result, text) {
  const { index, low, high, outside } = result;
  const find = (name) => drawer.querySelector(`[data-vt-finder-${name}]`);
  const at = (position) => {
    const size = chart.sizes[position];
    return size !== undefined && canBuy(sizeValue(drawer, size)) ? size : null;
  };
  const status = sizeValue(drawer, chart.sizes[index])?.dataset.status;
  // A smaller size only when some of the shopper's numbers already point to it
  const smaller = low < index ? at(index - 1) : null;
  const larger = at(index + 1);
  const quickOnly = !result.exact?.length && quickColumns(chart).length && bodyColumns(chart).length;
  let tip = null;

  if (outside) tip = null;
  else if (status) {
    const size = larger ?? smaller;
    if (size) {
      tip = {
        title: fill(text[status], { size: chart.sizes[index] }) + '.',
        text: fill(larger ? text.instead_larger : text.instead_smaller, { size }),
        size,
      };
    }
  } else if (quickOnly && high - low > 1) {
    tip = {
      title: text.exact_title,
      text: fill(text.exact_far, { small: chart.sizes[low], large: chart.sizes[high] }),
    };
  } else if (smaller && profile.fit !== 'relaxed') {
    tip = { title: text.closer_title, text: fill(text.closer_text, { size: smaller }), size: smaller };
  } else if (larger && (high > index || (profile.fit === 'relaxed' && low === high))) {
    tip = { title: text.roomier_title, text: fill(text.roomier_text, { size: larger }), size: larger };
  } else if (quickOnly) {
    tip = { title: text.exact_title, text: text.exact_text };
  }

  find('tip').hidden = !tip;
  if (!tip) return;
  find('tip-title').textContent = tip.title;
  find('tip-text').textContent = tip.text;
  find('tip-label').textContent = tip.size ? fill(text.select, { size: tip.size }) : text.exact_action;
  find('tip-action').dataset.size = tip.size ?? '';
}

/* ---------- Events ---------- */

/** Before the drawer opens (assets/drawer-open.js): the result, or the first step */
function prepare(drawer) {
  if (!profile.system) {
    const unit = document.getElementById(drawer.dataset.guide)?.querySelector('[data-vt-size-unit]:checked')?.value;
    profile.system = unit ? (unit === 'in' ? 'imperial' : 'metric') : drawer.dataset.system;
  }
  buildFields(drawer);
  fillFields(drawer);
  if (isComplete(drawer)) showResult(drawer, false);
  else showStep(drawer, 'details', false);
}

const finderOf = (target) => (target instanceof Element ? target.closest('[data-vt-size-finder]') : null);

document.addEventListener('click', (event) => {
  const target = event.target instanceof Element ? event.target : null;
  const opener = target?.closest('[data-vt-drawer-open]');
  const opened = opener && document.getElementById(opener.getAttribute('aria-controls') || '');
  if (opened?.matches('[data-vt-size-finder]')) {
    prepare(opened);
    return;
  }

  const drawer = finderOf(target);
  if (!drawer) return;

  const go = target.closest('[data-vt-finder-go]');
  if (go) {
    showStep(drawer, go.dataset.vtFinderGo);
    return;
  }

  const select = target.closest('[data-vt-finder-select], [data-vt-finder-tip-action]');
  if (!select) return;
  if (select.dataset.size) {
    selectSize(drawer, select.dataset.size);
    return;
  }
  // "Add your measurements"
  showStep(drawer, 'fit', false);
  const exact = drawer.querySelector('[data-vt-finder-exact]');
  exact.open = true;
  exact.querySelector('input')?.focus();
});

// Continue and See my size, by click or Enter
document.addEventListener('submit', (event) => {
  const form = event.target;
  if (!(form instanceof HTMLFormElement) || !form.matches('[data-vt-finder-form]')) return;
  event.preventDefault();
  const drawer = finderOf(form);
  const step = drawer.dataset.step;
  if (step === 'result' || !checkStep(drawer, step)) return;
  saveProfile();
  if (step === 'details') showStep(drawer, 'fit');
  else showResult(drawer);
});

document.addEventListener('input', (event) => {
  const target = event.target;
  if (!(target instanceof HTMLInputElement) || !target.matches('[data-vt-finder-input]')) return;
  const field = target.closest('[data-vt-finder-field]');
  readField(field);
  // An error leaves as soon as the number is right
  if (target.getAttribute('aria-invalid') !== 'true') return;
  const column = chartOf(finderOf(target)).columns.find(({ key }) => key === field.dataset.vtFinderField);
  if (!problemOf(column, true)) showError(field, '');
});

document.addEventListener('change', (event) => {
  const target = event.target;
  if (!(target instanceof HTMLInputElement)) return;
  if (target.matches('[data-vt-finder-fit]')) profile.fit = target.value;
  if (target.matches('[data-vt-finder-system]')) {
    profile.system = target.value;
    fillFields(finderOf(target));
  }
});

/**
 * Other buttons that open the drawer of the same product: the quick answer in
 * the Ask a question drawer. They stay hidden while there is no size chart.
 */
function init(scope) {
  scope.querySelectorAll('[data-vt-size-finder]').forEach((drawer) => {
    const link = document.querySelector(`.vt-size-finder-link[aria-controls="${CSS.escape(drawer.id)}"]`);
    drawer
      .closest('[data-vt-product]')
      ?.querySelectorAll('[data-vt-size-finder-row]')
      .forEach((row) => {
        const button = row.querySelector('button');
        button.setAttribute('aria-controls', drawer.id);
        button.dataset.styles = link?.dataset.styles ?? '';
        row.hidden = false;
      });
  });
}

init(document);
document.addEventListener('shopify:section:load', (event) => init(event.target));
