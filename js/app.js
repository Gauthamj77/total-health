import * as db from './db.js';
import {
  DAY_KEYS, DAY_NAMES, dateKey, parseKey, addDays, isWeekend, fmtTime, fmtDate,
  loadPlan, mealFor, timelineFor, itemKey, minutesOf
} from './plan.js';
import { buildIcs } from './ics.js';
import { $, h, toast, initTimer } from './ui.js';
import * as kitchen from './kitchen.js';
import * as move from './move.js';
import * as health from './health.js';
import * as exporter from './exporter.js';
import { applyTheme, themePickerHtml, currentTheme, DEFAULT_THEME } from './theme.js';

const DEFAULT_SETTINGS = { diet: 'nonveg', people: 1, reminderMinutes: 10 };
const STATUS_MARK = { done: '✓', swapped: '⇄', skipped: '✕' };
const STATUS_LABEL = { done: 'Done', swapped: 'Swapped', skipped: 'Skipped' };

const state = {
  plan: null,
  settings: { ...DEFAULT_SETTINGS },
  route: 'today',
  dietDate: dateKey(new Date()),
  today: dateKey(new Date()),
  sheetCtx: null,
  tab: 'today'
};

const view = $('#view');

/* ---------- data access ---------- */

const getDay = async (key) => (await db.get('days', key)) ?? { office: false, rules: {} };
const saveDay = (key, value) => db.put('days', key, value);

const getStatuses = async (key) => {
  const rows = await db.entriesWithPrefix('items', `${key}|`);
  return Object.fromEntries(rows.map(([k, v]) => [k.slice(key.length + 1), v]));
};

const saveSettings = async (patch) => {
  state.settings = { ...state.settings, ...patch };
  await db.put('settings', 'main', state.settings);
};

/* ---------- shared pieces ---------- */

const nowMinutes = () => {
  const d = new Date();
  return d.getHours() * 60 + d.getMinutes();
};

const fmtCountdown = (mins) => {
  if (mins < 1) return 'now';
  const hrs = Math.floor(mins / 60);
  const m = mins % 60;
  return hrs ? `${hrs}h ${m}m` : `${m} min`;
};

const officeToggle = (key, day, date) => {
  if (isWeekend(date)) return '';
  return `
    <label class="toggle card">
      <span><b>Office day</b><br><span class="muted small">Use the canteen breakfast and lunch picks</span></span>
      <input type="checkbox" data-office="${key}" ${day.office ? 'checked' : ''} aria-label="Office day">
    </label>`;
};

const officeOptions = (opts) => `
  <ul class="opts">
    ${opts.map((o) => `<li><b>${h(o.pick)}</b><span>${h(o.tip)}</span></li>`).join('')}
  </ul>`;

const itemButton = (item, status, key, cls = '') => `
  <li>
    <div role="button" tabindex="0" class="item kind-${h(item.kind)} ${cls} ${status ? 'has-status' : ''}"
      data-open="${h(itemKey(item))}" data-date="${key}" ${status ? `data-status="${h(status.status)}"` : ''}>
      <span class="t">${h(fmtTime(item.time))}<small>${item.kind === 'meal' ? '' : h(item.kind)}</small></span>
      <span>
        <p class="name">${h(item.title)}</p>
        <p class="desc">${h(item.detail)}</p>
        ${item.office ? officeOptions(item.office) : ''}
        ${item.tip ? `<p class="desc">${h(item.tip)}</p>` : ''}
        ${status?.note ? `<p class="note">${h(status.note)}</p>` : ''}
      </span>
      <span class="mark" aria-label="${status ? STATUS_LABEL[status.status] : 'Not marked'}">${status ? STATUS_MARK[status.status] : ''}</span>
    </div>
  </li>`;

/* ---------- Today ---------- */

const nextUp = (items, statuses, mins) =>
  items.find((it) => minutesOf(it.time) >= mins - 15 && !statuses[itemKey(it)]) ?? null;

