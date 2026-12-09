// Exercise guides: a looping stick-figure animation plus short cues for every
// warm-up, stretch and strength move. Drawn in SVG on the phone, so it works offline.

const SVGNS = 'http://www.w3.org/2000/svg';
const G = 90; // ground line
const LEN = { torso: 24, neck: 7, head: 5.5, up: 13, fore: 12, thigh: 17, shin: 17, foot: 5, hand: 4 };
const rad = (a) => (a * Math.PI) / 180;
// Angles: 0 points down, 90 forward (right), 180 up, -90 back (left).
const dir = (a, len) => [Math.sin(rad(a)) * len, Math.cos(rad(a)) * len];
const add = (p, v) => [p[0] + v[0], p[1] + v[1]];
const lerp = (a, b, t) => a + (b - a) * t;

/* ---------- pose solving ---------- */

// Two-bone IK: from root to target with bone lengths a and b; bend picks the elbow/knee side.
const solve2 = (root, target, a, b, bend) => {
  const dx = target[0] - root[0];
  const dy = target[1] - root[1];
  const d = Math.min(Math.hypot(dx, dy), a + b - 0.01);
  const base = Math.atan2(dx, dy) * (180 / Math.PI); // same angle system as dir()
  const cosA = Math.max(-1, Math.min(1, (a * a + d * d - b * b) / (2 * a * d || 1)));
  const offA = Math.acos(cosA) * (180 / Math.PI);
  const upper = base + bend * offA;
  const mid = add(root, dir(upper, a));
  const fore = Math.atan2(target[0] - mid[0], target[1] - mid[1]) * (180 / Math.PI);
  return [upper, fore];
};

const isIk = (v) => v && !Array.isArray(v) && typeof v === 'object';
const LIMBS = {
  a1: { root: 'sh1', mid: 'el1', end: 'ha1', l: ['up', 'fore'] },
  a2: { root: 'sh2', mid: 'el2', end: 'ha2', l: ['up', 'fore'] },
  l1: { root: 'hip1', mid: 'k1', end: 'an1', l: ['thigh', 'shin'] },
  l2: { root: 'hip2', mid: 'k2', end: 'an2', l: ['thigh', 'shin'] }
};

const placeLimb = (J, key, angles, scale = [1, 1]) => {
  const L = LIMBS[key];
  J[L.mid] = add(J[L.root], dir(angles[0], LEN[L.l[0]] * scale[0]));
  J[L.end] = add(J[L.mid], dir(angles[1], LEN[L.l[1]] * scale[1]));
};

const solvePose = (p, front) => {
  const J = { hip: [0, 0] };
  const hw = front ? 4 : 0;
  const sw = front ? 7 : 0;
  J.hip1 = [-hw, 0];
  J.hip2 = [hw, 0];
  J.neck = add(J.hip, dir(p.t ?? 180, LEN.torso));
  J.sh1 = add(J.neck, [-sw, 0]);
  J.sh2 = add(J.neck, [sw, 0]);
  J.sh = J.neck;
  J.head = add(J.neck, dir(p.hd ?? p.t ?? 180, LEN.neck));
  const sc = p.s ?? {};
  const later = [];
  const absolute = [];
  for (const key of ['l1', 'l2', 'a1', 'a2']) {
    const v = p[key] ?? (key[0] === 'l' ? [0, 0] : [front ? (key === 'a1' ? -8 : 8) : 4, front ? (key === 'a1' ? -4 : 4) : 6]);
    if (!isIk(v)) placeLimb(J, key, v, sc[key]);
    else if (v.at) later.push([key, v]);
    else absolute.push([key, v]);
  }
  const ikFrom = (key, v, target) => {
    const L = LIMBS[key];
    const [a, b] = [LEN[L.l[0]], LEN[L.l[1]]];
    placeLimb(J, key, solve2(J[L.root], target, a, b, v.bend ?? 1));
  };
  const tips = () => {
    if (p.h1 != null && J.ha1) J.ht1 = add(J.ha1, dir(p.h1, LEN.hand));
    if (p.h2 != null && J.ha2) J.ht2 = add(J.ha2, dir(p.h2, LEN.hand));
  };
  tips();
  for (const [key, v] of later) {
    let target = add(J[v.at], [v.dx ?? 0, v.dy ?? 0]);
    // Mid-way between two frames that hold different body points: blend the two points.
    if (v.at2) {
      const t2 = add(J[v.at2], [v.dx2 ?? 0, v.dy2 ?? 0]);
      target = [lerp(target[0], t2[0], v.w), lerp(target[1], t2[1], v.w)];
    }
    ikFrom(key, v, target);
    tips();
  }
  // Feet and hands.
  const feet = front ? [-100, 100] : [90, 90];
  J.to1 = add(J.an1, dir(p.f1 ?? feet[0], front ? 3 : LEN.foot));
  J.to2 = add(J.an2, dir(p.f2 ?? feet[1], front ? 3 : LEN.foot));
  // Ground placement.
  const absKeys = new Set(absolute.map(([k]) => LIMBS[k]));
  const skip = new Set(['head', 'sh', 'hip1', 'hip2']);
  for (const L of absKeys) { skip.add(L.mid); skip.add(L.end); }
  let dy;
  if (p.hy != null) dy = G + p.hy;
  else {
    const names = p.on ?? Object.keys(J).filter((k) => !skip.has(k));
    dy = (G + (p.gy ?? 0)) - Math.max(...names.map((n) => J[n][1]));
  }
  const dx = p.ax ? p.ax[1] - J[p.ax[0]][0] : (p.x ?? 60);
  for (const k of Object.keys(J)) J[k] = [J[k][0] + dx, J[k][1] + dy];
  for (const [key, v] of absolute) ikFrom(key, v, [v.x, G + (v.y ?? 0)]);
  tips();
  return J;
};

