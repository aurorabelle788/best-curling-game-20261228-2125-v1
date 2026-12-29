// Granite & Glacier — an original, complete top-down curling game.
// You (Crimson) vs the Frost AI: 8 ends, 8 stones a side, hammer, real scoring.
// Physics: ice friction, rotation curl that bites late, elastic stone collisions,
// sweeping that cuts friction and curl. No libraries, no network, all art and
// sound generated in code. Deterministic ?seed= and ?shot= scenes for screenshots.

const W = 1280, H = 720;
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
const params = new URLSearchParams(location.search);
const SHOT = params.get('shot') || '';
let seed = (parseInt(params.get('seed') || '7', 10) >>> 0) || 7;
function rnd() { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; seed >>>= 0; return seed / 4294967296; }
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const lerp = (a, b, t) => a + (b - a) * t;
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

// ---- sheet geometry (logical px) ----
const SHEET = { x0: 64, x1: 1216, y0: 122, y1: 618, cy: 370 };
const HACK = { x: 158, y: SHEET.cy };
const HOUSE = { x: 1012, y: SHEET.cy, r12: 148, r8: 99, r4: 52, rBtn: 21 };
const HOG_FAR = 826, HOG_NEAR = 344, BACK_LINE = 1162, TEE = HOUSE.x;
const STONE_R = 17;
const FRICTION = 54;            // px/s^2 on unswept ice
const SWEPT_FRICTION = 29;      // while sweeping hard
const ENDS = 8, STONES_PER_END = 8;
const TEAMS = [
  { name: 'CRIMSON', short: 'YOU', color: '#d7263d', dark: '#8f1224', light: '#ff8296' },
  { name: 'FROST', short: 'CPU', color: '#0e7c86', dark: '#07454c', light: '#5fd4dd' },
];
const DIFFS = [
  { name: 'Club', aimErr: 0.020, weightErr: 26 },
  { name: 'Provincial', aimErr: 0.011, weightErr: 15 },
  { name: 'World', aimErr: 0.0055, weightErr: 8 },
];

// ---- match state ----
const G = {
  mode: 'title',            // title | aim | charge | run | ai | endSummary | matchEnd
  difficulty: 1, end: 1, hammer: 1, // Frost starts with hammer? No: player throws last first end is kinder -> hammer=0? set in newMatch
  scores: [[], []], totals: [0, 0],
  stones: [],               // {x,y,vx,vy,team,spin,angle,moving,dead,id}
  thrown: [0, 0], turnTeam: 1, active: null,
  aimAngle: 0, curl: 0.55, power: 0, chargeDir: 1,
  sweep: 0, sweepHeat: 0, trail: [], particles: [], floaters: [],
  message: '', commentary: [], paused: false, help: false, muted: false,
  fast: false, time: 0, aiTimer: 0, endResult: null, shotLabel: '',
  mouse: { x: 900, y: 370, down: false, moved: 0 },
  keys: {}, winner: -1, lastShotInfo: '',
};
let stoneId = 0;

function say(text) {
  G.commentary.unshift(text);
  G.commentary = G.commentary.slice(0, 4);
  if (statusEl) statusEl.textContent = text;
}
function newMatch() {
  G.end = 1; G.hammer = 0; G.scores = [[], []]; G.totals = [0, 0]; G.winner = -1;
  G.commentary = [];
  startEnd();
  say('Welcome to Granite & Glacier. You hold the hammer in end 1 — last stone advantage!');
}
function startEnd() {
  G.stones = []; G.thrown = [0, 0]; G.active = null; G.trail = []; G.particles = [];
  G.endResult = null;
  // Team without hammer throws first.
  G.turnTeam = 1 - G.hammer;
  beginTurn();
}
function stonesLeft(team) { return STONES_PER_END - G.thrown[team]; }
function beginTurn() {
  G.power = 0; G.sweep = 0; G.sweepHeat = 0;
  if (G.turnTeam === 0) {
    G.mode = 'aim';
    G.aimAngle = Math.atan2(HOUSE.y - HACK.y, HOUSE.x - HACK.x);
    G.shotLabel = suggestShot();
    G.message = `End ${G.end} · Your stone ${G.thrown[0] + 1} of ${STONES_PER_END}${G.hammer === 0 && stonesLeft(0) === 1 ? ' — HAMMER stone!' : ''}`;
  } else {
    G.mode = 'ai'; G.aiTimer = 1.1;
    G.message = `End ${G.end} · Frost is reading the ice…`;
  }
}
function suggestShot() {
  const mine = liveStones(0), theirs = liveStones(1);
  const best = closestStone();
  if (!best) return 'Draw to the button';
  if (best.team === 1 && dist(best, HOUSE) < HOUSE.r8) return 'Takeout — remove their counter';
  if (mine.length && best.team === 0 && dist(best, HOUSE) < HOUSE.r4) return 'Guard your shot stone';
  if (theirs.length > mine.length + 1) return 'Freeze / draw behind cover';
  return 'Draw into the house';
}
function liveStones(team) { return G.stones.filter(s => !s.dead && (team === undefined || s.team === team)); }
function closestStone() {
  let best = null, bd = 1e9;
  for (const s of liveStones()) { const d = dist(s, HOUSE); if (d < bd) { bd = d; best = s; } }
  return best && bd <= HOUSE.r12 + STONE_R ? best : null;
}
// Current counting stones if the end stopped now: {team, points} or null (blank).
function countingNow() {
  const inHouse = liveStones().filter(s => dist(s, HOUSE) <= HOUSE.r12 + STONE_R)
    .sort((a, b) => dist(a, HOUSE) - dist(b, HOUSE));
  if (!inHouse.length) return null;
  const team = inHouse[0].team;
  let points = 0;
  for (const s of inHouse) { if (s.team === team) points++; else break; }
  return { team, points };
}