const heroHtml = (items, statuses) => {
  const mins = nowMinutes();
  const next = nextUp(items, statuses, mins);
  if (!next) {
    const tomorrow = addDays(new Date(), 1);
    const first = timelineFor(state.plan, tomorrow, { diet: state.settings.diet, office: false })[0];
    return `
      <section class="card hero" aria-live="polite">
        <div>
          <p class="label">All done for today</p>
          <p class="what">Tomorrow starts at ${h(fmtTime(first.time))}</p>
          <p class="detail">${h(first.detail)}</p>
        </div>
        <div class="count">✓</div>
      </section>`;
  }
  const diff = minutesOf(next.time) - mins;
  return `
    <section class="card hero" aria-live="polite">
      <div>
        <p class="label">Next up at ${h(fmtTime(next.time))}</p>
        <p class="what">${h(next.title)}</p>
        <p class="detail">${h(next.office ? 'Canteen today' : next.detail)}</p>
      </div>
      <div class="count">${diff < 0 ? 'now' : h(fmtCountdown(diff))}<small>${diff < 0 ? `${-diff} min ago` : 'to go'}</small></div>
    </section>`;
};

const isPlain = () => document.documentElement.dataset.look === 'plain';

// Countdown split into a big figure and a small unit, e.g. "59" + "min".
const figHtml = (txt) => {
  const parts = String(txt).match(/\d+|[^\d\s]+/g) ?? [txt];
  return parts.map((p) => (/^\d+$/.test(p) ? h(p) : `<small>${h(p)}</small>`)).join('');
};

// Plain look: the head of the Next up notebook card.
const plainHeroHead = (items, statuses) => {
  const mins = nowMinutes();
  const next = nextUp(items, statuses, mins);
  if (!next) {
    const tomorrow = addDays(new Date(), 1);
    const first = timelineFor(state.plan, tomorrow, { diet: state.settings.diet, office: false })[0];
    return `
      <p class="kind">All done for today</p>
      <p class="fig">✓</p>
      <p class="lbl">Tomorrow starts at ${h(fmtTime(first.time))}: ${h(first.title)}</p>`;
  }
  const diff = minutesOf(next.time) - mins;
  return `
    <p class="kind">Next up at ${h(fmtTime(next.time))}${diff < 0 ? `, ${-diff} min ago` : ''}</p>
    <p class="fig">${diff < 0 ? 'Now' : figHtml(fmtCountdown(diff))}</p>
    <p class="lbl"><b>${h(next.title)}</b>: ${h(next.office ? 'canteen today' : next.detail)}</p>`;
};

const renderTodayPlain = async ({ date, key, day, statuses, items, meals, doneMeals, note, habits, habDone, habCount, backupNudge }) => {
  const mins = nowMinutes();
  const next = nextUp(items, statuses, mins);
  const officeSeg = isWeekend(date) ? '' : `
    <div class="seg" role="radiogroup" aria-label="Day type">
      <label><input type="radio" name="dayType" value="home" data-daytype="${key}" ${day.office ? '' : 'checked'}><span>Home day</span></label>
      <label><input type="radio" name="dayType" value="office" data-daytype="${key}" ${day.office ? 'checked' : ''}><span>Office day</span></label>
    </div>`;
  const keys = next ? `
    <div class="keys">
      <button type="button" class="primary" data-quick="done" data-key="${h(itemKey(next))}" data-date="${key}">Done</button>
      <button type="button" class="ghost" data-quick="swapped" data-key="${h(itemKey(next))}" data-date="${key}">Swapped</button>
      <button type="button" class="ghost" data-quick="skipped" data-key="${h(itemKey(next))}" data-date="${key}">Skipped</button>
    </div>` : '';
  view.innerHTML = `
    <h2>${h(fmtDate(date))}</h2>
    <p class="lead">${h(note)} ${h(state.plan.afterMealWalk)}</p>

    <section class="entry" aria-live="polite">
      <div class="entry-head" id="hero">${plainHeroHead(items, statuses)}</div>
      <div class="entry-body">
        ${officeSeg}
        ${keys}
        <div class="progress">
          <span class="small">Meals on plan</span>
          <div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="${meals.length}" aria-valuenow="${doneMeals}"><i style="width:${meals.length ? (doneMeals / meals.length) * 100 : 0}%"></i></div>
          <b>${doneMeals}/${meals.length}</b>
        </div>
      </div>
    </section>

    ${habits.length ? `
    <details class="entry habits-today" ${habCount < habits.length ? 'open' : ''}>
      <summary class="entry-head"><span class="kind">Habits</span><span class="count">${habCount}/${habits.length}</span></summary>
      <div class="entry-body">${health.habitChecklist(habits, habDone, key, true)}</div>
    </details>` : ''}

    ${backupNudge}

    <ol class="timeline">
      ${items.map((it) => {
        const cls = [it === next ? 'now' : '', minutesOf(it.time) < mins - 15 ? 'past' : ''].join(' ');
        return itemButton(it, statuses[itemKey(it)], key, cls);
      }).join('')}
    </ol>
    <p class="muted small">Tap any item to mark it done, swapped or skipped, or add a note.</p>`;
};

