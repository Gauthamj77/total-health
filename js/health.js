// Health: habits with streaks, the body log, and lab reports.
import * as db from './db.js';
import { dateKey, parseKey, addDays, fmtDate } from './plan.js';
import { h } from './ui.js';
import * as reports from './reports.js';

export const healthState = { tab: 'habits', date: null, logDate: null };

const getList = async (key, fallback) => (await db.get('lists', key)) ?? fallback;
const putList = (key, value) => db.put('lists', key, value);

export const getHabits = async (plan) => getList('habits', plan.defaultHabits);

/* ---------- habits ---------- */

const habitDays = async () => {
  const rows = await db.entriesWithPrefix('lists', 'hab:');
  return new Map(rows.map(([k, v]) => [k.slice(4), v]));
};

// Consecutive days done, ending today (or yesterday if today is not ticked yet).
const streak = (days, id, today) => {
  let d = today;
  if (!days.get(dateKey(d))?.[id]) d = addDays(d, -1);
  let n = 0;
  while (days.get(dateKey(d))?.[id]) { n += 1; d = addDays(d, -1); }
  return n;
};

export const habitChecklist = (habits, done, key, compact = false) => `
  <ul class="checks ${compact ? 'compact' : ''}">
    ${habits.map((hb) => `<li><label><input type="checkbox" data-habit="${h(hb.id)}" data-date="${key}" ${done[hb.id] ? 'checked' : ''}><span>${h(hb.name)}</span></label></li>`).join('')}
  </ul>`;

const renderHabits = async (plan) => {
  const habits = await getHabits(plan);
  const today = parseKey(dateKey(new Date()));
  const key = healthState.date ?? dateKey(today);
  const days = await habitDays();
  const done = days.get(key) ?? {};
  const week = Array.from({ length: 7 }, (_, i) => addDays(today, i - 6));
  const count = habits.filter((x) => done[x.id]).length;

  return `
    <label class="field inline"><span>Date</span>
      <input type="date" id="habit-date" value="${key}" max="${dateKey(today)}"></label>
    <section class="card">
      <h3>${key === dateKey(today) ? 'Today' : h(fmtDate(parseKey(key)))} <span class="tag">${count}/${habits.length}</span></h3>
      ${habitChecklist(habits, done, key)}
    </section>

    <section class="card">
      <h3>Last 7 days</h3>
      <table class="hgrid">
        <thead><tr><th></th>${week.map((d) => `<th>${h(fmtDate(d, { weekday: 'narrow' }))}</th>`).join('')}<th>Streak</th></tr></thead>
        <tbody>${habits.map((hb) => `<tr>
          <th scope="row">${h(hb.name)}</th>
          ${week.map((d) => `<td><span class="dot ${days.get(dateKey(d))?.[hb.id] ? 'on' : ''}" aria-label="${days.get(dateKey(d))?.[hb.id] ? 'done' : 'not done'}"></span></td>`).join('')}
          <td class="num">${streak(days, hb.id, today)}</td></tr>`).join('')}
        </tbody>
      </table>
    </section>

    <section class="card">
      <h3>Manage habits</h3>
      <ul class="plain manage">
        ${habits.map((hb) => `<li><span>${h(hb.name)}</span><button type="button" class="icon" data-habit-del="${h(hb.id)}" aria-label="Remove ${h(hb.name)}">✕</button></li>`).join('')}
      </ul>
      <form class="row addrow" id="habit-form">
        <input type="text" name="name" placeholder="New habit" maxlength="40" aria-label="New habit" required>
        <button type="submit" class="primary">Add</button>
      </form>
      <p class="muted small">Removing a habit hides it. Past ticks stay in your data and exports.</p>
    </section>`;
};

/* ---------- body log ---------- */

const lineChart = (points, { lo, hi, unit }) => {
  if (points.length < 2) return '<p class="muted small">The chart appears after 2 entries.</p>';
  const W = 320; const H = 140; const P = 28;
  const vals = points.map((p) => p.v);
  const min = Math.min(...vals, lo ?? Infinity) - 0.5;
  const max = Math.max(...vals, hi ?? -Infinity) + 0.5;
  const t0 = parseKey(points[0].k).getTime();
  const t1 = parseKey(points.at(-1).k).getTime();
  const x = (k) => P + ((parseKey(k).getTime() - t0) / Math.max(1, t1 - t0)) * (W - P - 8);
  const y = (v) => 8 + (1 - (v - min) / (max - min)) * (H - 8 - 20);
  const band = lo != null ? `<rect x="${P}" y="${y(hi)}" width="${W - P - 8}" height="${y(lo) - y(hi)}" class="band"/><text x="${W - 10}" y="${y(hi) - 3}" class="lbl" text-anchor="end">Target ${lo} to ${hi} ${unit}</text>` : '';
  return `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="Weight over time">
    ${band}
    <polyline points="${points.map((p) => `${x(p.k)},${y(p.v)}`).join(' ')}" class="line"/>
    ${points.map((p) => `<circle cx="${x(p.k)}" cy="${y(p.v)}" r="3" class="pt"/>`).join('')}
    <text x="2" y="${y(max - 0.5) + 4}" class="lbl">${h(Math.round(max - 0.5))}</text>
    <text x="2" y="${y(min + 0.5) + 4}" class="lbl">${h(Math.round(min + 0.5))}</text>
    <text x="${P}" y="${H - 4}" class="lbl">${h(fmtDate(parseKey(points[0].k), { day: 'numeric', month: 'short' }))}</text>
    <text x="${W - 8}" y="${H - 4}" class="lbl" text-anchor="end">${h(fmtDate(parseKey(points.at(-1).k), { day: 'numeric', month: 'short' }))}</text>
  </svg>`;
};