// Blend two poses: numbers, angle pairs and IK targets are mixed; names come from the first.
const mix = (a, b, t) => {
  if (typeof a === 'number' && typeof b === 'number') return lerp(a, b, t);
  if (Array.isArray(a) && Array.isArray(b)) {
    if (typeof a[0] === 'string') return [a[0], lerp(a[1], b[1], t)];
    return a.map((v, i) => mix(v, b[i], t));
  }
  if (isIk(a) && isIk(b)) {
    if (a.at && b.at && a.at !== b.at) return { ...a, at2: b.at, dx2: b.dx ?? 0, dy2: b.dy ?? 0, w: t };
    const out = { ...a };
    for (const k of Object.keys(a)) if (typeof a[k] === 'number' && typeof b[k] === 'number') out[k] = lerp(a[k], b[k], t);
    return out;
  }
  return t < 0.5 ? a : b;
};

const blend = (a, b, t) => {
  const out = {};
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (!(k in a)) out[k] = b[k];
    else if (!(k in b)) out[k] = a[k];
    else if (k === 'on') out.on = a.on;
    else if (k === 's') {
      out.s = {};
      for (const s of new Set([...Object.keys(a.s), ...Object.keys(b.s)])) out.s[s] = mix(a.s[s] ?? [1, 1], b.s[s] ?? [1, 1], t);
    } else out[k] = mix(a[k], b[k], t);
  }
  return out;
};

/* ---------- drawing ---------- */

const el = (name, attrs) => {
  const n = document.createElementNS(SVGNS, name);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  return n;
};

const seg = (p, q) => `M${p[0].toFixed(2)} ${p[1].toFixed(2)}L${q[0].toFixed(2)} ${q[1].toFixed(2)}`;

const figurePaths = (J, front) => {
  const far = [];
  const near = [];
  const limb = (k) => {
    const L = LIMBS[k];
    return seg(J[L.root], J[L.mid]) + seg(J[L.mid], J[L.end]);
  };
  const footPath = (i) => seg(J[`an${i}`], J[`to${i}`]);
  const handPath = (i) => (J[`ht${i}`] ? seg(J[`ha${i}`], J[`ht${i}`]) : '');
  if (front) {
    near.push(limb('l1'), limb('l2'), footPath(1), footPath(2), seg(J.hip1, J.hip2), seg(J.hip, J.neck), seg(J.sh1, J.sh2), limb('a1'), limb('a2'), handPath(1), handPath(2));
  } else {
    far.push(limb('l2'), footPath(2), limb('a2'), handPath(2));
    near.push(limb('l1'), footPath(1), seg(J.hip, J.neck), limb('a1'), handPath(1));
  }
  return { far: far.join(''), near: near.join('') };
};

const propPaths = (props, J) => {
  let line = '';
  let fill = '';
  let acc = '';
  const P = (v) => (typeof v === 'string' ? J[v] : v);
  for (const p of props ?? []) {
    if (p.type === 'wall') line += seg([p.x, G], [p.x, G - (p.h ?? 78)]);
    if (p.type === 'door') line += seg([p.x, G], [p.x, G - 80]) + seg([p.x - 3, G - 80], [p.x + 3, G - 80]);
    if (p.type === 'step') fill += `M${p.x1} ${G}V${G - p.h}H${p.x2}V${G}Z`;
    if (p.type === 'bench') { fill += `M${p.x1} ${G - p.h}h${p.x2 - p.x1}v3h${p.x1 - p.x2}Z`; line += seg([p.x1 + 6, G - p.h + 3], [p.x1 + 6, G]) + seg([p.x2 - 6, G - p.h + 3], [p.x2 - 6, G]); }
    if (p.type === 'table') { fill += `M${p.x1} ${G - p.h}h${p.x2 - p.x1}v2.5h${p.x1 - p.x2}Z`; line += seg([p.x1 + 3, G - p.h], [p.x1 + 3, G]) + seg([p.x2 - 3, G - p.h], [p.x2 - 3, G]); }
    if (p.type === 'pad') { const at = P(p.at); fill += `M${at[0] - 4} ${at[1] - 5}h8v3h-8Z`; }
    if (p.type === 'db') {
      const at = P(p.at);
      if (p.front) fill += `M${at[0] - 5} ${at[1] - 1}h10v2h-10Z M${at[0] - 6} ${at[1] - 3}h2.5v6h-2.5Z M${at[0] + 3.5} ${at[1] - 3}h2.5v6h-2.5Z`;
      else fill += `M${at[0] - 3.2} ${at[1]}a3.2 3.2 0 1 0 6.4 0a3.2 3.2 0 1 0 -6.4 0Z`;
    }
    if (p.type === 'racket') {
      const hand = J[p.at];
      const elb = J[p.from];
      const len = Math.hypot(hand[0] - elb[0], hand[1] - elb[1]) || 1;
      const u = [(hand[0] - elb[0]) / len, (hand[1] - elb[1]) / len];
      const neck = add(hand, [u[0] * 9, u[1] * 9]);
      const c = add(hand, [u[0] * 15, u[1] * 15]);
      const ang = (Math.atan2(u[1], u[0]) * 180) / Math.PI;
      acc += seg(hand, neck);
      p._ellipse = { cx: c[0], cy: c[1], ang };
    }
    if (p.type === 'band' || p.type === 'cable') {
      const from = P(p.from);
      acc += seg(from, [p.x, G + p.y]);
      fill += `M${p.x - 2} ${G + p.y - 2}h4v4h-4Z`;
    }
  }
  return { line, fill, acc };
};