const renderToday = async () => {
  const date = new Date();
  const key = dateKey(date);
  const day = await getDay(key);
  const statuses = await getStatuses(key);
  const items = timelineFor(state.plan, date, { diet: state.settings.diet, office: day.office });
  const meals = items.filter((i) => i.kind === 'meal');
  const doneMeals = meals.filter((i) => statuses[itemKey(i)]?.status === 'done').length;
  const mins = nowMinutes();
  const next = nextUp(items, statuses, mins);
  const note = isWeekend(date) ? state.plan.dayNotes.weekend : state.plan.dayNotes.weekday;
  const habits = await health.getHabits(state.plan);
  const habDone = (await db.get('lists', `hab:${key}`)) ?? {};
  const habCount = habits.filter((x) => habDone[x.id]).length;
  const habitsCard = habits.length ? `
    <details class="card habits-today" ${habCount < habits.length ? 'open' : ''}>
      <summary><b>Habits</b> <span class="tag">${habCount}/${habits.length}</span></summary>
      ${health.habitChecklist(habits, habDone, key, true)}
    </details>` : '';
  const last = state.settings.lastBackup;
  const backupNudge = date.getDay() === 0 && (!last || (date - parseKey(last)) / 86_400_000 >= 7) ? `
    <section class="card nudge"><b>Sunday backup</b>
      <p class="small" style="margin:4px 0 10px">Save a copy of your data in case this phone is lost or reset.</p>
      <button type="button" class="primary" id="backup">Back up now</button></section>` : '';

  if (isPlain()) return renderTodayPlain({ date, key, day, statuses, items, meals, doneMeals, note, habits, habDone, habCount, backupNudge });

  view.innerHTML = `
    <h2>${h(fmtDate(date))}</h2>
    <p class="muted small">${h(note)} ${h(state.plan.afterMealWalk)}</p>
    <div id="hero">${heroHtml(items, statuses)}</div>
    ${officeToggle(key, day, date)}
    <section class="card">
      <div class="progress">
        <span class="small">Meals on plan</span>
        <div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="${meals.length}" aria-valuenow="${doneMeals}"><i style="width:${meals.length ? (doneMeals / meals.length) * 100 : 0}%"></i></div>
        <b>${doneMeals}/${meals.length}</b>
      </div>
    </section>
    ${habitsCard}
    ${backupNudge}
    <ol class="timeline">
      ${items.map((it) => {
        const cls = [it === next ? 'now' : '', minutesOf(it.time) < mins - 15 ? 'past' : ''].join(' ');
        return itemButton(it, statuses[itemKey(it)], key, cls);
      }).join('')}
    </ol>
    <p class="muted small">Tap any item to mark it done, swapped or skipped.</p>`;
};

/* ---------- Diet plan ---------- */

const weekStart = (d) => addDays(d, -((d.getDay() + 6) % 7)); // Monday

