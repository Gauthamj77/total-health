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

const NUM_G = String.raw`\d[\d,]*(?:\.\d+)?`;

// Reference range in the text after the value: "70 - 100", "< 150", "> 40", "Up to 41".
const parseRange = (tail) => {
  const range = new RegExp(String.raw`(${NUM_G})\s*(?:-|–|to)\s*(${NUM_G})`).exec(tail);
  const lt = new RegExp(String.raw`(?:<=?|≤|less than|below|upto|up to)\s*(${NUM_G})`, 'i').exec(tail);
  const gt = new RegExp(String.raw`(?:>=?|≥|more than|greater than|above)\s*(${NUM_G})`, 'i').exec(tail);
  // Several ranges on one line (desirable, borderline, high): the first one wins.
  const first = [range, lt, gt].filter(Boolean).toSorted((a, b) => a.index - b.index)[0];
  if (!first) return {};
  if (first === range) return { low: toNum(range[1]), high: toNum(range[2]) };
  if (first === lt) return { high: toNum(lt[1]) };
  return { low: toNum(gt[1]) };
};

const parseRest = (raw) => {
  // Drop labels in brackets, such as "(25-OH)" or "(HbA1c)", so their digits are not read as the value.
  const rest = raw.replace(/\([^)]*[A-Za-z][^)]*\)/g, ' ');
  const m = NUM.exec(rest);
  if (!m) return null;
  const value = toNum(m[1]);
  const after = rest.slice(m.index + m[0].length).replace(/^\s*(?:H|L|High|Low|\*)(?=\s|$)/i, '').trim();
  const unit = (UNIT_RE.exec(after) ?? [])[0] ?? '';
  return { value, unit, ...parseRange(after.slice(unit.length)) };
};

/* Any other test on the report: "Name  value  unit  range". */
const GENERIC_SKIP = /interpretation|note\s*:|calculated as|method\s*:|reference\s*(?:range|interval)\s*:|comments?\s*:/i;
const NAME_STOP = /^(?:patient|name|age|sex|gender|ref(?:erred)?\b|dr\.?\s|doctor|sample|collected|received|registered|reported|printed|date|time|page|barcode|lab\s*(?:no|id)|id\b|uhid|mobile|phone|address|specimen|test\s*name|investigation|parameter|results?\b|units?\b|bio|method|end of report|remarks?|signature|pin|report)/i;
const METHOD_WORDS = /\b(?:photometry|spectrophotometry|enzymatic|colou?rimetric|calculated|calc|derived|direct|clia|eclia|cmia|elisa|elfa|hplc|immunoturbidimetry|turbidimetry|immunoassay|ise|indirect|kinetic|uv|gpo[- ]?pap|chod[- ]?pod|hexokinase|god[- ]?pod|ifcc|jaffe|biuret|westergren|flow cytometry|impedance|automated|serum|plasma|whole blood|edta|fluoride)\b/gi;
const GEN_UNIT = /^(?:fl|pg|ratio|sec|secs|seconds|index|u|iu|g|mg|ng|cells)$/i;

const ACRONYMS = new Set(['HDL', 'LDL', 'VLDL', 'TSH', 'RBC', 'WBC', 'MCV', 'MCH', 'MCHC', 'RDW', 'ALT', 'AST', 'ALP', 'GGT', 'GGTP', 'ESR', 'CRP', 'HS', 'BUN', 'PCV', 'HCT', 'MPV', 'PDW', 'INR', 'PT', 'APTT', 'CK', 'LDH', 'PSA', 'IGE', 'TPO', 'SGPT', 'SGOT', 'APOB', 'HB', 'CV', 'SD', 'NRBC', 'TIBC', 'UIBC', 'EGFR', 'HOMA', 'IR', 'TG', 'DHEA', 'FSH', 'LH', 'PTH', 'ACR', 'HPF', 'II', 'III', 'A/G', 'B/C']);

