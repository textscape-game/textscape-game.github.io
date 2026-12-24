'use strict';
// ---------- Null, the last boss ----------
// A huge face in the noise behind the level: where the static comes from. The engine is js/boss.js (read
// its top comment first). Phase 1: static from the left, then from the right. Phase 2: a shaft, static from
// below, and the words it says strike rows and columns. Phase 3: static from the left and below, words on
// the gaps, floors break off behind you; then three dashes through the void into its open mouth.
// In the room, besides what the engine knows:
//   spots: [eye, eye, mouth]                    the weak spots; the face comes to where they are
//   turn, bay                                   phase 1: at column `turn` the static changes sides; left of `bay` it is slower
//   shaft: [x0, x1]                             phase 2: the columns between its walls
//   from: [cx, cy]                              phase 3: where you begin; its static starts from there
//   gaps: [[x0, x1], ...]                       phase 3: the gaps its words fall into
//   breaks: [{ at, cells: [x0, y0, x1, y1] }]   phase 3: past column `at` this floor flickers, then falls
//   spikes: [x0, y0, x1, y1]                    these are gone once you win
(function () {
  const B = G.Boss, CFG = G.CFG, C = CFG.CELL, K = CFG.COLORS, W = CFG.VIEW_COLS, VH = CFG.VIEW_ROWS;

  // ---------- the numbers to tune (cells, seconds; a speed is in cells a second) ----------
  const T = {
    // the static: how fast in each phase, how far away it starts, never further behind you than `max`
    leftSpeed: 6.5, leftStart: 15, leftMax: 34,           // phase 1, going right
    rightSpeed: 7, rightStart: 30, rightMax: 32,      // phase 1, going back left
    turnSpeed: 3.5,                                     // ...until you are up there
    baySpeed: 2.5,                                      // ...near the eye: time to aim
    lowSpeed: 2.7, lowStart: 12, lowMax: 17,            // phase 2, from below
    endSpeed: 7.5, endStart: 14, endMax: 17,             // phase 3, from the left
    seaSpeed: 0.8, seaStart: 8, seaStop: 5,           // phase 3, from below: it stops this far under the cliff's top
    leave: 30, rush: 24,                                // how fast static goes away, and closes up when it's too far
    // its words
    WARN: 0.95, HOLD: 0.3,        // marked this long, then deadly this long
    EVERY: 2.1,                   // from one word to the next (they start only while you stand or hang)
    FIRST: 1.2,                   // the first one in a phase
    ROW_UP: [4, 7],               // a row is this far above your feet, 2 high
    COL_W: 3,                     // a column is this wide
    COL_UP: 14,                   // ...and goes up this far from you
    GAP_EVERY: 2.3, GAP_SEE: 13,  // phase 3: a column in the next gap, if it's at most this far
    // floors that break off in phase 3
    BREAK: 1.5,
    // the face
    FACE_W: 30, FACE_H: 21,       // columns, rows
    BIG: 1.2,                     // ...times this in phase 3
    EYE: [7, -2.5], MOUTH: 5.5,   // where the eyes and the mouth are, from its middle
    FOLLOW: 1.6,                  // how quickly it follows you
    OPEN_AT: 34,                  // the weak spot opens when you're this near
  };
  const WORDS = ['null ', 'void ', 'nothing ', 'gone ', 'empty ', 'no signal ', 'undefined '];
  const COLS = ['nul', 'NaN', '404', '???', 'end'];
  const NOISE = "  :;=+*%@@";     // from dark to bright (no #: that's a wall)
  const THIN = "  .::;;=++";      // ...where you play: light ones, so that nothing looks like a floor
  const EYE = [' .-. ', '( O )', " '-' "], CORE = [' .-. ', '( a )', " '-' "];

  const solid = (g, x, y) => !g[y] || g[y][x] == null || g[y][x] === '#';
  const inner = (g, x, y) => solid(g, x, y) && solid(g, x - 1, y) && solid(g, x + 1, y) && solid(g, x, y - 1) && solid(g, x, y + 1);
  const air = (g, x, y) => { const at = (i, j) => g[j] && g[j][i] === ' '; return at(x - 1, y) && at(x + 1, y) && at(x, y - 1) && at(x, y + 1); };
  const cellX = (p) => (p.x + p.w / 2) / C, feet = (p) => Math.floor((p.y + p.h - 0.5) / C);
  const ease = (a, b, k) => a + (b - a) * k;

  // ---------- the static ----------
  function flood(b, S, late) {
    const p = S.player, d = b.d, c = b.c, x = cellX(p), y = feet(p) + 1;
    d.side = d.low = null; d.leg = 0;
    if (b.phase === 0) d.side = B.static(b, { from: 'left', at: x - c.leftStart, speed: c.leftSpeed });
    if (b.phase === 1) d.low = B.static(b, { from: 'below', at: y + c.lowStart, speed: c.lowSpeed });
    if (b.phase === 2) {
      d.side = B.static(b, { from: 'left', at: Math.min(x, c.from[0]) - (late ? 30 : c.endStart), speed: c.endSpeed });
      d.low = B.static(b, { from: 'below', at: c.from[1] + 1 + c.seaStart, speed: c.seaSpeed, stop: d.cliff + c.seaStop });
    }
  }
  // never further away than `max`
  const close = (s, p, max, step) => {
    if (s.from === 'left') s.x += G.clamp(p.x - max * C - s.x, 0, step);
    else if (s.from === 'right') s.x -= G.clamp(s.x - p.x - p.w - max * C, 0, step);
    else s.y -= G.clamp(s.y - p.y - p.h - max * C, 0, step);
  };
  function runFlood(b, S, dt) {
    const p = S.player, d = b.d, c = b.c, x = cellX(p), step = c.rush * C * dt;
    if (!d.side && !d.low) flood(b, S, true);
    if (b.phase === 0) {
      if (d.leg === 0 && x >= c.turn) {
        d.leg = 1; d.gone = d.side; d.side.speed = -c.leave;
        d.side = B.static(b, { from: 'right', at: Math.min(S.room.w, x + c.rightStart), speed: c.turnSpeed });
        B.say(b, 'now from the other side. go back!', 2.4);
      }
      if (d.gone && d.gone.x < S.camX - 2 * C) { d.gone.off = true; d.gone = null; }
      close(d.side, p, d.leg ? c.rightMax : c.leftMax, step);
      if (d.leg) d.side.speed = x < c.bay ? c.baySpeed : x < c.turn - 3 ? c.rightSpeed : c.turnSpeed;
    } else if (b.phase === 1) close(d.low, p, c.lowMax, step);
    else close(d.side, p, c.endMax, step);
  }

  // ---------- its words ----------
  const steady = (p) => p.onGround || p.state === 'climb';
  function speak(b, o, word) {
    b.d.word = word.trim(); b.d.talk = 1;
    b.d.said = (b.d.said || 0) + 1;
    return B.strike(b, Object.assign({ warn: b.c.WARN, hold: b.c.HOLD, text: word }, o));
  }
  const pick = (b, list) => list[Math.floor(b.d.rnd() * list.length)];
  // phase 2: a row over your head, then a column where you are, in turn
  function shaftWord(b, S) {
    const p = S.player, c = b.c, [x0, x1] = c.shaft, y = feet(p);
    if (y < c.spots[1][1] + 4) return null;          // (peace on the last ledge)
    if (b.d.row = !b.d.row) {
      const up = c.ROW_UP[0] + Math.floor(b.d.rnd() * (c.ROW_UP[1] - c.ROW_UP[0] + 1));
      return speak(b, { x: x0, y: y - up - 1, w: x1 - x0 + 1, h: 2 }, pick(b, WORDS));
    }
    const x = G.clamp(Math.floor(cellX(p)) - (c.COL_W >> 1) + Math.floor(b.d.rnd() * 3) - 1, x0, x1 - c.COL_W + 1);
    return speak(b, { x, y: y - c.COL_UP, w: c.COL_W, h: c.COL_UP + 1 }, pick(b, COLS));
  }
  // phase 3: a column in the middle of the gap ahead
  function gapWord(b, S) {
    const x = cellX(S.player), c = b.c, q = (c.gaps || []).find(g => g[0] > x);
    if (!q || q[0] - x > c.GAP_SEE) return null;
    const y = Math.max(0, feet(S.player) - 13);
    return speak(b, { x: Math.round((q[0] + q[1] - c.COL_W + 1) / 2), y, w: c.COL_W, h: Math.min(S.room.h, y + 26) - y }, pick(b, COLS));
  }
  function runWords(b, S, dt) {
    const d = b.d;
    if (b.phase === 0 || (d.next -= dt) > 0 || !steady(S.player)) return;
    if (b.phase === 1 ? shaftWord(b, S) : gapWord(b, S)) d.next = b.phase === 1 ? b.c.EVERY : b.c.GAP_EVERY;
  }

  // ---------- floors that break off ----------
  function runBreaks(b, S, dt) {
    const x = cellX(S.player), g = S.room.grid;
    for (const q of b.d.breaks) {
      if (q.t == null && b.phase === 2 && b.mode === 'fight' && x >= q.at) q.t = 0;
      if (q.t == null || q.done || (q.t += dt) < b.c.BREAK) continue;
      q.done = true;
      const [x0, y0, x1, y1] = q.cells;
      for (let y = y0; y <= y1; y++) for (let i = x0; i <= x1; i++) {
        if (g[y][i] === ' ') continue;
        if (G.hash2(i, y) < 0.5) S.fx.add({ x: (i + 0.5) * C, y: (y + 0.5) * C, vx: (G.hash2(y, i) - 0.5) * 50, vy: -20 - G.hash2(i, y + 9) * 40, g: 240, life: 0.6 + G.hash2(y + 3, i) * 0.6, ch: g[y][i], color: i % 3 ? K.wall : K.spike });
        g[y][i] = y === y1 ? '^' : ' ';
      }
      S.world.shake(1, 0.15);
    }
  }

  // ---------- the face ----------
  // Every character of the grid behind the level shows how bright the face is there, so the face is only
  // noise that is a bit brighter in some places. b.x, b.y: its middle.
  const size = (b) => (b.phase >= 2 ? T.BIG : 1);
  function spotAt(b) { const q = b.c.spots[Math.min(2, b.phase)]; return { x: (q[0] + 0.5) * C, y: (q[1] + 0.5) * C }; }
  // the place it has when its weak spot is where the room says
  function home(b) {
    const s = spotAt(b), k = size(b);
    return b.phase === 0 ? { x: s.x + T.EYE[0] * C, y: s.y - T.EYE[1] * C } : b.phase === 1 ? { x: s.x - T.EYE[0] * C, y: s.y - T.EYE[1] * C } : { x: s.x, y: s.y - T.MOUTH * k * C };
  }
  const inView = (b, S, x) => { const m = (T.FACE_W / 2 + 1) * C, at = G.clamp(S.player.x - W * C / 2, 0, S.room.pw - W * C); return G.clamp(x, at + m, at + W * C - m); };
  function runFace(b, S, dt) {
    const p = S.player, d = b.d, c = b.c, h = home(b), px = p.x + p.w / 2, py = p.y + p.h / 2, s = spotAt(b);
    const near = b.mode === 'fight' && (b.phase === 0 ? d.leg === 1 && px - s.x < c.OPEN_AT * C : b.phase === 1 ? py - s.y < 12 * C : s.x - px < c.OPEN_AT * C);
    if (near) d.home = true;
    let to = h, k = 3.6;
    if (!d.home) {
      k = T.FOLLOW;
      if (b.phase === 0) to = { x: inView(b, S, px + 3 * C), y: py - 4 * C };
      if (b.phase === 1) to = { x: (c.shaft[1] + 2 + T.FACE_W / 2 + 0.5) * C, y: py - 3 * C };   // (in the rock beside the shaft)
      if (b.phase === 2) to = { x: Math.min(h.x, px + 17 * C), y: Math.max(h.y, py - 5 * C) };
    }
    const f = 1 - Math.exp(-dt * k);
    b.x += (to.x - b.x) * f; b.y += (to.y - b.y) * f;
    if (d.home && !b.spot && b.mode === 'fight' && Math.abs(b.x - h.x) + Math.abs(b.y - h.y) < 1.5 * C) {
      b.x = h.x; b.y = h.y;
      B.spot(b, b.phase < 2 ? { x: s.x, y: s.y, w: 5 * C, h: 3 * C, art: EYE } : { x: s.x, y: s.y, w: 5 * C, h: 4 * C, art: CORE });
    }
    d.talk = Math.max(0, d.talk - dt / 1.2);
    d.hurt = Math.max(0, d.hurt - dt * 0.7);
    const gape = b.phase >= 2 ? (d.home ? 1.25 : 0.7) : d.talk > 0 ? 0.35 + 0.65 * Math.abs(Math.sin(d.talk * 9)) : b.phase === 0 ? 0.3 + 0.12 * Math.sin(S.t * 1.3) : 0.1;
    d.gape = ease(d.gape, gape, 1 - Math.exp(-dt * 9));
  }
  // how bright it is at u, v (cells from the middle, before scaling): 0 nothing there, below 0 a hole
  function shade(u, v, gape) {
    const jaw = v > 0 ? 1 - 0.0032 * v * v : 1, x = u / (T.FACE_W / 2 * jaw), y = v / (T.FACE_H / 2), r = x * x + y * y;
    if (r > 1) return 0;
    const ex = (Math.abs(u) - T.EYE[0]) / 4.4, ey = (v - T.EYE[1] - Math.abs(u) * 0.05 + 0.35) / 2.5, e = ex * ex + ey * ey;
    if (e < 1) return -1;
    const mw = 6.2 - 1.2 * gape, mh = 0.45 + 2.9 * gape, mx = u / mw, my = (v - T.MOUTH) / mh, m = mx * mx + my * my;
    if (m < 1) return -2;
    let l = 0.42 + 0.22 * (1 - r) - 0.05 * x;
    if (r > 0.86) l = 0.72;                                             // its outline
    if (e < 1.9) l = ey < 0 ? 0.95 : 0.7;                               // the brows, the bags under its eyes
    if (m < 1.7) l = Math.max(l, 0.8);
    if (Math.abs(u) < 1.6 && v > -2 && v < 2.6) l = u > 0 ? 0.2 : 0.75;  // the nose: a light side, a dark side
    return l;
  }
  function drawFace(b, S, R, a) {
    const d = b.d, g = S.room.grid, k = size(b) * (1 + 0.018 * Math.sin(S.t * 1.3)), q = b.at(a), t = S.t * 0.9;
    const mx = q.x / C + (d.hurt > 0 ? Math.sin(S.t * 24) * 1.2 * d.hurt : 0), my = q.y / C;
    const cx = B.camX(S, a) / C, cy = -B.row(S, a, 0) + CFG.VIEW_TOP, hw = T.FACE_W / 2 * k, hh = T.FACE_H / 2 * k;
    const x0 = Math.max(0, Math.floor(Math.max(cx, mx - hw))), x1 = Math.min(S.room.w - 1, Math.ceil(Math.min(cx + W, mx + hw)));
    const y0 = Math.max(0, Math.floor(Math.max(cy, my - hh))), y1 = Math.min(S.room.h - 1, Math.ceil(Math.min(cy + VH, my + hh)));
    // (colors in the rock, and fainter ones where you play: quicker to draw than see-through ones)
    const rock = [K.wallInner, G.mixColor(K.wallInner, K.textDim, 0.55), K.textDim, G.mixColor(K.wallInner, K.spike, 0.35)], air1 = rock.map(q => G.mixColor(K.bg, q, 0.55));
    let sl = -1, sr = 1e9, sy = 1e9;                                    // (nothing under the static)
    for (const q of b.statics) { if (q.from === 'left') sl = Math.max(sl, q.x / C - 1); else if (q.from === 'right') sr = Math.min(sr, q.x / C); else sy = Math.min(sy, q.y / C); }
    for (let y = y0; y <= y1 && y < sy; y++) for (let x = x0; x <= x1; x++) {
      if (x < sl || x >= sr) continue;
      const l = shade((x + 0.5 - mx) / k, (y + 0.5 - my) / k, d.gape);
      if (!l) continue;
      const open = g[y][x] === ' ';
      if (open ? !air(g, x, y) : !inner(g, x, y)) continue;                // (a dark edge around every floor)
      if (l < 0) { if (!open) R.fillCells(x - cx, y - cy + CFG.VIEW_TOP, 1, 1, K.bg); continue; }
      const own = G.hash2(x * 7 + 3, y * 13 + 1), h = G.hash2(x * 31 + y, Math.floor(t + own * 40) + y * 17), n = l + (h - 0.5) * 0.5;
      const ch = (open ? THIN : NOISE)[G.clamp(Math.floor(n * 10), 0, 9)];
      if (ch !== ' ') B.put(R, x * C, y * C, ch, (open ? air1 : rock)[d.talk > 0 && l === 0.8 ? 3 : l > 0.7 ? 2 : l > 0.45 ? 1 : 0]);
    }
    // the eyes: they look at you; the ones you hit are shut
    const p = S.player, beaten = b.phase, bright = 0.75 + 0.25 * Math.sin(S.t * 2.1);
    for (let i = 0; i < 2; i++) {
      const ex = (mx + (i ? 1 : -1) * T.EYE[0] * k) * C, ey = (my + T.EYE[1] * k) * C;
      if (b.spot && b.phase === i) continue;                            // (the open one is the weak spot)
      if (beaten > i) { for (let j = -2; j <= 2; j++) B.put(R, ex + (j - 0.5) * C, ey - C / 2, j ? '=' : 'x', j ? K.wall : K.spike, 0.9); continue; }
      const dx = p.x - ex, dy = p.y - ey, n = Math.hypot(dx, dy * 1.5) || 1, f = Math.min(1, n / 60);
      if (b.mode === 'wait' && b.wait == null) { for (let j = -2; j <= 2; j++) B.put(R, ex + (j - 0.5) * C, ey - C / 2, '-', K.wall, 0.9); continue; }
      B.put(R, ex + dx / n * 2.2 * C * f - C / 2, ey + dy / n * 1.1 * C * f - C / 2, 'o', K.spike, bright, 1.7, 1.7);
    }
  }

  // ---------- what was left of it ----------
  const LEFT = [[1.2, 'so this was null: one small a, deleted long ago', 3.2], [5, 'it only wanted someone to stop here', 3]];
  function floorUnder(S, x, y) {
    const g = S.room.grid, cx = G.clamp(Math.floor(x / C), 0, S.room.w - 1);
    for (let cy = Math.max(0, Math.floor(y / C)); cy < S.room.h; cy++) if (g[cy][cx] !== ' ') return cy * C;
    return S.room.h * C;
  }
  function runLeft(b, S, dt) {
    const a = b.d.small, p = S.player;
    if (!a) return;
    a.t += dt; a.px = a.x; a.py = a.y;
    const f = floorUnder(S, a.x, a.y - C) - C / 2;
    a.vy = a.land ? a.vy + 500 * dt : Math.min(34, a.vy + 60 * dt);     // (it sinks slowly, like a feather, then it hops)
    a.y += a.vy * dt;
    if (!a.land) a.x += Math.sin(a.t * 3) * 10 * dt;
    if (a.y >= f) { a.y = f; a.vy = 0; a.land = true; }
    const dx = p.x + p.w / 2 - a.x, far = Math.abs(dx);
    if (a.land && !a.ring && far < 4.5 * C && Math.abs(p.y - a.y) < 4 * C) {
      a.ring = 0.001; b.d.lines = [];
      B.say(b, 'now it has a ring, like you: (a)', 3.4);
      S.fx.burst(a.x, a.y, K.accent, ['+', '.', '*'], 10, 60);
    }
    if (a.ring) a.ring = Math.min(1, a.ring + dt * 1.6);
    // it hops after you, a little faster than you walk when it's far behind
    if (a.ring === 1 && a.land) {
      if (a.y >= f && far > 2.6 * C) a.vy = -75;
      if (a.y < f && far > 2 * C) a.x += Math.sign(dx) * Math.min(far > 8 * C ? 130 : 85, far * 4) * dt;
    }
    for (const q of b.d.lines) if (!q.done && b.t >= q[0]) { q.done = true; B.say(b, q[1], q[2]); }
  }
  function drawLeft(b, S, R, a) {
    const s = b.d.small;
    if (!s) return;
    const x = s.px + (s.x - s.px) * a - C / 2, y = s.py + (s.y - s.py) * a - C / 2, k = s.ring || 0;
    const shy = !k && s.land && Math.sin(s.t * 1.7) > 0.8 ? 1 : 0;       // (it shivers now and then)
    if (!k) for (let i = 0; i < 4; i++) { const q = s.t * 1.1 + i * Math.PI / 2; R.cell(x + Math.cos(q) * 1.9 * C, y - C * 0.2 + Math.sin(q) * C * 0.9, '.', K.accent, 0.6); }   // here!
    R.cell(x + (shy ? Math.sin(s.t * 50) * 0.5 : 0), y, 'a', G.mixColor(K.textDim, K.text, 0.4 + 0.6 * k), 1);
    if (k) for (const e of [-1, 1]) R.cell(x + e * C * (0.85 + 1.6 * (1 - k)), y, e < 0 ? '(' : ')', K.accent, k);
  }
  // the static that was there when you won: it thins out and rises
  function drawClearing(b, S, R, a) {
    const f = b.d.clear, k = b.t / 2.2;
    if (!f || k >= 1) return;
    const cx = Math.floor(B.camX(S, a) / C), cy = Math.floor(-B.row(S, a, 0) + CFG.VIEW_TOP), colors = [K.wallInner, K.textDim, K.wall];
    for (let y = cy; y <= cy + VH; y++) for (let x = cx; x <= cx + W; x++) {
      if (x * C >= f.x && y * C < f.y) continue;
      const h = G.hash2(x * 7 + 1, y * 13 + 5);
      if (h < k * 1.1) continue;
      R.cell(x * C, y * C - k * k * 40 * h, '#%@*+=:.;'[Math.floor(G.hash2(x * 31 + y, 9) * 9)], colors[Math.floor(h * 3)], 0.7 * (1 - k));
    }
  }

  B.register('null', {
    name: 'Null', line: 'the static comes from here', wonLine: 'the static is gone', T,
    enter(b, S) {
      const d = b.d, c = b.c, p = S.player;
      d.rnd = Math.random; d.talk = d.hurt = 0; d.gape = 0.1; d.home = false; d.next = c.FIRST; d.row = false; d.lines = [];
      d.breaks = (c.breaks || []).map(q => ({ at: q.at, cells: q.cells, t: null }));
      d.cliff = d.breaks.length ? d.breaks[d.breaks.length - 1].cells[1] : c.spots[2][1] + 5;
      const s = home(b);
      if (b.mode === 'won') { if (c.spikes) B.open(S, c.spikes, true); return; }
      b.x = b.phase === 0 ? inView(b, S, p.x) : b.phase === 1 ? (c.shaft[1] + 2.5 + T.FACE_W / 2) * C : Math.min(s.x, p.x + 17 * C);
      b.y = b.phase === 2 ? p.y - 5 * C : p.y - 4 * C;
      flood(b, S);
    },
    phase(b, S) {
      b.d.next = b.c.FIRST; b.d.home = false;
      if (!b.statics.length) flood(b, S, true);           // (it comes in from outside the picture)
    },
    update(b, S, dt) {
      runFlood(b, S, dt);
      runWords(b, S, dt);
      runBreaks(b, S, dt);
      runFace(b, S, dt);
      // it breathes in: loose characters fly into its mouth
      if (b.phase !== 1 && G.hash2(Math.floor(S.t * 60), 3) < 0.16) {
        const q = G.hash2(Math.floor(S.t * 60), 5) * 6.3, r = 12 * C, x = b.x + Math.cos(q) * r, y = b.y + T.MOUTH * C + Math.sin(q) * r * 0.7;
        S.fx.add({ x, y, vx: (b.x - x) * 1.5, vy: (b.y + T.MOUTH * C - y) * 1.5, life: 0.6, ch: '.:+'[Math.floor(q) % 3], color: K.textDim });
      }
    },
    hit(b, S) {
      b.d.hurt = 1; b.d.home = false; b.d.side = b.d.low = b.d.gone = null; b.d.talk = 0;
      B.shatter(S, this.parts(b, S).filter((q, i) => i % 9 === 0));
      B.say(b, b.phase === 1 ? 'one eye shut. up, through the gap!' : 'it is blind now. go right!', 2.2);
    },
    rest(b, S, dt) { runFace(b, S, dt); },
    win(b, S) {
      const s = spotAt(b), d = b.d;
      d.clear = { x: d.side ? d.side.x : 0, y: d.low ? d.low.y : 1e9 };
      d.small = { x: s.x, y: s.y, px: s.x, py: s.y, vy: 0, t: 0, land: false, ring: 0 };
      d.lines = LEFT.map(q => q.slice());
      if (b.c.spikes) B.open(S, b.c.spikes);
    },
    after(b, S, dt) { runLeft(b, S, dt); },
    parts(b, S) {
      const out = [], k = size(b);
      for (let y = -Math.floor(T.FACE_H / 2 * k); y < T.FACE_H / 2 * k; y++) for (let x = -Math.floor(T.FACE_W / 2 * k); x < T.FACE_W / 2 * k; x++) {
        const l = shade((x + 0.5) / k, (y + 0.5) / k, b.d.gape);
        if (l > 0 && (x + y) % 2 === 0) out.push([b.x + x * C, b.y + y * C, NOISE[Math.min(9, Math.floor(l * 10))], l > 0.7 ? K.wall : K.textDim]);
      }
      return out;
    },
    // ---- drawing ----
    under(b, S, R, a) { if (b.mode !== 'won') drawFace(b, S, R, a); },
    over(b, S, R, a) {
      const g = S.room.grid, d = b.d;
      if (b.mode === 'won') { drawClearing(b, S, R, a); drawLeft(b, S, R, a); return; }
      for (const q of d.breaks) {                                       // a floor flickers: more and more of it is noise
        if (q.t == null || q.done) continue;
        const k = q.t / b.c.BREAK, [x0, y0, x1, y1] = q.cells;
        for (let y = y0; y <= Math.min(y1, y0 + 14); y++) for (let x = x0; x <= x1; x++) {
          const own = G.hash2(x, y);
          if (g[y][x] === '#' && (y === y0 || x === x0 || x === x1 || own < 0.4) && own < 0.35 + k) R.cell(x * C, y * C, '#%@*+=:.'[Math.floor(G.hash2(x + y * 9, Math.floor(S.t * 7 + own * 9)) * 8)], K.spike, 0.5 + 0.5 * k);
        }
        R.fillCells(B.col(S, a, x0 * C), B.row(S, a, y0 * C), (x1 - x0 + 1) * Math.max(0, 1 - k), 0.12, K.spike);   // the time left
      }
      if (b.mode === 'fight' && d.talk > 0.25 && d.word) {              // the word it says, at its mouth
        const y = b.y + (T.MOUTH * size(b) + 0.2) * C;
        R.label(b.x, y, [[d.word, K.spike]], Math.min(1, d.talk * 2), 1.4);
      }
    },
  });
  B.NULL = { T, shade, home, speak: { shaftWord, gapWord } };           // (for the tests)
})();