// Day strip on the Diet page: about two months either side of today, swipe left and right.
let stripLeft = null;
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const renderDiet = async () => {
  const sel = parseKey(state.dietDate);
  const key = state.dietDate;
  const today = parseKey(state.today);
  let from = addDays(weekStart(today), -56);
  let to = addDays(weekStart(today), 62);
  if (sel < from) from = weekStart(sel);
  if (sel > to) to = addDays(weekStart(sel), 6);
  const days = Array.from({ length: Math.round((to - from) / 86_400_000) + 1 }, (_, i) => addDays(from, i));
  const saved = new Map(await db.entriesWithPrefix('days', ''));
  const dayRecs = days.map((d) => saved.get(dateKey(d)) ?? { office: false, rules: {} });
  const day = await getDay(key);
  const statuses = await getStatuses(key);
  const dk = DAY_KEYS[sel.getDay()];
  const plan = state.plan;
  const rules = plan.rules;
  const ticked = rules.filter((r) => day.rules?.[r.id]).length;
  const recipes = await kitchen.loadRecipes();

  const rows = plan.slots.map((slot) => {
    const text = mealFor(plan, dk, slot.id, state.settings.diet);
    if (!text) return '';
    const st = statuses[slot.id];
    const office = day.office && !isWeekend(sel) && Array.isArray(plan.office[slot.id]);
    return `
      <tr>
        <th scope="row">${h(fmtTime(slot.time))}<small>${h(slot.name)}</small></th>
        <td>
          <button type="button" class="linklike" data-open="${slot.id}" data-date="${key}">
            ${office ? `<span class="tag office">Canteen</span> <span class="muted small">Home menu: ${h(text)}</span>` : h(text)}
          </button>
          ${office ? officeOptions(plan.office[slot.id]) : kitchen.recipeChips(plan, recipes, text)}
        </td>
        <td class="st ${st ? `st-${h(st.status)}` : ''}">${st ? h(STATUS_LABEL[st.status]) : ''}</td>
      </tr>`;
  }).join('');

  view.innerHTML = `
    <div class="week daystrip" id="daystrip" role="group" aria-label="Pick a day. Swipe left or right for more days.">
      ${days.map((d, i) => `
        <button type="button" data-pick="${dateKey(d)}" aria-pressed="${dateKey(d) === key}" aria-label="${h(fmtDate(d, { weekday: 'long', day: 'numeric', month: 'long' }))}"
          class="${dateKey(d) === state.today ? 'is-today' : ''} ${dayRecs[i].office ? 'office' : ''} ${d.getDay() === 1 ? 'wk' : ''}">
          <small>${d.getDate() === 1 || i === 0 ? `<em>${MONTHS_SHORT[d.getMonth()]}</em>` : h(DAY_NAMES[d.getDay()].slice(0, 3))}</small><b>${d.getDate()}</b>
        </button>`).join('')}
    </div>

    <h2 style="margin-top:16px">${h(fmtDate(sel, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }))}</h2>
    <p class="muted small">${h(isWeekend(sel) ? plan.dayNotes.weekend : plan.dayNotes.weekday)}
      ${key !== state.today ? ' <button type="button" class="linklike" data-pick="' + state.today + '">Back to today</button>' : ''}</p>

    ${officeToggle(key, day, sel)}

    <section class="card">
      <h3>Menu, ${state.settings.diet === 'veg' ? 'veg' : 'non-veg'}</h3>
      <table class="menu"><tbody>${rows}</tbody></table>
    </section>

    <section class="card">
      <h3>Daily rules <span class="tag">${ticked}/${rules.length}</span></h3>
      <ul class="checks">
        ${rules.map((r) => `
          <li><label><input type="checkbox" data-rule="${r.id}" data-date="${key}" ${day.rules?.[r.id] ? 'checked' : ''}><span>${h(r.text)}</span></label></li>`).join('')}
      </ul>
    </section>

    <section class="card small muted">
      <p style="margin:0 0 6px"><b>Targets:</b> ${h(plan.targets)}</p>
      <p style="margin:0">${h(plan.calories)}</p>
    </section>`;

  // Keep the strip where it was, then bring the chosen day into view.
  const strip = $('#daystrip');
  const btn = strip.querySelector('[aria-pressed="true"]');
  const centre = btn.offsetLeft - (strip.clientWidth - btn.offsetWidth) / 2;
  if (stripLeft == null) strip.scrollLeft = centre;
  else {
    strip.scrollLeft = stripLeft;
    const visible = btn.offsetLeft >= strip.scrollLeft && btn.offsetLeft + btn.offsetWidth <= strip.scrollLeft + strip.clientWidth;
    if (!visible) strip.scrollTo({ left: centre, behavior: 'smooth' });
  }
  stripLeft = null;
};

/* ---------- Settings ---------- */

const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