const renderLog = async () => {
  const today = dateKey(new Date());
  const key = healthState.logDate ?? today;
  const rec = await getList(`log:${key}`, {});
  const rows = (await db.entriesWithPrefix('lists', 'log:'))
    .map(([k, v]) => ({ k: k.slice(4), ...v }))
    .toSorted((a, z) => a.k.localeCompare(z.k));
  const weights = rows.filter((r) => r.weight).map((r) => ({ k: r.k, v: r.weight }));
  return `
    <section class="card">
      <h3>Log</h3>
      <form id="log-form">
        <label class="field"><span>Date</span><input type="date" name="date" value="${key}" max="${today}" id="log-date"></label>
        <div class="grid3">
          <label class="field"><span>Weight, kg</span><input type="number" name="weight" inputmode="decimal" step="0.1" min="20" max="250" value="${h(rec.weight ?? '')}"></label>
          <label class="field"><span>Waist, cm</span><input type="number" name="waist" inputmode="decimal" step="0.5" min="40" max="200" value="${h(rec.waist ?? '')}"></label>
          <label class="field"><span>Sleep, hours</span><input type="number" name="sleep" inputmode="decimal" step="0.25" min="0" max="16" value="${h(rec.sleep ?? '')}"></label>
        </div>
        <div class="row end"><button type="submit" class="primary">Save</button></div>
      </form>
    </section>
    <section class="card">
      <h3>Weight</h3>
      ${lineChart(weights.slice(-60), { lo: 60, hi: 62, unit: 'kg' })}
    </section>
    <section class="card">
      <h3>History</h3>
      ${rows.length ? `<table class="hist"><thead><tr><th>Date</th><th class="num">Weight</th><th class="num">Waist</th><th class="num">Sleep</th></tr></thead><tbody>
        ${rows.toReversed().slice(0, 30).map((r) => `<tr><td>${h(fmtDate(parseKey(r.k), { day: 'numeric', month: 'short', year: 'numeric' }))}</td><td class="num">${h(r.weight ?? '')}</td><td class="num">${h(r.waist ?? '')}</td><td class="num">${h(r.sleep ?? '')}</td></tr>`).join('')}
      </tbody></table>` : '<p class="muted small">No entries yet.</p>'}
    </section>`;
};

/* ---------- view ---------- */

export const renderHealth = async (view, ctx) => {
  const tab = healthState.tab;
  const body = tab === 'habits' ? await renderHabits(ctx.plan)
    : tab === 'log' ? await renderLog()
    : await reports.renderReports(ctx);
  view.innerHTML = `
    <h2>Health</h2>
    <div class="seg three" role="radiogroup" aria-label="Section">
      <label><input type="radio" name="healthtab" value="habits" ${tab === 'habits' ? 'checked' : ''}><span>Habits</span></label>
      <label><input type="radio" name="healthtab" value="log" ${tab === 'log' ? 'checked' : ''}><span>Body log</span></label>
      <label><input type="radio" name="healthtab" value="reports" ${tab === 'reports' ? 'checked' : ''}><span>Reports</span></label>
    </div>
    <div id="health-body">${body}</div>`;
  if (tab === 'reports') reports.afterRender();
};

export const onInput = (t, ctx) => reports.onInput(t, ctx);

/* ---------- events ---------- */

export const onChange = async (t, ctx) => {
  if (t.name === 'healthtab') { healthState.tab = t.value; return true; }
  if (t.id === 'habit-date') { healthState.date = t.value || null; return true; }
  if (t.id === 'log-date') { healthState.logDate = t.value || null; return true; }
  if (t.dataset.habit) {
    const key = `hab:${t.dataset.date}`;
    const cur = await getList(key, {});
    await putList(key, { ...cur, [t.dataset.habit]: t.checked });
    return true;
  }
  return reports.onChange(t, ctx);
};

export const onClick = async (t, ctx) => {
  if (t.dataset.habitDel) {
    const habits = await getHabits(ctx.plan);
    const hb = habits.find((x) => x.id === t.dataset.habitDel);
    if (hb && await ctx.confirm(`Remove "${hb.name}"?`, 'It disappears from your daily list. Past ticks stay in your data.', 'Remove')) {
      await putList('habits', habits.filter((x) => x.id !== hb.id));
      return true;
    }
    return false;
  }
  return reports.onClick(t, ctx);
};

export const onSubmit = async (form, ctx) => {
  if (form.id === 'habit-form') {
    const name = form.elements.name.value.trim();
    if (!name) return false;
    const habits = await getHabits(ctx.plan);
    await putList('habits', [...habits, { id: `h${Date.now()}`, name }]);
    return true;
  }
  if (form.id === 'log-form') {
    const f = form.elements;
    const num = (el) => (el.value === '' ? undefined : Number(el.value));
    const key = f.date.value || dateKey(new Date());
    await putList(`log:${key}`, { weight: num(f.weight), waist: num(f.waist), sleep: num(f.sleep) });
    ctx.toast('Saved');
    return true;
  }
  return reports.onSubmit(form, ctx);
};
