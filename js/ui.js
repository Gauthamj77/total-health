// Small shared UI helpers.
export const $ = (sel, root = document) => root.querySelector(sel);

// Escape text before it goes into an HTML string.
export const h = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

let toastTimer;
export const toast = (msg) => {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
};

/* ---------- countdown timer (one at a time, shown above the tab bar) ---------- */

let audioCtx;
const beep = () => {
  try {
    audioCtx ??= new AudioContext();
    const t = audioCtx.currentTime;
    for (const [i, f] of [880, 660, 880].entries()) {
      const o = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t + i * 0.25);
      g.gain.exponentialRampToValueAtTime(0.3, t + i * 0.25 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.25 + 0.2);
      o.connect(g).connect(audioCtx.destination);
      o.start(t + i * 0.25);
      o.stop(t + i * 0.25 + 0.22);
    }
  } catch { /* sound is optional */ }
  navigator.vibrate?.([300, 120, 300]);
};

const timer = { id: 0, end: 0, label: '', done: null };

const fmt = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

const paint = () => {
  const bar = $('#timerbar');
  if (!timer.id) { bar.hidden = true; return; }
  const left = Math.max(0, Math.ceil((timer.end - Date.now()) / 1000));
  bar.hidden = false;
  $('#timer-label').textContent = timer.label;
  $('#timer-left').textContent = fmt(left);
  if (left <= 0) {
    const done = timer.done;
    stopTimer();
    beep();
    done?.();
  }
};

export const stopTimer = () => {
  clearInterval(timer.id);
  timer.id = 0;
  timer.done = null;
  paint();
};

// Starts a countdown. Must be called from a tap so sound is allowed on phones.
export const startTimer = (label, secs, done) => {
  try { audioCtx ??= new AudioContext(); audioCtx.resume?.(); } catch { /* ignore */ }
  clearInterval(timer.id);
  Object.assign(timer, { end: Date.now() + secs * 1000, label, done });
  timer.id = setInterval(paint, 250);
  paint();
};

export const initTimer = () => {
  $('#timer-stop').addEventListener('click', stopTimer);
};