const renderSettings = async () => {
  const s = state.settings;
  const persisted = (await navigator.storage?.persisted?.()) ?? false;
  const install = isStandalone()
    ? '<p class="small muted" style="margin:0">Installed on this device.</p>'
    : isIos()
      ? '<p class="small" style="margin:0">In Safari, tap the Share button, then <b>Add to Home Screen</b>. Reminders on iPhone only work from the Home Screen app.</p>'
      : '<p class="small" style="margin:0">In Chrome, open the menu and tap <b>Install app</b> or <b>Add to Home screen</b>.</p>';

  view.innerHTML = `
    <h2>Settings</h2>

    <section class="card">
      <h3>Theme</h3>
      <p class="small muted" style="margin-top:0">Changes only how the app looks. Your data stays the same.</p>
      ${themePickerHtml(currentTheme(), h)}
    </section>

    <section class="card">
      <h3>Diet</h3>
      <div class="seg" role="radiogroup" aria-label="Diet type">
        <label><input type="radio" name="diet" value="nonveg" ${s.diet === 'nonveg' ? 'checked' : ''}><span>Non-veg</span></label>
        <label><input type="radio" name="diet" value="veg" ${s.diet === 'veg' ? 'checked' : ''}><span>Veg</span></label>
      </div>
      <label class="field">
        <span>People eating these meals (sets grocery amounts)</span>
        <input type="number" id="people" min="1" max="10" step="1" inputmode="numeric" value="${h(s.people)}">
      </label>
    </section>

    <section class="card">
      <h3>Meal reminders</h3>
      <label class="field">
        <span>Remind me before each meal</span>
        <select id="lead">
          ${[5, 10, 15, 20, 30].map((m) => `<option value="${m}" ${Number(s.reminderMinutes) === m ? 'selected' : ''}>${m} minutes</option>`).join('')}
        </select>
      </label>
      <p class="small">Add every meal to your phone calendar as a weekly event with an alarm. This works even when the app is closed.</p>
      <div class="row">
        <button type="button" class="primary" id="ics">Download calendar file</button>
      </div>
      <p class="small muted">iPhone: open the file and tap <b>Add All</b>. Android: import it once at calendar.google.com (Settings, Import), and it syncs to your phone. Push notifications from the app itself come in phase 4.</p>
    </section>

    <section class="card">
      <h3>Install</h3>
      ${install}
    </section>

    <section class="card">
      <h3>Plan</h3>
      <label class="field"><span>Plan start date (sets when tests are due)</span>
        <input type="date" id="plan-start" value="${h(s.planStart ?? dateKey(new Date()))}"></label>
    </section>

    <section class="card">
      <h3>Export</h3>
      <label class="field"><span>Date range</span>
        <select id="export-range">
          <option value="all">All time</option><option value="week">Last 7 days</option>
          <option value="month">This month</option><option value="90">Last 90 days</option>
        </select></label>
      <ul class="plain exports">
        ${Object.entries(exporter.SECTIONS).map(([id, sec]) => `<li><span>${h(sec.label)}</span><button type="button" class="ghost" data-export="${id}">CSV</button></li>`).join('')}
      </ul>
      <div class="row">
        <button type="button" class="primary" id="export-all-csv">All sections as CSV</button>
      </div>
      <p class="muted small">CSV files open in Excel or Google Sheets.</p>
    </section>

    <section class="card">
      <h3>Backup and restore</h3>
      <p class="small" style="margin-top:0">A backup is one file with everything. Keep it in Drive or email it to yourself, then restore it on a new phone.
        ${s.lastBackup ? `Last backup: ${h(fmtDate(parseKey(s.lastBackup), { day: 'numeric', month: 'short', year: 'numeric' }))}.` : 'No backup yet.'}</p>
      <div class="row">
        <button type="button" class="primary" id="backup">Back up now</button>
        <label class="button ghostbtn">Restore from file<input type="file" id="restore" accept="application/json,.json" hidden></label>
      </div>
    </section>

    <section class="card">
      <h3>Your data</h3>
      <p class="small" style="margin-top:0">Everything you record stays on this phone. Nothing is sent anywhere.
        ${persisted ? 'Storage is protected from automatic clearing.' : 'Install the app to protect storage from being cleared.'}</p>
      <div class="row">
        <button type="button" class="danger" id="erase">Erase all data</button>
      </div>
    </section>

    <p class="small muted">Total Health, phase 3. Plan data from ${h(state.plan.version)}.</p>`;
};

/* ---------- export ---------- */

const exportRange = () => {
  const r = $('#export-range')?.value ?? 'all';
  const now = new Date();
  if (r === 'week') return [dateKey(addDays(now, -6)), dateKey(now)];
  if (r === 'month') return [dateKey(new Date(now.getFullYear(), now.getMonth(), 1)), dateKey(now)];
  if (r === '90') return [dateKey(addDays(now, -89)), dateKey(now)];
  return [null, null];
};

const exportSection = async (id) => {
  const [from, to] = exportRange();
  const file = await exporter.csvFile(state.plan, id, from, to);
  const res = await exporter.deliver([file]);
  if (res !== 'cancelled') toast(`${exporter.SECTIONS[id].label} exported`);
};

