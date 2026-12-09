// Move: badminton routines with timers, and the strength workout log.
import * as db from './db.js';
import { DAY_KEYS, DAY_NAMES, dateKey, parseKey, fmtDate, fmtTime, addDays } from './plan.js';
import { h, startTimer } from './ui.js';
import { openGuide } from './howto.js';

export const moveState = { tab: 'badminton', date: null };

const getList = async (key, fallback) => (await db.get('lists', key)) ?? fallback;
const putList = (key, value) => db.put('lists', key, value);

const FEEL = ['Very easy', 'Easy', 'Moderate', 'Hard', 'Very hard'];
const PLAY = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3.5v9l7.5-4.5z"/></svg>';
const howBtn = (id, label) => (id ? `<button type="button" class="howbtn" data-guide="${h(id)}" data-label="${h(label)}" aria-label="How to do ${h(label)}">${PLAY}How</button>` : '');

const fmtSecs = (s) => (s >= 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : `${s} s`);
const shortDate = (key) => fmtDate(parseKey(key), { weekday: 'short', day: 'numeric', month: 'short' });

const datePicker = (key) => `
  <label class="field inline">
    <span>Date</span>
    <input type="date" id="move-date" value="${key}" max="${dateKey(new Date())}">
  </label>`;

/* ---------- schedule banner ---------- */

const activityOn = (plan, d, kind) => (plan.activities[DAY_KEYS[d.getDay()]] ?? []).find((a) => a.kind === kind);
const STRENGTH_LEN = { short: 'Short session, 25 to 30 min', full: 'Full session, 40 to 45 min' };

// Is this kind of session in the plan for the date? Returns { on, when, what } for the banner and tab dots.
const scheduleFor = (plan, d, kind) => {
  const act = activityOn(plan, d, kind);
  if (!act) return { on: false };
  const what = kind === 'strength'
    ? STRENGTH_LEN[plan.strength.schedule[DAY_KEYS[d.getDay()]]] ?? act.title
    : act.title.replace(/^Badminton,\s*/, '').replace(/\bhr\b/, 'hour');
  return { on: true, time: fmtTime(act.time), what };
};

const nextScheduled = (plan, d, kind) => {
  for (let i = 1; i <= 7; i++) {
    const n = addDays(d, i);
    if (activityOn(plan, n, kind)) return DAY_NAMES[n.getDay()];
  }
  return null;
};

const dayWord = (key) => (key === dateKey(new Date()) ? 'Today' : DAY_NAMES[parseKey(key).getDay()]);

const schedBanner = (plan, key, kind) => {
  const d = parseKey(key);
  const s = scheduleFor(plan, d, kind);
  const label = kind === 'strength' ? 'strength day' : 'badminton day';
  if (s.on) {
    return `
    <div class="sched on" role="status">
      <span class="sched-ic" aria-hidden="true">✓</span>
      <div><b>${dayWord(key)} is a ${label}</b><small>${h(s.time)} · ${h(s.what)}</small></div>
    </div>`;
  }
  const next = nextScheduled(plan, d, kind);
  return `
    <div class="sched off" role="status">
      <span class="sched-ic" aria-hidden="true">–</span>
      <div><b>${dayWord(key)}: not scheduled</b><small>No ${kind === 'strength' ? 'strength session' : 'badminton'} in your plan${next ? `. Next: ${next}` : ''}. You can still log one.</small></div>
    </div>`;
};

/* ---------- Badminton ---------- */

const stepList = (steps, rec, part, key) => `
  <ul class="checks steps-list">
    ${steps.map((s, i) => `
      <li>
        <label>
          <input type="checkbox" data-bstep="${part}" data-i="${i}" data-date="${key}" ${rec[part]?.[i] ? 'checked' : ''}>
          <span>${h(s.text)}</span>
        </label>
        ${howBtn(s.guide, s.text.replace(/, each side$/, ''))}
        ${s.secs ? `<button type="button" class="chip" data-btimer="${part}" data-i="${i}" data-date="${key}">▶ ${h(fmtSecs(s.secs))}${s.sides ? ' × 2' : ''}</button>` : ''}
      </li>`).join('')}
  </ul>`;

