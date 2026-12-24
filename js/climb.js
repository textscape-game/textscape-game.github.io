'use strict';
// The endless climb: one very tall room (the tower) built from drawn pieces (js/levels/climb.js), and a
// wall of static that rises from below. One life; the score is the highest point you stood on, in cells.
//   G.Climb.tower(seed)   a level with one tall room; the same seed gives the same tower
//   G.Climb.start(o)      starts a run: { kind: 'random' | 'day' | 'race', seed, hold, onOver }
//   G.Climb.summary()     { best, bestDay, runs }
G.Climb = (function () {
  const CFG = G.CFG, C = CFG.CELL, K = CFG.COLORS, W = CFG.VIEW_COLS, VH = CFG.VIEW_ROWS;

  // ---------- the numbers to tune ----------
  const T = {
    PIECES: 80,            // pieces in a tower
    EASY_FIRST: 3,         // the first ones are always easy
    // the static (cells, seconds)
    DELAY: 2.5,            // it waits this long after you first move (a race: after the countdown)
    SPEED: 1.3,            // cells a second at first
    PER_SECOND: 0.008,     // faster by this much every second...
    PER_CELL: 0.003,       // ...and for every cell of height
    MAX_SPEED: 5,          // never faster than this
    MAX_BELOW: 33,         // never further below you than this (about 1.5 screens)
    FORGIVE: 0.3,          // how deep your feet may be in it
    WARN: 22,              // its distance is shown when it's out of view but nearer than this
    // after a run
    WAIT: 0.4,             // Jump and Enter do nothing for this long, so a last jump can't restart
    KEEP_DAYS: 30,         // days of the daily tower that are remembered
  };

  // ---------- the tower ----------
  const wall = (n) => '#'.repeat(n);
  const row = (side, mid) => wall(side) + mid.padEnd(W - 2 * side) + wall(side);
  const SEAM = row(24, '-'.repeat(8)), OPEN = row(24, '');
  const TOP = [OPEN, OPEN];                                      // above the last piece: the way out
  const START = [
    SEAM, row(16, ''), row(16, ''), row(16, ' '.repeat(6) + '-'.repeat(12)), row(16, ''), row(16, ' '.repeat(12) + '@'),
    wall(W), wall(W), wall(W),
  ];
  const START_FLOOR = START.findIndex(r => r.includes('@')) + 1;   // the floor's row in it
  const PLAIN = { id: 'plain', d: 1, map: [SEAM, OPEN, OPEN, SEAM, OPEN, OPEN, SEAM, OPEN, OPEN, SEAM, OPEN, OPEN] };   // (only if there are no pieces at all)

  // pieces that can be used: right size, and nothing that works for a whole room at once or ends a run
  const usable = (p) => !!p && Array.isArray(p.map) && p.map.length > 2 && p.map.every(r => typeof r === 'string' && r.length === W && !/[@FkD=O]/.test(r));
  let lists = null, listsOf = null;
  // [easy, medium, hard]: [{ rows, turned }] (worked out once)
  function pools() {
    const all = G.CLIMB_PIECES || [];
    if (lists && listsOf === all) return lists;
    const ok = all.filter(usable);
    if (!ok.length) ok.push(PLAIN);
    lists = [1, 2, 3].map(d => ok.filter(p => (p.d === 2 || p.d === 3 ? p.d : 1) === d)
      .map(p => ({ rows: G.Level.bare(p).map, turned: G.Level.mirror(p).map })));
    listsOf = all; last = null;
    return lists;
  }
  // how often easy, medium and hard pieces come as piece number i
  const odds = (i) => [
    Math.max(0.08, 1 - i / 14),
    Math.min(1, i / 8) * (1 - 0.4 * Math.min(1, i / 50)),
    G.clamp((i - 8) / 30, 0, 1.2),
  ];
  let last = null;   // the tower made last: { seed, level } (starting the day's one again)
  function tower(seed) {
    seed = String(seed);
    const from = pools();
    if (last && last.seed === seed) return last.level;
    const rnd = G.rng('climb ' + seed), used = [[], [], []], parts = [START];
    for (let i = 0; i < T.PIECES; i++) {
      // (always the same number of rnd() calls for a piece, whatever comes out)
      const a = rnd(), b = rnd(), turn = rnd() < 0.5;
      const w = (i < T.EASY_FIRST ? [1, 0, 0] : odds(i)).map((x, d) => (from[d].length ? x : 0));
      const sum = w[0] + w[1] + w[2];
      let d = from.findIndex(l => l.length), left = a * sum;   // (the easiest there is, if none of the wanted kind)
      if (sum > 0) for (d = 0; d < 2 && left >= w[d]; d++) left -= w[d];
      const pool = from[d], seen = used[d];
      const recent = seen.slice(-Math.min(6, pool.length - 1) || seen.length);
      const free = pool.filter(p => !recent.includes(p));
      const p = free[Math.floor(b * free.length)] || pool[0];
      seen.push(p);
      parts.push(turn ? p.turned : p.rows);
    }
    parts.push(TOP);
    const map = [].concat(...parts.reverse());
    const level = { name: 'Endless climb', rooms: [{ name: '', map, tall: true, floor: map.length - START.length + START_FLOOR }] };
    last = { seed, level };
    return level;
  }

  // ---------- records ----------
  // { best, bestTime, bestDay, runs, days: { '2026-12-23': { c: cells, t: seconds } } }
  // (best: the highest climb of any kind; bestDay: the highest in a tower of the day)
  const num = (v, max) => (typeof v === 'number' && isFinite(v) && v > 0 ? Math.min(v, max) : 0);
  const cellsOf = (v) => (num(v, 1e9) > 20000 ? 0 : Math.floor(num(v, 20000)));
  const timeOf = (v) => num(v, 1e6) || null;
  const better = (c, t, c0, t0) => c > c0 || (c === c0 && c > 0 && t != null && (t0 == null || t < t0));
  const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
  function clean(raw) {
    const r = obj(raw), days = {}, d = obj(r.days), limit = G.today(-1);   // (a day ahead: another time zone)
    const names = Object.keys(d).filter(k => /^\d{4}-\d\d-\d\d$/.test(k) && k <= limit && cellsOf(obj(d[k]).c));
    for (const k of names.sort().slice(-T.KEEP_DAYS)) days[k] = { c: cellsOf(d[k].c), t: timeOf(d[k].t) };
    const bestDay = Object.values(days).reduce((m, q) => Math.max(m, q.c), cellsOf(r.bestDay));
    const best = cellsOf(r.best);
    return {
      best: Math.max(best, bestDay), bestTime: best >= bestDay && best ? timeOf(r.bestTime) : null,
      bestDay, runs: Math.floor(num(r.runs, 1e7)), days,
    };
  }
  let rec = null;
  const all = () => rec || (rec = clean(G.Store.get('climb', {})));
  const save = (r) => { rec = clean(r); G.Store.set('climb', rec); };
  const dayBest = (date) => { const d = all().days[date]; return d ? d.c : 0; };
  // joins two records, the better one of each; true if something new came in
  function merge(raw) {
    const a = all(), b = clean(raw), days = Object.assign({}, a.days);
    for (const k in b.days) if (!days[k] || better(b.days[k].c, b.days[k].t, days[k].c, days[k].t)) days[k] = b.days[k];
    const top = better(b.best, b.bestTime, a.best, a.bestTime) ? b : a, before = JSON.stringify(a);
    save({ best: top.best, bestTime: top.bestTime, bestDay: Math.max(a.bestDay, b.bestDay), runs: Math.max(a.runs, b.runs), days });
    return JSON.stringify(rec) !== before;
  }
  G.SaveFile.addRecords('climb', { all, merge, reset: () => save({}) });
  const summary = () => { const r = all(); return { best: r.best, bestDay: r.bestDay, runs: r.runs }; };

  // ---------- a run (a mode of G.Play, see js/game.js) ----------
  const NAMES = { random: 'Random tower', day: 'Tower of the day', race: 'Tower race' };
  const newSeed = () => Math.random().toString(36).slice(2, 10).padEnd(8, '0');

  function start(o) {
    o = o || {};
    const kind = NAMES[o.kind] ? o.kind : 'random', race = kind === 'race', date = G.today();
    const seed = kind === 'day' ? date : o.seed != null && o.seed !== '' ? String(o.seed) : newSeed();
    const level = tower(seed), key = 't:' + seed, floorY = level.rooms[0].floor * C;
    // the static: y = its top edge, py = a step ago, t = seconds until it starts (null: you haven't moved)
    const m = {
      noProgress: true, leaveLabel: 'Leave the climb', again: race ? 'One life: no retry' : 'Start again',
      kind, cells: 0, y: 0, py: 0, wait: race ? T.DELAY : null, x0: 0, res: null, told: false, best: 0,
    };
    m.start = (S) => {
      S.hold = num(o.hold, 60);
      m.best = kind === 'day' ? dayBest(date) : race ? 0 : all().best;
    };
    m.room = (S) => { m.y = m.py = S.room.ph; m.x0 = S.player.x; };
    m.update = (S, dt) => {
      m.py = m.y;
      const p = S.player, feet = p.y + p.h, invincible = G.Settings.invincible;
      if (m.res || S.hold > 0 || p.state === 'dead') return;
      if (p.onGround) m.cells = Math.max(m.cells, Math.floor((floorY - feet) / C));
      dt *= G.Settings.speed;
      if (m.wait == null && (Math.abs(p.x - m.x0) > 1 || feet < floorY)) m.wait = T.DELAY;
      if (m.wait == null) return;
      if (m.wait > 0) m.wait -= dt;
      else {
        m.age = (m.age || 0) + dt;
        m.y -= Math.min(T.MAX_SPEED, T.SPEED + m.age * T.PER_SECOND + m.cells * T.PER_CELL) * C * dt;
      }
      m.y = Math.min(m.y, feet + T.MAX_BELOW * C);
      if (invincible) m.y = Math.max(m.y, feet);   // (it stays at your feet)
      else if (feet > m.y + T.FORGIVE * C) { m.caught = true; p.die(S.world); }
    };
    // The run is over, however it ended: the score is saved, once.
    const end = (S, won) => {
      if (m.res) return;
      if (won) m.cells = level.rooms[0].floor;
      m.res = { cells: m.cells, time: S.run.time, won: !!won, assisted: S.run.assisted, newBest: false, best: m.best };
      if (m.wait == null) return;                  // (left before the first move)
      if (!S.run.assisted) {
        const r = all(), c = m.cells, t = S.run.time, days = Object.assign({}, r.days), d = days[date] || { c: 0, t: null };
        const top = better(c, t, r.best, r.bestTime), day = kind === 'day' && better(c, t, d.c, d.t);
        if (day) days[date] = { c, t };
        m.res.newBest = c > m.best;
        save({ best: top ? c : r.best, bestTime: top ? t : r.bestTime, bestDay: kind === 'day' ? Math.max(c, r.bestDay) : r.bestDay, runs: r.runs + 1, days });
        G.Cosmetics.check();
      }
    };
    // a race's end: told once, after the death effect
    const tell = () => {
      if (!race || m.told) return;
      m.told = true;
      if (typeof o.onOver === 'function') o.onOver({ cells: m.res.cells, time: m.res.time });
    };
    const result = () => { if (race) tell(); else G.Game.setScene('climbover', { m }); };
    m.death = (S) => { end(S); S.done = true; };   // (done: the clock stops)
    m.respawn = () => { if (G.Game.scene === 'play') result(); return true; };
    // (a race is told by stop, which comes right after this: onOver may begin another run)
    m.finish = (S) => { end(S, true); if (race) S.hold = Infinity; else result(); return true; };
    m.stop = (S) => { end(S); tell(); };
    m.retry = () => { if (!race) again(kind); return true; };
    m.leave = () => G.Game.setScene('climb');
    m.hud = (S) => {
      const best = Math.max(m.best, S.run.assisted ? 0 : m.cells), time = m.res ? m.res.time : S.run.time;
      return {
        left: NAMES[kind] + '  height ' + m.cells,
        right: (race ? '' : m.best && m.cells > m.best && !S.run.assisted ? 'new best!  ' : 'best ' + best + '  ') + (G.Settings.showTimer ? G.fmtTime(time) : ''),
      };
    };
    m.under = (S, R) => { if (m.best) drawBest(S, R, floorY - m.best * C); };
    m.screen = (S, R) => drawWarning(S, R, m);
    m.over = (S, R, a) => drawStatic(S, R, a, m);
    G.Game.setScene('play', { level, key, netKey: key, mode: m });
  }
  const again = (kind) => start({ kind });

  // ---------- drawing ----------
  const camYOf = (S, a) => S.prevCamY + (S.camY - S.prevCamY) * a;
  // your best height: a dotted line across the tower
  function drawBest(S, R, wy) {
    const cy = Math.floor(wy / C), color = K.accent2;
    for (let x = 0; x < W; x += 2) if (Math.abs(x + 0.5 - W / 2) > 2.6 && G.Level.tile(S.room, x, cy) === ' ') R.cell(x * C, wy - C * 0.8, '.', color, 0.6);
    R.label(W * C / 2, wy - C * 0.9, [['best', color]], 0.9, 0.7);
  }
  // The static: every cell keeps its character for a while, each at its own moment, so it shimmers
  // instead of flashing. Its top edge is in the danger color.
  // side: it comes from the left (js/chase.js; true) or from the 'right' (js/boss.js) instead, m.x its edge.
  const NOISE = '#%@*+=:.;';
  function drawStatic(S, R, a, m, side) {
    const right = side === 'right', edge = side ? m.px + (m.x - m.px) * a : m.py + (m.y - m.py) * a;
    const camX = S.prevCamX + (S.camX - S.prevCamX) * a, camY = camYOf(S, a);
    // at: where its edge is in the view (columns, or rows); r: how deep in the static (0: its edge), c: along the edge
    const at = side ? (edge - camX) / C : (edge - camY) / C;
    if (right ? at >= W : side ? at <= 0 : at > VH + 1) return;
    const x0 = right ? Math.max(0, at) : 0;
    if (side) R.fillCells(x0, CFG.VIEW_TOP, right ? W - x0 : Math.min(W, at), VH, G.bgA(0.82));
    else R.fillCells(0, CFG.VIEW_TOP + Math.max(0, at), W, VH, G.bgA(0.82));
    const colors = [K.wallInner, K.textDim, K.wallInner, K.wall];
    const from = Math.max(0, Math.floor(side && !right ? at - W : -at)), to = right ? W - at : side ? at : VH - at, n = side ? VH + 1 : W, y0 = Math.floor(camY / C) * C;
    for (let r = from; r < to; r++) {
      for (let c = 0; c < n; c++) {
        const own = G.hash2(c * 7 + 1, r * 13 + 5), h = G.hash2(c * 31 + r, Math.floor(S.t * 5 + own * 40) + r * 17);
        if (h < 0.18 && r) continue;
        const ch = NOISE[Math.floor(h * NOISE.length)];
        const x = right ? edge + r * C : side ? edge - (r + 1) * C : c * C, y = side ? y0 + c * C : edge + r * C;
        if (r === 0) R.cell(x, y, ch, K.spike, 0.6 + 0.4 * h);
        else R.cell(x, y, ch, colors[Math.floor(own * 4)], r === 1 ? 0.9 : 0.65);
      }
    }
  }
  // how far below you it is, while it can't be seen but is near
  function drawWarning(S, R, m) {
    const p = S.player, far = (m.y - p.y - p.h) / C;
    if (m.res || m.wait == null || m.wait > 0 || far > T.WARN || (m.y - S.camY) / C < VH) return;
    warn(R, ' static ' + Math.max(1, Math.ceil(far)) + ' below ', far < 15);
  }
  function warn(R, text, near) {
    const r = CFG.VIEW_TOP + VH - (G.Net && G.Net.connected ? 2 : 1);   // (the online tag is in the last row)
    R.fillCells(Math.floor((W - text.length) / 2), r, text.length, 1, G.bgA(0.85));
    R.textCenter(r, text, near ? K.spike : K.warn);
  }

  // ---------- the result, over the frozen tower ----------
  const over = {
    enter(arg) { this.m = arg.m; this.t = 0; },
    update() {
      const hit = G.Input.state.hit, S = G.Play.state;
      this.t += CFG.DT;
      S.fx.savePrev(); S.fx.update(CFG.DT);   // (the rest of the death effect)
      if (hit.pause || hit.back) { G.Play.quit(); G.Game.setScene('climb'); }
      else if (hit.retry || (this.t > T.WAIT && (hit.jump || hit.confirm))) again(this.m.kind);
    },
    draw() {
      const R = G.Render, m = this.m, o = m.res, keys = G.Binds.first('jump');
      G.Play.draw();
      const lines = [
        ['height ' + o.cells, K.text],
        o.assisted ? ['assists on: no record', K.warn]
          : o.newBest ? [(m.kind === 'day' ? "today's new best!" : 'new best!'), K.good]
          : [(m.kind === 'day' ? "today's best " : 'best ') + Math.max(o.best, o.cells), K.textDim],
        ['time ' + G.fmtTime(o.time), K.textDim],
      ];
      R.box(12, 6, 32, 10);
      R.titleCenter(7, o.won ? 'YOU REACHED THE TOP' : m.caught ? 'THE STATIC GOT YOU' : 'THE CLIMB IS OVER');
      lines.forEach((l, i) => R.textCenter(9 + i, l[0], l[1]));
      const on = this.t > T.WAIT;
      R.textCenter(13, keys + ' or Enter: again', on ? K.accent : K.textDim);
      R.textCenter(14, 'Esc: back', K.textDim);
    },
  };

  // ---------- the menu ----------
  const menu = {
    enter() {
      this.menu = new G.Menu([
        { label: 'Random tower', action: () => again('random') },
        { label: 'Tower of the day', action: () => again('day') },
        { label: 'Back', action: () => G.Game.setScene('title') },
      ]);
    },
    update() {
      if (G.Input.state.hit.back) { G.Game.setScene('title'); return; }
      this.menu.update();
    },
    draw() {
      const R = G.Render, r = all(), today = dayBest(G.today()), i = this.menu.sel;
      R.titleCenter(2, 'ENDLESS CLIMB');
      R.textCenter(4, 'Climb as high as you can. You have one life,', K.textDim);
      R.textCenter(5, 'and a wall of static comes up from below.', K.textDim);
      this.menu.draw(8, 18);
      R.textCenter(13, i === 0 ? 'a new tower every run' : i === 1 ? 'the same tower for everyone, new every day' : '', K.textDim);
      const put = (row, name, v) => { R.text(16, row, name, K.textDim); R.textRight(40, row, String(v), v === '-' ? K.textDim : K.accent); };
      put(16, 'best height', r.best || '-');
      put(17, "today's best", today || '-');
      put(18, 'climbs', r.runs || '-');
      R.textCenter(CFG.SCREEN_ROWS - 2, 'Enter choose   Esc back', K.textDim);
    },
  };
  G.Game.register('climb', menu);
  G.Game.register('climbover', over);

  return { tower, start, summary, T, drawStatic, warn, reload: () => { rec = null; } };
})();
