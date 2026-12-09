// Builds an .ics calendar with a weekly repeating event and alarm for every meal slot.
import { DAY_KEYS, mealFor, pad, dateKey } from './plan.js';

const ICS_DAY = { sun: 'SU', mon: 'MO', tue: 'TU', wed: 'WE', thu: 'TH', fri: 'FR', sat: 'SA' };

const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');

// Fold lines longer than 75 octets, as RFC 5545 requires.
const fold = (line) => {
  const bytes = new TextEncoder().encode(line);
  if (bytes.length <= 75) return line;
  const parts = [];
  let cur = '';
  let curLen = 0;
  for (const ch of line) {
    const len = new TextEncoder().encode(ch).length;
    if (curLen + len > (parts.length ? 74 : 75)) {
      parts.push(cur);
      cur = '';
      curLen = 0;
    }
    cur += ch;
    curLen += len;
  }
  parts.push(cur);
  return parts.join('\r\n ');
};

const stamp = () => {
  const d = new Date();
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
};

// Next date (today or later) that falls on the given weekday index (0 = Sunday).
const nextDateFor = (dow) => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + ((dow - d.getDay() + 7) % 7));
  return d;
};

export const buildIcs = (plan, settings) => {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Total Health//Meal reminders//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:Total Health meals'
  ];
  const now = stamp();
  const lead = Number(settings.reminderMinutes) || 10;

  DAY_KEYS.forEach((day, dow) => {
    const date = nextDateFor(dow);
    for (const slot of plan.slots) {
      const item = mealFor(plan, day, slot.id, settings.diet);
      if (!item) continue;
      const [h, m] = slot.time.split(':');
      const start = `${dateKey(date).replaceAll('-', '')}T${h}${m}00`;
      lines.push(
        'BEGIN:VEVENT',
        `UID:th-${day}-${slot.id}@total-health`,
        `DTSTAMP:${now}`,
        `DTSTART:${start}`,
        'DURATION:PT20M',
        `RRULE:FREQ=WEEKLY;BYDAY=${ICS_DAY[day]}`,
        fold(`SUMMARY:${esc(`${slot.name}: ${item}`)}`),
        fold(`DESCRIPTION:${esc('From your Total Health plan. On office days use the canteen picks shown in the app.')}`),
        'BEGIN:VALARM',
        'ACTION:DISPLAY',
        fold(`DESCRIPTION:${esc(`${slot.name} in ${lead} min`)}`),
        `TRIGGER:-PT${lead}M`,
        'END:VALARM',
        'END:VEVENT'
      );
    }
  });
  lines.push('END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
};