// ---- audio: all synthesized, created on first user gesture ----
let AC = null;
function audio() {
  if (!AC) { try { AC = new (window.AudioContext || window.webkitAudioContext)(); } catch { AC = null; } }
  if (AC && AC.state === 'suspended') AC.resume();
  return AC;
}
function tone(freq, dur, type = 'sine', gain = 0.12, slideTo = 0) {
  if (G.muted || SHOT) return;
  const ac = audio(); if (!ac) return;
  const o = ac.createOscillator(), g = ac.createGain();
  o.type = type; o.frequency.value = freq;
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, ac.currentTime + dur);
  g.gain.setValueAtTime(gain, ac.currentTime);
  g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + dur);
  o.connect(g).connect(ac.destination); o.start(); o.stop(ac.currentTime + dur);
}
function noiseBurst(dur, gain, freq) {
  if (G.muted || SHOT) return;
  const ac = audio(); if (!ac) return;
  const n = Math.floor(ac.sampleRate * dur), buf = ac.createBuffer(1, n, ac.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
  const src = ac.createBufferSource(); src.buffer = buf;
  const f = ac.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = 0.8;
  const g = ac.createGain(); g.gain.value = gain;
  src.connect(f).connect(g).connect(ac.destination); src.start();
}
const sfx = {
  release() { noiseBurst(0.35, 0.10, 500); },
  clack(v) { tone(1900 + v * 4, 0.09, 'triangle', clamp(0.05 + v / 900, 0.05, 0.22)); noiseBurst(0.06, 0.12, 2600); },
  sweep() { noiseBurst(0.16, 0.05, 1400); },
  score() { [523, 659, 784].forEach((f, i) => setTimeout(() => tone(f, 0.35, 'sine', 0.11), i * 110)); },
  concede() { [392, 330, 262].forEach((f, i) => setTimeout(() => tone(f, 0.35, 'sine', 0.09), i * 120)); },
  ui() { tone(880, 0.07, 'sine', 0.06); },
};

// ---- input ----
function toLogical(e) {
  const r = canvas.getBoundingClientRect();
  const scale = Math.min(r.width / W, r.height / H);
  const ox = (r.width - W * scale) / 2, oy = (r.height - H * scale) / 2;
  return { x: (e.clientX - r.left - ox) / scale, y: (e.clientY - r.top - oy) / scale };
}
canvas.addEventListener('pointermove', e => {
  const p = toLogical(e);
  G.mouse.moved += Math.hypot(p.x - G.mouse.x, p.y - G.mouse.y);
  G.mouse.x = p.x; G.mouse.y = p.y;
  if (G.mode === 'aim' || G.mode === 'charge') {
    G.aimAngle = clamp(Math.atan2(p.y - HACK.y, Math.max(60, p.x - HACK.x)), -0.34, 0.34);
  }
});
canvas.addEventListener('pointerdown', e => {
  audio(); const p = toLogical(e); G.mouse.x = p.x; G.mouse.y = p.y; G.mouse.down = true;
  pressAction();
});
window.addEventListener('pointerup', () => { G.mouse.down = false; releaseAction(); });
window.addEventListener('keydown', e => {
  if (e.repeat) { G.keys[e.code] = true; return; }
  G.keys[e.code] = true; audio();
  const k = e.code;
  if (k === 'KeyM') { G.muted = !G.muted; say(G.muted ? 'Sound off.' : 'Sound on.'); }
  if (k === 'KeyF') { G.fast = !G.fast; say(G.fast ? 'Fast-forward on.' : 'Normal speed.'); }
  if (k === 'KeyH') G.help = !G.help;
  if (k === 'KeyP' || k === 'Escape') { if (G.mode !== 'title') G.paused = !G.paused; }
  if (k === 'KeyR' && G.mode !== 'title') { newMatch(); say('Match restarted. Fresh ice, end 1.'); }
  if (k === 'Digit1') G.difficulty = 0;
  if (k === 'Digit2') G.difficulty = 1;
  if (k === 'Digit3') G.difficulty = 2;
  if (k === 'Space' || k === 'Enter') { e.preventDefault(); pressAction(); }
  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(k)) e.preventDefault();
});
window.addEventListener('keyup', e => {
  G.keys[e.code] = false;
  if (e.code === 'Space') releaseAction();
});
function pressAction() {
  if (G.help) { G.help = false; return; }
  if (G.paused) { G.paused = false; return; }
  if (G.mode === 'title') { newMatch(); sfx.ui(); say('End 1 — Frost throws first, you hold the hammer. Good curling!'); return; }
  if (G.mode === 'aim') { G.mode = 'charge'; G.power = 0; G.chargeDir = 1; }
  else if (G.mode === 'endSummary') { advanceEnd(); }
  else if (G.mode === 'matchEnd') { G.mode = 'title'; }
}
function releaseAction() {
  if (G.mode === 'charge') deliver(0, G.aimAngle, powerToSpeed(G.power), G.curl);
}
function powerToSpeed(p) { return 185 + p * 285; } // 185..470 px/s
function speedToPower(v) { return clamp((v - 185) / 285, 0, 1); }

// ---- delivery & physics ----
function deliver(team, angle, speed, curl) {
  const s = {
    id: ++stoneId, team, x: HACK.x, y: HACK.y,
    vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
    spin: curl, angle: rnd() * 6.28, moving: true, dead: false,
    crossedHog: false, touched: false, born: G.time,
  };
  G.stones.push(s); G.active = s; G.thrown[team]++;
  G.mode = 'run'; G.trail = []; G.sweep = 0; G.sweepHeat = 0;
  sfx.release();
}
function physics(dt) {
  const sub = 4, h = dt / sub;
  for (let i = 0; i < sub; i++) stepPhysics(h);
}
function stepPhysics(dt) {
  const moving = G.stones.filter(s => s.moving && !s.dead);
  for (const s of moving) {
    const speed = Math.hypot(s.vx, s.vy);
    if (speed < 4) { s.vx = 0; s.vy = 0; s.moving = false; continue; }
    const isActive = s === G.active;
    const sweeping = isActive && G.sweep > 0.25;
    const fric = sweeping ? lerp(FRICTION, SWEPT_FRICTION, G.sweep) : FRICTION;
    // Curl: lateral acceleration, weak at release speed, biting as the stone slows;
    // sweeping straightens it. Sign follows the chosen rotation.
    const bite = clamp(1.15 - speed / 330, 0.12, 1);
    const lat = s.spin * 17 * bite * (sweeping ? 1 - 0.65 * G.sweep : 1);
    const px = -s.vy / speed, py = s.vx / speed;
    s.vx += px * lat * dt; s.vy += py * lat * dt;
    const ns = Math.max(0, speed - fric * dt);
    const cur = Math.hypot(s.vx, s.vy) || 1;
    s.vx *= ns / cur; s.vy *= ns / cur;
    s.x += s.vx * dt; s.y += s.vy * dt;
    s.angle += s.spin * dt * 1.6;
    if (s.x > HOG_FAR) s.crossedHog = true;
    // Sheet edges: stones leaving the playing surface are out.
    if (s.y < SHEET.y0 + STONE_R * 0.4 || s.y > SHEET.y1 - STONE_R * 0.4 || s.x > SHEET.x1 - 6) {
      if (speed > 30) { s.dead = true; s.moving = false; spawnIce(s.x, s.y, 10); }
    }
  }
  // Elastic collisions (equal masses, slight energy loss, spin transfer).
  const live = liveStones();
  for (let i = 0; i < live.length; i++) for (let j = i + 1; j < live.length; j++) {
    const a = live[i], b = live[j];
    const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy), min = STONE_R * 2;
    if (d === 0 || d >= min) continue;
    const nx = dx / d, ny = dy / d, overlap = (min - d) / 2;
    a.x -= nx * overlap; a.y -= ny * overlap; b.x += nx * overlap; b.y += ny * overlap;
    const rvn = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
    if (rvn >= 0) continue;
    const rest = 0.92, imp = -(1 + rest) * rvn / 2;
    a.vx -= imp * nx; a.vy -= imp * ny; b.vx += imp * nx; b.vy += imp * ny;
    a.moving = Math.hypot(a.vx, a.vy) > 4; b.moving = Math.hypot(b.vx, b.vy) > 4;
    a.touched = b.touched = true;
    b.spin += a.spin * 0.25; a.spin *= 0.7;
    const impact = Math.abs(rvn);
    if (impact > 18) { sfx.clack(impact); spawnIce((a.x + b.x) / 2, (a.y + b.y) / 2, 6); }
  }
  // Brush trail follows the active stone.
  const a = G.active;
  if (a && a.moving && !a.dead) {
    G.trail.push({ x: a.x, y: a.y, life: 1, sweep: G.sweep });
    if (G.trail.length > 220) G.trail.shift();
    if (G.sweep > 0.3 && rnd() < 0.7) spawnIce(a.x + 26, a.y + (rnd() - 0.5) * 44, 2);
  }
}
function spawnIce(x, y, n) {
  for (let i = 0; i < n; i++) G.particles.push({
    x, y, vx: (rnd() - 0.5) * 90, vy: (rnd() - 0.5) * 90, life: 0.5 + rnd() * 0.5, r: 1 + rnd() * 2.4,
  });
}
function settleShot() {
  const a = G.active;
  if (a && !a.dead) {
    if (!a.crossedHog && !a.touched) {
      a.dead = true;
      say(a.team === 0 ? 'Hogged! Your stone never crossed the far hog line — removed.' : 'Frost hogs it — stone removed. A gift!');
    } else if (a.x - STONE_R > BACK_LINE) {
      a.dead = true;
      say(a.team === 0 ? 'Through the house and past the back line — removed.' : 'Frost slides through — removed.');
    }
  }
  // Any stone knocked past the back line or off the sheet is out too.
  for (const s of liveStones()) {
    if (s.x - STONE_R > BACK_LINE || s.y < SHEET.y0 + 4 || s.y > SHEET.y1 - 4) s.dead = true;
  }
  G.active = null; G.sweep = 0;
  describePosition();
  if (G.thrown[0] >= STONES_PER_END && G.thrown[1] >= STONES_PER_END) finishEnd();
  else { G.turnTeam = 1 - G.turnTeam; beginTurn(); }
}
function describePosition() {
  const c = countingNow();
  if (!c) { G.lastShotInfo = 'House is empty — blank end brewing.'; return; }
  G.lastShotInfo = c.team === 0
    ? `You count ${c.points} as it lies.` : `Frost counts ${c.points} as it lies.`;
}
function finishEnd() {
  const c = countingNow();
  const scored = [0, 0];
  if (c) scored[c.team] = c.points;
  G.scores[0].push(scored[0]); G.scores[1].push(scored[1]);
  G.totals[0] += scored[0]; G.totals[1] += scored[1];
  // Hammer: scoring team gives it up; blank end keeps it.
  const prevHammer = G.hammer;
  if (c) G.hammer = 1 - c.team;
  G.endResult = { scored, blank: !c, prevHammer, counting: c };
  G.mode = 'endSummary';
  if (!c) say(`End ${G.end} blanked. Hammer stays with ${TEAMS[G.hammer].name}.`);
  else if (c.team === 0) { say(`You score ${c.points} in end ${G.end}! Frost takes the hammer.`); sfx.score(); }
  else { say(`Frost scores ${c.points} in end ${G.end}. Hammer comes to you.`); sfx.concede(); }
  G.message = `End ${G.end} complete`;
}
function advanceEnd() {
  if (G.end >= ENDS) {
    if (G.totals[0] === G.totals[1]) { // extra end, hammer to team that scored last / non-scorer logic simplified
      G.end++; say('Tied after 8! Extra end — winner takes the match.');
      startEnd(); return;
    }
    G.winner = G.totals[0] > G.totals[1] ? 0 : 1;
    G.mode = 'matchEnd';
    if (G.winner === 0) sfx.score(); else sfx.concede();
    return;
  }
  G.end++; startEnd();
}