const renderBadminton = async (plan, key) => {
  const b = plan.badminton;
  const rec = await getList(`bad:${key}`, { pre: {}, post: {} });
  const d = parseKey(key);
  const history = (await db.entriesWithPrefix('lists', 'bad:'))
    .filter(([, v]) => v.played)
    .map(([k, v]) => [k.slice(4), v])
    .toSorted((a, z) => z[0].localeCompare(a[0]))
    .slice(0, 10);
  const preDone = b.pre.filter((_, i) => rec.pre?.[i]).length;
  const postDone = b.post.filter((_, i) => rec.post?.[i]).length;

  return `
    ${datePicker(key)}
    ${schedBanner(plan, key, 'badminton')}

    <section class="card">
      <h3>Before play <span class="tag">${preDone}/${b.pre.length}</span></h3>
      <p class="muted small" style="margin-top:0">${h(b.preNote)}</p>
      ${stepList(b.pre, rec, 'pre', key)}
    </section>

    <section class="card">
      <h3>Session</h3>
      <label class="toggle">
        <span><b>Played today</b></span>
        <input type="checkbox" data-bfield="played" data-date="${key}" ${rec.played ? 'checked' : ''}>
      </label>
      <label class="field"><span>Minutes played</span>
        <input type="number" inputmode="numeric" min="0" max="300" data-bfield="minutes" data-date="${key}" value="${h(rec.minutes ?? 60)}"></label>
      <div class="field"><span>How hard did the session feel?</span>
        <div class="feel" role="radiogroup" aria-label="Effort, 1 very easy to 5 very hard">
          ${[1, 2, 3, 4, 5].map((n) => `<label><input type="radio" name="feel" value="${n}" data-bfield="feel" data-date="${key}" ${Number(rec.feel) === n ? 'checked' : ''} aria-label="${n}, ${FEEL[n - 1]}"><span>${n}</span></label>`).join('')}
        </div>
        <div class="feel-hint" aria-hidden="true"><span>1 very easy</span><span>3 moderate</span><span>5 very hard</span></div>
        <p class="feel-now">${rec.feel ? `You chose <b>${h(rec.feel)}, ${h(FEEL[rec.feel - 1].toLowerCase())}</b>.` : '1 is a gentle hit, 3 is a good workout, 5 is all out.'}</p>
      </div>
      <label class="field"><span>Any pain or niggle?</span>
        <textarea rows="2" maxlength="300" data-bfield="pain" data-date="${key}" placeholder="For example: slight left calf tightness">${h(rec.pain ?? '')}</textarea></label>
    </section>

    <section class="card">
      <h3>After play <span class="tag">${postDone}/${b.post.length}</span></h3>
      <p class="muted small" style="margin-top:0">${h(b.postNote)}</p>
      ${stepList(b.post, rec, 'post', key)}
    </section>

    <p class="small warn-text">${h(b.warning)}</p>

    <section class="card">
      <h3>Recent sessions</h3>
      ${history.length ? `<table class="hist"><thead><tr><th>Date</th><th>Min</th><th>Feel</th><th>Warm-up</th><th>Cool-down</th></tr></thead><tbody>
        ${history.map(([k, v]) => `<tr>
          <td>${h(shortDate(k))}</td><td>${h(v.minutes ?? '')}</td><td>${v.feel ? `${h(v.feel)} <small class="muted">${h(FEEL[v.feel - 1].toLowerCase())}</small>` : ''}</td>
          <td>${b.pre.filter((_, i) => v.pre?.[i]).length}/${b.pre.length}</td>
          <td>${b.post.filter((_, i) => v.post?.[i]).length}/${b.post.length}</td></tr>
          ${v.pain ? `<tr class="sub"><td colspan="5">${h(v.pain)}</td></tr>` : ''}`).join('')}
      </tbody></table>` : '<p class="muted small">No sessions logged yet. Turn on "Played today" after a game.</p>'}
    </section>`;
};

/* ---------- Workouts ---------- */

const lastWorkout = async (beforeKey, mode) => {
  const rows = (await db.entriesWithPrefix('lists', 'wo:'))
    .filter(([k, v]) => k.slice(3) < beforeKey && v.mode === mode && v.sets && Object.keys(v.sets).length)
    .toSorted((a, z) => z[0].localeCompare(a[0]));
  return rows[0] ? { key: rows[0][0].slice(3), ...rows[0][1] } : null;
};

const setSummary = (sets, gym) => (sets ?? [])
  .filter((s) => s?.reps)
  .map((s) => `${s.reps}${gym && s.weight ? ` @ ${s.weight} kg` : ''}`)
  .join(', ');