const buildSvg = () => {
  const svg = el('svg', { viewBox: '0 0 120 96', class: 'howto-svg', role: 'img' });
  const parts = {
    ground: el('path', { class: 'h-gnd', d: `M4 ${G}H116` }),
    pfill: el('path', { class: 'h-pfill' }),
    pline: el('path', { class: 'h-pline' }),
    far: el('path', { class: 'h-far' }),
    near: el('path', { class: 'h-near' }),
    head: el('circle', { class: 'h-head', r: LEN.head }),
    acc: el('path', { class: 'h-acc' }),
    racket: el('ellipse', { class: 'h-racket', rx: 5.5, ry: 3.6 })
  };
  for (const n of Object.values(parts)) svg.append(n);
  return { svg, parts };
};

const drawPose = (parts, guide, pose) => {
  const front = guide.view === 'front';
  const J = solvePose(pose, front);
  const f = figurePaths(J, front);
  const props = propPaths(guide.props, J);
  parts.far.setAttribute('d', f.far);
  parts.near.setAttribute('d', f.near);
  parts.head.setAttribute('cx', J.head[0].toFixed(2));
  parts.head.setAttribute('cy', J.head[1].toFixed(2));
  parts.pline.setAttribute('d', props.line);
  parts.pfill.setAttribute('d', props.fill);
  parts.acc.setAttribute('d', props.acc);
  const r = (guide.props ?? []).find((p) => p._ellipse);
  parts.racket.style.display = r ? '' : 'none';
  if (r) {
    const e = r._ellipse;
    parts.racket.setAttribute('cx', e.cx.toFixed(2));
    parts.racket.setAttribute('cy', e.cy.toFixed(2));
    parts.racket.setAttribute('transform', `rotate(${e.ang.toFixed(1)} ${e.cx.toFixed(2)} ${e.cy.toFixed(2)})`);
  }
};

const ease = (t) => 0.5 - Math.cos(Math.PI * t) / 2;

// Time line: each key frame holds for `hold` ms, then moves to the next over `d` ms.
const poseAt = (guide, ms) => {
  const k = guide.frames;
  const segs = k.map((f, i) => ({ from: f, to: guide.wrap && i === k.length - 1 ? null : k[(i + 1) % k.length], hold: f.hold ?? guide.hold ?? 0, d: f.d ?? guide.d ?? 900 }));
  const live = guide.wrap ? segs.slice(0, -1) : segs;
  const total = live.reduce((n, s) => n + s.hold + s.d, 0);
  let t = ms % total;
  for (const s of live) {
    if (t < s.hold) return s.from;
    t -= s.hold;
    if (t < s.d) return blend(s.from, s.to, ease(t / s.d));
    t -= s.d;
  }
  return k[0];
};

/* ---------- the guides ---------- */

const STAND = { t: 180, l1: [2, 0], l2: [-2, 0], a1: [6, 10], a2: [-4, 2] };
const RACKET = (hand = 'ha1', from = 'el1') => ({ type: 'racket', at: hand, from });