// ---- Frost AI: reads the house, picks draw / guard / takeout / freeze ----
function aiShoot() {
  const diff = DIFFS[G.difficulty];
  const mine = liveStones(1), theirs = liveStones(0);
  const counting = countingNow();
  const myBest = mine.filter(s => dist(s, HOUSE) <= HOUSE.r12 + STONE_R)
    .sort((a, b) => dist(a, HOUSE) - dist(b, HOUSE))[0];
  const theirBest = theirs.filter(s => dist(s, HOUSE) <= HOUSE.r12 + STONE_R)
    .sort((a, b) => dist(a, HOUSE) - dist(b, HOUSE))[0];
  let target = { x: HOUSE.x, y: HOUSE.y }, arriveSpeed = 0, label = 'draw to the button';
  const lastStone = stonesLeft(1) === 1;
  if (theirBest && counting && counting.team === 0 && (dist(theirBest, HOUSE) < HOUSE.r8 || lastStone)) {
    // Takeout: hit their counter nose-on with pace.
    target = { x: theirBest.x, y: theirBest.y }; arriveSpeed = 150; label = 'takeout on your counter';
  } else if (myBest && counting && counting.team === 1 && dist(myBest, HOUSE) < HOUSE.r4 && stonesLeft(1) > 1) {
    target = { x: myBest.x - 150, y: myBest.y + (rnd() - 0.5) * 30 }; label = 'guard in front';
  } else if (theirBest && myBest) {
    target = { x: HOUSE.x + (rnd() - 0.5) * 60, y: HOUSE.y + (rnd() - 0.5) * 90 }; label = 'draw for shot';
  } else if (theirs.length && !mine.length && stonesLeft(1) <= 2) {
    target = { x: HOUSE.x - 40, y: HOUSE.y + (rnd() - 0.5) * 70 }; label = 'draw behind the guard line';
  } else {
    target = { x: HOUSE.x + (rnd() - 0.5) * 90, y: HOUSE.y + (rnd() - 0.5) * 110 };
    label = mine.length ? 'draw to count another' : 'opening draw';
  }
  // Solve weight: v^2 = arrive^2 + 2*friction*distance. Curl choice + aim compensation.
  const d = Math.hypot(target.x - HACK.x, target.y - HACK.y);
  const curl = (rnd() < 0.5 ? -1 : 1) * (0.35 + rnd() * 0.5);
  const drift = curl * 46; // expected lateral curl over the run (px), aim off against it
  const aimPoint = { x: target.x, y: target.y - drift };
  let angle = Math.atan2(aimPoint.y - HACK.y, aimPoint.x - HACK.x);
  let speed = Math.sqrt(arriveSpeed * arriveSpeed + 2 * FRICTION * d);
  // Skill error (gaussian-ish).
  const gauss = () => (rnd() + rnd() + rnd() - 1.5) / 1.5;
  angle += gauss() * diff.aimErr;
  speed += gauss() * diff.weightErr;
  G.shotLabel = 'Frost: ' + label;
  say(`Frost plays a ${label}.`);
  deliver(1, angle, clamp(speed, 190, 465), curl);
}

// ---- rendering ----
function rr(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function text(str, x, y, size, color, align = 'left', weight = 700, font = 'system-ui, sans-serif') {
  ctx.fillStyle = color; ctx.font = `${weight} ${size}px ${font}`;
  ctx.textAlign = align; ctx.textBaseline = 'middle'; ctx.fillText(str, x, y);
}
// Deterministic pebble field so the ice looks the same every load.
const pebbles = [];
{ let s = 1234567; const r = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let i = 0; i < 2600; i++) pebbles.push({ x: SHEET.x0 + r() * (SHEET.x1 - SHEET.x0), y: SHEET.y0 + r() * (SHEET.y1 - SHEET.y0), r: 0.6 + r() * 1.7, a: 0.05 + r() * 0.16 }); }
const crowd = [];
{ let s = 987654; const r = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const cols = ['#e8b4b8', '#a8c8ec', '#f2d492', '#b5dfc0', '#d9c2e9', '#f4f1ea', '#e88f67'];
  for (let i = 0; i < 340; i++) crowd.push({ x: 30 + r() * 1220, y: r() < 0.5 ? 8 + r() * 26 : 686 + r() * 26, c: cols[(r() * cols.length) | 0], r: 3 + r() * 3 }); }