const renderWorkout = async (plan, settings, key) => {
  const st = plan.strength;
  const d = parseKey(key);
  const scheduled = st.schedule[DAY_KEYS[d.getDay()]];
  const rec = await getList(`wo:${key}`, null);
  const mode = rec?.mode ?? settings.workoutMode ?? 'home';
  const kind = rec?.kind ?? scheduled ?? 'full';
  const gym = mode === 'gym';
  const ids = kind === 'short' ? st.short : st.exercises.map((e) => e.id);
  const exercises = st.exercises.filter((e) => ids.includes(e.id));
  const last = await lastWorkout(key, mode);
  const sets = rec?.sets ?? {};
  const doneSets = exercises.reduce((n, e) => n + (sets[e.id] ?? []).filter((s) => s?.reps).length, 0);
  const history = (await db.entriesWithPrefix('lists', 'wo:'))
    .filter(([, v]) => v.sets && Object.values(v.sets).some((a) => a.some((s) => s?.reps)))
    .toSorted((a, z) => z[0].localeCompare(a[0]))
    .slice(0, 8);

  return `
    ${datePicker(key)}
    ${schedBanner(plan, key, 'strength')}

    <div class="grid2">
      <div class="seg" role="radiogroup" aria-label="Session length">
        <label><input type="radio" name="wokind" value="short" ${kind === 'short' ? 'checked' : ''}><span>Short</span></label>
        <label><input type="radio" name="wokind" value="full" ${kind === 'full' ? 'checked' : ''}><span>Full</span></label>
      </div>
      <div class="seg" role="radiogroup" aria-label="Where">
        <label><input type="radio" name="womode" value="home" ${!gym ? 'checked' : ''}><span>Home</span></label>
        <label><input type="radio" name="womode" value="gym" ${gym ? 'checked' : ''}><span>Gym</span></label>
      </div>
    </div>

    <section class="card">
      <div class="progress">
        <span class="small">Sets done</span>
        <div class="bar"><i style="width:${(doneSets / (exercises.length * 3)) * 100}%"></i></div>
        <b>${doneSets}/${exercises.length * 3}</b>
      </div>
      <p class="muted small" style="margin-bottom:0">${h(st.note)}</p>
      <div class="row" style="margin-top:10px">
        <button type="button" class="chip" data-rest="60">▶ Rest 60 s</button>
        <button type="button" class="chip" data-rest="90">▶ Rest 90 s</button>
      </div>
    </section>

    ${exercises.map((e) => {
      const prev = last?.sets?.[e.id];
      const prevText = setSummary(prev, gym);
      const unit = e.timed ? 'sec' : 'reps';
      return `
      <section class="card ex">
        <h3><span class="exn">${e.n}</span> <span class="exname">${h(gym ? e.gym : e.home)}</span> ${howBtn(gym ? e.guideGym : e.guideHome, gym ? e.gym : e.home)}</h3>
        <p class="muted small" style="margin:0 0 8px">${h(e.move)}${prevText ? `. Last time (${h(shortDate(last.key))}): ${h(prevText)} ${unit}` : ''}</p>
        <div class="sets">
          ${[0, 1, 2].map((i) => {
            const s = sets[e.id]?.[i] ?? {};
            const p = prev?.[i] ?? {};
            return `<div class="setrow">
              <span class="small">Set ${i + 1}</span>
              <input type="number" inputmode="numeric" min="0" max="500" aria-label="Set ${i + 1} ${unit}" placeholder="${h(p.reps ?? (e.timed ? '30' : gym ? '10' : '12'))}" value="${h(s.reps ?? '')}" data-wo="${e.id}" data-i="${i}" data-f="reps" data-date="${key}">
              <span class="small muted">${unit}</span>
              ${gym ? `<input type="number" inputmode="decimal" min="0" max="500" step="0.5" aria-label="Set ${i + 1} weight in kg" placeholder="${h(p.weight ?? 'kg')}" value="${h(s.weight ?? '')}" data-wo="${e.id}" data-i="${i}" data-f="weight" data-date="${key}"><span class="small muted">kg</span>` : ''}
            </div>`;
          }).join('')}
        </div>
      </section>`;
    }).join('')}

    <section class="card">
      <h3>Recent workouts</h3>
      ${history.length ? `<ul class="plain">${history.map(([k, v]) => {
        const n = Object.values(v.sets).reduce((a, arr) => a + arr.filter((s) => s?.reps).length, 0);
        return `<li><b>${h(shortDate(k.slice(3)))}</b> <span class="muted">${h(v.kind === 'short' ? 'Short' : 'Full')}, ${h(v.mode === 'gym' ? 'gym' : 'home')}, ${n} sets</span></li>`;
      }).join('')}</ul>` : '<p class="muted small">No workouts logged yet.</p>'}
    </section>`;
};

/* ---------- view ---------- */

