// Plan helpers: dates, menu lookup and the daily timeline.
export const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
export const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export const pad = (n) => String(n).padStart(2, '0');

// Local calendar date as YYYY-MM-DD (never toISOString, which is UTC).
export const dateKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export const parseKey = (key) => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
};

export const addDays = (d, n) => {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
};

export const isWeekend = (d) => d.getDay() === 0 || d.getDay() === 6;

export const fmtTime = (hhmm) => {
  const [h, m] = hhmm.split(':').map(Number);
  const suffix = h >= 12 ? 'PM' : 'AM';
  return `${((h + 11) % 12) + 1}:${pad(m)} ${suffix}`;
};

export const fmtDate = (d, opts = { weekday: 'long', day: 'numeric', month: 'short' }) =>
  d.toLocaleDateString(undefined, opts);

export const loadPlan = async () => {
  const res = await fetch('./data/plan.json');
  if (!res.ok) throw new Error(`Plan data failed to load (${res.status})`);
  return res.json();
};

// The menu text for one slot on one weekday, or null when the slot is skipped.
export const mealFor = (plan, day, slotId, diet = 'nonveg') => {
  const dayPlan = plan.days[day] ?? {};
  if (slotId in dayPlan && dayPlan[slotId] === null) return null;
  const entry = dayPlan[slotId];
  if (entry) return (diet === 'nonveg' ? entry.nonveg : null) ?? entry.veg;
  return plan.everyday[slotId] ?? null;
};

// Everything due on a date, sorted by time.
// Meal items carry kind "meal" and a slot id; others are activities or prep.
export const timelineFor = (plan, date, { diet, office }) => {
  const day = DAY_KEYS[date.getDay()];
  const items = [];

  for (const slot of plan.slots) {
    const text = mealFor(plan, day, slot.id, diet);
    if (!text) continue;
    const item = { kind: 'meal', slot: slot.id, time: slot.time, title: slot.name, detail: text };
    if (office && (slot.id === 'breakfast' || slot.id === 'lunch')) {
      item.office = plan.office[slot.id];
      item.detail = `Canteen. Home menu: ${text}`;
    }
    if (office && slot.id === 'tea') item.tip = plan.office.tea;
    items.push(item);
  }

  for (const a of plan.activities[day] ?? []) {
    items.push({ kind: a.kind, time: a.time, title: a.title, detail: a.detail ?? '', id: `act-${a.time}` });
  }

  const night = plan.nightly[day];
  if (night) {
    items.push({ kind: 'prep', time: '21:00', title: 'Tonight’s prep, 15 min', detail: `${night.do} For ${night.for}.`, id: 'prep' });
  }

  return items.toSorted((a, b) => a.time.localeCompare(b.time));
};

export const itemKey = (item) => item.slot ?? item.id;

// Minutes from midnight for "HH:MM".
export const minutesOf = (hhmm) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};