function drawBackground() {
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#0d2038'); g.addColorStop(0.5, '#12304f'); g.addColorStop(1, '#0a1a2e');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  // Arena crowd bands + boards.
  for (const c of crowd) { ctx.fillStyle = c.c; ctx.globalAlpha = 0.75; ctx.beginPath(); ctx.arc(c.x, c.y, c.r, 0, 6.29); ctx.fill(); }
  ctx.globalAlpha = 1;
  ctx.fillStyle = '#f4f7fa'; ctx.fillRect(0, 40, W, 34); ctx.fillRect(0, 646, W, 34);
  const ads = ['GRANITE & GLACIER', 'PEBBLE ICE Co.', 'SWEEP HARD!', 'HAMMER TIME', 'BUTTON OR BUST', 'FROSTY BEVERAGES'];
  for (let i = 0; i < 6; i++) {
    const x = 108 + i * 212;
    text(ads[i], x, 57, 17, i % 2 ? '#0e7c86' : '#d7263d', 'center', 900);
    text(ads[(i + 3) % 6], x, 663, 17, i % 2 ? '#d7263d' : '#0e7c86', 'center', 900);
  }
}
function drawSheet() {
  // Ice slab with soft shadow.
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.55)'; ctx.shadowBlur = 26; ctx.shadowOffsetY = 8;
  const g = ctx.createLinearGradient(SHEET.x0, 0, SHEET.x1, 0);
  g.addColorStop(0, '#dceef8'); g.addColorStop(0.55, '#eef7fc'); g.addColorStop(1, '#d4e9f6');
  ctx.fillStyle = g; rr(SHEET.x0, SHEET.y0, SHEET.x1 - SHEET.x0, SHEET.y1 - SHEET.y0, 18); ctx.fill();
  ctx.restore();
  ctx.save(); rr(SHEET.x0, SHEET.y0, SHEET.x1 - SHEET.x0, SHEET.y1 - SHEET.y0, 18); ctx.clip();
  // Pebble texture + faint skate/sweep sheen bands.
  for (const p of pebbles) { ctx.fillStyle = `rgba(120,165,200,${p.a})`; ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 6.29); ctx.fill(); }
  ctx.fillStyle = 'rgba(255,255,255,0.20)';
  ctx.fillRect(SHEET.x0, SHEET.cy - 70, SHEET.x1 - SHEET.x0, 26);
  ctx.fillRect(SHEET.x0, SHEET.cy + 48, SHEET.x1 - SHEET.x0, 18);
  // Centre line, hog lines, back line, tee line.
  ctx.strokeStyle = 'rgba(30,80,130,0.55)'; ctx.lineWidth = 2.5;
  line(SHEET.x0 + 8, SHEET.cy, SHEET.x1 - 8, SHEET.cy);
  ctx.strokeStyle = '#c0392b'; ctx.lineWidth = 7;
  line(HOG_NEAR, SHEET.y0 + 6, HOG_NEAR, SHEET.y1 - 6);
  line(HOG_FAR, SHEET.y0 + 6, HOG_FAR, SHEET.y1 - 6);
  ctx.strokeStyle = 'rgba(30,80,130,0.8)'; ctx.lineWidth = 3;
  line(BACK_LINE, SHEET.y0 + 6, BACK_LINE, SHEET.y1 - 6);
  line(TEE, SHEET.y0 + 6, TEE, SHEET.y1 - 6);
  text('HOG LINE', HOG_FAR, SHEET.y0 + 22, 13, '#c0392b', 'center', 900);
  text('BACK LINE', BACK_LINE, SHEET.y1 - 20, 12, '#1e5082', 'center', 900);
  // House: 12 / 8 / 4 foot rings + button.
  ring(HOUSE.r12, '#2b6cb0'); ring(HOUSE.r8, '#ffffff'); ring(HOUSE.r4, '#c53030'); ring(HOUSE.rBtn, '#ffffff');
  ctx.strokeStyle = 'rgba(20,50,90,0.35)'; ctx.lineWidth = 1.5;
  for (const r of [HOUSE.r12, HOUSE.r8, HOUSE.r4]) { ctx.beginPath(); ctx.arc(HOUSE.x, HOUSE.y, r, 0, 6.29); ctx.stroke(); }
  text('12', HOUSE.x - HOUSE.r12 + 16, HOUSE.y - 12, 14, '#ffffff', 'center', 900);
  text('8', HOUSE.x - HOUSE.r8 + 14, HOUSE.y - 12, 14, '#2b6cb0', 'center', 900);
  text('4', HOUSE.x - HOUSE.r4 + 13, HOUSE.y - 11, 13, '#ffffff', 'center', 900);
  // Hacks at the delivery end.
  for (const dy of [-26, 26]) {
    ctx.fillStyle = '#33475e'; rr(HACK.x - 34, HACK.y + dy - 7, 40, 14, 5); ctx.fill();
    ctx.fillStyle = '#5b7a99'; rr(HACK.x - 34, HACK.y + dy - 7, 40, 5, 3); ctx.fill();
  }
  text('HACK', HACK.x - 14, HACK.y + 62, 12, '#486581', 'center', 900);
  // Brush trail under the stones.
  drawTrail();
  ctx.restore();
  ctx.strokeStyle = 'rgba(90,140,190,0.7)'; ctx.lineWidth = 2;
  rr(SHEET.x0, SHEET.y0, SHEET.x1 - SHEET.x0, SHEET.y1 - SHEET.y0, 18); ctx.stroke();
}
function line(x1, y1, x2, y2) { ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); }
function ring(r, color) { ctx.fillStyle = color; ctx.beginPath(); ctx.arc(HOUSE.x, HOUSE.y, r, 0, 6.29); ctx.fill(); }
function drawTrail() {
  if (G.trail.length < 2) return;
  for (let i = 1; i < G.trail.length; i++) {
    const a = G.trail[i - 1], b = G.trail[i];
    const t = i / G.trail.length;
    ctx.strokeStyle = b.sweep > 0.3 ? `rgba(255,190,60,${0.10 + 0.34 * t})` : `rgba(140,185,225,${0.30 * t})`;
    ctx.lineWidth = b.sweep > 0.3 ? 34 : 14;
    ctx.lineCap = 'round';
    line(a.x, a.y, b.x, b.y);
    if (b.sweep > 0.3) { ctx.strokeStyle = `rgba(214,140,30,${0.35 * t})`; ctx.lineWidth = 3; line(a.x, a.y - 11, b.x, b.y - 11); line(a.x, a.y + 11, b.x, b.y + 11); }
  }
  // Brushed sheen sparkles along the swept path.
  const last = G.trail[G.trail.length - 1];
  if (last && last.sweep > 0.3) {
    ctx.fillStyle = 'rgba(255,220,120,0.9)';
    for (let i = 0; i < 14; i++) {
      const p = G.trail[Math.max(0, G.trail.length - 1 - ((i * 7) % 40))];
      ctx.beginPath(); ctx.arc(p.x + Math.sin(i * 39.7) * 15, p.y + Math.cos(i * 27.3) * 15, 1.8, 0, 6.29); ctx.fill();
    }
  }
}
function drawStone(s) {
  const t = TEAMS[s.team];
  ctx.save(); ctx.translate(s.x, s.y);
  ctx.fillStyle = 'rgba(20,50,90,0.30)';
  ctx.beginPath(); ctx.ellipse(3, 6, STONE_R + 2, STONE_R * 0.82, 0, 0, 6.29); ctx.fill();
  // Granite body.
  const g = ctx.createRadialGradient(-6, -7, 3, 0, 0, STONE_R + 2);
  g.addColorStop(0, '#f2f4f6'); g.addColorStop(0.55, '#c9d2da'); g.addColorStop(1, '#8d9aa7');
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, STONE_R, 0, 6.29); ctx.fill();
  ctx.strokeStyle = '#5f6f7f'; ctx.lineWidth = 1.6; ctx.stroke();
  // Speckle (deterministic per stone).
  ctx.fillStyle = 'rgba(70,85,100,0.5)';
  for (let i = 0; i < 9; i++) {
    const a = s.id * 2.39 + i * 2.4, r = 4 + ((s.id * 7 + i * 5) % 11);
    ctx.beginPath(); ctx.arc(Math.cos(a) * r, Math.sin(a) * r, 1.1, 0, 6.29); ctx.fill();
  }
  // Coloured band + handle, rotating with the stone's spin.
  ctx.strokeStyle = t.color; ctx.lineWidth = 5;
  ctx.beginPath(); ctx.arc(0, 0, STONE_R - 3.5, 0, 6.29); ctx.stroke();
  ctx.rotate(s.angle);
  ctx.fillStyle = t.dark; rr(-11, -4.5, 22, 9, 4.5); ctx.fill();
  ctx.fillStyle = t.color; rr(-11, -4.5, 22, 5.5, 3); ctx.fill();
  ctx.fillStyle = '#e8edf2'; ctx.beginPath(); ctx.arc(0, 0, 3.4, 0, 6.29); ctx.fill();
  ctx.restore();
  // Shot-stone crown marker.
  const best = closestStone();
  if (best === s && G.mode !== 'title') {
    ctx.fillStyle = '#f6b73c';
    ctx.beginPath();
    ctx.moveTo(s.x - 9, s.y - STONE_R - 13); ctx.lineTo(s.x - 4, s.y - STONE_R - 5);
    ctx.lineTo(s.x, s.y - STONE_R - 14); ctx.lineTo(s.x + 4, s.y - STONE_R - 5);
    ctx.lineTo(s.x + 9, s.y - STONE_R - 13); ctx.lineTo(s.x + 7, s.y - STONE_R - 2);
    ctx.lineTo(s.x - 7, s.y - STONE_R - 2); ctx.closePath(); ctx.fill();
  }
}
function drawSweeper(x, y, team, phase, flip) {
  // Top-down curler: shoulders, head, broom scrubbing ahead of the stone.
  const t = TEAMS[team], scrub = Math.sin(G.time * 16 + phase) * 13;
  ctx.save(); ctx.translate(x, y); ctx.scale(1.3, 1.3 * flip);
  ctx.fillStyle = 'rgba(20,50,90,0.25)';
  ctx.beginPath(); ctx.ellipse(2, 5, 17, 12, 0, 0, 6.29); ctx.fill();
  // Broom shaft + brush head on the ice.
  ctx.strokeStyle = '#7a5230'; ctx.lineWidth = 4; ctx.lineCap = 'round';
  line(4, 6, 34, 20 + scrub * 0.4);
  ctx.save(); ctx.translate(38, 22 + scrub * 0.4); ctx.rotate(0.5);
  ctx.fillStyle = '#f6b73c'; rr(-5, -17, 10, 34, 4); ctx.fill();
  ctx.fillStyle = '#d98e1f'; for (let i = -14; i <= 14; i += 5) ctx.fillRect(-5, i, 10, 2);
  ctx.restore();
  // Body: team jacket, head with cap.
  ctx.fillStyle = t.color; ctx.beginPath(); ctx.ellipse(0, 0, 15, 12, 0, 0, 6.29); ctx.fill();
  ctx.fillStyle = t.dark; ctx.beginPath(); ctx.ellipse(-3, 0, 10, 12, 0, 0, 6.29); ctx.fill();
  ctx.fillStyle = '#f0c8a0'; ctx.beginPath(); ctx.arc(3, 0, 7.5, 0, 6.29); ctx.fill();
  ctx.fillStyle = t.dark; ctx.beginPath(); ctx.arc(1.5, 0, 7.5, -1.9, 1.9); ctx.fill();
  // Arms to the broom.
  ctx.strokeStyle = t.color; ctx.lineWidth = 6;
  line(6, -7, 22, 8 + scrub * 0.25); line(6, 8, 15, 13 + scrub * 0.25);
  ctx.restore();
}
function drawDeliveryAndSweepers() {
  const a = G.active;
  if ((G.mode === 'aim' || G.mode === 'charge') && G.turnTeam === 0) {
    // Thrower in the hack + stone ready + predicted line.
    drawSweeper(HACK.x - 52, HACK.y - 44, 0, 0, 1);
    drawStone({ id: 999, team: 0, x: HACK.x, y: HACK.y, angle: G.time * G.curl, dead: false });
    drawAimGuide();
  }
  if (a && a.moving && !a.dead) {
    const sp = Math.hypot(a.vx, a.vy) || 1, ux = a.vx / sp, uy = a.vy / sp;
    const sweepingNow = G.sweep > 0.15 || a.team === 1;
    if (sweepingNow) {
      drawSweeper(a.x + ux * 6 - uy * 46, a.y + uy * 6 + ux * 46, a.team, 0, 1);
      drawSweeper(a.x - ux * 34 + uy * 46, a.y - uy * 34 - ux * 46, a.team, 2.4, -1);
    } else {
      // Sweepers gliding alongside, brooms up, ready.
      drawSweeper(a.x - ux * 20 - uy * 52, a.y - uy * 20 + ux * 52, a.team, 0, 1);
      drawSweeper(a.x - ux * 58 + uy * 52, a.y - uy * 58 - ux * 52, a.team, 2.4, -1);
    }
  }
}
function drawAimGuide() {
  // Simulate the delivery at current curl and a reference weight to show curl shape.
  const speed = G.mode === 'charge' ? powerToSpeed(Math.max(G.power, 0.12)) : 318;
  let x = HACK.x, y = HACK.y, vx = Math.cos(G.aimAngle) * speed, vy = Math.sin(G.aimAngle) * speed;
  ctx.fillStyle = 'rgba(215,38,61,0.85)';
  for (let i = 0; i < 260; i++) {
    const sp = Math.hypot(vx, vy); if (sp < 5) break;
    const bite = clamp(1.15 - sp / 330, 0.12, 1);
    const lat = G.curl * 17 * bite;
    vx += (-vy / sp) * lat * 0.045; vy += (vx / sp) * lat * 0.045;
    const ns = Math.max(0, sp - FRICTION * 0.045), cur = Math.hypot(vx, vy) || 1;
    vx *= ns / cur; vy *= ns / cur; x += vx * 0.045; y += vy * 0.045;
    if (i % 4 === 0) { ctx.beginPath(); ctx.arc(x, y, 3.2 - i / 160, 0, 6.29); ctx.fill(); }
    if (x > SHEET.x1 - 10) break;
  }
  // Predicted resting marker.
  ctx.strokeStyle = '#d7263d'; ctx.lineWidth = 2.5;
  ctx.beginPath(); ctx.arc(x, y, STONE_R + 3, 0, 6.29); ctx.stroke();
  text('predicted rest (unswept)', clamp(x, 180, 1090), y - STONE_R - 16, 12, '#8f1224', 'center', 800);
}