const exportAllCsv = async () => {
  const [from, to] = exportRange();
  const files = await Promise.all(Object.keys(exporter.SECTIONS).map((id) => exporter.csvFile(state.plan, id, from, to)));
  const res = await exporter.deliver(files);
  if (res !== 'cancelled') toast(`${files.length} CSV files exported`);
};

const exportBackup = async () => {
  const { file, skippedPdfs } = await exporter.backupFile();
  const res = await exporter.deliver([file]);
  if (res === 'cancelled') return;
  await saveSettings({ lastBackup: dateKey(new Date()) });
  toast(skippedPdfs ? `Backup ready. ${skippedPdfs} original PDF${skippedPdfs > 1 ? 's are' : ' is'} not included, values are.` : 'Backup ready');
  if (state.route === 'settings') render();
};

const restore = async (file) => {
  if (!(await confirmDialog('Restore this backup?', 'Everything on this phone is replaced by the backup. This cannot be undone.', 'Restore'))) return;
  try {
    const n = await exporter.restoreBackup(file);
    state.settings = { ...DEFAULT_SETTINGS, ...((await db.get('settings', 'main')) ?? {}) };
    if (state.settings.theme) applyTheme(state.settings.theme);
    toast(`Restored ${n} records`);
    render();
  } catch (err) {
    toast(err.message || 'Could not restore that file');
  }
};

/* ---------- router ---------- */

const ctx = () => ({ plan: state.plan, settings: state.settings, toast, saveSettings, confirm: confirmDialog, rerender: () => render() });
const MODULES = [kitchen, move, health];

const ROUTES = {
  today: renderToday,
  diet: renderDiet,
  cook: () => kitchen.renderCook(view, ctx()),
  shop: () => kitchen.renderShop(view, ctx()),
  move: () => move.renderMove(view, ctx()),
  health: () => health.renderHealth(view, ctx()),
  settings: renderSettings
};

// Where a page was opened from (kept on its history entry), so the on-screen
// back button and the tab highlight follow the way you came in.
const fromRoute = () => {
  const from = history.state?.from;
  return from && from in ROUTES ? from : null;
};

const render = async () => {
  const route = location.hash.slice(1);
  const recipeId = route.startsWith('recipe-') ? route.slice(7) : null;
  state.route = recipeId ? 'recipe' : route in ROUTES ? route : 'today';
  const tab = recipeId ? (fromRoute() ?? 'cook') : state.route;
  state.tab = tab;
  for (const a of document.querySelectorAll('.tabs a')) {
    if (a.dataset.tab === tab) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  if (recipeId) await kitchen.renderRecipe(view, ctx(), recipeId, fromRoute());
  else await ROUTES[state.route]();
};

/* ---------- history: each page remembers its own scroll position ---------- */

if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
const scrollMemo = new Map();
let entryId = null;
let navigating = false;

// Give the current history entry an id (and where it was opened from) if it has none.
const claimEntry = (from) => {
  const st = history.state;
  if (st?.id) return { id: st.id, fresh: false };
  const id = crypto.randomUUID();
  history.replaceState({ id, from: from ?? null }, '');
  return { id, fresh: true };
};

let scrollQueued = false;
addEventListener('scroll', () => {
  if (navigating || scrollQueued) return;
  scrollQueued = true;
  requestAnimationFrame(() => {
    scrollQueued = false;
    if (!navigating && entryId) scrollMemo.set(entryId, scrollY);
  });
}, { passive: true });

const go = async () => {
  navigating = true;
  const { id, fresh } = claimEntry(state.tab);
  entryId = id;
  const y = fresh ? 0 : scrollMemo.get(id) ?? 0;
  try {
    await render();
    view.focus({ preventScroll: true });
    scrollTo(0, y);
  } finally {
    // Let the browser settle the new layout before recording scrolls again.
    requestAnimationFrame(() => { navigating = false; });
  }
};

/* ---------- sheet (mark an item) ---------- */

const sheet = $('#sheet');
const sheetForm = $('#sheet-form');

const findItem = async (date, key) => {
  const d = parseKey(date);
  const day = await getDay(date);
  return timelineFor(state.plan, d, { diet: state.settings.diet, office: day.office }).find((i) => itemKey(i) === key);
};

const openSheet = async (date, key) => {
  const item = await findItem(date, key);
  if (!item) return;
  const current = (await getStatuses(date))[key];
  state.sheetCtx = { date, key };
  $('#sheet-time').textContent = `${fmtTime(item.time)}, ${fmtDate(parseKey(date))}`;
  $('#sheet-title').textContent = item.title;
  $('#sheet-detail').textContent = item.detail;
  sheetForm.reset();
  if (current) {
    sheetForm.elements.status.value = current.status;
    sheetForm.elements.note.value = current.note ?? '';
  } else {
    sheetForm.elements.status.value = 'done';
  }
  sheet.showModal();
};

sheetForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const { date, key } = state.sheetCtx ?? {};
  if (!date) return;
  const status = sheetForm.elements.status.value || 'done';
  const note = sheetForm.elements.note.value.trim();
  await db.put('items', `${date}|${key}`, { status, note, at: new Date().toISOString() });
  sheet.close();
  toast(`Marked ${STATUS_LABEL[status].toLowerCase()}`);
  await render();
});