const cleanName = (raw) => {
  // Columns arrive separated by wide gaps: the first column is the name. Bracketed labels stay with it.
  const cols = raw.split(/\s{2,}/);
  let first = cols[0];
  for (const c of cols.slice(1)) {
    if (/^\(/.test(c)) first += ` ${c}`;
    else break;
  }
  if ((first.match(/[A-Za-z]/g) ?? []).length >= 3) raw = first;
  const name = raw.replace(METHOD_WORDS, ' ').replace(/\(\s*\)/g, ' ').replace(/[\s:\-.,]+$/g, '').replace(/^[\s:\-.,]+/, '').replace(/\s{2,}/g, ' ').trim();
  // "TOTAL WBC COUNT" reads better as "Total WBC count"; known codes and words with digits stay as they are.
  const allCaps = !/[a-z]/.test(name);
  const words = name.split(' ').map((w) => {
    const bare = w.replace(/[^A-Za-z0-9/-]/g, '');
    if (!/[A-Z]/.test(w) || /\d/.test(w) || w.includes('-') || ACRONYMS.has(bare.toUpperCase()) || /^\(.*\)$/.test(w)) return w;
    if (allCaps || (w.length >= 5 && w === w.toUpperCase())) return w.toLowerCase();
    return w;
  });
  const out = words.join(' ');
  return out.charAt(0).toUpperCase() + out.slice(1);
};

const genericRow = (line) => {
  if (GENERIC_SKIP.test(line)) return null;
  const m = new RegExp(String.raw`^\s*(.*?[A-Za-z)%].*?)\s+[:\-]?\s*([<>]?\s*${NUM_G})(?![\w/])\s*(.*)$`).exec(line);
  if (!m) return null;
  const name = cleanName(m[1]);
  if (name.length < 3 || name.length > 60 || (name.match(/[A-Za-z]/g) ?? []).length < 3 || NAME_STOP.test(name)) return null;
  const value = toNum(m[2].replace(/[<>\s]/g, ''));
  if (!Number.isFinite(value)) return null;
  const after = m[3].replace(/^(?:H|L|High|Low|\*)(?=\s|$)/i, '').trim();
  const tok = after.split(/\s+/)[0] ?? '';
  const known = (UNIT_RE.exec(after) ?? [])[0];
  const unit = known ?? (tok && (/[/%]/.test(tok) || GEN_UNIT.test(tok)) && !/^\d/.test(tok) ? tok : '');
  const range = parseRange(after.slice(unit.length));
  // A test row has a unit or a reference range; anything else is probably not a result.
  if (!unit && range.low == null && range.high == null) return null;
  return { name, value, unit, ...range };
};

const slug = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);