function drawHUD() {
  // Top scoreboard bar.
  ctx.fillStyle = 'rgba(8,24,42,0.92)'; rr(64, 76, 1152, 42, 10); ctx.fill();
  ctx.strokeStyle = 'rgba(140,190,235,0.5)'; ctx.lineWidth = 1.5; rr(64, 76, 1152, 42, 10); ctx.stroke();
  text(`END ${Math.min(G.end, ENDS)}${G.end > ENDS ? ' (EXTRA)' : ''} / ${ENDS}`, 82, 97, 19, '#ffffff', 'left', 900);
  // Hammer indicator.
  const hx = 196;
  ctx.save(); ctx.translate(hx, 97); ctx.rotate(-0.6);
  ctx.fillStyle = '#c98a4b'; ctx.fillRect(-2.5, -4, 5, 20);
  ctx.fillStyle = '#d7dee6'; rr(-11, -14, 22, 11, 3); ctx.fill(); ctx.restore();
  text(`HAMMER: ${TEAMS[G.hammer].short}`, hx + 18, 97, 15, TEAMS[G.hammer].light, 'left', 900);
  // Per-end score grid.
  const gx = 392, cw = 34;
  text('', gx, 97, 12, '#fff');
  for (let e = 0; e < ENDS; e++) {
    const x = gx + e * cw;
    ctx.fillStyle = e + 1 === G.end ? 'rgba(246,183,60,0.28)' : 'rgba(255,255,255,0.07)';
    rr(x, 80, cw - 4, 34, 5); ctx.fill();
    text(String(e + 1), x + (cw - 4) / 2, 88, 10, '#9fc3e8', 'center', 800);
    const a = G.scores[0][e], b = G.scores[1][e];
    if (a === undefined) text('·', x + (cw - 4) / 2, 103, 14, '#7d97b5', 'center', 900);
    else if (a > 0) text(String(a), x + (cw - 4) / 2, 103, 15, '#ff8296', 'center', 900);
    else if (b > 0) text(String(b), x + (cw - 4) / 2, 103, 15, '#5fd4dd', 'center', 900);
    else text('0', x + (cw - 4) / 2, 103, 13, '#c7d6e6', 'center', 800);
  }
  text(`YOU ${G.totals[0]} — ${G.totals[1]} FROST`, 700, 97, 21, '#ffffff', 'left', 900);
  // Stones remaining as mini stones.
  for (let team = 0; team < 2; team++) {
    const baseX = 934 + team * 140;
    text(TEAMS[team].short, baseX, 88, 11, TEAMS[team].light, 'left', 900);
    for (let i = 0; i < STONES_PER_END; i++) {
      const x = baseX + 8 + i * 15, y = 106;
      ctx.globalAlpha = i < stonesLeft(team) ? 1 : 0.22;
      ctx.fillStyle = '#dfe7ee'; ctx.beginPath(); ctx.arc(x, y, 6.5, 0, 6.29); ctx.fill();
      ctx.strokeStyle = TEAMS[team].color; ctx.lineWidth = 2.4; ctx.stroke();
      ctx.globalAlpha = 1;
    }
  }
  // Bottom control bar.
  ctx.fillStyle = 'rgba(8,24,42,0.92)'; rr(64, 622, 1152, 22, 8); ctx.fill();
  text(G.message || '', 78, 633, 14, '#ffffff', 'left', 800);
  if (G.lastShotInfo) text(G.lastShotInfo, 640, 633, 13, '#f6b73c', 'center', 800);
  text(`${DIFFS[G.difficulty].name} · H help · M ${G.muted ? 'unmute' : 'mute'} · F fast`, 1202, 633, 12, '#9fc3e8', 'right', 700);
  drawMeters();
  drawCommentary();
}
function drawMeters() {
  if (!(G.mode === 'aim' || G.mode === 'charge' || G.mode === 'run')) return;
  const x = 880, y = 552, w = 320;
  ctx.fillStyle = 'rgba(8,24,42,0.88)'; rr(x - 14, y - 34, w + 28, 96, 12); ctx.fill();
  ctx.strokeStyle = 'rgba(140,190,235,0.45)'; rr(x - 14, y - 34, w + 28, 96, 12); ctx.stroke();
  if (G.mode === 'run') {
    text(G.active && G.active.team === 0 ? 'SWEEP! Scrub mouse / hold Space' : 'Frost stone running…', x, y - 16, 15, '#f6b73c', 'left', 900);
    meter(x, y + 6, w, G.sweep, '#f6b73c', 'SWEEP');
    const sp = G.active ? Math.hypot(G.active.vx, G.active.vy) : 0;
    meter(x, y + 34, w, clamp(sp / 470, 0, 1), '#5fd4dd', 'SPEED');
  } else {
    text(G.shotLabel, x, y - 16, 15, '#ffffff', 'left', 900);
    meter(x, y + 6, w, G.mode === 'charge' ? G.power : 0, G.power > 0.82 ? '#d7263d' : '#f6b73c', 'WEIGHT');
    // Curl meter: centre = straight, ends = full curl each way.
    text('CURL', x, y + 34, 11, '#9fc3e8', 'left', 900);
    ctx.fillStyle = 'rgba(255,255,255,0.14)'; rr(x + 52, y + 28, w - 52, 12, 6); ctx.fill();
    ctx.fillStyle = '#ffffff'; ctx.fillRect(x + 52 + (w - 52) / 2 - 1, y + 26, 2, 16);
    const cx = x + 52 + (G.curl + 1) / 2 * (w - 52);
    ctx.fillStyle = '#ff8296'; ctx.beginPath(); ctx.arc(cx, y + 34, 8, 0, 6.29); ctx.fill();
    text('◀ A', x + 52, y + 52, 11, '#9fc3e8', 'left', 800);
    text('D ▶', x + w, y + 52, 11, '#9fc3e8', 'right', 800);
  }
}
function meter(x, y, w, frac, color, label) {
  text(label, x, y + 6, 11, '#9fc3e8', 'left', 900);
  ctx.fillStyle = 'rgba(255,255,255,0.14)'; rr(x + 52, y, w - 52, 12, 6); ctx.fill();
  ctx.fillStyle = color; if (frac > 0.01) { rr(x + 52, y, (w - 52) * clamp(frac, 0, 1), 12, 6); ctx.fill(); }
  // Reference ticks: guard / draw / takeout weights.
  if (label === 'WEIGHT') for (const [v, t] of [[0.22, 'guard'], [0.40, 'draw'], [0.68, 'hit']]) {
    const tx = x + 52 + (w - 52) * v;
    ctx.fillStyle = '#ffffff'; ctx.fillRect(tx, y - 3, 2, 18);
    text(t, tx, y + 24, 10, '#c7d6e6', 'center', 700);
  }
}
function drawCommentary() {
  if (!G.commentary.length || G.mode === 'title') return;
  ctx.fillStyle = 'rgba(8,24,42,0.78)'; rr(76, 516, 452, 92, 12); ctx.fill();
  text('🎙 ICE-SIDE', 92, 534, 12, '#f6b73c', 'left', 900);
  G.commentary.slice(0, 3).forEach((c, i) => {
    ctx.globalAlpha = 1 - i * 0.28;
    text(c.length > 62 ? c.slice(0, 61) + '…' : c, 92, 556 + i * 20, 13.5, '#eaf3fb', 'left', i ? 600 : 800);
  });
  ctx.globalAlpha = 1;
}
function panel(w, h) {
  const x = (W - w) / 2, y = (H - h) / 2;
  ctx.fillStyle = 'rgba(6,18,34,0.93)'; rr(x, y, w, h, 20); ctx.fill();
  ctx.strokeStyle = '#f6b73c'; ctx.lineWidth = 2.5; rr(x, y, w, h, 20); ctx.stroke();
  return { x, y };
}
function drawTitle() {
  const { x, y } = panel(760, 470);
  text('🥌 GRANITE & GLACIER', W / 2, y + 58, 46, '#ffffff', 'center', 900);
  text('C U R L I N G', W / 2, y + 98, 22, '#f6b73c', 'center', 900);
  const lines = [
    'You (Crimson) vs the Frost AI · 8 ends · 8 stones each · hammer advantage',
    'Only the team closest to the button scores — one point per counting stone.',
    '',
    '🖱 Mouse aim · ←/→ fine aim · A/D set curl',
    'Hold + release Space or mouse — charge weight, deliver the stone',
    'While it runs: scrub the mouse / hold Space to SWEEP — farther & straighter',
    'Hogged or through the back line? Stone removed. Guards & takeouts win ends.',
    '',
    `Difficulty:  [1] Club   [2] Provincial   [3] World      ▶ ${DIFFS[G.difficulty].name}`,
  ];
  lines.forEach((l, i) => text(l, W / 2, y + 140 + i * 27, i === 8 ? 17 : 16, i === 8 ? '#5fd4dd' : '#dbe9f5', 'center', i === 8 ? 900 : 650));
  const pulse = 0.75 + Math.sin(G.time * 4) * 0.25;
  ctx.globalAlpha = pulse;
  text('CLICK or press SPACE to throw the first stone', W / 2, y + 428, 19, '#f6b73c', 'center', 900);
  ctx.globalAlpha = 1;
}
function drawEndSummary() {
  const r = G.endResult; if (!r) return;
  const { y } = panel(620, 330);
  text(`END ${G.end} ${r.blank ? 'BLANKED' : 'COMPLETE'}`, W / 2, y + 48, 34, '#ffffff', 'center', 900);
  const headline = r.blank ? 'No score — hammer stays put.'
    : r.scored[0] ? `You score ${r.scored[0]}! 🎉` : `Frost scores ${r.scored[1]}.`;
  text(headline, W / 2, y + 92, 24, r.scored[0] ? '#ff8296' : '#5fd4dd', 'center', 900);
  text(`YOU  ${G.totals[0]}  —  ${G.totals[1]}  FROST`, W / 2, y + 138, 30, '#ffffff', 'center', 900);
  // End-by-end strip.
  for (let e = 0; e < G.scores[0].length; e++) {
    const x = W / 2 - G.scores[0].length * 26 + e * 52;
    ctx.fillStyle = 'rgba(255,255,255,0.08)'; rr(x, y + 168, 46, 54, 8); ctx.fill();
    text('E' + (e + 1), x + 23, y + 182, 11, '#9fc3e8', 'center', 800);
    text(`${G.scores[0][e]}–${G.scores[1][e]}`, x + 23, y + 204, 17, '#ffffff', 'center', 900);
  }
  text(G.end >= ENDS && G.totals[0] !== G.totals[1] ? 'Click / Space for the final result'
    : `Next: end ${G.end + 1} · hammer with ${TEAMS[G.hammer].name} · Click / Space`, W / 2, y + 272, 16, '#f6b73c', 'center', 800);
}
function drawMatchEnd() {
  const { y } = panel(680, 380);
  text(G.winner === 0 ? '🏆 CHAMPION OF THE ICE!' : 'FROST TAKES THE MATCH', W / 2, y + 62, 36, '#ffffff', 'center', 900);
  text(`YOU  ${G.totals[0]}  —  ${G.totals[1]}  FROST`, W / 2, y + 122, 40, '#f6b73c', 'center', 900);
  text(G.winner === 0 ? 'Beautiful weight control. The button was yours all match.'
    : 'The Frost read the ice better today. Rematch?', W / 2, y + 172, 17, '#dbe9f5', 'center', 650);
  for (let e = 0; e < G.scores[0].length; e++) {
    const x = W / 2 - G.scores[0].length * 26 + e * 52;
    ctx.fillStyle = 'rgba(255,255,255,0.08)'; rr(x, y + 206, 46, 54, 8); ctx.fill();
    text('E' + (e + 1), x + 23, y + 220, 11, '#9fc3e8', 'center', 800);
    text(`${G.scores[0][e]}–${G.scores[1][e]}`, x + 23, y + 242, 17, '#ffffff', 'center', 900);
  }
  text('Click / Space — back to title · R — instant rematch', W / 2, y + 322, 16, '#f6b73c', 'center', 800);
}
function drawHelp() {
  const { y } = panel(720, 440);
  text('HOW TO CURL', W / 2, y + 44, 30, '#ffffff', 'center', 900);
  const lines = [
    'Aim with the mouse (←/→ fine). A/D choose curl — the dotted line previews it.',
    'Hold Space / mouse to charge WEIGHT, release to deliver. Ticks mark guard,',
    'draw and hit weight. Sweep (scrub mouse, hold Space) to carry the stone',
    'farther and hold it straighter — stop sweeping to let it curl and die.',
    '',
    'Scoring: after all 16 stones, only the team with the stone closest to the',
    'button scores, 1 point for each of its stones closer than your best.',
    'Score and you give up the hammer (last stone); blank an end to keep it.',
    'Stones short of the far hog line or past the back line are removed.',
    '',
    'F fast-forward · M mute · P pause · R restart · 1/2/3 difficulty',
  ];
  lines.forEach((l, i) => text(l, W / 2, y + 92 + i * 28, 16, '#dbe9f5', 'center', 650));
  text('Click / H to close', W / 2, y + 404, 15, '#f6b73c', 'center', 800);
}
function drawParticles() {
  for (const p of G.particles) {
    ctx.globalAlpha = clamp(p.life, 0, 1);
    ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 6.29); ctx.fill();
  }
  ctx.globalAlpha = 1;
}
function render() {
  ctx.setTransform(viewScale, 0, 0, viewScale, viewOx, viewOy);
  drawBackground();
  drawSheet();
  for (const s of liveStones()) if (s !== G.active) drawStone(s);
  if (G.active && !G.active.dead) drawStone(G.active);
  drawDeliveryAndSweepers();
  drawParticles();
  drawHUD();
  if (G.mode === 'title') drawTitle();
  if (G.mode === 'endSummary') drawEndSummary();
  if (G.mode === 'matchEnd') drawMatchEnd();
  if (G.help) drawHelp();
  if (G.paused) {
    ctx.fillStyle = 'rgba(4,12,24,0.55)'; ctx.fillRect(0, 0, W, H);
    text('⏸ PAUSED — P to resume', W / 2, H / 2, 34, '#ffffff', 'center', 900);
  }
}

