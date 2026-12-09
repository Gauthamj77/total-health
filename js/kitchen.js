// Cooking planner, recipes and groceries.
import * as db from './db.js';
import { DAY_KEYS, DAY_NAMES, dateKey, parseKey, addDays, isWeekend, mealFor, fmtDate } from './plan.js';
import { h } from './ui.js';

let recipeData;
export const loadRecipes = async () => {
  if (!recipeData) {
    const res = await fetch('./data/recipes.json');
    if (!res.ok) throw new Error(`Recipes failed to load (${res.status})`);
    recipeData = (await res.json()).recipes;
  }
  return recipeData;
};

const getDay = async (key) => (await db.get('days', key)) ?? { office: false, rules: {} };
const getList = async (key, fallback) => (await db.get('lists', key)) ?? fallback;
const putList = (key, value) => db.put('lists', key, value);

// Sunday that starts the week containing d.
export const weekSunday = (d) => addDays(d, -d.getDay());
const monthKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;

/* ---------- recipe links ---------- */

let linkCache;
const compiledLinks = (plan) => (linkCache ??= plan.recipeLinks.map(([re, id]) => [new RegExp(re, 'i'), id]));

// Recipe ids mentioned in a menu text, in menu order, without repeats.
export const recipesFor = (plan, text) => {
  const hits = [];
  for (const [re, id] of compiledLinks(plan)) {
    const m = re.exec(text);
    if (m && !hits.some((x) => x.id === id)) hits.push({ id, at: m.index });
  }
  return hits.toSorted((a, b) => a.at - b.at).map((x) => x.id);
};

export const recipeChips = (plan, recipes, text) => {
  const ids = recipesFor(plan, text);
  if (!ids.length) return '';
  const byId = new Map(recipes.map((r) => [r.id, r]));
  return `<span class="chips">${ids.map((id) => byId.has(id)
    ? `<a class="chip" href="#recipe-${h(id)}">${h(shortTitle(byId.get(id)))}</a>`
    : '').join('')}</span>`;
};

const shortTitle = (r) => r.name ?? r.title.replace(/\s*\(.*?\)\s*/g, ' ').trim();

/* ---------- Cooking planner ---------- */

const mealRow = (plan, recipes, label, text, note = '') => `
  <li class="cookrow">
    <b>${h(label)}</b>
    <span>${h(text)}${note ? ` <span class="muted small">${h(note)}</span>` : ''}</span>
    ${recipeChips(plan, recipes, text)}
  </li>`;

const fridgeHtml = (fridge) => {
  if (!fridge.length) return '<p class="muted small">Nothing tracked yet. Tap an item below when you cook or prep it.</p>';
  const today = parseKey(dateKey(new Date()));
  const rows = fridge
    .map((f, i) => ({ ...f, i, left: Math.round((parseKey(f.until) - today) / 86_400_000) }))
    .toSorted((a, b) => a.left - b.left);
  return `<ul class="fridge">${rows.map((f) => {
    const cls = f.left < 0 ? 'bad' : f.left <= 1 ? 'warn' : 'ok';
    const when = f.left < 0 ? `expired ${-f.left} day${f.left === -1 ? '' : 's'} ago` : f.left === 0 ? 'use today' : `${f.left} day${f.left === 1 ? '' : 's'} left`;
    return `<li class="${cls}">
      <span><b>${h(f.name)}</b><small>${h(f.where === 'freezer' ? 'Freezer' : 'Fridge')}, made ${h(fmtDate(parseKey(f.made), { day: 'numeric', month: 'short' }))}</small></span>
      <span class="left">${h(when)}</span>
      <button type="button" class="icon" data-fridge-del="${f.i}" aria-label="Remove ${h(f.name)}">✕</button>
    </li>`;
  }).join('')}</ul>`;
};