// Matches a typed or read test name to one of the plan's known tests.
export const matchParam = (name, params) => {
  const n = name.trim().toLowerCase();
  if (!n) return null;
  return params.find((p) => p.name.toLowerCase() === n)
    ?? params.find((p) => new RegExp(p.re, 'i').test(name) && !NOT[p.id]?.test(name))
    ?? null;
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
  const rows = [];
  const names = new Set();
  lines.forEach((line, i) => {
    // The plan's own tests first, so they keep their ids for trends and targets.
    if (!SKIP_LINE.test(line)) {
      for (const p of order) {
        if (found.has(p.id)) continue;
        if (NOT[p.id]?.test(line)) continue;
        const m = p.rx.exec(line);
        if (!m) continue;
        let r = parseRest(line.slice(m.index + m[0].length));
        if (!r && lines[i + 1] && !order.some((q) => q.rx.test(lines[i + 1]))) r = parseRest(lines[i + 1]);
        if (r) {
          const row = { param: p.id, name: p.name, value: r.value, unit: r.unit || p.unit, low: r.low, high: r.high, at: i };
          found.set(p.id, row);
          rows.push(row);
          names.add(p.name.toLowerCase());
          return;
        }
        break;
      }
    }
    // Then every other test on the report.
    const g = genericRow(line);
    if (!g) return;
    const key = g.name.toLowerCase();
    if (names.has(key)) return;
    const known = matchParam(g.name, params);
    if (known && found.has(known.id)) return;
    names.add(key);
    rows.push({ param: known && !found.has(known.id) ? known.id : `x:${slug(g.name)}`, ...g, name: known ? known.name : g.name, at: i });
    if (known) found.set(known.id, rows.at(-1));
  });
  const lab = lines.find((l) => /lab|diagnostic|patholog|health|clinic|hospital/i.test(l) && l.length < 60) ?? '';
  return { date: findDate(lines), lab: lab.trim(), results: rows.toSorted((a, b) => a.at - b.at).map(({ at, ...r }) => r) };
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

const flagLabel = { high: 'High', low: 'Low', ok: 'Normal' };
const flagHtml = (r) => {
  const f = flagFor(r);
  return `<span class="flag ${f}">${f ? flagLabel[f] : ''}</span>`;
};
const outOfRange = (r) => ['high', 'low'].includes(flagFor(r));

const reviewHtml = (params) => {
  const n = draft.results.length;
  const off = draft.results.filter((r) => r.value !== '' && outOfRange(r)).length;
  const intro = draft.manual
    ? 'Type each test as it appears on your report. Known tests are suggested as you type.'
    : n ? `Found ${n} tests${draft.file ? ` in ${h(draft.file)}` : ''}${off ? `, ${off} outside the range` : ''}. Compare with your report, fix anything wrong, then save.`
      : 'No values were read automatically. Add them below.';
  return `
    <section class="card">
      <h3>${draft.manual ? 'Enter a report' : 'Check the values'}</h3>
      <p class="muted small" style="margin-top:0">${intro}</p>
      <form id="review-form" autocomplete="off">
        <div class="grid2">
          <label class="field"><span>Report date</span><input type="date" name="date" value="${h(draft.date)}" required></label>
          <label class="field"><span>Lab</span><input type="text" name="lab" value="${h(draft.lab)}" maxlength="60"></label>
        </div>
        <div class="review">
          ${draft.results.map((r, i) => `
            <div class="rv" data-row="${i}">
              <input type="text" class="rn" name="n${i}" value="${h(r.name)}" list="lab-names" aria-label="Test name" placeholder="Test name" maxlength="60">
              <button type="button" class="icon" data-rv-del="${i}" aria-label="Remove ${h(r.name || 'this test')}">✕</button>
              <label class="rf"><span>Value</span><input type="number" step="any" inputmode="decimal" name="v${i}" value="${h(r.value)}"></label>
              <label class="rf"><span>Unit</span><input type="text" name="u${i}" value="${h(r.unit)}" maxlength="15"></label>
              <label class="rf"><span>Range low</span><input type="number" step="any" inputmode="decimal" name="lo${i}" value="${h(r.low ?? '')}"></label>
              <label class="rf"><span>Range high</span><input type="number" step="any" inputmode="decimal" name="hi${i}" value="${h(r.high ?? '')}"></label>
              <span class="rflag" data-flag="${i}">${r.value === '' ? '' : flagHtml(r)}</span>
            </div>`).join('')}
        </div>
        <button type="button" class="ghost addtest" data-rv-add="1">+ Add another test</button>
        ${draft.blob ? `<label class="toggle"><span>Keep the original PDF in the app</span><input type="checkbox" name="keep" ${draft.keep ? 'checked' : ''}></label>` : ''}
        <div class="row end">
          <button type="button" class="ghost" data-rv-cancel="1">Cancel</button>
          <button type="submit" class="primary">Save report</button>
        </div>
      </form>
      <datalist id="lab-names">${params.map((p) => `<option value="${h(p.name)}"></option>`).join('')}</datalist>
    </section>`;
};

// One report: every test, out-of-range ones first.
const reportPage = (r) => {
  const off = r.results.filter(outOfRange);
  const okRows = r.results.filter((x) => !outOfRange(x));
  const row = (x) => `<tr class="${outOfRange(x) ? 'off' : ''}">
    <td>${h(x.name)}</td>
    <td class="num"><b>${h(x.value)}</b> <span class="muted small">${h(x.unit)}</span></td>
    <td class="small">${h(rangeText(x))}</td>
    <td>${flagHtml(x)}</td></tr>`;
  return `
    <button type="button" class="back linklike" data-rep-close="1">‹ All reports</button>
    <section class="card">
      <h3>${h(fmtDate(parseKey(r.date), { day: 'numeric', month: 'long', year: 'numeric' }))}${r.lab ? `, ${h(r.lab)}` : ''}</h3>
      <p class="small" style="margin-top:0">${r.results.length} tests. ${off.length ? `<b class="warn-text">${off.length} outside the reference range.</b>` : 'All within the reference range or no range given.'}</p>
      <table class="hist rep"><thead><tr><th>Test</th><th class="num">Value</th><th>Range</th><th></th></tr></thead><tbody>
        ${off.length ? `<tr class="grp"><th colspan="4">Outside the range</th></tr>${off.map(row).join('')}` : ''}
        ${okRows.length ? `<tr class="grp"><th colspan="4">${off.length ? 'Everything else' : 'Results'}</th></tr>${okRows.map(row).join('')}` : ''}
      </tbody></table>
      <p class="muted small">Ranges come from your report. Your doctor interprets the results.</p>
      <div class="row">
        ${r.pdf ? `<button type="button" class="ghost" data-rep-pdf="${h(r.id)}">Open original PDF</button>` : ''}
        <button type="button" class="ghost" data-rep-edit="${h(r.id)}">Edit values</button>
        <button type="button" class="danger" data-rep-del="${h(r.id)}">Delete report</button>
      </div>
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
    if (r) return reportPage(r);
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
      <p class="muted small" style="margin-top:0">Pick the PDF your lab sent. Every test on it is read on this phone only, and you check the values before they are saved. Or type them in by hand.</p>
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
      ${(() => {
        // Tests the plan does not track by name: latest report only.
        const other = (latest?.results ?? []).filter((x) => !pById.has(x.param));
        if (!other.length) return '';
        return `<h4 class="sec">Other tests, ${h(fmtDate(parseKey(latest.date), { day: 'numeric', month: 'short', year: 'numeric' }))}</h4>
          <ul class="results">${other.toSorted((a, b) => outOfRange(b) - outOfRange(a)).map((x) => `<li>
            <span class="rname">${h(x.name)}${rangeText(x) ? `<small>Range ${h(rangeText(x))}</small>` : ''}</span>
            <span></span>
            <span class="rval"><b>${h(x.value)}</b> <small>${h(x.unit)}</small></span>
            ${flagHtml(x)}
          </li>`).join('')}</ul>`;
      })()}
      ${homa != null ? `<p class="small"><b>HOMA-IR</b> from the latest glucose and insulin: ${h(homa)}. Ask your doctor what this means for you.</p>` : ''}
      <p class="muted small">The app shows ranges and plan targets only. Your doctor interprets the results.</p>
    </section>` : ''}

    ${reps.length ? `
    <section class="card">
      <h3>Reports</h3>
      <ul class="rlist">${reps.toReversed().map((r) => {
        const off = r.results.filter(outOfRange).length;
        return `<li><button type="button" class="rowlink" data-rep-open="${h(r.id)}"><span>${h(fmtDate(parseKey(r.date), { day: 'numeric', month: 'short', year: 'numeric' }))}${r.lab ? `, ${h(r.lab)}` : ''}<small class="muted">${r.results.length} tests${off ? `, <b class="warn-text">${off} outside the range</b>` : ''}</small></span></button></li>`;
      }).join('')}</ul>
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
  draft.results = draft.results.map((r, i) => ({
    ...r,
    name: f[`n${i}`]?.value.trim() ?? r.name,
    value: f[`v${i}`]?.value === '' ? '' : num(f[`v${i}`]) ?? r.value,
    unit: f[`u${i}`]?.value.trim() ?? r.unit,
    low: num(f[`lo${i}`]),
    high: num(f[`hi${i}`])
  }));
};

const blankRow = () => ({ param: null, name: '', value: '', unit: '' });

// Live flag and unit hints while the review form is edited.
export const onInput = (t, ctx) => {
  const row = t.closest?.('#review-form .rv');
  if (!row) return;
  const i = row.dataset.row;
  const f = row.closest('form').elements;
  const get = (k) => (f[`${k}${i}`]?.value === '' ? undefined : Number(f[`${k}${i}`]?.value));
  if (t.name === `n${i}` && ctx) {
    const p = ctx.plan.labParams.find((x) => x.name.toLowerCase() === t.value.trim().toLowerCase());
    if (p && !f[`u${i}`].value) f[`u${i}`].value = p.unit;
  }
  const value = get('v');
  const cell = row.querySelector(`[data-flag="${i}"]`);
  cell.innerHTML = value == null ? '' : flagHtml({ value, low: get('lo'), high: get('hi') });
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
  if (t.dataset.rvManual) {
    toTop = true;
    draft = { date: dateKey(new Date()), lab: '', results: [blankRow(), blankRow(), blankRow()], blob: null, keep: false, manual: true };
    return true;
  }
  if (t.dataset.rvCancel) { draft = null; return true; }
  if (t.dataset.rvDel != null) { syncDraftFromForm(); draft.results.splice(Number(t.dataset.rvDel), 1); return true; }
  if (t.dataset.rvAdd) {
    syncDraftFromForm();
    draft.results.push(blankRow());
    draft.focusLast = true;
    return true;
  }
  if (t.dataset.repOpen) { openReport = t.dataset.repOpen; toTop = true; return true; }
  if (t.dataset.repClose) { openReport = null; return true; }
  if (t.dataset.repEdit) {
    const r = await getList(`rep:${t.dataset.repEdit}`, null);
    if (r) draft = { date: r.date, lab: r.lab ?? '', results: r.results.map((x) => ({ ...x })), blob: r.pdf ?? null, keep: Boolean(r.pdf), editId: t.dataset.repEdit, manual: false };
    return true;
  }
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
  const params = ctx.plan.labParams;
  const used = new Set();
  const results = draft.results
    .filter((r) => r.name && r.value !== '' && r.value != null && !Number.isNaN(Number(r.value)))
    .map((r) => {
      // Known tests keep the plan's id (for trends and targets); any other test gets its own.
      const known = r.param && !r.param.startsWith('x:') && params.find((p) => p.id === r.param && p.name === r.name)
        ? params.find((p) => p.id === r.param)
        : matchParam(r.name, params);
      let param = known ? known.id : `x:${slug(r.name)}`;
      if (used.has(param)) param = `x:${slug(r.name)}`;
      used.add(param);
      return { param, name: known ? known.name : r.name, value: Number(r.value), unit: r.unit || known?.unit || '', low: r.low, high: r.high };
    });
  if (!results.length) { ctx.toast('Add at least one test with a name and a value'); return false; }
  const now = new Date();
  const id = draft.editId ?? `${draft.date}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const prev = draft.editId ? await getList(`rep:${id}`, {}) : {};
  await putList(`rep:${id}`, { ...prev, date: draft.date, lab: draft.lab.trim(), results, pdf: draft.keep ? draft.blob : null, savedAt: now.toISOString() });
  draft = null;
  openReport = id; // show the saved report straight away
  toTop = true;
  ctx.toast(`Saved ${results.length} tests`);
  return true;
};

let toTop = false;
export const afterRender = () => {
  if (toTop) { toTop = false; scrollTo(0, 0); }
  if (!draft?.focusLast) return;
  draft.focusLast = false;
  const inputs = document.querySelectorAll('#review-form input.rn');
  inputs[inputs.length - 1]?.focus();
};

// Used by the Today link: opens Reports directly.
export const resetView = () => { draft = null; openReport = null; };