// ---- update ----
let sweepSoundAt = 0;
function update(dt) {
  G.time += dt;
  for (const p of G.particles) { p.x += p.vx * dt; p.y += p.vy * dt; p.life -= dt; }
  G.particles = G.particles.filter(p => p.life > 0);
  if (G.paused || G.help) return;
  if (G.mode === 'aim' || G.mode === 'charge') {
    if (G.keys.ArrowLeft) G.aimAngle = clamp(G.aimAngle - dt * 0.16, -0.34, 0.34);
    if (G.keys.ArrowRight) G.aimAngle = clamp(G.aimAngle + dt * 0.16, -0.34, 0.34);
    if (G.keys.KeyA || G.keys.KeyQ) G.curl = clamp(G.curl - dt * 1.6, -1, 1);
    if (G.keys.KeyD || G.keys.KeyE) G.curl = clamp(G.curl + dt * 1.6, -1, 1);
    if (G.mode === 'charge') {
      G.power += G.chargeDir * dt * 0.85;
      if (G.power >= 1) { G.power = 1; G.chargeDir = -1; }
      if (G.power <= 0) { G.power = 0; G.chargeDir = 1; }
    }
  } else if (G.mode === 'ai') {
    G.aiTimer -= dt;
    if (G.aiTimer <= 0) aiShoot();
  } else if (G.mode === 'run') {
    const a = G.active;
    // Sweep input: scrubbing the mouse, or holding Space / mouse button.
    let target = 0;
    if (a && a.team === 0) {
      const scrub = clamp(G.mouse.moved / 26, 0, 1);
      target = Math.max(scrub, (G.keys.Space || G.mouse.down) ? 0.92 : 0);
    } else if (a && a.team === 1) {
      target = 0.78; // Frost sweepers work hard
    }
    G.mouse.moved *= 0.25;
    G.sweep = lerp(G.sweep, target, clamp(dt * 7, 0, 1));
    if (G.sweep > 0.4 && G.time > sweepSoundAt) { sfx.sweep(); sweepSoundAt = G.time + 0.22; }
    physics(dt * (G.fast ? 2.2 : 1));
    const anyMoving = G.stones.some(s => s.moving && !s.dead);
    if (!anyMoving) settleShot();
  }
}