export const GUIDES = {
  jog: {
    title: 'Light jog or skipping', d: 300,
    frames: [
      { t: 176, l1: [55, -15], l2: [-20, -45], a1: [-35, 50], a2: [35, 120], gy: -2 },
      { t: 176, l1: [-20, -45], l2: [55, -15], a1: [35, 120], a2: [-35, 50], gy: -2 }
    ],
    cues: ['Jog on the spot, or skip with or without a rope.', 'Stay light on the balls of your feet and swing your arms.', 'Keep it easy: you should be able to talk.']
  },
  armcircles: {
    title: 'Arm circles', wrap: true, d: 320,
    frames: [0, 90, 180, 270, 360].map((a) => ({ ...STAND, a1: [a, a], a2: [a, a] })),
    cues: ['Stand tall with arms straight out to the sides.', 'Make big, smooth circles: 10 forward, then 10 backward.', 'Keep your shoulders down, away from your ears.']
  },
  legswings: {
    title: 'Leg swings', d: 650, props: [{ type: 'wall', x: 86 }],
    frames: [
      { t: 180, ax: ['an2', 58], l2: [0, 0], l1: [65, 65], f1: 140, a1: { x: 86, y: -62, bend: -1 }, a2: [-10, -5] },
      { t: 182, ax: ['an2', 58], l2: [0, 0], l1: [-35, -35], f1: 70, a1: { x: 86, y: -62, bend: -1 }, a2: [-10, -5] }
    ],
    cues: ['Hold a wall for balance and swing one leg forward and back, 10 times.', 'Then face the wall and swing it side to side across your body, 10 times.', 'Keep the swing relaxed and grow it a little each time. Switch legs.']
  },
  lungetwist: {
    title: 'Walking lunge with a twist', d: 750, hold: 250,
    frames: [
      { ...STAND, ax: ['an2', 50], a1: [90, 90], a2: [90, 90] },
      { t: 180, ax: ['an2', 50], l2: [78, -4], l1: [-22, -84], f1: 40, a1: [60, 100], a2: [100, 100] }
    ],
    cues: ['Step forward into a lunge until both knees bend to about 90 degrees.', 'At the bottom, turn your chest and arms toward the front leg, then back to centre.', 'Push up and step through into the next lunge. 10 in total.']
  },
  shuffle: {
    title: 'Side shuffles and lateral hops', view: 'front', d: 230,
    frames: [40, 48, 56, 64, 72, 64, 56, 48].map((x, i) => ({
      x, t: 180, l1: i % 2 ? [-6, -2] : [-18, -10], l2: i % 2 ? [6, 2] : [18, 10], a1: [-25, 20], a2: [25, -20], s: { l1: [0.92, 1], l2: [0.92, 1] }
    })),
    cues: ['Bend your knees a little and shuffle sideways, feet never crossing.', 'Go about 5 steps one way, then come back.', 'For lateral hops, jump side to side over a line, landing softly.']
  },
  footwork: {
    title: 'Shadow footwork to the corners', d: 520, hold: 180, props: [RACKET()],
    frames: [
      { t: 176, ax: ['an2', 40], l1: [15, -15], l2: [-8, -20], a1: [40, 150], a2: [20, 60] },
      { t: 150, ax: ['an2', 40], l1: [82, -8], l2: [-30, -80], f1: 120, f2: 40, a1: [92, 95], a2: [-60, -40] }
    ],
    cues: ['Start in the centre of the court, knees soft, racket up.', 'Move to each corner, lunge and reach as if hitting, then push back to the centre.', 'Go front left, front right, back left, back right, at an easy pace.']
  },
  rally: {
    title: 'Easy rallies', props: [RACKET()],
    frames: [
      { t: 186, ax: ['an2', 52], l1: [-8, -12], l2: [10, 4], a1: [-140, -15], a2: [160, 160], d: 260 },
      { t: 178, ax: ['an2', 52], l1: [-4, -8], l2: [10, 4], a1: [172, 168], a2: [60, 50], d: 320 },
      { t: 168, ax: ['an2', 52], l1: [0, -4], l2: [12, 6], a1: [45, 25], a2: [-15, -5], d: 700 }
    ],
    cues: ['Hit easy, high shots to your partner for 2 minutes.', 'Use a full, relaxed swing and move your feet to every shuttle.', 'Build up speed slowly before you play points.']
  },
  walk: {
    title: 'Slow walk', d: 650,
    frames: [
      { t: 180, l1: [22, 12], l2: [-18, -30], a1: [-18, -8], a2: [18, 30] },
      { t: 180, l1: [-18, -30], l2: [22, 12], a1: [18, 30], a2: [-18, -8] }
    ],
    cues: ['Walk slowly around the court for 2 minutes.', 'Breathe deeply and let your heart rate come down.']
  },
  calf: {
    title: 'Calf stretch at a wall', d: 1400, hold: 1500, props: [{ type: 'wall', x: 90 }],
    frames: [
      { t: 172, ax: ['an2', 46], l2: [-14, -14], l1: [18, -6], a1: { x: 90, y: -58, bend: -1 }, a2: { x: 90, y: -56, bend: -1 } },
      { t: 158, ax: ['an2', 46], l2: [-26, -26], l1: [32, -12], a1: { x: 90, y: -50, bend: -1 }, a2: { x: 90, y: -48, bend: -1 } }
    ],
    cues: ['Hands on the wall, one foot forward, the other leg straight behind.', 'Press the back heel into the floor and lean in until you feel the calf stretch.', 'Hold 30 seconds, then switch legs. No bouncing.']
  },
  hamstring: {
    title: 'Standing hamstring stretch', d: 1400, hold: 1500,
    frames: [
      { t: 176, ax: ['an2', 46], l2: [6, -6], l1: [30, 30], f1: 165, a1: { at: 'k1', dx: -2, dy: -6, bend: -1 }, a2: { at: 'k1', dx: -4, dy: -7, bend: -1 } },
      { t: 128, ax: ['an2', 46], l2: [22, -12], l1: [36, 36], f1: 165, a1: { at: 'k1', dx: 0, dy: -1, bend: -1 }, a2: { at: 'k1', dx: -2, dy: -2, bend: -1 } }
    ],
    cues: ['Put one heel forward with the leg straight and toes up. Bend the back knee.', 'Hinge at the hips with a flat back, hands on the thigh, until the back of the leg stretches.', 'Hold 30 seconds, then switch legs.']
  },
  quad: {
    title: 'Standing quad stretch', d: 1200, hold: 1500, props: [{ type: 'wall', x: 86 }],
    frames: [
      { t: 180, ax: ['an2', 58], l2: [0, 0], l1: [0, 0], a1: { at: 'hip', dx: 3, dy: 0, bend: 1 }, a2: { x: 86, y: -60, bend: -1 } },
      { t: 172, ax: ['an2', 58], l2: [0, 0], l1: [-32, 164], f1: -95, a1: { at: 'an1', dx: 0, dy: 0, bend: 1 }, a2: { x: 86, y: -60, bend: -1 } }
    ],
    cues: ['Hold a wall. Bend one knee and hold that ankle behind you.', 'Keep the knees together and push the hips slightly forward.', 'Hold 30 seconds, then switch legs.']
  },
  hipflexor: {
    title: 'Kneeling hip flexor stretch', d: 1400, hold: 1500,
    frames: [
      { t: 180, ax: ['an1', 74], l1: [88, 0], l2: [-6, -88], f2: 0, a1: { at: 'k1', dx: -1, dy: -3, bend: -1 }, a2: { at: 'k1', dx: -3, dy: -3, bend: -1 } },
      { t: 184, ax: ['an1', 74], l1: [70, -16], l2: [-28, -92], f2: 0, a1: { at: 'k1', dx: -1, dy: -3, bend: -1 }, a2: { at: 'k1', dx: -3, dy: -3, bend: -1 } }
    ],
    cues: ['Kneel on one knee with the other foot in front, both knees at 90 degrees.', 'Tuck your hips under and shift forward until the front of the back hip stretches.', 'Hold 30 seconds, then switch sides. Use a towel under the knee.']
  },
  figure4: {
    title: 'Glute stretch (figure 4)', d: 1400, hold: 1500,
    frames: [
      { t: -90, hd: -130, x: 56, on: ['hip', 'neck'], l2: [160, 0], f2: 90, l1: { at: 'k2', dx: 1, dy: -1, bend: 1 }, f1: 150, a1: { at: 'hip', dx: -3, dy: -1, bend: 1 }, a2: { at: 'hip', dx: -1, dy: -1, bend: 1 } },
      { t: -90, hd: -130, x: 56, on: ['hip', 'neck'], l2: [178, 95], f2: 180, l1: { at: 'k2', dx: 1, dy: -1, bend: 1 }, f1: 150, a1: { at: 'k2', dx: -4, dy: 5, bend: 1 }, a2: { at: 'k2', dx: -5, dy: 6, bend: 1 } }
    ],
    cues: ['Lie on your back, knees bent. Cross one ankle over the other knee.', 'Lift the bottom foot and pull that thigh gently toward your chest.', 'Hold 30 seconds, then switch sides.']
  },
  chest: {
    title: 'Doorway chest stretch', d: 1300, hold: 1500, props: [{ type: 'door', x: 60 }],
    frames: [
      { t: 180, x: 60, l1: [2, 0], l2: [-2, 0], a1: [-90, 180], s: { a1: [0.15, 1] }, a2: [-4, 2] },
      { t: 174, x: 68, l1: [22, 10], l2: [-12, -12], a1: [-90, 180], s: { a1: [0.62, 1] }, a2: [-4, 2] }
    ],
    cues: ['Put your forearm on a door frame, elbow at shoulder height.', 'Step forward with the same-side foot until the chest stretches.', 'Hold 30 seconds. Do both sides if you like.']
  },
  crossbody: {
    title: 'Shoulder stretch, arm across body', view: 'front', d: 1200, hold: 1500,
    frames: [
      { t: 180, x: 60, l1: [-3, -3], l2: [3, 3], a1: [-8, -4], a2: { at: 'sh2', dx: 3, dy: 24, bend: -1 } },
      { t: 180, x: 60, l1: [-3, -3], l2: [3, 3], a1: [92, 92], s: { a1: [0.95, 0.95] }, a2: { at: 'el1', dx: 1, dy: 2, bend: -1 } }
    ],
    cues: ['Bring one straight arm across your chest.', 'With the other hand, press it gently toward you just above the elbow.', 'Hold 30 seconds, then switch arms.']
  },
  triceps: {
    title: 'Overhead triceps stretch', view: 'front', d: 1200, hold: 1500,
    frames: [
      { t: 180, x: 60, l1: [-3, -3], l2: [3, 3], a1: [-8, -4], a2: { at: 'sh2', dx: 3, dy: 24, bend: 1 } },
      { t: 180, x: 60, l1: [-3, -3], l2: [3, 3], a1: [172, 28], a2: { at: 'el1', dx: 1, dy: 1, bend: 1 } }
    ],
    cues: ['Raise one arm and bend the elbow so the hand drops behind your head.', 'With the other hand, gently pull the elbow toward your head.', 'Hold 30 seconds, then switch arms.']
  },
  wrist: {
    title: 'Wrist and forearm stretch', d: 900, hold: 1200,
    frames: [
      { t: 180, x: 54, a1: [90, 90], h1: 180, a2: { at: 'ht1', dx: 0, dy: 0, bend: 1 } },
      { t: 180, x: 54, a1: [90, 90], h1: 0, a2: { at: 'ht1', dx: 0, dy: 0, bend: 1 } }
    ],
    cues: ['Hold one arm straight out in front.', 'With the other hand, pull the fingers back gently, then point them down and pull again.', 'About 15 seconds each way, then switch hands.']
  },
  squat: {
    title: 'Bodyweight squat', d: 1000, hold: 200,
    frames: [
      { ...STAND, ax: ['an1', 56], a1: [80, 88], a2: [80, 88] },
      { t: 148, ax: ['an1', 56], l1: [80, -26], l2: [80, -26], a1: [88, 92], a2: [88, 92] }
    ],
    cues: ['Feet shoulder width apart, toes slightly out.', 'Sit back and down until thighs are about level with the floor, chest up, heels down.', 'Push through the whole foot to stand. Hold a filled backpack when it gets easy.']
  },
  gobletsquat: {
    title: 'Goblet squat', d: 1000, hold: 200,
    props: [{ type: 'db', at: 'ha1' }],
    frames: [
      { ...STAND, ax: ['an1', 56], a1: { at: 'neck', dx: 6, dy: 8, bend: -1 }, a2: { at: 'neck', dx: 6, dy: 8, bend: -1 } },
      { t: 148, ax: ['an1', 56], l1: [80, -26], l2: [80, -26], a1: { at: 'neck', dx: 7, dy: 8, bend: -1 }, a2: { at: 'neck', dx: 7, dy: 8, bend: -1 } }
    ],
    cues: ['Hold a dumbbell upright against your chest with both hands.', 'Squat down between your knees, elbows inside the knees, chest up.', 'Stand up through the heels. For barbell squats, use a rack and ask for a spotter.']
  },
  revlunge: {
    title: 'Reverse lunge', d: 900, hold: 200,
    frames: [
      { ...STAND, ax: ['an2', 54], a1: { at: 'hip', dx: 2, dy: -2, bend: -1 }, a2: { at: 'hip', dx: 0, dy: -2, bend: -1 } },
      { t: 180, ax: ['an2', 54], l2: [76, -4], l1: [-24, -84], f1: 40, a1: { at: 'hip', dx: 2, dy: -2, bend: -1 }, a2: { at: 'hip', dx: 0, dy: -2, bend: -1 } }
    ],
    cues: ['Stand tall with hands on your hips.', 'Step one foot back and lower until the back knee nearly touches the floor.', 'Push through the front heel to come back. Do all reps on one leg, then the other.']
  },
  dblunge: {
    title: 'Dumbbell walking lunge', d: 900, hold: 200,
    props: [{ type: 'db', at: 'ha1' }, { type: 'db', at: 'ha2' }],
    frames: [
      { ...STAND, ax: ['an2', 46], a1: [2, 2], a2: [-2, -2] },
      { t: 180, ax: ['an2', 46], l1: [78, -4], l2: [-22, -84], f2: 40, a1: [2, 2], a2: [-2, -2] }
    ],
    cues: ['Hold a dumbbell in each hand, arms by your sides.', 'Step forward into a lunge, both knees at about 90 degrees, torso upright.', 'Push off the back foot and step through into the next lunge.']
  },
  bridge: {
    title: 'Single-leg glute bridge', d: 900, hold: 500,
    frames: [
      { t: -90, hd: -130, ax: ['an2', 72], on: ['hip', 'neck', 'an2'], l2: [146, 32], l1: [136, 136], a1: [86, 90], a2: [86, 90] },
      { t: -56, hd: -120, ax: ['an2', 72], on: ['neck', 'an2'], l2: [102, 2], l1: [124, 124], a1: [92, 90], a2: [92, 90] }
    ],
    cues: ['Lie on your back, one foot flat on the floor, the other leg straight up.', 'Push through the heel and lift your hips until the body is in a straight line.', 'Squeeze the glutes for a second at the top, then lower slowly.']
  },
  rdl: {
    title: 'Romanian deadlift', d: 1100, hold: 200,
    props: [{ type: 'db', at: 'ha1' }],
    frames: [
      { t: 180, ax: ['an1', 60], l1: [6, -4], l2: [6, -4], a1: [2, 2], a2: [2, 2] },
      { t: 102, ax: ['an1', 60], l1: [24, -6], l2: [24, -6], a1: [0, 0], a2: [0, 0] }
    ],
    cues: ['Hold the weights in front of your thighs, knees slightly bent.', 'Push your hips back and lower the weights along your legs with a flat back.', 'Stop when you feel the hamstrings stretch, then drive the hips forward to stand.']
  },
  pushup: {
    title: 'Push-up', d: 900, hold: 150,
    frames: [
      { t: 115, ax: ['to1', 20], on: ['to1'], l1: [-65, -65], l2: [-65, -65], f1: 20, f2: 20, a1: { x: 76, y: 0, bend: -1 }, a2: { x: 77, y: 0, bend: -1 } },
      { t: 99, ax: ['to1', 20], on: ['to1'], l1: [-81, -81], l2: [-81, -81], f1: 20, f2: 20, a1: { x: 76, y: 0, bend: -1 }, a2: { x: 77, y: 0, bend: -1 } }
    ],
    cues: ['Hands a little wider than the shoulders, body in one straight line.', 'Lower your chest to just above the floor, elbows at about 45 degrees.', 'Push back up. Drop to your knees if you cannot keep the body straight.']
  },
  bench: {
    title: 'Dumbbell bench press', d: 900, hold: 150,
    props: [{ type: 'bench', x1: 12, x2: 74, h: 18 }, { type: 'db', at: 'ha1' }],
    frames: [
      { t: -90, hd: -90, x: 50, hy: -21, l1: [96, -2], l2: [96, -2], a1: { at: 'neck', dx: 2, dy: -24, bend: 1 }, a2: { at: 'neck', dx: 2, dy: -24, bend: 1 } },
      { t: -90, hd: -90, x: 50, hy: -21, l1: [96, -2], l2: [96, -2], a1: { at: 'neck', dx: 2, dy: -8, bend: 1 }, a2: { at: 'neck', dx: 2, dy: -8, bend: 1 } }
    ],
    cues: ['Lie on a flat bench, feet on the floor, a dumbbell in each hand above your chest.', 'Lower the weights to the sides of your chest, elbows at about 45 degrees.', 'Press back up until the arms are straight. Keep your back on the bench.']
  },
  tablerow: {
    title: 'Table row', d: 900, hold: 150,
    props: [{ type: 'table', x1: 66, x2: 116, h: 50 }],
    frames: [
      { t: 115.5, ax: ['an1', 22], on: ['an1'], l1: [-64.5, -64.5], l2: [-64.5, -64.5], f1: 160, f2: 160, a1: { x: 75, y: -50, bend: -1 }, a2: { x: 76, y: -50, bend: -1 } },
      { t: 133.5, ax: ['an1', 22], on: ['an1'], l1: [-46.5, -46.5], l2: [-46.5, -46.5], f1: 160, f2: 160, a1: { x: 75, y: -50, bend: -1 }, a2: { x: 76, y: -50, bend: -1 } }
    ],
    cues: ['Lie under a sturdy table and grip its edge, heels on the floor, body straight.', 'Pull your chest up to the table, squeezing the shoulder blades together.', 'Lower slowly. A band row or doorway row works too.']
  },
  pulldown: {
    title: 'Lat pulldown and cable row', d: 900, hold: 150,
    props: [{ type: 'bench', x1: 34, x2: 62, h: 18 }, { type: 'cable', from: 'ha1', x: 54, y: -86 }, { type: 'pad', at: 'k1' }],
    frames: [
      { t: -174, x: 48, hy: -21, l1: [90, 0], l2: [90, 0], a1: { at: 'neck', dx: 6, dy: -24, bend: -1 }, a2: { at: 'neck', dx: 6, dy: -24, bend: -1 } },
      { t: -170, x: 48, hy: -21, l1: [90, 0], l2: [90, 0], a1: { at: 'neck', dx: 6, dy: -2, bend: -1 }, a2: { at: 'neck', dx: 6, dy: -2, bend: -1 } }
    ],
    cues: ['Sit with knees under the pad and grip the bar a little wider than shoulders.', 'Pull the bar to your upper chest, elbows down and back, chest up.', 'Return slowly. Then do the seated cable row: pull the handle to your belly, back straight.']
  },
  pike: {
    title: 'Pike push-up', d: 900, hold: 150,
    frames: [
      { t: 58, ax: ['an1', 30], on: ['an1'], l1: [-25, -25], l2: [-25, -25], f1: 60, f2: 60, a1: { x: 79, y: 0, bend: 1 }, a2: { x: 80, y: 0, bend: 1 } },
      { t: 42, ax: ['an1', 30], on: ['an1'], l1: [-28, -28], l2: [-28, -28], f1: 60, f2: 60, a1: { x: 79, y: 0, bend: 1 }, a2: { x: 80, y: 0, bend: 1 } }
    ],
    cues: ['Start in a push-up, then walk your feet in and lift the hips into an upside-down V.', 'Bend the elbows and lower the top of your head toward the floor between your hands.', 'Push back up. Keep the hips high the whole time.']
  },
  dbpress: {
    title: 'Dumbbell shoulder press', view: 'front', d: 900, hold: 150,
    props: [{ type: 'db', at: 'ha1', front: true }, { type: 'db', at: 'ha2', front: true }],
    frames: [
      { t: 180, x: 60, l1: [-6, -6], l2: [6, 6], a1: { at: 'sh1', dx: -4, dy: -3, bend: 1 }, a2: { at: 'sh2', dx: 4, dy: -3, bend: -1 } },
      { t: 180, x: 60, l1: [-6, -6], l2: [6, 6], a1: { at: 'sh1', dx: -2, dy: -24, bend: 1 }, a2: { at: 'sh2', dx: 2, dy: -24, bend: -1 } }
    ],
    cues: ['Hold the dumbbells at shoulder height, palms forward.', 'Press them straight up until the arms are almost straight. Do not arch your back.', 'Lower slowly back to the shoulders.']
  },
  calfstep: {
    title: 'Single-leg calf raise on a step', d: 800, hold: 250,
    props: [{ type: 'step', x1: 58, x2: 96, h: 9 }, { type: 'wall', x: 98 }],
    frames: [
      { t: 180, ax: ['to1', 63], on: ['to1'], gy: -9, l1: [0, 0], f1: 115, l2: [-8, -70], f2: 20, a1: [4, 8], a2: { x: 98, y: -70, bend: -1 } },
      { t: 180, ax: ['to1', 63], on: ['to1'], gy: -9, l1: [0, 0], f1: 45, l2: [-8, -70], f2: 20, a1: [4, 8], a2: { x: 98, y: -70, bend: -1 } }
    ],
    cues: ['Stand on the edge of a step on one foot, heel hanging off. Hold a wall.', 'Lower the heel below the step, then rise as high as you can onto the toes.', 'Pause at the top. Do all reps, then switch legs.']
  },
  calfmachine: {
    title: 'Calf raise machine', d: 800, hold: 250,
    props: [{ type: 'step', x1: 58, x2: 96, h: 9 }],
    frames: [
      { t: 180, ax: ['to1', 63], on: ['to1'], gy: -9, l1: [0, 0], f1: 115, l2: [0, 0], f2: 115, a1: { at: 'neck', dx: 3, dy: 2, bend: -1 }, a2: { at: 'neck', dx: 3, dy: 2, bend: -1 } },
      { t: 180, ax: ['to1', 63], on: ['to1'], gy: -9, l1: [0, 0], f1: 45, l2: [0, 0], f2: 45, a1: { at: 'neck', dx: 3, dy: 2, bend: -1 }, a2: { at: 'neck', dx: 3, dy: 2, bend: -1 } }
    ],
    cues: ['Shoulders under the pads, balls of the feet on the edge of the platform.', 'Lower the heels for a full stretch, then rise as high as you can.', 'Pause at the top, then lower slowly.']
  },
  plank: {
    title: 'Plank and side plank', d: 700,
    frames: [
      { t: 103, ax: ['to1', 22], on: ['to1'], l1: [-77, -77], l2: [-77, -77], f1: 20, f2: 20, a1: [0, 90], a2: [0, 90], hold: 2500 },
      { t: 103, ax: ['to1', 22], on: ['to1'], l1: [-77, -77], l2: [-77, -77], f1: 20, f2: 20, a1: [0, 90], a2: [180, 180], hold: 2500 }
    ],
    cues: ['Plank: forearms on the floor, elbows under the shoulders, body straight. Hold 30 to 45 seconds.', 'Side plank: turn onto one forearm, feet stacked, hips lifted. Hold 20 to 30 seconds each side.', 'Breathe normally and do not let the hips sag.']
  },
  woodchop: {
    title: 'Cable woodchop', view: 'front', d: 800, hold: 200,
    props: [{ type: 'cable', from: 'ha1', x: 8, y: -84 }],
    frames: [
      { t: 184, x: 62, l1: [-16, -12], l2: [16, 12], a1: { at: 'hip', dx: -24, dy: -44, bend: -1 }, a2: { at: 'hip', dx: -23, dy: -43, bend: 1 } },
      { t: 176, x: 62, l1: [-16, -12], l2: [16, 12], a1: { at: 'hip', dx: 16, dy: -4, bend: -1 }, a2: { at: 'hip', dx: 17, dy: -3, bend: 1 } }
    ],
    cues: ['Set the cable high. Stand side-on, feet wide, both hands on the handle.', 'Pull it down and across your body to the opposite hip, turning from the trunk.', 'Return slowly. Do all reps, then switch sides. Finish with a plank.']
  },
  extrot: {
    title: 'Band external rotation', view: 'front', d: 900, hold: 200,
    props: [{ type: 'band', from: 'ha1', x: 112, y: -40 }],
    frames: [
      { t: 180, x: 56, l1: [-4, -4], l2: [4, 4], a1: [0, 90], s: { a1: [0.95, 0.85] }, a2: [8, 4] },
      { t: 180, x: 56, l1: [-4, -4], l2: [4, 4], a1: [0, 0], s: { a1: [0.95, 0.12] }, a2: [8, 4], d: 450 },
      { t: 180, x: 56, l1: [-4, -4], l2: [4, 4], a1: [0, -90], s: { a1: [0.95, 0.85] }, a2: [8, 4] },
      { t: 180, x: 56, l1: [-4, -4], l2: [4, 4], a1: [0, 0], s: { a1: [0.95, 0.12] }, a2: [8, 4], d: 450 }
    ],
    cues: ['Tie a band at elbow height. Elbow tucked against your side, bent to 90 degrees.', 'Rotate the forearm outward, away from your belly, keeping the elbow at your side.', 'Return slowly. No band? Pull a towel apart with both hands in the same motion.']
  }
};
GUIDES.cableextrot = { ...GUIDES.extrot, title: 'Cable external rotation', props: [{ type: 'cable', from: 'ha1', x: 112, y: -40 }],
  cues: ['Set the cable at elbow height. Elbow tucked against your side, bent to 90 degrees.', 'Rotate the forearm outward, away from your belly, keeping the elbow at your side.', 'Use a light weight and return slowly.'] };