export const renderMove = async (view, { plan, settings }) => {
  const key = moveState.date ?? dateKey(new Date());
  const tab = moveState.tab;
  const body = tab === 'badminton' ? await renderBadminton(plan, key) : await renderWorkout(plan, settings, key);
  const d = parseKey(key);
  const dot = (kind) => (scheduleFor(plan, d, kind).on
    ? `<i class="schdot" title="Scheduled ${key === dateKey(new Date()) ? 'today' : 'this day'}"></i><span class="sr-only"> (scheduled)</span>` : '');
  view.innerHTML = `
    <h2>Move</h2>
    <div class="seg" role="radiogroup" aria-label="Section">
      <label><input type="radio" name="movetab" value="badminton" ${tab === 'badminton' ? 'checked' : ''}><span>Badminton${dot('badminton')}</span></label>
      <label><input type="radio" name="movetab" value="workout" ${tab === 'workout' ? 'checked' : ''}><span>Strength${dot('strength')}</span></label>
    </div>
    ${body}`;
};

/* ---------- events ---------- */

const saveBad = async (key, patch) => {
  const cur = await getList(`bad:${key}`, { pre: {}, post: {} });
  await putList(`bad:${key}`, { ...cur, ...patch });
};

export const onChange = async (t, ctx) => {
  if (t.name === 'movetab') { moveState.tab = t.value; return true; }
  if (t.id === 'move-date') { moveState.date = t.value || null; return true; }
  if (t.dataset.bstep) {
    const key = t.dataset.date;
    const cur = await getList(`bad:${key}`, { pre: {}, post: {} });
    const part = t.dataset.bstep;
    await putList(`bad:${key}`, { ...cur, [part]: { ...cur[part], [t.dataset.i]: t.checked } });
    return true;
  }
  if (t.dataset.bfield) {
    const f = t.dataset.bfield;
    const value = f === 'played' ? t.checked : f === 'pain' ? t.value.trim() : Number(t.value) || 0;
    const patch = { [f]: value };
    if (f === 'played' && t.checked) patch.minutes = (await getList(`bad:${t.dataset.date}`, {})).minutes ?? 60;
    if (f !== 'played' && f !== 'pain') patch.played = true;
    await saveBad(t.dataset.date, patch);
    return f === 'played' || f === 'feel';
  }
  if (t.name === 'wokind' || t.name === 'womode') {
    const key = moveState.date ?? dateKey(new Date());
    const cur = await getList(`wo:${key}`, null);
    const plan = ctx.plan;
    const scheduled = plan.strength.schedule[DAY_KEYS[parseKey(key).getDay()]];
    const base = cur ?? { mode: ctx.settings.workoutMode ?? 'home', kind: scheduled ?? 'full', sets: {} };
    const next = { ...base, [t.name === 'wokind' ? 'kind' : 'mode']: t.value };
    await putList(`wo:${key}`, next);
    if (t.name === 'womode') await ctx.saveSettings({ workoutMode: t.value });
    return true;
  }
  if (t.dataset.wo) {
    const key = t.dataset.date;
    const plan = ctx.plan;
    const scheduled = plan.strength.schedule[DAY_KEYS[parseKey(key).getDay()]];
    const cur = await getList(`wo:${key}`, { mode: ctx.settings.workoutMode ?? 'home', kind: scheduled ?? 'full', sets: {} });
    const arr = [...(cur.sets[t.dataset.wo] ?? [{}, {}, {}])];
    arr[Number(t.dataset.i)] = { ...arr[Number(t.dataset.i)], [t.dataset.f]: t.value === '' ? undefined : Number(t.value) };
    await putList(`wo:${key}`, { ...cur, sets: { ...cur.sets, [t.dataset.wo]: arr } });
    return 'quiet';
  }
  return false;
};

export const onClick = async (t, ctx) => {
  if (t.dataset.guide) { openGuide(t.dataset.guide, t.dataset.label); return false; }
  if (t.dataset.btimer) {
    const steps = ctx.plan.badminton[t.dataset.btimer];
    const i = Number(t.dataset.i);
    const s = steps[i];
    const key = t.dataset.date;
    const finish = async () => {
      const cur = await getList(`bad:${key}`, { pre: {}, post: {} });
      const part = t.dataset.btimer;
      await putList(`bad:${key}`, { ...cur, [part]: { ...cur[part], [i]: true } });
      ctx.rerender();
    };
    if (s.sides === 2) {
      startTimer(`${s.text.replace(', each side', '')}: first side`, s.secs, () =>
        startTimer(`${s.text.replace(', each side', '')}: other side`, s.secs, finish));
    } else {
      startTimer(s.text, s.secs, finish);
    }
    return false;
  }
  if (t.dataset.rest) {
    startTimer('Rest', Number(t.dataset.rest), () => ctx.toast('Rest over, next set'));
    return false;
  }
  return false;
};
