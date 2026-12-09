// Export each section as CSV, or everything as one JSON backup that can be restored.
import * as db from './db.js';
import { dateKey } from './plan.js';

const csvCell = (v) => {
  if (v == null) return '';
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
};
const toCsv = (header, rows) => `﻿${[header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`;

const prefixed = async (store, prefix) => db.entriesWithPrefix(store, prefix);

const inRange = (key, from, to) => (!from || key >= from) && (!to || key <= to);

// Each section: label and a builder returning { header, rows } for a date range.
export const SECTIONS = {
  meals: {
    label: 'Meals and timeline',
    build: async (plan, from, to) => {
      const rows = (await prefixed('items', ''))
        .map(([k, v]) => [...k.split('|'), v])
        .filter(([d]) => inRange(d, from, to))
        .map(([d, slot, v]) => [d, plan.slots.find((s) => s.id === slot)?.name ?? slot, v.status, v.note ?? '', v.at ?? '']);
      return { header: ['date', 'item', 'status', 'note', 'marked_at'], rows };
    }
  },
  days: {
    label: 'Office days and daily rules',
    build: async (plan, from, to) => {
      const rows = (await prefixed('days', '')).filter(([d]) => inRange(d, from, to))
        .map(([d, v]) => [d, v.office ? 'yes' : 'no', ...plan.rules.map((r) => (v.rules?.[r.id] ? 1 : 0))]);
      return { header: ['date', 'office_day', ...plan.rules.map((r) => r.id)], rows };
    }
  },
  badminton: {
    label: 'Badminton',
    build: async (plan, from, to) => {
      const b = plan.badminton;
      const rows = (await prefixed('lists', 'bad:')).map(([k, v]) => [k.slice(4), v]).filter(([d]) => inRange(d, from, to))
        .map(([d, v]) => [d, v.played ? 'yes' : 'no', v.minutes ?? '', v.feel ?? '',
          b.pre.filter((_, i) => v.pre?.[i]).length, b.post.filter((_, i) => v.post?.[i]).length, v.pain ?? '']);
      return { header: ['date', 'played', 'minutes', 'feel_1_to_5', `warmup_steps_of_${b.pre.length}`, `cooldown_steps_of_${b.post.length}`, 'pain_note'], rows };
    }
  },
  workouts: {
    label: 'Strength workouts',
    build: async (plan, from, to) => {
      const names = new Map(plan.strength.exercises.map((e) => [e.id, e]));
      const rows = [];
      for (const [k, v] of await prefixed('lists', 'wo:')) {
        const d = k.slice(3);
        if (!inRange(d, from, to)) continue;
        for (const [ex, sets] of Object.entries(v.sets ?? {})) {
          sets.forEach((s, i) => {
            if (s?.reps) rows.push([d, v.kind, v.mode, names.get(ex)?.[v.mode] ?? ex, i + 1, s.reps, s.weight ?? '']);
          });
        }
      }
      return { header: ['date', 'session', 'place', 'exercise', 'set', 'reps_or_seconds', 'weight_kg'], rows };
    }
  },
  habits: {
    label: 'Habits',
    build: async (plan, from, to) => {
      const defs = (await db.get('lists', 'habits')) ?? plan.defaultHabits;
      const name = new Map(defs.map((x) => [x.id, x.name]));
      const rows = [];
      for (const [k, v] of await prefixed('lists', 'hab:')) {
        const d = k.slice(4);
        if (!inRange(d, from, to)) continue;
        for (const [id, done] of Object.entries(v)) rows.push([d, name.get(id) ?? id, done ? 1 : 0]);
      }
      return { header: ['date', 'habit', 'done'], rows };
    }
  },
  log: {
    label: 'Body log',
    build: async (plan, from, to) => {
      const rows = (await prefixed('lists', 'log:')).map(([k, v]) => [k.slice(4), v]).filter(([d]) => inRange(d, from, to))
        .map(([d, v]) => [d, v.weight ?? '', v.waist ?? '', v.sleep ?? '']);
      return { header: ['date', 'weight_kg', 'waist_cm', 'sleep_hours'], rows };
    }
  },
  reports: {
    label: 'Lab results',
    build: async (plan, from, to) => {
      const rows = [];
      for (const [, r] of await prefixed('lists', 'rep:')) {
        if (!inRange(r.date, from, to)) continue;
        for (const x of r.results) rows.push([r.date, r.lab ?? '', x.name, x.value, x.unit, x.low ?? '', x.high ?? '']);
      }
      return { header: ['date', 'lab', 'test', 'value', 'unit', 'range_low', 'range_high'], rows };
    }
  },
  kitchen: {
    label: 'Groceries, prep and fridge',
    build: async () => {
      const rows = [];
      for (const [k, v] of await prefixed('lists', 'fresh:')) for (const [id, b] of Object.entries(v.bought ?? {})) if (b) rows.push(['weekly fresh', k.slice(6), id, 'bought']);
      for (const [k, v] of await prefixed('lists', 'dry:')) for (const [id, b] of Object.entries(v.bought ?? {})) if (b) rows.push(['monthly dry', k.slice(4), id, 'bought']);
      for (const [k, v] of await prefixed('lists', 'sprep:')) for (const [i, b] of Object.entries(v)) if (b) rows.push(['sunday prep', k.slice(6), `step ${Number(i) + 1}`, 'done']);
      for (const f of (await db.get('lists', 'fridge')) ?? []) rows.push(['fridge', f.made, f.name, `use by ${f.until}`]);
      return { header: ['list', 'period', 'item', 'status'], rows };
    }
  }
};

/* ---------- delivery: share sheet on phones, download elsewhere ---------- */

const download = (file) => {
  const url = URL.createObjectURL(file);
  const a = Object.assign(document.createElement('a'), { href: url, download: file.name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
};

export const deliver = async (files) => {
  if (navigator.canShare?.({ files }) && matchMedia('(pointer: coarse)').matches) {
    try {
      await navigator.share({ files, title: 'Total Health export' });
      return 'shared';
    } catch (err) {
      if (err?.name === 'AbortError') return 'cancelled';
    }
  }
  for (const [i, f] of files.entries()) setTimeout(() => download(f), i * 400);
  return 'downloaded';
};

const stamp = () => dateKey(new Date());

export const csvFile = async (plan, id, from, to) => {
  const { header, rows } = await SECTIONS[id].build(plan, from, to);
  return new File([toCsv(header, rows)], `total-health-${id}-${stamp()}.csv`, { type: 'text/csv' });
};

/* ---------- JSON backup ---------- */

const STORES = ['items', 'days', 'settings', 'lists'];

export const backupFile = async () => {
  const data = {};
  let skipped = 0;
  for (const s of STORES) {
    const rows = await db.entriesWithPrefix(s, '');
    data[s] = rows.map(([k, v]) => {
      if (v && typeof v === 'object' && v.pdf instanceof Blob) { skipped += 1; return [k, { ...v, pdf: null }]; }
      return [k, v];
    });
  }
  const json = JSON.stringify({ app: 'total-health', version: 1, exportedAt: new Date().toISOString(), data });
  return { file: new File([json], `total-health-backup-${stamp()}.json`, { type: 'application/json' }), skippedPdfs: skipped };
};

export const restoreBackup = async (file) => {
  const parsed = JSON.parse(await file.text());
  if (parsed?.app !== 'total-health' || !parsed.data) throw new Error('This is not a Total Health backup file.');
  await db.clearAll();
  let n = 0;
  for (const s of STORES) {
    for (const [k, v] of parsed.data[s] ?? []) { await db.put(s, k, v); n += 1; }
  }
  return n;
};