$('#sheet-clear').addEventListener('click', async () => {
  const { date, key } = state.sheetCtx ?? {};
  if (date) await db.del('items', `${date}|${key}`);
  sheet.close();
  await render();
});
$('#sheet-cancel').addEventListener('click', () => sheet.close());
sheet.addEventListener('click', (e) => { if (e.target === sheet) sheet.close(); });

const confirmDialog = (title, text, okLabel = 'Yes, erase') => new Promise((resolve) => {
  const dlg = $('#confirm');
  $('#confirm-title').textContent = title;
  $('#confirm-text').textContent = text;
  $('#confirm-ok').textContent = okLabel;
  dlg.returnValue = '';
  dlg.addEventListener('close', () => resolve(dlg.returnValue === 'ok'), { once: true });
  dlg.showModal();
});

/* ---------- events ---------- */

view.addEventListener('click', async (e) => {
  const t = e.target.closest('button, [role="button"]');
  if (!t) return;
  if (t.dataset.back) return history.back();
  for (const m of MODULES) if (await m.onClick(t, ctx())) return render();
  if (t.dataset.export) return exportSection(t.dataset.export);
  if (t.id === 'export-all-csv') return exportAllCsv();
  if (t.id === 'backup') return exportBackup();
  if (t.dataset.quick) {
    await db.put('items', `${t.dataset.date}|${t.dataset.key}`, { status: t.dataset.quick, note: '', at: new Date().toISOString() });
    toast(`Marked ${STATUS_LABEL[t.dataset.quick].toLowerCase()}. Tap the item below to add a note.`);
    return render();
  }
  if (t.dataset.open) return openSheet(t.dataset.date, t.dataset.open);
  if (t.dataset.pick) {
    stripLeft = $('#daystrip')?.scrollLeft ?? null;
    state.dietDate = t.dataset.pick;
    return render();
  }
  if (t.dataset.week) {
    state.dietDate = dateKey(addDays(parseKey(state.dietDate), Number(t.dataset.week) * 7));
    return render();
  }
  if (t.id === 'ics') {
    const blob = new Blob([buildIcs(state.plan, state.settings)], { type: 'text/calendar' });
    const url = URL.createObjectURL(blob);
    const a = Object.assign(document.createElement('a'), { href: url, download: 'total-health-meals.ics' });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return toast('Calendar file ready');
  }
  if (t.id === 'erase') {
    if (await confirmDialog('Erase all data?', 'This deletes every meal mark, office day and setting on this phone. It cannot be undone.')) {
      await db.clearAll();
      state.settings = { ...DEFAULT_SETTINGS };
      toast('All data erased');
      await render();
    }
  }
});

