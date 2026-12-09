// Lab reports: read a PDF on the phone, review the values, keep them with trends.
import * as db from './db.js';
import { dateKey, parseKey, addDays, fmtDate, pad } from './plan.js';
import { h } from './ui.js';

const getList = async (key, fallback) => (await db.get('lists', key)) ?? fallback;
const putList = (key, value) => db.put('lists', key, value);

// Review state lives in memory until saved.
let draft = null;
let openReport = null;

/* ---------- PDF text extraction (on device, with pdf.js) ---------- */

let pdfjs;
const loadPdfjs = async () => {
  if (!pdfjs) {
    pdfjs = await import('../vendor/pdfjs/pdf.min.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
  }
  return pdfjs;
};

// Returns the PDF's text as lines, rebuilt from positioned text items.
export const pdfLines = async (data) => {
  const lib = await loadPdfjs();
  const task = lib.getDocument({ data, isEvalSupported: false });
  const doc = await task.promise;
  const lines = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const { items } = await page.getTextContent();
    const rows = [];
    for (const it of items) {
      const str = it.str?.trim();
      if (!str) continue;
      const [x, y] = [it.transform[4], it.transform[5]];
      let row = rows.find((r) => Math.abs(r.y - y) < 3);
      if (!row) { row = { y, parts: [] }; rows.push(row); }
      row.parts.push({ x, str });
    }
    rows.sort((a, b) => b.y - a.y);
    for (const r of rows) lines.push(r.parts.sort((a, b) => a.x - b.x).map((q) => q.str).join('  '));
  }
  await task.destroy();
  return lines;
};

/* ---------- parsing ---------- */

const NUM = /(?<![\w.])(\d{1,3}(?:,\d{2,3})+|\d+(?:\.\d+)?)(?![\w.]*\d)/;
const toNum = (s) => Number(String(s).replaceAll(',', ''));
const SKIP_LINE = /ratio|homa|method|calculated as|reference|interpretation|note:/i;
const NOT = {
  hb: /corpuscular|\bMCHC?\b|a1c|glycat|glycos/i,
  lymph: /absolute|\babs\b/i,
  alb: /ratio/i,
  glob: /ratio/i,
  insulin: /resistance/i,
  hdl: /non[- ]?hdl/i,
  tc: /hdl|ldl/i
};
// More specific parameters are tried first so each line goes to the best match.
const PRIORITY = ['nonhdl', 'vldl', 'ldl', 'hdl', 'tc', 'tg', 'apob', 'lpa', 'hba1c', 'fbs', 'insulin', 'tsh', 'ft4', 'tpo', 'hb', 'wbc', 'lymph', 'plt', 'esr', 'tp', 'alb', 'glob', 'alt', 'ast', 'creat', 'ua', 'vitd', 'b12'];

const UNIT_RE = /^(mg\/dl|g\/dl|g\/l|mmol\/l|nmol\/l|mg\/l|%|µiu\/ml|uiu\/ml|miu\/l|μiu\/ml|iu\/ml|ng\/dl|ng\/ml|pg\/ml|pmol\/l|u\/l|iu\/l|mm\/hr|mm\/1st hr|cells\/cumm|\/cumm|\/µl|\/ul|10\^3\/µl|lakhs\/cumm|thou\/mm3|x10\^3\/ul)/i;