// ---- deterministic screenshot scenes (real renders of this same code) ----
function presetStone(team, x, y) {
  const s = { id: ++stoneId, team, x, y, vx: 0, vy: 0, spin: 0, angle: rnd() * 6.28, moving: false, dead: false, crossedHog: true, touched: true };
  G.stones.push(s); return s;
}
function setupShot(kind) {
  G.scores = [[2, 0, 1, 0], [0, 1, 0, 2]]; G.totals = [3, 3]; G.end = 5; G.hammer = 0;
  G.difficulty = 1; G.time = 2.35;
  presetStone(1, HOUSE.x - 6, HOUSE.y - 34);          // Frost counting
  presetStone(0, HOUSE.x + 38, HOUSE.y + 30);          // Crimson second
  presetStone(0, HOUSE.x - 74, HOUSE.y + 58);
  presetStone(1, HOUSE.x + 88, HOUSE.y - 66);
  presetStone(0, HOUSE.x - 196, HOUSE.y - 12);         // guard
  presetStone(1, HOUSE.x - 238, HOUSE.y + 74);
  presetStone(0, HOUSE.x + 120, HOUSE.y + 96);
  presetStone(1, HOUSE.x - 40, HOUSE.y + 128);
  G.thrown = [5, 5];
  say('End 5, all square at 3–3. Crimson counting second — the takeout is on!');
  say('Frost guarded the four-foot. Beautiful ice tonight.');
  G.lastShotInfo = 'Frost counts 1 as it lies.';
  if (kind === 'aim') {
    G.mode = 'charge'; G.turnTeam = 0; G.power = 0.47; G.curl = 0.85;
    G.aimAngle = -0.062; G.shotLabel = 'Draw around the guard — curl it in';
    G.message = 'End 5 · Your stone 6 of 8 — HAMMER end';
  } else if (kind === 'score') {
    presetStone(0, HOUSE.x + 4, HOUSE.y + 8);
    G.thrown = [8, 8]; G.scores[0].push(2); G.scores[1].push(0); G.totals = [5, 3];
    G.endResult = { scored: [2, 0], blank: false, prevHammer: 0, counting: { team: 0, points: 2 } };
    G.hammer = 1; G.mode = 'endSummary'; G.message = 'End 5 complete';
    G.commentary = ['You score 2 in end 5! Frost takes the hammer.', 'The hammer stone buried itself on the button!'];
  } else { // cover + sweep: stone running, sweepers scrubbing, brush trail lit
    const a = presetStone(0, kind === 'sweep' ? 902 : 742, kind === 'sweep' ? 402 : 322);
    a.moving = true; a.spin = 0.62; a.angle = 1.2;
    a.vx = 150; a.vy = kind === 'sweep' ? -14 : 22;
    G.active = a; G.mode = 'run'; G.turnTeam = 0; G.sweep = 1;
    G.message = kind === 'sweep' ? 'SWEEP! Carry it past the guard…' : 'End 5 · Your stone 6 of 8 — sweep it home!';
    G.trail = [];
    for (let i = 0; i < 90; i++) {
      const t = i / 90;
      G.trail.push({
        x: lerp(HACK.x + 60, a.x, t),
        y: lerp(HACK.y, a.y, t) + Math.sin(t * 3.1) * 26 * (1 - t) + t * t * 18,
        life: 1, sweep: t > 0.45 ? 1 : 0.2,
      });
    }
  }
}

// ---- boot / main loop ----
let viewScale = 1, viewOx = 0, viewOy = 0;
function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.floor(innerWidth * dpr); canvas.height = Math.floor(innerHeight * dpr);
  viewScale = Math.min(canvas.width / W, canvas.height / H);
  viewOx = (canvas.width - W * viewScale) / 2; viewOy = (canvas.height - H * viewScale) / 2;
}
window.addEventListener('resize', resize);
resize();
if (SHOT) setupShot(SHOT);
else {
  // Title backdrop: a dressed house behind the panel.
  G.scores = [[], []]; G.totals = [0, 0]; G.end = 1; G.hammer = 0; G.thrown = [4, 4];
  presetStone(0, HOUSE.x - 10, HOUSE.y + 6); presetStone(1, HOUSE.x + 44, HOUSE.y - 40);
  presetStone(0, HOUSE.x - 180, HOUSE.y - 20); presetStone(1, HOUSE.x + 96, HOUSE.y + 70);
  G.message = 'Granite & Glacier — click to play';
}
let last = performance.now();
function frame(now) {
  const dt = clamp((now - last) / 1000, 0, 0.05); last = now;
  if (!SHOT) update(dt); else G.time += dt * 0.0; // frozen deterministic frame
  render();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