view.addEventListener('change', async (e) => {
  const t = e.target;
  for (const m of MODULES) {
    const r = await m.onChange(t, ctx());
    if (r === 'quiet') return;
    if (r) return render();
  }
  if (t.name === 'theme') {
    const id = applyTheme(t.value);
    await saveSettings({ theme: id });
    toast('Theme changed');
    return render();
  }
  if (t.id === 'restore' && t.files?.[0]) return restore(t.files[0]);
  if (t.id === 'plan-start') { await saveSettings({ planStart: t.value }); return toast('Saved'); }
  if (t.dataset.daytype) {
    const office = t.value === 'office';
    const day = await getDay(t.dataset.daytype);
    await saveDay(t.dataset.daytype, { ...day, office });
    toast(office ? 'Office day: canteen picks shown' : 'Home menu shown');
    return render();
  }
  if (t.dataset.office) {
    const day = await getDay(t.dataset.office);
    await saveDay(t.dataset.office, { ...day, office: t.checked });
    toast(t.checked ? 'Office day: canteen picks shown' : 'Home menu shown');
    return render();
  }
  if (t.dataset.rule) {
    const day = await getDay(t.dataset.date);
    await saveDay(t.dataset.date, { ...day, rules: { ...day.rules, [t.dataset.rule]: t.checked } });
    return render();
  }
  if (t.name === 'diet') { await saveSettings({ diet: t.value }); return toast(`Menu set to ${t.value === 'veg' ? 'veg' : 'non-veg'}`); }
  if (t.id === 'people') {
    const n = Math.min(10, Math.max(1, Math.round(Number(t.value)) || 1));
    t.value = n;
    await saveSettings({ people: n });
    return toast(`Cooking for ${n}`);
  }
  if (t.id === 'lead') { await saveSettings({ reminderMinutes: Number(t.value) }); return toast('Saved. Download the calendar file again to update alarms.'); }
});

view.addEventListener('submit', async (e) => {
  e.preventDefault();
  let changed = false;
  for (const m of [kitchen, health]) if (!changed) changed = await m.onSubmit(e.target, ctx());
  if (changed) {
    await render();
    view.querySelector(`#${e.target.id} input[name="name"]`)?.focus();
  }
});

view.addEventListener('input', (e) => {
  kitchen.onInput(e.target);
  health.onInput(e.target, ctx());
});

view.addEventListener('keydown', (e) => {
  const t = e.target.closest('[role="button"][data-open]');
  if (t && (e.key === 'Enter' || e.key === ' ')) {
    e.preventDefault();
    openSheet(t.dataset.date, t.dataset.open);
  }
});

addEventListener('hashchange', go);

/* ---------- clock: refresh countdown and roll over at midnight ---------- */

const tick = async () => {
  const now = new Date();
  $('#clock').textContent = now.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const key = dateKey(now);
  if (key !== state.today) {
    if (state.dietDate === state.today) state.dietDate = key;
    state.today = key;
    return render();
  }
  if (state.route === 'today' && !sheet.open) await refreshHero();
};

const refreshHero = async () => {
  const hero = $('#hero');
  if (!hero) return;
  const date = new Date();
  const key = dateKey(date);
  const day = await getDay(key);
  const items = timelineFor(state.plan, date, { diet: state.settings.diet, office: day.office });
  hero.innerHTML = (isPlain() ? plainHeroHead : heroHtml)(items, await getStatuses(key));
};

/* ---------- service worker ---------- */

const registerSw = async () => {
  if (!('serviceWorker' in navigator)) return;
  try {
    const reg = await navigator.serviceWorker.register('./sw.js');
    // A new version may already be installed and waiting from an earlier visit.
    if (reg.waiting && navigator.serviceWorker.controller) reg.waiting.postMessage('skip-waiting');
    // Check for a new version on start and whenever the app comes back to the screen.
    const check = () => reg.update().catch(() => {});
    check();
    document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
    reg.addEventListener('updatefound', () => {
      const sw = reg.installing;
      sw?.addEventListener('statechange', () => {
        if (sw.state === 'installed' && navigator.serviceWorker.controller) {
          toast('Updating Total Health…');
          sw.postMessage('skip-waiting');
        }
      });
    });
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (reloaded) return;
      reloaded = true;
      location.reload();
    });
  } catch (err) {
    console.warn('Service worker failed', err);
  }
};

/* ---------- start ---------- */

try {
  initTimer();
  state.plan = await loadPlan();
  state.settings = { ...DEFAULT_SETTINGS, ...((await db.get('settings', 'main')) ?? {}) };
  let saved = null;
  try { saved = localStorage.getItem('th-theme'); } catch { /* private mode */ }
  applyTheme(saved ?? state.settings.theme ?? DEFAULT_THEME);
  if (!location.hash) history.replaceState(history.state, '', '#today');
  entryId = claimEntry(null).id;
  await render();
  db.requestPersist();
  setInterval(tick, 30_000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && !sheet.open) render(); });
  tick();
} catch (err) {
  view.innerHTML = `<div class="card"><h2>Could not start</h2><p>${h(err.message)}</p></div>`;
  console.error(err);
}
registerSw();
