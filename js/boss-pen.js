'use strict';
// ---------- Red Pen, the second boss ----------
// A teacher's pen that corrects you: it marks a line, a column or a place on the page, then strikes it out.
// After a few marks it makes a mistake itself: a misspelled word glows for some seconds. Dash through it.
//   phase 1: one line or one column   phase 2: circles, and two things at once
//   phase 3: it corrects the whole page: every second column, then the others; the same with the lines
// Before every attack it works out where you could stand by then (reach): it never marks what you can't leave.
// In the room, besides what the engine (js/boss.js) knows:
//   page:  [x0, y0, x1, y1]                  the cells it writes on
//   spots: [[[cx, cy], ...], ...]            for each phase the places where a misspelled word may stand (its middle)
//   flags: as in js/boss.js; put them where it can mark something round you (t_pen.js tests it)
//   seed:  anything                          the same fight every time (tests)
(function () {
  const B = G.Boss, CFG = G.CFG, C = CFG.CELL, K = CFG.COLORS;

  // ---------- the numbers to tune (seconds, cells) ----------
  // (was ...: the easier fight from before 2026-12-24; put a number back and that part is as it was)
  const T = {
    delay: 0.2,                  // from your first move to the first mark (was 0.4)
    warn: [0.92, 0.89, 0.84],    // from the first dots to the strike, in each phase (was 1.0, 0.9, 0.85; careful: 0.05 less is a lot, below 0.8 it can't mark lines)
    again: 0.68,                 // ...of the second half of a whole page (was 0.75)
    aim: [0, 0.35, 0.45],        // it marks the place where you'll be in so many seconds if you run on (was 0, 0, 0: where you are)
    hold: 0.3,                   // a strike kills this long
    pause: [0.3, 0.15, 0.1],     // from the end of a strike to the next mark (was 0.45, 0.35, 0.35)
    round: [4, 5, 5],            // marks until it makes a mistake (was 5, 5, 5)
    first: ['line', 'col', 'ring'],              // the first mark of a fight is one of these (was 'line', 'col')
    last: [['cols', 'cross'], null, null],       // the last mark before a mistake: two at once, already in phase 1 (was null, null, null: like the others)
    show: [6, 5.5, 5],           // the misspelled word stays this long... (was 7, 7, 7)
    slow: 0.4,                   // ...and the pauses are this much longer meanwhile (was 0.7)
    breath: 0.7,                 // no mark for this long after the word has appeared (was 0.9)
    rest: 2,                     // peace after a hit (was 2.4)
    page: [1, 1, 44, 19], spots: [[[22, 9]], [[22, 9]], [[22, 9]]],   // (for a room that doesn't say)
    COL: 5,                      // width of a column
    LINE: 2,                     // height of a line
    RING: [9, 5],                // a circle
    SWEEP: 0.04,                 // whole page: from one column (line) to the next (was 0.05)
    WRITE: 0.45,                 // the part of the warning in which it draws; then it lifts off for the strike
    FADE: 0.3,                   // a strike disappears
    // how it judges what you can reach (deliberately less than you really can)
    REACT: 0.25, SPARE: 0.1, RUN: 11, JUMP_UP: 0.45, JUMP_OVER: 0.52, TURN: 0.06,
  };
  const HOME = [50.5, 15.5];     // where its tip rests
  const GRADES = ['F', 'D', 'C', 'A+'];
  const WORDS = [['speling', 'spelling'], ['wierd', 'weird'], ['becuase', 'because'], ['grammer', 'grammar'], ['freind', 'friend'], ['misteak', 'mistake'], ['rong', 'wrong'], ['tommorow', 'tomorrow'], ['corect', 'correct']];
  const SAYS = { mark: ['wrong', 'no', 'tsk', 'again?', 'sloppy', 'nope', 'not good', 'hmpf'], page: ['all wrong!', 'redo it!'], oops: ['oops', 'uh oh', 'wait'], fixed: ['fixed it', 'phew'], hit: ['ouch!', 'my ink!'], dead: ['again?', 'see me\nafter class', 'next!'] };
  // the homework on the page, faint: [row, text]; what the pen strikes is crossed out in it
  const HOMEWORK = [[2, 'my holiday . by @'], [5, 'i jumped on a very long line . it was fun .'], [9, 'then i fell in a hole . it was less fun .'], [15, 'my teacher says that i make mistakes .'], [18, '      but i always try once more . the end .']];
  // the pen: 9 wide, its clip at the right, the tip below. ? the ink inside, eyes and mouth are drawn into it
  const ART = [
    '  .---.  ',
    ' /=====\\ ',
    '|=======|',
    '|       |]',
    '|       |]',
    '|       |]',
    '|       |]',
    '|       |',
    '|       |',
    '|=======|',
    ' \\:::::/ ',
    '  \\:::/  ',
    '   \\ /   ',
    '    V    '];
  const FILL = [[2, 5], [1, 7], [0, 9, 8], [], [], [], [], [], [], [], [1, 7], [2, 5], [3, 3], [4, 1]];   // its area: from, wide (rows)
  const INK = [3, 8];            // the rows in which you see its ink

  const see = (c, a) => 'rgba(' + [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16)).join(',') + ',' + a.toFixed(2) + ')';
  const pick = (b, list) => list[Math.floor(b.d.rng() * list.length)];
  const speak = (b, kind, secs) => { b.d.word = { text: pick(b, SAYS[kind]), t: secs || 1.3 }; };

  // ---------- where can you be in time? ----------
  // Every cell you can stand on, and the time from one to another (walking, a jump, a fall off an edge).
  function standing(S, page) {
    const g = S.room.grid, [x0, y0, x1, y1] = page, list = [], at = {};
    const floor = (t) => t === '#' || t === '-';
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (g[y][x] === ' ' && g[y + 1] && floor(g[y + 1][x])) { at[x + ',' + y] = list.length; list.push({ x, y, to: [] }); }
    const is = (x, y) => at[x + ',' + y] != null;
    for (const a of list) {
      const ends = [-1, 1].filter(s => !is(a.x + s, a.y) && g[a.y][a.x + s] === ' ');
      list.forEach((q, i) => {
        const dx = Math.abs(q.x - a.x), n = q.y - a.y, s = Math.sign(q.x - a.x);
        if (!n && dx === 1) a.to.push([i, 1 / T.RUN]);
        else if (!n && dx > 1 && dx <= 6 && ends.includes(s)) a.to.push([i, Math.max(dx / T.RUN, T.JUMP_OVER)]);
        else if (n < 0 && n >= -3 && dx <= 5) a.to.push([i, Math.max(dx / T.RUN, T.JUMP_UP)]);
        else if (n > 0 && ends.includes(s)) {
          const t = Math.sqrt(2 * n * C / 900) + 0.12;
          if (dx > t * T.RUN) return;
          for (let y = a.y + 1; y < q.y; y++) if (is(q.x, y)) return;   // (another floor catches you)
          let pit = false;                                              // (over spikes you have to jump)
          for (let x = a.x + s; x !== q.x; x += s) for (let y = a.y; y <= y1 + 1; y++) { if (g[y][x] === '^') pit = true; if (floor(g[y][x])) break; }
          a.to.push([i, pit ? Math.max(t + 0.3, dx / T.RUN) : t]);
        }
      });
    }
    return list;
  }
  // where you'll be in `secs` seconds if you run on, to the end of the floor at most (in the air: where you are)
  function ahead(b, S, secs) {
    const p = S.player, x = (p.x + p.w / 2) / C, y = Math.floor((p.y + p.h - 1) / C), v = G.clamp(p.vx / C, -T.RUN, T.RUN), s = Math.sign(v);
    if (!p.onGround || Math.abs(v) < 2) return x;
    let to = Math.floor(x);
    while (b.d.stand.some(q => q.y === y && q.x === to + s)) to += s;
    return s > 0 ? Math.max(x, Math.min(x + v * secs, to + 0.5)) : Math.min(x, Math.max(x + v * secs, to + 0.5));
  }
  // seconds from there (x) to every cell of the list; from: the cell you're on
  function reach(b, S, x) {
    const list = b.d.stand, p = S.player, y = (p.y + p.h - 1) / C, cx = Math.floor(x), cy = Math.floor(y), time = list.map(() => Infinity);
    let from = -1, near = Infinity;
    list.forEach((q, i) => {
      const below = q.y - cy, d = Math.abs(q.x - cx) * 3 + (below < 0 ? 40 - below : below);
      if (d < near) { near = d; from = i; }
    });
    if (from < 0) return { time, from };
    const q0 = list[from], fall = q0.y - y + 1;
    time[from] = Math.abs(q0.x + 0.5 - x) / T.RUN + (fall > 1.2 ? Math.sqrt(2 * fall * C / 900) + (p.vy < 0 ? -p.vy / 450 : 0) : 0) + (q0.y < cy ? 0.3 : 0) + (Math.abs(p.vx) > 20 ? T.TURN : 0);
    const todo = new Set([from]);
    while (todo.size) {
      let i = -1;
      for (const k of todo) if (i < 0 || time[k] < time[i]) i = k;
      todo.delete(i);
      for (const [k, t] of list[i].to) if (time[i] + t < time[k]) { time[k] = time[i] + t; todo.add(k); }
    }
    return { time, from };
  }
  const covers = (rects, x, y) => rects.some(r => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h);

  // ---------- its attacks ----------
  // rects: cells that are deadly together ({ x, y, w, h, d: seconds later than the first }), look: how they're drawn,
  // path(k): where its tip is on the way (cells, k 0..1)
  function rect(b, x, y, w, h, look, d) {
    const [x0, y0, x1, y1] = b.c.page, l = Math.max(x0, x), t = Math.max(y0, y), r = { x: l, y: t, w: Math.min(x1 + 1, x + w) - l, h: Math.min(y1 + 1, y + h) - t, look, d: d || 0 };
    return r.w > 0 && r.h > 0 ? [r] : [];
  }
  const line = (b, y, d) => rect(b, 1, y - T.LINE + 1, 99, T.LINE, 'line', d);
  const column = (b, x, d) => rect(b, x - (T.COL >> 1), 1, T.COL, 99, 'col', d);
  function ring(b, x, y) {
    const [w, h] = T.RING, l = x - (w >> 1), t = y - h + 2;
    return [...rect(b, l + 2, t, w - 4, 1, 'ring'), ...rect(b, l, t + 1, w, h - 2, 'ring'), ...rect(b, l + 2, t + h - 1, w - 4, 1, 'ring')];
  }
  const along = (r) => r.look === 'line' ? (k) => [r.x + r.w * (1 - k), r.y + r.h - 0.5] : r.look === 'col' ? (k) => [r.x + r.w / 2, r.y + 2 + (r.h - 2) * k] : null;
  const around = (o) => (k) => [o.x + Math.cos(k * 6.3 - 0.8) * o.w / 2, o.y + Math.sin(k * 6.3 - 0.8) * o.h / 2];
  const both = (f, g) => (k) => (k < 0.5 ? f(k * 2) : g(k * 2 - 1));
  const circle = (x, y) => ({ x: x + 0.5, y: y - T.RING[1] / 2 + 2, w: T.RING[0], h: T.RING[1] });

  const MAKE = {
    line(b, q) { const r = line(b, q.y); return { rects: r, path: along(r[0]) }; },
    col(b, q) { const r = column(b, q.x + Math.floor(b.d.rng() * 3) - 1); return { rects: r, path: along(r[0]) }; },
    ring(b, q) { const o = circle(q.x, q.y); return { rects: ring(b, q.x, q.y), rings: [o], path: around(o) }; },
    cross(b, q) { const r = line(b, q.y), s = column(b, q.x); return { rects: [...r, ...s], path: both(along(r[0]), along(s[0])) }; },
    cols(b, q) { const side = b.d.rng() < 0.5 ? -1 : 1, r = column(b, q.x), s = column(b, q.x + side * (6 + Math.floor(b.d.rng() * 3))); return s.length ? { rects: [...r, ...s], path: both(along(r[0]), along(s[0])) } : null; },
    rings(b, q) {   // one round you, one round a place near you
      const l = b.d.stand.filter(s => (s.y !== q.y || Math.abs(s.x - q.x) > 9) && Math.abs(s.x - q.x) < 14 && Math.abs(s.y - q.y) < 7), s = l.length && pick(b, l);
      if (!s) return null;
      const o = circle(q.x, q.y), o2 = circle(s.x, s.y);
      return { rects: [...ring(b, q.x, q.y), ...ring(b, s.x, s.y)], rings: [o, o2], path: both(around(o), around(o2)) };
    },
    // the whole page: every second column (line), you're in one of them; then the others
    allCols(b, q, off) {
      const w = T.COL, o = off != null ? off : q.x - Math.floor(b.d.rng() * w), rects = [];
      for (let x = o - 2 * w * 9, i = 0; x < 60; x += 2 * w) { const r = rect(b, x, 1, w, 99, 'col', i * T.SWEEP); if (r.length) { rects.push(r[0]); i++; } }
      return { rects, path: (k) => [2 + 42 * k, 3 + Math.sin(k * 40) * 1.5], next: off == null ? ['allCols', o + w] : null };
    },
    allLines(b, q, off) {
      const rows = [...new Set(b.d.stand.map(s => s.y))].sort((m, n) => m - n), o = off != null ? off : rows.indexOf(q.y) % 2, rects = [];
      rows.forEach((y, i) => { if (i % 2 === o) rects.push(...line(b, y, rects.length * T.SWEEP)); });
      return { rects, path: (k) => [44 - Math.abs(Math.sin(k * 9)) * 5, 6 + 13 * k], next: off == null ? ['allLines', 1 - o] : null };
    },
  };
  // (phase 2 was ring, cross, cols, rings, ring: now two things at once more often)
  const KINDS = [['line', 'col'], ['ring', 'cross', 'cols', 'rings', 'cross', 'cols'], ['allCols', 'allLines', 'ring', 'allCols', 'allLines', 'cross']];
  const CALM = [['line', 'col'], ['ring', 'line', 'col'], ['ring', 'col', 'cross']];   // while there's a word to reach

  const EASY = ['col', 'line', 'ring'];   // for places where nothing else would be fair

  // a fair attack of this kind, or null
  function attempt(b, S, kind, off) {
    // fair: you see it after REACT seconds, have run on until then, and still get away
    const d = b.d, { time, from } = reach(b, S, ahead(b, S, T.REACT)), q = d.stand[from] && d.stand[reach(b, S, ahead(b, S, b.c.aim[b.phase])).from];
    if (!q) return null;
    const a = MAKE[kind](b, q, off), warn = off != null ? T.again : b.c.warn[b.phase], s = b.spot;
    if (!a || !a.rects.length) return null;
    if (s && a.rects.some(r => r.x * C < s.x + s.w / 2 && (r.x + r.w) * C > s.x - s.w / 2 && r.y * C < s.y + s.h / 2 && (r.y + r.h) * C > s.y - s.h / 2)) return null;
    const limit = warn - T.REACT - T.SPARE + 1e-6;
    if (!d.stand.some((n, i) => time[i] <= limit && !covers(a.rects, n.x, n.y))) return null;
    return Object.assign(a, { kind, warn, t: 0, last: Math.max(...a.rects.map(r => r.d)), done: false });
  }
  function attack(b, S) {
    const d = b.d, kinds = b.spot ? CALM[b.phase] : !b.phase && !d.was ? T.first : (d.count === b.c.round[b.phase] - 1 && T.last[b.phase]) || KINDS[b.phase];
    let a = null;
    if (d.follow) { a = attempt(b, S, d.follow[0], d.follow[1]); d.follow = null; if (!a) return; }
    for (let i = 0; i < 16 && !a; i++) {
      const kind = pick(b, i < 9 ? kinds : EASY);
      if (kind === d.was && i < 6) continue;
      a = attempt(b, S, kind);
    }
    if (!a) { d.next = 0.15; return; }   // (you're on the way somewhere: it waits a moment)
    d.was = a.kind; d.att = a; d.follow = a.next || null; d.count++;
    if (b.phase === 2 && a.next) speak(b, 'page'); else if (d.rng() < 0.55) speak(b, 'mark');
  }
  function runAttack(b, S, dt) {
    const a = b.d.att, d = b.d;
    if (!a) return;
    a.t += dt;
    for (const r of a.rects) {
      const t = a.t - a.warn - r.d;
      if (t < 0 || t > T.hold) continue;
      if (!r.hit) { r.hit = true; S.world.shake(1, 0.1); for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) d.struck.add(y * 64 + x); }
      if (B.touches(S, r.x * C, r.y * C, r.w * C, r.h * C)) B.kill(S);
    }
    if (a.t >= a.warn + a.last + T.hold && !a.done) { a.done = true; d.next = a.next ? 0.1 : b.c.pause[b.phase] + (b.spot ? b.c.slow : 0); }
    if (a.t >= a.warn + a.last + T.hold + T.FADE) d.att = null;
  }

  // ---------- its mistake ----------
  function misspell(b, S) {
    const d = b.d, all = b.c.spots[b.phase] || T.spots[0], p = S.player, far = (q) => Math.hypot(q[0] - p.x / C, (q[1] - p.y / C) * 1.5);
    let l = all.filter(q => q !== d.place && far(q) > 9);
    if (!l.length) l = all.filter(q => q !== d.place);
    d.place = pick(b, l.length ? l : all);
    d.typo = pick(b, WORDS.filter(w => w !== d.typo));
    const w = d.typo[0];
    B.spot(b, { x: (d.place[0] + 0.5) * C, y: (d.place[1] + 0.5) * C, w: (w.length + 1) * C, h: 2.6 * C, art: [w, '~'.repeat(w.length)], color: K.warn });
    d.show = b.c.show[b.phase]; d.next = b.c.breath; d.count = 0; d.oops = 1; d.follow = null;
    speak(b, 'oops', 1.6);
  }

  // ---------- where the pen is ----------
  function move(b, S, dt) {
    const d = b.d, a = d.att;
    let to = [HOME[0], HOME[1] + Math.sin(S.t * 2) * 0.25], fast = 9;
    if (a && !a.done) {
      const k = a.t / a.warn;
      if (k < T.WRITE) { to = a.path(k / T.WRITE); fast = 26; }
      else if (k < 1) { const s = a.path(0), z = (k - T.WRITE) / (1 - T.WRITE); to = [s[0] + 1.5 * z + Math.sin(a.t * 50) * 0.12, s[1] - 1.5 * z]; fast = 16; }
      else { to = a.path(Math.min(1, (a.t - a.warn) / (T.hold * 0.8 + a.last))); fast = 34; }
    }
    const f = 1 - Math.exp(-dt * fast);
    b.x += (to[0] * C - b.x) * f; b.y += (to[1] * C - b.y) * f;
  }
  function calm(b, dt) {
    const d = b.d;
    if (d.word && (d.word.t -= dt) <= 0) d.word = null;
    d.oops = Math.max(0, d.oops - dt * 0.6); d.hurt = Math.max(0, d.hurt - dt * 0.7);
    d.ink += ((B.HITS - b.phase) / B.HITS - d.ink) * Math.min(1, dt * 2);
  }

  B.register('pen', {
    name: 'Red Pen', line: 'you are the mistake', wonLine: 'it ran dry. a+ for you!', T,
    enter(b, S) {
      const again = b.tries > 1 || S.run.deaths > 0;
      b.d = { rng: G.rng(b.c.seed != null ? b.c.seed + ':' + b.phase : Math.random()), stand: standing(S, b.c.page), struck: new Set(), att: null, follow: null, next: 0, count: 0, was: '', place: null, typo: null, show: 0,
        word: null, oops: 0, hurt: 0, ink: (B.HITS - b.phase) / B.HITS, fixed: null, won: 0 };
      b.x = HOME[0] * C; b.y = HOME[1] * C;
      b.d.letters = [];
      for (const [y, text] of HOMEWORK) Array.from(text).forEach((ch, i) => { const x = b.c.page[0] + 1 + i; if (ch !== ' ' && S.room.grid[y] && S.room.grid[y][x] === ' ') b.d.letters.push([x, y, ch]); });
      if (again && b.mode !== 'won') speak(b, 'dead', 2.2);
    },
    phase(b) { b.d.next = 0.1; b.d.count = 0; },
    update(b, S, dt) {
      const d = b.d;
      if (b.spot && (d.show -= dt) <= 0) { b.spot = null; d.count = 0; speak(b, 'fixed'); }
      if (d.next > 0) d.next -= dt;
      const idle = !d.att || d.att.done;
      if (idle && d.next <= 0) { if (!b.spot && !d.follow && d.count >= b.c.round[b.phase]) misspell(b, S); else attack(b, S); }
      runAttack(b, S, dt);
      move(b, S, dt); calm(b, dt);
    },
    hit(b, S) {
      const d = b.d;
      d.att = null; d.follow = null; d.hurt = 1; d.oops = 0;
      d.fixed = d.place && { x: (d.place[0] + 0.5) * C, y: d.place[1] * C, text: d.typo[1], t: 0 };
      speak(b, 'hit', 1.6);
      for (let i = 0; i < 16; i++) S.fx.add({ x: b.x + (Math.random() - 0.5) * 50, y: b.y - 40 - Math.random() * 40, vx: (Math.random() - 0.5) * 80, vy: -30 - Math.random() * 40, g: 260, life: 0.6 + Math.random() * 0.6, ch: pick(b, ['.', ',', 'o']), color: K.spike });
    },
    rest(b, S, dt) { move(b, S, dt); calm(b, dt); if (b.d.fixed) b.d.fixed.t += dt; },
    win(b, S) { this.hit(b, S); b.d.word = null; },
    after(b, S, dt) { b.d.won += dt; if (b.d.fixed) b.d.fixed.t += dt; },

    // ---------- drawing ----------
    // the pen's characters: [x, y, char, color]
    parts(b, S) { return this.body(b, S, b.x, b.y); },
    body(b, S, x, y) {
      const d = b.d, out = [], hurt = d.hurt > 0.35, x0 = x - 4.5 * C, y0 = y - 13.5 * C, p = S.player;
      const busy = d.att && !d.att.done, brow = hurt ? ['/', '\\'] : d.oops > 0 ? ['/', '\\'] : ['\\', '/'];
      const level = INK[1] + 1 - d.ink * (INK[1] - INK[0] + 1);
      const ink = G.mixColor(K.bg, K.spike, 0.6), tick = Math.floor(S.t * 2);
      ART.forEach((l, r) => {
        for (let c = 0; c < l.length; c++) {
          let ch = l[c], color = c > 8 ? K.text : r < 10 && r !== 1 && r !== 2 && r !== 9 ? K.spike : r > 10 ? K.text : K.spike;
          if (ch === ' ' && r >= INK[0] && r <= INK[1] && r >= level && c > 0 && c < 8 && r !== 4 && r !== 5 && r !== 7) { ch = G.hash2(c, r + tick) < 0.5 ? ':' : '.'; color = ink; }
          if (ch !== ' ') out.push([x0 + c * C, y0 + r * C, ch, color]);
        }
      });
      const at = (c, r, ch, color) => out.push([x0 + c * C, y0 + r * C, ch, color]);
      const dx = p.x - (x0 + 4 * C), dy = p.y - (y0 + 5 * C), n = Math.hypot(dx, dy) || 1;
      for (const [i, c] of [[0, 2], [1, 6]]) {
        at(c, 4, brow[i], K.text);
        at(c - 1, 5, '(', K.text); at(c + 1, 5, ')', K.text);
        out.push([x0 + c * C + (hurt ? 0 : dx / n * 2.4), y0 + 5 * C + (hurt ? 0 : dy / n * 1.8), hurt ? 'x' : 'o', K.text]);
      }
      const mouth = hurt ? 'ooo' : d.oops > 0 ? ' o ' : busy ? '===' : '---';
      for (let i = 0; i < 3; i++) if (mouth[i] !== ' ') at(3 + i, 7, mouth[i], K.warn);
      return out;
    },
    under(b, S, R, a) {
      const d = b.d, won = b.mode === 'won';
      // the homework, and what's been crossed out in it
      const soft = G.mixColor(K.bg, K.textDim, 0.55), old = G.mixColor(K.bg, K.spike, 0.35);
      for (const [x, y, ch] of d.letters) { const cut = d.struck.has(y * 64 + x); B.put(R, x * C, y * C, cut ? '-' : ch, cut ? old : soft, 1); }
      // the grade
      const mark = GRADES[b.phase], pop = won ? 1 + 1.2 * Math.max(0, 1 - d.won * 1.6) : 1, color = won ? K.good : G.mixColor(K.bg, K.spike, 0.6), gx = 41 * C, gy = 4 * C;
      for (let i = 0; i < mark.length; i++) R.cell(gx + (i - (mark.length - 1) / 2) * 2.2 * C, gy, mark[i], color, 1, 3 * pop, 3 * pop);
      if (b.spot) {   // (a yellow marker behind the word)
        const s = b.spot, w = d.typo[0].length + 1, y = B.row(S, a, s.y - C);
        R.fillCells(B.col(S, a, s.x) - w / 2, y, w, 2, see(K.warn, 0.16 + 0.07 * Math.sin(s.t * 5)));
      }
      if (d.att) for (const r of d.att.rects) {   // (behind the pen and the @; what's written there comes in front)
        const t = d.att.t - d.att.warn - r.d, f = t > T.hold ? 1 - (t - T.hold) / T.FADE : 1;
        if (f > 0) R.fillCells(B.col(S, a, r.x * C), B.row(S, a, r.y * C), r.w, r.h, see(K.spike, t >= 0 ? 0.45 * f : 0.1 + 0.14 * Math.min(1, d.att.t / d.att.warn)));
      }
      // its place beside the page
      R.fillCells(B.col(S, a, 46 * C), B.row(S, a, 0), 10, 16, K.bg);
      if (won) return;
      const q = b.at(a), wob = d.hurt > 0 ? Math.sin(S.t * 45) * 2.5 * d.hurt : 0, x = q.x + wob, tint = G.mixColor(K.bg, K.spike, 0.16), full = G.mixColor(K.bg, K.spike, 0.34);
      const level = INK[1] + 1 - d.ink * (INK[1] - INK[0] + 1);
      FILL.forEach(([c, w, n], r) => {
        const cx = B.col(S, a, x - 4.5 * C + c * C), cy = B.row(S, a, q.y - 13.5 * C + r * C), top = CFG.VIEW_TOP, end = cy + (n || 1);
        if (!w || end <= top) return;
        R.fillCells(cx, Math.max(top, cy), w, end - Math.max(top, cy), tint);
        if (n) { const from = Math.max(top, cy - r + level), to = cy - r + INK[1] + 1; if (to > from) R.fillCells(cx, from, w, to - from, full); }
      });
      for (const [px, py, ch, col] of this.body(b, S, x, q.y)) if (py > -C) B.put(R, px, py, ch, col, 1);
    },
    over(b, S, R, a) {
      const d = b.d, att = d.att;
      if (d.fixed && (b.mode === 'rest' || b.mode === 'won')) {
        const f = d.fixed, n = f.text.length, up = Math.min(1, f.t * 3);
        for (let i = 0; i < n; i++) R.cell(f.x + (i - n / 2) * C, f.y - up * 3, f.text[i], K.good, 1);
      }
      if (att) this.drawAttack(b, S, R, a, att);
      if (b.spot && !(b.tip > 0)) R.label(b.spot.x, b.spot.y - b.spot.h / 2 - C * 1.1, [[b.phase ? 'mistake!' : 'mistake! dash!', K.warn]], 1, 0.85);
      if (d.word && b.mode !== 'won') d.word.text.split('\n').forEach((l, i, all) => R.label(50.5 * C, (all.length > 1 ? 0.2 + i * 0.9 : 0.8) * C, [[l, K.text]], Math.min(1, d.word.t / 0.3), 0.85));
    },
    drawAttack(b, S, R, a, att) {
      const g = S.room.grid, open = (x, y) => g[y][x] === ' ' || g[y][x] === '-', k = Math.min(1, att.t / att.warn), drawn = Math.min(1, k / T.WRITE), thin = att.rects.length > 3 && att.kind === 'allCols' ? 1 : 0;
      att.rects.forEach((r) => {
        const t = att.t - att.warn - r.d, land = t >= 0, gone = t > T.hold, f = gone ? 1 - (t - T.hold) / T.FADE : 1;
        if (f <= 0) return;
        for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) {
          if (!open(x, y)) continue;
          if (land) { if (r.look !== 'col' || (x - r.x) % 2 === thin) B.put(R, x * C, y * C, r.look === 'line' ? '=' : r.look === 'col' ? '|' : 'x', K.spike, f); }
          else if ((thin ? x + 4 * y : x + y) % (thin ? 8 : 2) === 0) B.put(R, x * C, y * C, '.', K.spike, 0.3 + 0.6 * k);
        }
        if (land) return;
        // what the pen writes: a wavy line under a row, a zigzag down a column
        if (r.look === 'line') { for (let x = r.x + r.w - 1; x >= r.x + r.w * (1 - drawn); x--) if (open(x, r.y + r.h - 1)) R.cell(x * C, (r.y + r.h - 0.75) * C + Math.sin(x * 1.6) * 1.6, '~', K.spike, 1); }
        else if (r.look === 'col') for (let y = r.y; y < r.y + r.h * drawn; y++) if (open(r.x + (r.w >> 1), y)) R.cell((r.x + (r.w - 1) / 2) * C + (y % 2 ? 2 : -2), y * C, y % 2 ? '/' : '\\', K.spike, 1);
      });
      (att.rings || []).forEach((o, i, all) => {
        const part = Math.min(1, Math.max(0, drawn * all.length - i)), m = 26;
        if (k < 1) for (let j = 0; j < m * part; j++) { const q = j / m * 6.283 - 0.8; R.cell((o.x + Math.cos(q) * o.w / 2 - 0.5) * C, (o.y + Math.sin(q) * o.h / 2 - 0.5) * C, 'o', K.spike, 1); }
      });
    },
  });
})();