export const renderCook = async (view, { plan, settings }) => {
  const recipes = await loadRecipes();
  const now = new Date();
  const todayKey = dateKey(now);
  const dow = DAY_KEYS[now.getDay()];
  const tomorrow = addDays(now, 1);
  const tKey = dateKey(tomorrow);
  const tDow = DAY_KEYS[tomorrow.getDay()];
  const tDay = await getDay(tKey);
  const tOffice = tDay.office && !isWeekend(tomorrow);
  const night = plan.nightly[dow];
  const prepDone = (await db.get('items', `${todayKey}|prep`))?.status === 'done';
  const sun = dateKey(weekSunday(now));
  const sprep = await getList(`sprep:${sun}`, {});
  const sDone = plan.sundayPrep.filter((_, i) => sprep[i]).length;
  const fridge = await getList('fridge', []);
  const diet = settings.diet;
  const isSun = now.getDay() === 0;

  const tomorrowRows = [
    tOffice
      ? mealRow(plan, recipes, 'Breakfast', 'Canteen (office day)', '')
      : mealRow(plan, recipes, 'Breakfast', mealFor(plan, tDow, 'breakfast', diet)),
    tOffice
      ? mealRow(plan, recipes, 'Lunch', 'Canteen (office day)', '')
      : mealRow(plan, recipes, 'Lunch', mealFor(plan, tDow, 'lunch', diet)),
    mealRow(plan, recipes, 'Dinner', mealFor(plan, tDow, 'dinner', diet))
  ].join('');

  const sections = [...new Set(recipes.map((r) => r.section))];

  view.innerHTML = `
    <h2>Cooking planner</h2>
    <p class="muted small">${settings.people > 1 ? `Recipes are for one person. You cook for ${h(settings.people)}, so multiply amounts by ${h(settings.people)}.` : 'Recipes and amounts are for one person.'}</p>

    ${night ? `
    <section class="card">
      <h3>Tonight, after dinner <span class="tag">15 min</span></h3>
      <label class="toggle">
        <span>${h(night.do)}<br><span class="muted small">For ${h(night.for)}</span></span>
        <input type="checkbox" data-prep-tonight="${todayKey}" ${prepDone ? 'checked' : ''} aria-label="Tonight's prep done">
      </label>
    </section>` : ''}

    <section class="card">
      <h3>Tomorrow, ${h(DAY_NAMES[tomorrow.getDay()])}${tOffice ? ' <span class="tag office">Office day</span>' : ''}</h3>
      <ul class="cooklist">${tomorrowRows}</ul>
      ${!isWeekend(tomorrow) && !tOffice ? `<p class="muted small">${h(plan.weekdayMorning)}</p>` : ''}
    </section>

    <section class="card ${isSun ? 'hi' : ''}">
      <h3>Sunday prep <span class="tag">${sDone}/${plan.sundayPrep.length}</span></h3>
      <p class="muted small" style="margin-top:0">${isSun ? 'Today, about 2 hours after the walk and grocery run.' : `Week of ${h(fmtDate(parseKey(sun), { day: 'numeric', month: 'short' }))}. About 2 hours.`}</p>
      <ul class="checks">
        ${plan.sundayPrep.map((s, i) => `<li><label><input type="checkbox" data-sprep="${sun}" data-i="${i}" ${sprep[i] ? 'checked' : ''}><span>${h(s)}</span></label></li>`).join('')}
      </ul>
    </section>

    <section class="card">
      <h3>In the fridge</h3>
      ${fridgeHtml(fridge)}
      <p class="muted small" style="margin-bottom:6px">Add what you just made:</p>
      <div class="chips wrap">
        ${plan.fridgeQuick.map((q, i) => `<button type="button" class="chip" data-fridge-add="${i}">+ ${h(q.name)}</button>`).join('')}
      </div>
      <form class="row addrow" id="fridge-form">
        <input type="text" name="name" placeholder="Something else" maxlength="40" aria-label="Item name" required>
        <select name="days" aria-label="Keeps for">
          ${[1, 2, 3, 4, 5, 7, 14, 30].map((d) => `<option value="${d}" ${d === 3 ? 'selected' : ''}>${d} day${d > 1 ? 's' : ''}</option>`).join('')}
        </select>
        <button type="submit" class="primary">Add</button>
      </form>
    </section>

    <section class="card">
      <h3>Recipes</h3>
      <input type="search" id="recipe-search" placeholder="Search recipes" aria-label="Search recipes">
      <div id="recipe-list">
        ${sections.map((s) => `
          <h4 class="sec">${h(s)}</h4>
          <ul class="rlist">${recipes.filter((r) => r.section === s).map((r) => `<li data-name="${h(r.title.toLowerCase())}"><a href="#recipe-${h(r.id)}">${h(r.name ?? r.title)}${r.serves ? ` <span class="muted small">${h(r.serves)}</span>` : ''}</a></li>`).join('')}</ul>`).join('')}
      </div>
    </section>`;
};

/* ---------- Recipe page ---------- */