const parseRest = (raw) => {
  // Drop labels in brackets, such as "(25-OH)" or "(HbA1c)", so their digits are not read as the value.
  const rest = raw.replace(/\([^)]*[A-Za-z][^)]*\)/g, ' ');
  const m = NUM.exec(rest);
  if (!m) return null;
  const value = toNum(m[1]);
  const after = rest.slice(m.index + m[0].length).trim();
  const unit = (UNIT_RE.exec(after) ?? [])[0] ?? '';
  const tail = after.slice(unit.length);
  let low; let high;
  const range = /(\d+(?:\.\d+)?)\s*(?:-|–|to)\s*(\d+(?:\.\d+)?)/.exec(tail);
  if (range) { low = Number(range[1]); high = Number(range[2]); }
  else {
    const lt = /(?:<|less than|upto|up to)\s*=?\s*(\d+(?:\.\d+)?)/i.exec(tail);
    const gt = /(?:>|more than|greater than)\s*=?\s*(\d+(?:\.\d+)?)/i.exec(tail);
    if (lt) high = Number(lt[1]);
    if (gt) low = Number(gt[1]);
  }
  return { value, unit, low, high };
};

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const findDate = (lines) => {
  const pick = (s) => {
    let m = /(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/.exec(s);
    if (m) {
      const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
      const d = new Date(y, Number(m[2]) - 1, Number(m[1]));
      if (!Number.isNaN(d.getTime()) && Number(m[2]) <= 12) return dateKey(d);
    }
    m = /(\d{1,2})[\s-]*([A-Za-z]{3})[a-z]*[\s,-]*(\d{4})/.exec(s);
    if (m && MONTHS.includes(m[2].toLowerCase())) return dateKey(new Date(Number(m[3]), MONTHS.indexOf(m[2].toLowerCase()), Number(m[1])));
    m = /(\d{4})-(\d{2})-(\d{2})/.exec(s);
    if (m) return `${m[1]}-${m[2]}-${m[3]}`;
    return null;
  };
  const preferred = lines.filter((l) => /collect|sample|report(ed)?\s*(on|date)|registered|received/i.test(l));
  for (const l of [...preferred, ...lines]) {
    const d = pick(l);
    if (d) return d;
  }
  return dateKey(new Date());
};

export const parseReport = (lines, params) => {
  const byId = new Map(params.map((p) => [p.id, { ...p, rx: new RegExp(p.re, 'i') }]));
  const order = PRIORITY.filter((id) => byId.has(id)).map((id) => byId.get(id));
  const found = new Map();
  lines.forEach((line, i) => {
    if (SKIP_LINE.test(line)) return;
    for (const p of order) {
      if (found.has(p.id)) continue;
      if (NOT[p.id]?.test(line)) continue;
      const m = p.rx.exec(line);
      if (!m) continue;
      let r = parseRest(line.slice(m.index + m[0].length));
      if (!r && lines[i + 1] && !order.some((q) => q.rx.test(lines[i + 1]))) r = parseRest(lines[i + 1]);
      if (r) found.set(p.id, { param: p.id, name: p.name, value: r.value, unit: r.unit || p.unit, low: r.low, high: r.high });
      break;
    }
  });
  const lab = lines.find((l) => /lab|diagnostic|patholog|health|clinic|hospital/i.test(l) && l.length < 60) ?? '';
  return { date: findDate(lines), lab: lab.trim(), results: PRIORITY.filter((id) => found.has(id)).map((id) => found.get(id)) };
};

/* ---------- flags and targets ---------- */

const flagFor = (r) => {
  if (r.high != null && r.value > r.high) return 'high';
  if (r.low != null && r.value < r.low) return 'low';
  if (r.high != null || r.low != null) return 'ok';
  return '';
};

const targetText = (t) => (t ? (t.lt != null ? `under ${t.lt}` : `above ${t.gt}`) : '');
const meetsTarget = (t, v) => (t ? (t.lt != null ? v < t.lt : v > t.gt) : null);

const rangeText = (r) => (r.low != null && r.high != null ? `${r.low} to ${r.high}` : r.high != null ? `under ${r.high}` : r.low != null ? `above ${r.low}` : '');

const spark = (pts) => {
  if (pts.length < 2) return '';
  const W = 80; const H = 24;
  const vals = pts.map((p) => p.value);
  const min = Math.min(...vals); const max = Math.max(...vals);
  const x = (i) => 2 + (i / (pts.length - 1)) * (W - 4);
  const y = (v) => 2 + (1 - (v - min) / Math.max(1e-9, max - min)) * (H - 4);
  return `<svg viewBox="0 0 ${W} ${H}" class="spark" aria-hidden="true"><polyline points="${pts.map((p, i) => `${x(i)},${y(p.value)}`).join(' ')}"/><circle cx="${x(pts.length - 1)}" cy="${y(vals.at(-1))}" r="2.5"/></svg>`;
};

/* ---------- views ---------- */

const allReports = async () => (await db.entriesWithPrefix('lists', 'rep:'))
  .map(([k, v]) => ({ id: k.slice(4), ...v }))
  .toSorted((a, b) => a.date.localeCompare(b.date));

const reviewHtml = (params) => {
  const opts = params.map((p) => `<option value="${p.id}">${h(p.name)}</option>`).join('');
  return `
    <section class="card">
      <h3>Check the values</h3>
      <p class="muted small" style="margin-top:0">${draft.results.length ? `Found ${draft.results.length} values${draft.file ? ` in ${h(draft.file)}` : ''}. Compare with your report, fix anything wrong, then save.` : 'No values were read automatically. Add them below.'}</p>
      <form id="review-form">
        <div class="grid2">
          <label class="field"><span>Report date</span><input type="date" name="date" value="${h(draft.date)}" required></label>
          <label class="field"><span>Lab</span><input type="text" name="lab" value="${h(draft.lab)}" maxlength="60"></label>
        </div>
        <div class="review">
          <div class="rv head"><span>Test</span><span>Value</span><span>Unit</span><span>Range</span><span></span></div>
          ${draft.results.map((r, i) => `
            <div class="rv">
              <span class="rn">${h(r.name)}</span>
              <input type="number" step="any" inputmode="decimal" name="v${i}" value="${h(r.value)}" aria-label="${h(r.name)} value" required>
              <input type="text" name="u${i}" value="${h(r.unit)}" aria-label="${h(r.name)} unit" maxlength="15">
              <span class="rr"><input type="number" step="any" name="lo${i}" value="${h(r.low ?? '')}" aria-label="${h(r.name)} range low" placeholder="low"><input type="number" step="any" name="hi${i}" value="${h(r.high ?? '')}" aria-label="${h(r.name)} range high" placeholder="high"></span>
              <button type="button" class="icon" data-rv-del="${i}" aria-label="Remove ${h(r.name)}">✕</button>
            </div>`).join('')}
        </div>
        <div class="row addrow">
          <select id="rv-add" aria-label="Add a test">${opts}</select>
          <button type="button" class="ghost" data-rv-add="1">Add value</button>
        </div>
        ${draft.blob ? `<label class="toggle"><span>Keep the original PDF in the app</span><input type="checkbox" name="keep" ${draft.keep ? 'checked' : ''}></label>` : ''}
        <div class="row end">
          <button type="button" class="ghost" data-rv-cancel="1">Cancel</button>
          <button type="submit" class="primary">Save report</button>
        </div>
      </form>
    </section>`;
};

const testsDue = (plan, settings, reps) => {
  const start = parseKey(settings.planStart ?? dateKey(new Date()));
  const latest = reps.at(-1);
  return `
    <section class="card">
      <h3>Tests due</h3>
      <p class="muted small" style="margin-top:0">Plan started ${h(fmtDate(start, { day: 'numeric', month: 'short', year: 'numeric' }))} (change in Settings).</p>
      <ul class="plain due">
        ${plan.tests.map((t) => {
          const from = addDays(start, t.weeks * 7);
          const to = addDays(from, t.weeks === 0 ? 21 : 14);
          const doneAfter = latest && parseKey(latest.date) >= from;
          return `<li class="${doneAfter ? 'done' : ''}"><b>${h(t.test)}</b>
            <span class="muted small">${t.weeks === 0 ? `By ${h(fmtDate(to, { day: 'numeric', month: 'short' }))}` : `${h(fmtDate(from, { day: 'numeric', month: 'short' }))} to ${h(fmtDate(to, { day: 'numeric', month: 'short' }))}`}. ${h(t.why)}</span></li>`;
        }).join('')}
      </ul>
      <details><summary class="small">Before the retest</summary><ul class="rules small">${plan.retestPrep.map((x) => `<li>${h(x)}</li>`).join('')}</ul></details>
    </section>`;
};

export const renderReports = async ({ plan, settings }) => {
  const params = plan.labParams;
  if (draft) return reviewHtml(params);
  const reps = await allReports();
  const pById = new Map(params.map((p) => [p.id, p]));

  if (openReport) {
    const r = reps.find((x) => x.id === openReport);
    if (r) {
      return `
        <button type="button" class="back linklike" data-rep-close="1">‹ All reports</button>
        <section class="card">
          <h3>${h(fmtDate(parseKey(r.date), { day: 'numeric', month: 'long', year: 'numeric' }))}${r.lab ? `, ${h(r.lab)}` : ''}</h3>
          <table class="hist"><thead><tr><th>Test</th><th class="num">Value</th><th>Range</th><th></th></tr></thead><tbody>
            ${r.results.map((x) => `<tr><td>${h(x.name)}</td><td class="num"><b>${h(x.value)}</b> <span class="muted small">${h(x.unit)}</span></td><td class="small">${h(rangeText(x))}</td><td><span class="flag ${flagFor(x)}">${h(flagFor(x))}</span></td></tr>`).join('')}
          </tbody></table>
          <div class="row" style="margin-top:12px">
            ${r.pdf ? `<button type="button" class="ghost" data-rep-pdf="${h(r.id)}">Open original PDF</button>` : ''}
            <button type="button" class="danger" data-rep-del="${h(r.id)}">Delete report</button>
          </div>
        </section>`;
    }
    openReport = null;
  }

  // Latest value per parameter, with its history for the sparkline.
  const series = new Map();
  for (const r of reps) for (const x of r.results) {
    if (!series.has(x.param)) series.set(x.param, []);
    series.get(x.param).push({ ...x, date: r.date });
  }
  const groups = [...new Set(params.map((p) => p.group))];
  const latest = reps.at(-1);
  const homa = (() => {
    if (!latest) return null;
    const g = latest.results.find((x) => x.param === 'fbs');
    const ins = latest.results.find((x) => x.param === 'insulin');
    return g && ins && /mg/i.test(g.unit) ? Math.round(((g.value * ins.value) / 405) * 10) / 10 : null;
  })();

  return `
    <section class="card">
      <h3>Add a lab report</h3>
      <p class="muted small" style="margin-top:0">Pick the PDF your lab sent. It is read on this phone only. You check the values before they are saved.</p>
      <div class="row">
        <label class="button primary filebtn">Choose PDF<input type="file" id="pdf-input" accept="application/pdf,.pdf" hidden></label>
        <button type="button" class="ghost" data-rv-manual="1">Enter by hand</button>
      </div>
    </section>

    ${series.size ? `
    <section class="card">
      <h3>Latest results</h3>
      ${groups.map((g) => {
        const rows = params.filter((p) => p.group === g && series.has(p.id));
        if (!rows.length) return '';
        return `<h4 class="sec">${h(g)}</h4><ul class="results">${rows.map((p) => {
          const s = series.get(p.id);
          const x = s.at(-1);
          const prev = s.at(-2);
          const tgt = meetsTarget(p.target, x.value);
          return `<li>
            <span class="rname">${h(p.name)}<small>${h(fmtDate(parseKey(x.date), { day: 'numeric', month: 'short', year: 'numeric' }))}${prev ? `, was ${h(prev.value)}` : ''}</small></span>
            ${spark(s)}
            <span class="rval"><b>${h(x.value)}</b> <small>${h(x.unit)}</small>
              <small>${p.target ? `Target ${h(targetText(p.target))} ${tgt ? '✓' : ''}` : rangeText(x) ? `Range ${h(rangeText(x))}` : ''}</small></span>
            <span class="flag ${p.target ? (tgt ? 'ok' : 'high') : flagFor(x)}">${p.target ? (tgt ? 'on target' : 'off target') : h(flagFor(x))}</span>
          </li>`;
        }).join('')}</ul>`;
      }).join('')}
      ${homa != null ? `<p class="small"><b>HOMA-IR</b> from the latest glucose and insulin: ${h(homa)}. Ask your doctor what this means for you.</p>` : ''}
      <p class="muted small">The app shows ranges and plan targets only. Your doctor interprets the results.</p>
    </section>` : ''}

    ${reps.length ? `
    <section class="card">
      <h3>Reports</h3>
      <ul class="rlist">${reps.toReversed().map((r) => `<li><button type="button" class="rowlink" data-rep-open="${h(r.id)}">${h(fmtDate(parseKey(r.date), { day: 'numeric', month: 'short', year: 'numeric' }))}${r.lab ? `, ${h(r.lab)}` : ''} <span class="muted small">&nbsp;${r.results.length} values</span></button></li>`).join('')}</ul>
    </section>` : ''}

    ${testsDue(plan, settings, reps)}`;
};

/* ---------- events ---------- */

const syncDraftFromForm = () => {
  const form = document.querySelector('#review-form');
  if (!form || !draft) return;
  const f = form.elements;
  const num = (el) => (el && el.value !== '' ? Number(el.value) : undefined);
  draft.date = f.date.value || draft.date;
  draft.lab = f.lab.value;
  draft.keep = f.keep ? f.keep.checked : draft.keep;
  draft.results = draft.results.map((r, i) => ({ ...r, value: num(f[`v${i}`]) ?? r.value, unit: f[`u${i}`]?.value ?? r.unit, low: num(f[`lo${i}`]), high: num(f[`hi${i}`]) }));
};

export const onChange = async (t, ctx) => {
  if (t.id === 'pdf-input' && t.files?.[0]) {
    const file = t.files[0];
    ctx.toast('Reading the PDF…');
    try {
      const buf = new Uint8Array(await file.arrayBuffer());
      const lines = await pdfLines(buf.slice());
      const parsed = parseReport(lines, ctx.plan.labParams);
      if (!lines.length) ctx.toast('This PDF has no text (it may be a scan). Enter the values by hand.');
      draft = { ...parsed, file: file.name, blob: new Blob([buf], { type: 'application/pdf' }), keep: false };
    } catch (err) {
      console.error(err);
      ctx.toast('Could not read this PDF. Enter the values by hand.');
      draft = { date: dateKey(new Date()), lab: '', results: [], file: file.name, blob: null, keep: false };
    }
    return true;
  }
  return false;
};

export const onClick = async (t, ctx) => {
  if (t.dataset.rvManual) { draft = { date: dateKey(new Date()), lab: '', results: [], blob: null, keep: false }; return true; }
  if (t.dataset.rvCancel) { draft = null; return true; }
  if (t.dataset.rvDel != null) { syncDraftFromForm(); draft.results.splice(Number(t.dataset.rvDel), 1); return true; }
  if (t.dataset.rvAdd) {
    syncDraftFromForm();
    const id = document.querySelector('#rv-add').value;
    const p = ctx.plan.labParams.find((x) => x.id === id);
    const existing = draft.results.findIndex((r) => r.param === id);
    if (existing < 0) draft.results.push({ param: p.id, name: p.name, value: '', unit: p.unit });
    return true;
  }
  if (t.dataset.repOpen) { openReport = t.dataset.repOpen; return true; }
  if (t.dataset.repClose) { openReport = null; return true; }
  if (t.dataset.repPdf) {
    const r = await getList(`rep:${t.dataset.repPdf}`, null);
    if (r?.pdf) {
      const url = URL.createObjectURL(r.pdf);
      window.open(url, '_blank', 'noopener');
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    }
    return false;
  }
  if (t.dataset.repDel) {
    if (await ctx.confirm('Delete this report?', 'Its values are removed from your results and trends. This cannot be undone.', 'Delete')) {
      await db.del('lists', `rep:${t.dataset.repDel}`);
      openReport = null;
      return true;
    }
    return false;
  }
  return false;
};

export const onSubmit = async (form, ctx) => {
  if (form.id !== 'review-form') return false;
  syncDraftFromForm();
  const results = draft.results.filter((r) => r.value !== '' && r.value != null && !Number.isNaN(Number(r.value)))
    .map((r) => ({ ...r, value: Number(r.value) }));
  if (!results.length) { ctx.toast('Add at least one value'); return false; }
  const now = new Date();
  const id = `${draft.date}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  await putList(`rep:${id}`, { date: draft.date, lab: draft.lab.trim(), results, pdf: draft.keep ? draft.blob : null, savedAt: now.toISOString() });
  draft = null;
  ctx.toast(`Saved ${results.length} values`);
  return true;
};

// Used by the Today link: opens Reports directly.
export const resetView = () => { draft = null; openReport = null; };