/* ---------- player ---------- */

const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export const playGuide = (host, id) => {
  const guide = GUIDES[id];
  if (!guide) return () => {};
  const { svg, parts } = buildSvg();
  svg.setAttribute('aria-label', `${guide.title}, animated`);
  host.replaceChildren(svg);
  let raf = 0;
  const start = performance.now();
  const frame = (now) => {
    drawPose(parts, guide, poseAt(guide, now - start));
    raf = requestAnimationFrame(frame);
  };
  if (reduceMotion()) {
    // Still pictures: step through the key frames slowly.
    let i = 0;
    const show = () => { drawPose(parts, guide, guide.frames[i % guide.frames.length]); i++; };
    show();
    const timer = setInterval(show, 1500);
    return () => clearInterval(timer);
  }
  raf = requestAnimationFrame(frame);
  return () => cancelAnimationFrame(raf);
};

// One still picture of a key frame (used for tests and previews).
export const stillSvg = (id, i = 0) => {
  const guide = GUIDES[id];
  const { svg, parts } = buildSvg();
  drawPose(parts, guide, guide.frames[i]);
  return svg;
};

/* ---------- the How-to sheet ---------- */

let stop = () => {};

const dialog = () => {
  let dlg = document.querySelector('#howto');
  if (dlg) return dlg;
  dlg = document.createElement('dialog');
  dlg.id = 'howto';
  dlg.className = 'sheet howto';
  dlg.innerHTML = `
    <div class="howto-fig" aria-live="off"></div>
    <h2 class="howto-title"></h2>
    <ol class="howto-cues"></ol>
    <div class="row end"><button type="button" class="primary" data-howto-close="1">Close</button></div>`;
  document.body.append(dlg);
  dlg.addEventListener('click', (e) => {
    if (e.target === dlg || e.target.closest('[data-howto-close]')) dlg.close();
  });
  dlg.addEventListener('close', () => { stop(); stop = () => {}; });
  return dlg;
};

export const openGuide = (id, label) => {
  const guide = GUIDES[id];
  if (!guide) return false;
  const dlg = dialog();
  dlg.querySelector('.howto-title').textContent = label || guide.title;
  dlg.querySelector('.howto-cues').replaceChildren(...guide.cues.map((c) => Object.assign(document.createElement('li'), { textContent: c })));
  dlg.showModal();
  stop();
  stop = playGuide(dlg.querySelector('.howto-fig'), id);
  return true;
};