const inline = (s) => h(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');

const BACK_LABEL = { today: 'Today', diet: 'Diet plan', cook: 'Cooking planner', shop: 'Groceries', move: 'Move', health: 'Health', settings: 'Settings' };

const ingHtml = (b) => `<div class="ing">${b.groups.map((g) => `
  ${g.label ? `<h4>${h(g.label)}</h4>` : ''}
  <ul>${g.items.map((t) => `<li>${inline(t)}</li>`).join('')}</ul>`).join('')}</div>`;

const stepsHtml = (b) => `<ol class="steps">${b.items.map((it) => `<li>${inline(it.text)}${it.sub?.length ? `<ul>${it.sub.map((t) => `<li>${inline(t)}</li>`).join('')}</ul>` : ''}</li>`).join('')}</ol>`;

export const renderRecipe = async (view, { plan, settings }, id, from = null) => {
  const recipes = await loadRecipes();
  const r = recipes.find((x) => x.id === id);
  // Back goes to the page you came from: the Diet plan, the Cooking planner, and so on.
  const back = from
    ? `<button type="button" class="back linklike" data-back="1">‹ Back to ${h(BACK_LABEL[from] ?? 'previous page')}</button>`
    : '<a href="#cook" class="back">‹ Cooking planner</a>';
  if (!r) {
    view.innerHTML = `${back}<p>Recipe not found.</p>`;
    return;
  }
  const uses = [];
  for (const [i, day] of DAY_KEYS.entries()) {
    for (const slot of plan.slots) {
      const text = mealFor(plan, day, slot.id, settings.diet);
      if (text && recipesFor(plan, text).includes(id)) uses.push(`${DAY_NAMES[i].slice(0, 3)} ${slot.name.toLowerCase()}`);
    }
  }
  const body = r.blocks.map((b) => {
    if (b.type === 'ing') return ingHtml(b);
    if (b.type === 'part') return `<h4 class="part">${h(b.text)}</h4>`;
    if (b.type === 'p') return `<p>${inline(b.text)}</p>`;
    if (b.type === 'ul') return `<ul>${b.items.map((t) => `<li>${inline(t)}</li>`).join('')}</ul>`;
    return stepsHtml(b);
  }).join('');

  view.innerHTML = `
    ${back}
    <p class="tag" style="margin:12px 0 0">${h(r.section)}</p>
    <h2 class="rtitle">${h(r.name ?? r.title)}</h2>
    ${r.serves ? `<p class="rserve">${h(r.serves)}</p>` : ''}
    ${uses.length ? `<p class="muted small">On your menu: ${h(uses.join(', '))}</p>` : ''}
    ${settings.people > 1 ? `<p class="small"><b>Cooking for ${h(settings.people)}:</b> multiply the amounts by ${h(settings.people)}.</p>` : ''}
    <article class="card recipe">${body}</article>`;
};

/* ---------- Groceries ---------- */

const trim = (n) => String(Math.round(n * 10) / 10);

export const fmtQty = (item, mult) => {
  if (item.qty == null) return '';
  if (item.scale === false) return `${item.qty} ${item.unit}`;
  let { unit } = item;
  let lo = item.qty * mult;
  let hi = item.max != null ? item.max * mult : null;
  if (unit === 'g' && lo >= 1000) { lo /= 1000; hi = hi && hi / 1000; unit = 'kg'; }
  if (unit === 'ml' && lo >= 1000) { lo /= 1000; hi = hi && hi / 1000; unit = 'L'; }
  const whole = !['g', 'kg', 'ml', 'L'].includes(unit);
  const f = (n) => (whole ? String(Math.ceil(n - 1e-9)) : trim(n));
  if (unit === 'bunches' && f(lo) === '1' && hi == null) unit = 'bunch';
  return hi != null ? `${f(lo)} to ${f(hi)} ${unit}` : `${f(lo)} ${unit}`;
};

const listItems = (plan, kind, diet) => {
  const g = plan.groceries;
  const pick = (arr) => arr.filter((i) => i.diet === 'all' || i.diet === diet)
    .map((i) => (diet === 'nonveg' && i.qtyNonveg != null ? { ...i, qty: i.qtyNonveg } : i));
  return kind === 'fresh' ? pick(g.fresh) : [...pick(g.dry), ...g.monthlyOnly];
};

export const shopState = { kind: 'fresh' };

export const shopKey = (kind, d = new Date()) => (kind === 'fresh' ? `fresh:${dateKey(weekSunday(d))}` : `dry:${monthKey(d)}`);

export const shopText = async (plan, settings, kind) => {
  const key = shopKey(kind);
  const list = await getList(key, { bought: {}, extras: [] });
  const mult = settings.people * (kind === 'dry' ? 4 : 1);
  const lines = listItems(plan, kind, settings.diet)
    .filter((i) => !list.bought[i.id])
    .map((i) => `- ${i.name}${i.qty != null ? `: ${fmtQty(i, i.scale === false ? 1 : mult)}` : ''}`);
  if (kind === 'dry') lines.push(...plan.groceries.spices.filter((s) => !list.bought[`sp:${s}`]).map((s) => `- ${s} (spice, if low)`));
  lines.push(...list.extras.filter((e) => !list.bought[e.id]).map((e) => `- ${e.name}`));
  return `${kind === 'fresh' ? 'Weekly fresh' : 'Monthly dry'} groceries\n${lines.join('\n')}`;
};

export const renderShop = async (view, { plan, settings }) => {
  const kind = shopState.kind;
  const now = new Date();
  const key = shopKey(kind, now);
  const list = await getList(key, { bought: {}, extras: [] });
  const mult = settings.people * (kind === 'dry' ? 4 : 1);
  const items = listItems(plan, kind, settings.diet);
  const spices = kind === 'dry' ? plan.groceries.spices : [];
  const total = items.length + spices.length + list.extras.length;
  const bought = Object.values(list.bought).filter(Boolean).length;
  const nextReset = kind === 'fresh'
    ? fmtDate(addDays(weekSunday(now), 7), { weekday: 'long', day: 'numeric', month: 'short' })
    : fmtDate(new Date(now.getFullYear(), now.getMonth() + 1, 1), { day: 'numeric', month: 'long' });

  const row = (id, name, qty, tip) => `
    <li><label>
      <input type="checkbox" data-buy="${h(id)}" ${list.bought[id] ? 'checked' : ''}>
      <span class="gname"><span>${h(name)}</span>${tip ? `<small>${h(tip)}</small>` : ''}</span>
      ${qty ? `<span class="qty">${h(qty)}</span>` : ''}
    </label></li>`;

  view.innerHTML = `
    <h2>Groceries</h2>
    <div class="seg" role="radiogroup" aria-label="Which list">
      <label><input type="radio" name="shopkind" value="fresh" ${kind === 'fresh' ? 'checked' : ''}><span>Weekly fresh</span></label>
      <label><input type="radio" name="shopkind" value="dry" ${kind === 'dry' ? 'checked' : ''}><span>Monthly dry</span></label>
    </div>
    <p class="muted small">${settings.diet === 'veg' ? 'Veg' : 'Non-veg'}, ${h(settings.people)} ${settings.people > 1 ? 'people' : 'person'}${kind === 'dry' ? ', 4 weeks of use' : ''}. Starts fresh on ${h(nextReset)}.</p>

    <section class="card">
      <div class="progress">
        <span class="small">Bought</span>
        <div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${bought}"><i style="width:${total ? (bought / total) * 100 : 0}%"></i></div>
        <b>${bought}/${total}</b>
      </div>
      <div class="row" style="margin-top:12px">
        <button type="button" class="ghost" id="shop-share">Share list</button>
        <button type="button" class="ghost" id="shop-reset">Untick all</button>
      </div>
    </section>

    <section class="card">
      <ul class="checks glist">
        ${items.map((i) => row(i.id, i.name, fmtQty(i, i.scale === false ? 1 : mult), i.tip)).join('')}
        ${list.extras.map((e) => `
          <li class="extra"><label>
            <input type="checkbox" data-buy="${h(e.id)}" ${list.bought[e.id] ? 'checked' : ''}>
            <span class="gname"><span>${h(e.name)}</span><small>Added by you</small></span>
            <button type="button" class="icon" data-extra-del="${h(e.id)}" aria-label="Remove ${h(e.name)}">✕</button>
          </label></li>`).join('')}
      </ul>
      <form class="row addrow" id="extra-form">
        <input type="text" name="name" placeholder="Add an item" maxlength="60" aria-label="Add an item" required>
        <button type="submit" class="primary">Add</button>
      </form>
    </section>

    ${spices.length ? `
    <section class="card">
      <h3>Spices, buy when low</h3>
      <ul class="checks glist">${spices.map((s) => row(`sp:${s}`, s, '', '')).join('')}</ul>
    </section>` : ''}

    <section class="card small">
      <h3>Label rules</h3>
      <ul class="rules">${plan.groceries.labelRules.map((r) => `<li>${h(r)}</li>`).join('')}</ul>
    </section>`;
};

/* ---------- event handlers (called from app.js) ---------- */

export const onChange = async (t, ctx) => {
  if (t.dataset.prepTonight) {
    const key = `${t.dataset.prepTonight}|prep`;
    if (t.checked) await db.put('items', key, { status: 'done', note: '', at: new Date().toISOString() });
    else await db.del('items', key);
    return true;
  }
  if (t.dataset.sprep) {
    const key = `sprep:${t.dataset.sprep}`;
    const cur = await getList(key, {});
    await putList(key, { ...cur, [t.dataset.i]: t.checked });
    return true;
  }
  if (t.dataset.buy) {
    const key = shopKey(shopState.kind);
    const cur = await getList(key, { bought: {}, extras: [] });
    await putList(key, { ...cur, bought: { ...cur.bought, [t.dataset.buy]: t.checked } });
    return true;
  }
  if (t.name === 'shopkind') {
    shopState.kind = t.value;
    return true;
  }
  return false;
};

export const onClick = async (t, ctx) => {
  if (t.dataset.fridgeAdd != null) {
    const q = ctx.plan.fridgeQuick[Number(t.dataset.fridgeAdd)];
    const fridge = await getList('fridge', []);
    const made = new Date();
    await putList('fridge', [...fridge, { name: q.name, where: q.where ?? 'fridge', made: dateKey(made), until: dateKey(addDays(made, q.days)) }]);
    ctx.toast(`${q.name} added, keeps ${q.days} day${q.days > 1 ? 's' : ''}`);
    return true;
  }
  if (t.dataset.fridgeDel != null) {
    const fridge = await getList('fridge', []);
    await putList('fridge', fridge.filter((_, i) => i !== Number(t.dataset.fridgeDel)));
    return true;
  }
  if (t.dataset.extraDel) {
    const key = shopKey(shopState.kind);
    const cur = await getList(key, { bought: {}, extras: [] });
    const { [t.dataset.extraDel]: _, ...bought } = cur.bought;
    await putList(key, { ...cur, bought, extras: cur.extras.filter((e) => e.id !== t.dataset.extraDel) });
    return true;
  }
  if (t.id === 'shop-reset') {
    const key = shopKey(shopState.kind);
    const cur = await getList(key, { bought: {}, extras: [] });
    await putList(key, { ...cur, bought: {} });
    ctx.toast('All items unticked');
    return true;
  }
  if (t.id === 'shop-share') {
    const text = await shopText(ctx.plan, ctx.settings, shopState.kind);
    try {
      if (navigator.share) await navigator.share({ title: 'Groceries', text });
      else {
        await navigator.clipboard.writeText(text);
        ctx.toast('List copied');
      }
    } catch (err) {
      if (err?.name !== 'AbortError') {
        try { await navigator.clipboard.writeText(text); ctx.toast('List copied'); } catch { ctx.toast('Could not share the list'); }
      }
    }
    return false;
  }
  return false;
};

export const onSubmit = async (form, ctx) => {
  if (!['fridge-form', 'extra-form'].includes(form.id)) return false;
  const name = form.elements.name.value.trim();
  if (!name) return false;
  if (form.id === 'fridge-form') {
    const days = Number(form.elements.days.value);
    const fridge = await getList('fridge', []);
    const made = new Date();
    await putList('fridge', [...fridge, { name, where: 'fridge', made: dateKey(made), until: dateKey(addDays(made, days)) }]);
    return true;
  }
  if (form.id === 'extra-form') {
    const key = shopKey(shopState.kind);
    const cur = await getList(key, { bought: {}, extras: [] });
    await putList(key, { ...cur, extras: [...cur.extras, { id: `x:${Date.now()}`, name }] });
    return true;
  }
  return false;
};

export const onInput = (t) => {
  if (t.id !== 'recipe-search') return;
  const q = t.value.trim().toLowerCase();
  for (const li of document.querySelectorAll('#recipe-list li')) li.hidden = q && !li.dataset.name.includes(q);
  for (const sec of document.querySelectorAll('#recipe-list .sec')) {
    const ul = sec.nextElementSibling;
    sec.hidden = ul.hidden = ![...ul.children].some((li) => !li.hidden);
  }
};
