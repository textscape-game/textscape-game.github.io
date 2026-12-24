'use strict';
// ---------- boss fights: the engine ----------
// A plugin of G.Play (see "modes" in js/game.js): it runs in every room that has  boss: { kind: '...' },
// however you got there (level, practice, editor test). A boss is an object given to G.Boss.register;
// the first one, Backspace, is in the second half of this file. Online everyone has their own fight.
//
// THE RULES IT KEEPS FOR YOU
//   Three hits win. You hit by DASHING through the weak spot (the "spot").
//   A DEATH ENDS THE FIGHT (the retry key too): a new run begins, from phase 0, with a new clock and a new
//   ghost, so a best time is one clean try. Only a checkpoint flag you touched saves you: then you come back
//   there in the phase you touched it in, and the clock runs on, as in any level. A hit alone saves nothing.
//   (In a race the clock is everyone's and runs on. In a level of several rooms the run only begins again if
//   it began in this room; else only the fight does.) After the win nothing kills you.
//   Nothing moves before you do, nor while the room slides in, you're dead or a countdown runs. Your
//   functions get dt at the game speed of the options, and aren't called at all in those times.
//   After a hit there's a moment of rest; after the third the boss falls apart and the way out opens.
//
// THE ROOM (in local-tests/chase/sNN.txt:  boss: {"kind": "...", ...})
//   flags:  [null, null, [cx, cy]]          flags[n]: a checkpoint flag that appears with the n-th hit, and stays
//                                           (flags[0]: there from the start, like an F in the map)
//   gates:  [[x0, y0, x1, y1], ...]         cells that vanish with the 1st, 2nd, 3rd hit (draw them as =; a gate
//                                           may be null). Without a third one the level finishes by itself, `outro` s later
//   spots:  [[cx, cy], ...]                 up to you: a list your boss reads to place its spot
//   delay, rest, outro                      seconds: see T below
//   ...and any number of your own T, for this room only. All of it together is b.c.
//
// A BOSS   G.Boss.register('pen', { ... }): all of them may be left out, except name. b: the fight, S: G.Play.state
//   name, line           shown when the fight begins (line: one short sentence)
//   T: { ... }           your numbers; the room can change them. Read them as b.c.xxx
//   enter(b, S)          the room was built (a new try, or back at a flag): set everything up for b.phase
//   phase(b, S)          the attacks begin: you moved, or the rest after a hit is over
//   update(b, S, dt)     every step of a phase. b.t: seconds in this phase
//   hit(b, S)            the 1st or 2nd hit. b.phase has gone up already; strikes, statics and the spot are gone
//   rest(b, S, dt)       every step of the rest after it (b.rest: seconds left)
//   win(b, S)            the third hit
//   parts(b, S)          [[x, y, char, color], ...] in world units: the characters it falls apart into then
//   after(b, S, dt)      every step after that
//   under/over(b, S, R, a)   draw in the room: behind the @ / in front (not needed for strikes, statics, the spot)
//   screen(b, S, R)      draw on the screen's grid
//
// THE FIGHT (b)
//   phase 0, 1, 2 (3: beaten)    mode 'wait' | 'fight' | 'rest' | 'won'    c: the numbers    t: seconds in this phase
//   tries   which try this is, since you chose the level (1, 2...)
//   x, y    the boss's place, if it has one: b.at(a) -> { x, y } while drawing (smooth)   d: {} for your own things
//
// HELPERS (cells are map cells, x and y world units: 8 a cell)
//   G.Boss.spot(b, { x, y, w, h, art, color })   the weak spot around the point x, y; w, h: its size in units (24, 24).
//                         art: lines of text (without: a glowing ring). Give it again to move it, or change b.spot.x.
//                         null: there's none now. (Only while the attacks run can it be hit, not in the rest)
//   G.Boss.strike(b, { x, y, w, h, warn, hold, ch, text, land })   a rectangle of cells: a red dotted area for `warn`
//                         seconds (0.8), then deadly for `hold` (0.25), then gone. ch: what it's filled with, text: or
//                         these letters. It passes over walls (only its open cells are drawn). land(st): when it lands
//   G.Boss.static(b, { from: 'left' | 'right' | 'below', at, speed })   static with its edge at column (row) `at`, moving
//                         in at `speed` cells a second. Returns it: change .speed whenever you like (below 0: it goes
//                         back), .stop: the column it doesn't pass; .off = true takes it away
//   G.Boss.kill(S)        the only way to kill the player: not when invincible, nor after the win
//   G.Boss.touches(S, x, y, w, h)   is the @ in there (world units)? Grazing the edge by GRAZE units is forgiven
//   G.Boss.open(S, [x0, y0, x1, y1])   cells vanish, new ways out are found      G.Boss.say(b, text, seconds)   a line
//   G.Boss.shatter(S, parts)           characters fall apart (the same list as parts)            at the bottom
//   G.Boss.camX(S, a), G.Boss.col(S, a, wx), G.Boss.row(S, a, wy)   world units -> the screen's columns and rows
//   G.Boss.put(R, x, y, ch, color, alpha)   R.cell for text and art ('-', 'v' and a few more sit higher or lower in the map)
//   G.Boss.state          the fight or null (tests)   G.Boss.summary() -> { backspace, pen, null }: beaten without assists
//
// EXAMPLE
//   G.Boss.register('dot', {
//     name: 'Dot', line: 'it falls on you', T: { every: 1.5 },
//     enter(b, S) { b.d.next = 1; },
//     phase(b, S) { G.Boss.spot(b, { x: 28 * 8, y: 12 * 8 }); },
//     update(b, S, dt) {
//       if ((b.d.next -= dt) > 0) return;
//       b.d.next = b.c.every - 0.3 * b.phase;
//       G.Boss.strike(b, { x: Math.floor(S.player.x / 8) - 1, y: 1, w: 3, h: 20, warn: 0.8, ch: '.' });
//     },
//     parts: (b, S) => [[28 * 8, 12 * 8, '.', G.CFG.COLORS.spike]],
//   });
G.Boss = (function () {
  const CFG = G.CFG, C = CFG.CELL, K = CFG.COLORS, W = CFG.VIEW_COLS, VH = CFG.VIEW_ROWS, TOP = CFG.VIEW_TOP;

  // ---------- the numbers to tune (seconds, world units) ----------
  const T = {
    delay: 0.4,        // the first attack comes this long after you first move
    rest: 2.2,         // peace after a hit
    outro: 2,          // from the win to the end of the level, in a room without a last gate
    DASH_GRACE: 0.12,  // a dash still counts this long after it ended
    GRAZE: 2,          // how deep you may be in a strike (units, 8 a cell)
    FORGIVE: 3.2,      // ...and in a static
    TIP: 2.5,          // "dash into it" stays this long
    NAME: 2.6,         // its name, when the fight begins
    FLAG: 3,           // "a checkpoint!" when one appears
    FADE: 0.2,         // a strike disappears
  };
  const HITS = 3;
  const kinds = {}, LEVELS = { backspace: 's02', pen: 's03', null: 's04' };

  let b = null;        // the fight
  let kept = null;     // { of: S.run, level, mode, flag: { at: S.checkpoint, phase }, told, named, tries }: what outlives a death
  const mine = (S) => (b && b.of === S.run ? b : null);
  const busy = (S) => !!S.trans || S.done || S.hold > 0 || S.player.state === 'dead';
  const has = (f, ...q) => (b.h[f] ? b.h[f](b, ...q) : undefined);

  function kill(S) {
    if (S.world.settings.invincible || S.player.state === 'dead' || (b && b.mode === 'won')) return false;
    S.player.die(S.world);
    return S.player.state === 'dead';
  }
  function touches(S, x, y, w, h) {
    const p = S.player, g = T.GRAZE;
    return p.x + g < x + w && p.x + p.w - g > x && p.y + g < y + h && p.y + p.h - g > y;
  }
  function shatter(S, parts) {
    for (const [x, y, ch, color] of parts || []) {
      if (ch === ' ') continue;
      S.fx.add({ x: x + C / 2, y: y + C / 2, vx: (Math.random() - 0.5) * 110, vy: -20 - Math.random() * 90, g: 260, drag: 0.6, life: 1 + Math.random() * 1.4, ch, color });
    }
  }
  function open(S, q, quiet) {
    const grid = S.room.grid;
    if (!q) return;
    for (let y = q[1]; y <= q[3]; y++) for (let x = q[0]; x <= q[2]; x++) {
      if (!grid[y] || grid[y][x] == null || grid[y][x] === ' ') continue;
      if (!quiet) shatter(S, [[x * C, y * C, grid[y][x], K.key]]);
      grid[y][x] = ' ';
    }
    S.room.exits = G.Level.findExits(S.room);
  }
  const spot = (f, o) => { f.spot = o && Object.assign({ w: 3 * C, h: 3 * C, t: 0 }, o); return f.spot; };
  const strike = (f, o) => { const s = Object.assign({ w: 1, h: 1, warn: 0.8, hold: 0.25, ch: '#', state: 'warn', t: 0 }, o); f.strikes.push(s); return s; };
  function addStatic(f, o) {
    const s = Object.assign({ from: 'left', at: 0, speed: 5, stop: null, off: false }, o);
    s.x = s.px = s.y = s.py = s.at * C;
    f.statics.push(s);
    return s;
  }
  const say = (f, text, secs) => { f.said = { text: String(text).slice(0, W - 4), t: secs || 2 }; };

  // ---------- the course of a fight ----------
  const isFlag = (o) => o.type === 'checkpoint';
  // the flag of this phase appears (pop: with a small effect, else it was there already)
  function addFlag(S, n, pop) {
    const q = Array.isArray(b.c.flags) && b.c.flags[n], cp = S.checkpoint;
    if (!Array.isArray(q) || !S.room.grid[q[1]] || S.room.grid[q[1]][q[0]] == null) return;
    const o = G.Objects.checkpoint(q[0], q[1]);
    o.on = !!cp && cp.cx === q[0] && cp.cy === q[1];
    S.room.objects.push(o);
    if (S.near) S.near.push([-Infinity, Infinity]);
    if (!pop) return;
    o.pop = 0.4;
    S.fx.burst(o.x + C / 2, o.y + C / 2, K.checkpoint, ['*', '+', '.'], 16, 90);
    b.fresh = { o, t: T.FLAG };
    say(b, (b.said ? b.said.text + (/[.!?]$/.test(b.said.text) ? ' ' : '. ') : '') + 'a checkpoint!', T.FLAG);
  }
  // a flag you touch remembers the phase; so does the lit one when you come by again later in the fight
  function runFlags(S) {
    const cp = S.checkpoint, p = S.player;
    if (!cp || b.mode === 'won') return;
    if (!kept.flag || kept.flag.at !== cp) { kept.flag = { at: cp, phase: b.phase }; return; }
    if (kept.flag.phase === b.phase || p.state === 'dead') return;
    const o = S.room.objects.find(q => isFlag(q) && q.on);
    if (!o || p.x >= o.x + C || p.x + p.w <= o.x || p.y >= o.y + C || p.y + p.h <= o.y) return;
    kept.flag.phase = b.phase; o.pop = 0.25;
    S.fx.burst(o.x + C / 2, o.y + C / 2, K.checkpoint, ['*', '+', '.'], 12, 75);
  }

  function hitIt(S) {
    const p = S.player, at = b.spot;
    b.spot = null; b.strikes = []; b.statics = []; b.tip = 0; b.said = null;
    b.phase++; b.t = 0; b.lost = 1;
    p.refillDash(S.world);
    S.world.shake(2.5, 0.25);
    S.fx.burst(at.x, at.y, at.color || K.key, ['*', '+', '.'], 22, 150);
    const gate = b.c.gates && b.c.gates[b.phase - 1];
    open(S, gate);
    if (b.phase < HITS) { b.mode = 'rest'; b.rest = b.c.rest; has('hit', S); addFlag(S, b.phase, true); return; }
    // a flag you didn't take goes: on the way out it would still count as taken
    const left = (o) => !isFlag(o) || o.on;
    if (S.near) S.near = S.near.filter((q, i) => left(S.room.objects[i]));
    S.room.objects = S.room.objects.filter(left);
    b.mode = 'won'; b.left = gate ? null : b.c.outro; b.banner = { t: T.NAME, won: true };
    shatter(S, has('parts', S));
    has('win', S);
  }

  function runSpot(S, dt) {
    const s = b.spot, p = S.player;
    if (!s) return;
    s.t += dt;
    if (!(p.x < s.x + s.w / 2 && p.x + p.w > s.x - s.w / 2 && p.y < s.y + s.h / 2 && p.y + p.h > s.y - s.h / 2)) return;
    if (b.mode !== 'fight') return;
    if (b.dashed > 0) hitIt(S);
    else if (!kept.told) { kept.told = true; b.tip = T.TIP; }
  }
  function runStrikes(S, dt) {
    for (const s of b.strikes) {
      s.t += dt;
      if (s.state === 'warn' && s.t >= s.warn) { s.state = 'land'; s.t = 0; if (s.land) s.land(s); }
      if (s.state === 'land') {
        if (touches(S, s.x * C, s.y * C, s.w * C, s.h * C)) kill(S);
        if (s.t >= s.hold) { s.state = 'gone'; s.t = 0; }
      }
    }
    b.strikes = b.strikes.filter(s => s.state !== 'gone' || s.t < T.FADE);
  }
  function runStatics(S, dt) {
    const p = S.player, inv = S.world.settings.invincible;
    for (const s of b.statics) {
      const up = s.from === 'below', k = up ? 'y' : 'x', dir = s.from === 'left' ? 1 : -1;
      s[k] += dir * s.speed * C * dt;
      if (s.stop != null && dir * (s[k] - s.stop * C) > 0) s[k] = s.stop * C;
      const edge = up ? p.y + p.h : dir > 0 ? p.x : p.x + p.w, deep = dir * (s[k] - edge);
      if (deep <= 0) continue;
      if (inv) s[k] = edge;
      else if (deep > T.FORGIVE) kill(S);
    }
    b.statics = b.statics.filter(s => !s.off);
  }

  const plugin = {
    // (a new try of the same fight: its name was shown and the tip given. Practice begins its tries by itself)
    start(S) {
      const old = kept && kept.level === S.level && (S.again || (S.mode && S.mode === kept.mode)) ? kept : { told: false, named: false, tries: 0 };
      b = null;
      kept = { of: S.run, level: S.level, mode: S.mode, flag: null, told: old.told, named: old.named, tries: old.tries + 1 };
    },
    room(S, i) {
      const def = S.room.def.boss, h = def && typeof def === 'object' && Object.prototype.hasOwnProperty.call(kinds, def.kind) ? kinds[def.kind] : null;
      b = null;
      if (!h) return;
      if (!kept || kept.of !== S.run) plugin.start(S);
      const phase = S.checkpoint && kept.flag && kept.flag.at === S.checkpoint ? kept.flag.phase : 0, c = Object.assign({ delay: T.delay, rest: T.rest, outro: T.outro }, h.T, def);
      b = {
        of: S.run, kind: def.kind, h, c, phase, tries: kept.tries, mode: 'wait', t: 0, wait: null, rest: 0, left: null,
        x: 0, y: 0, px: 0, py: 0, d: {}, spot: null, strikes: [], statics: [], dashed: 0, tip: 0, lost: 0, said: null, banner: null, fresh: null,
        at(a) { return { x: this.px + (this.x - this.px) * a, y: this.py + (this.y - this.py) * a }; },
      };
      for (let k = 0; k < phase; k++) open(S, c.gates && c.gates[k], true);
      for (let k = 0; k <= phase; k++) addFlag(S, k);
      b.x0 = S.player.x; b.y0 = S.player.y;
      has('enter', S);
      b.px = b.x; b.py = b.y;
    },
    // no flag: the fight is over, a new run begins
    respawn(S) {
      if (!mine(S) || S.checkpoint || S.roomIndex !== S.spawnRoom || (S.mode && S.mode.race)) return false;
      G.Play.restart();
      return true;
    },
    guard: (S) => !!mine(S) && b.mode === 'won',
    update(S, dt) {
      if (!mine(S)) return;
      runFlags(S);
      if (b.fresh && (b.fresh.t -= dt) <= 0) b.fresh = null;
      b.px = b.x; b.py = b.y;
      for (const s of b.statics) { s.px = s.x; s.py = s.y; }
      if (b.banner && !S.trans && (b.banner.t -= dt) <= 0) b.banner = null;
      if (b.said && (b.said.t -= dt) <= 0) b.said = null;
      if (b.lost > 0) b.lost -= dt;
      if (busy(S)) return;
      const p = S.player;
      // nobody leaves over the top or to the left while the boss lives (Backspace deletes the ceiling)
      if (b.mode !== 'won') {
        if (p.y < 0) { p.y = p.remY = 0; if (p.vy < 0) p.vy = 0; }
        if (p.x < 0) { p.x = p.remX = 0; if (p.vx < 0) p.vx = 0; }
      }
      dt *= S.world.settings.speed;
      if (b.tip > 0) b.tip -= dt;
      b.dashed = p.state === 'dash' ? T.DASH_GRACE : Math.max(0, b.dashed - dt);
      if (b.mode === 'wait') {
        if (b.spot) b.spot.t += dt;
        if (b.wait == null) {
          if (Math.abs(p.x - b.x0) <= 1 && Math.abs(p.y - b.y0) <= 1) return;
          b.wait = b.c.delay;
          if (!kept.named) { kept.named = true; b.banner = { t: T.NAME }; }
        }
        if ((b.wait -= dt) > 0) return;
        b.mode = 'fight'; b.t = 0;
        has('phase', S);
      }
      b.t += dt;
      if (b.mode === 'won') {
        has('after', S, dt);
        if (b.left != null && (b.left -= dt) <= 0) { b.left = null; p.state = 'normal'; p.x = S.room.pw + C; }   // (out: the level finishes)
        return;
      }
      if (b.mode === 'rest') {
        b.rest -= dt;
        has('rest', S, dt);
        if (b.rest <= 0) { b.mode = 'fight'; b.t = 0; has('phase', S); }
      } else {
        has('update', S, dt);
        runStrikes(S, dt);
        runStatics(S, dt);
      }
      if (p.state !== 'dead') runSpot(S, dt);
    },
    under(S, R, a) { if (mine(S)) has('under', S, R, a); },
    over(S, R, a) {
      if (!mine(S)) return;
      for (const s of b.strikes) drawStrike(S, R, s);
      if (b.spot) drawSpot(R, b.spot);
      for (const s of b.statics) G.Climb.drawStatic(S, R, a, s, s.from === 'below' ? '' : s.from === 'right' ? 'right' : 'left');
      has('over', S, R, a);
      if (b.fresh && !b.fresh.o.on) R.label(b.fresh.o.x + C / 2, b.fresh.o.y - C * 1.6, [['checkpoint', K.checkpoint]], Math.min(1, b.fresh.t / 0.4), 0.8);
      if (b.tip > 0 && b.spot) R.label(b.spot.x, b.spot.y - b.spot.h / 2 - C * 1.6, [['dash into it', K.warn]], Math.min(1, b.tip / 0.4), 1);
    },
    screen(S, R) {
      if (!mine(S) || (S.trans && S.trans.type === 'wipe')) return;
      has('screen', S, R);
      drawMarks(S, R);
      if (b.banner) drawName(R, b.banner);
      if (b.said) G.Climb.warn(R, ' ' + b.said.text + ' ', false);
      else if (b.tries > 1 && b.mode === 'wait' && !S.checkpoint) G.Climb.warn(R, ' try ' + b.tries + ' ', false);
    },
  };

  // ---------- drawing ----------
  const camX = (S, a) => S.prevCamX + (S.camX - S.prevCamX) * a;
  const col = (S, a, wx) => (wx - camX(S, a)) / C;
  // like R.cell, but the character sits where it's typed (some are moved a little for the map: G.GLYPH_NUDGE)
  function put(R, x, y, ch, color, alpha, sx, sy) {
    const n = G.GLYPH_NUDGE[ch];
    R.cell(n ? x - n[0] * C : x, n ? y - n[1] * C : y, ch, color, alpha, sx, sy);
  }
  const row = (S, a, wy) => TOP + (wy - (S.prevCamY + (S.camY - S.prevCamY) * a)) / C;

  function drawStrike(S, R, s) {
    const grid = S.room.grid, warn = s.state === 'warn', k = warn ? Math.min(1, s.t / s.warn) : 0;
    const alpha = warn ? 0.35 + 0.6 * k : s.state === 'land' ? 1 : 1 - s.t / T.FADE;
    for (let y = 0; y < s.h; y++) for (let x = 0; x < s.w; x++) {
      const t = grid[s.y + y] && grid[s.y + y][s.x + x];
      if (t !== ' ' && t !== '-') continue;
      let ch = s.text ? s.text[(s.w > 1 ? x : y) % s.text.length] : s.ch;
      if (warn) ch = y === s.h - 1 ? '_' : k > 0.75 ? ':' : '.';
      put(R, (s.x + x) * C, (s.y + y) * C, ch, K.spike, alpha);
    }
  }
  // the weak spot swells calmly, and sparks go round it
  function drawSpot(R, s) {
    const color = s.color || K.key, glow = 0.5 + 0.5 * Math.sin(s.t * 5), art = s.art;
    for (let i = 0; i < 6; i++) {
      const q = s.t * 1.6 + i * Math.PI / 3, r = 1 + 0.08 * glow;
      R.cell(s.x + Math.cos(q) * (s.w / 2 + 5) * r - C / 2, s.y + Math.sin(q) * (s.h / 2 + 5) * r - C / 2, i % 2 ? '+' : '.', color, 0.35 + 0.4 * glow);
    }
    if (!art) {
      for (let i = 0; i < 8; i++) R.cell(s.x + Math.cos(i * Math.PI / 4) * s.w * 0.4 - C / 2, s.y + Math.sin(i * Math.PI / 4) * s.h * 0.4 - C / 2, 'o', color, 0.75 + 0.25 * glow);
      R.cell(s.x - C / 2, s.y - C / 2, '*', K.text, 1);
      return;
    }
    const n = Math.max(...art.map(l => l.length));
    art.forEach((l, y) => { for (let x = 0; x < l.length; x++) if (l[x] !== ' ') put(R, s.x + (x - n / 2) * C, s.y + (y - art.length / 2) * C, l[x], /[a-z]/i.test(l[x]) ? K.text : color, 0.75 + 0.25 * glow); });
  }
  // three marks in the middle of the top line (one row lower where a mode writes more there)
  function drawMarks(S, R) {
    const at = S.mode && S.mode.hud ? TOP : 0, x0 = (W - 11) / 2 | 0;
    if (at) R.fillCells(x0 - 1, at, 13, 1, K.bg);
    for (let i = 0; i < HITS; i++) {
      const gone = i >= HITS - b.phase, now = gone && i === HITS - b.phase && b.lost > 0;
      R.text(x0 + i * 4, at, '[' + (now ? 'x' : gone ? ' ' : '#') + ']', now ? K.good : gone ? K.wallInner : K.spike);
    }
  }
  function drawName(R, n) {
    const f = Math.min(1, n.t / 0.5, (T.NAME - n.t) / 0.2), name = b.h.name.toUpperCase().split('').join(' ');
    const line = n.won ? b.h.wonLine || 'it falls apart' : b.h.line || '', w = Math.max(name.length, line.length) + 6, x = (W - w) >> 1;
    if (f <= 0) return;
    R.fillCells(x, 6, w, 4, G.bgA(0.85 * f));
    R.text((W - name.length) >> 1, 7, name, n.won ? K.good : K.spike, f);
    R.textCenter(8, line, K.text, f);
  }

  G.Play.plugins.push(plugin);
  function register(kind, h) { kinds[kind] = h; }
  function summary() {
    const out = {};
    for (const k in LEVELS) out[k] = G.Progress.get('s:' + LEVELS[k]).best != null;
    return out;
  }
  return { T, HITS, register, kinds, kill, touches, shatter, open, spot, strike, static: addStatic, say, put, camX, col, row, summary, get state() { return b; } };
})();

// ---------- Backspace ----------
// A giant text cursor that comes from the left and deletes the level behind you, a column with every key
// stroke. Dash through the [esc] key at the end of each part: it jams, falls back, and goes on faster.
// In the room, besides what the engine knows:
//   speeds: [6.5, 7, 7.5]                        columns a second in each phase
//   selects: [{ at, cells: [x0, y0, x1, y1] }]   when you pass column `at` it selects this floor, and deletes it `warn` s later
//   words: [{ at, x, text }]                     ...or it types a word from column x on, whose letters fall one by one
(function () {
  const B = G.Boss, CFG = G.CFG, C = CFG.CELL, K = CFG.COLORS;

  // ---------- the numbers to tune (cells, seconds) ----------
  const T = {
    speeds: [6.5, 7, 7.5],   // a second (you run 11, a whole route is more like 7-9)
    behind: 14,              // where it starts: this far to the left of you
    maxBehind: 20,           // never further behind you than this (so it stays in view)
    catchUp: 26,             // ...it closes a bigger gap at this speed
    fallBack: 19,            // a hit throws it back this far
    trail: 25,               // ...and while it's jammed it's at most this far away (you see 28 to the left)
    rest: 2,                 // seconds it's jammed
    FORGIVE: 0.4,            // how deep you may be in it
    HOP: 0.45,               // the part of a key stroke in which it moves; the rest it stands
    SELECT: 1.25,            // a selected floor is deleted after this
    TYPE: 0.11,              // between two letters it types
    HANG: 0.65,              // a letter hangs this long before it falls
    FALL: 27,                // how fast a letter falls
    PITCH: 3,                // columns from letter to letter (a letter is 2 wide)
  };
  const WIDE = 5, TALL = 20;       // its size; its rows are 1..20 of the room
  const KEY = ['.---.', '|esc|', "'---'"];
  // what the walls are made of, until it's deleted
  const TEXT = 'once there was a small @ on a very long line . it ran past every word and never looked back , because the cursor was right behind it . ' +
    'nobody knows who pressed the key . some say the level had a typo . some say it was too long . the @ only knew one thing : a line goes on as long as you run . ';

  const inner = (g, x, y) => { const at = (i, j) => !g[j] || g[j][i] == null || g[j][i] === '#'; return g[y][x] === '#' && at(x - 1, y) && at(x + 1, y) && at(x, y - 1) && at(x, y + 1); };
  const letter = (x, y) => TEXT[(x + y * 61) % TEXT.length];
  // where its front is: it hops a column, stands, hops
  function edge(b, x) {
    if (b.d.loose) return x;
    const n = Math.floor(x / C), k = Math.min(1, (x / C - n) / T.HOP);
    return (n + k * k * (3 - 2 * k)) * C;
  }

  // ---- deleting ----
  function fall(S, x, y, ch, color) {
    S.fx.add({ x: x * C + C / 2, y: y * C + C / 2, vx: -8 - Math.random() * 34, vy: -15 - Math.random() * 35, g: 330, life: 0.5 + Math.random() * 0.5, ch, color });
  }
  // the objects in deleted cells go too (gone(x, y): was that cell deleted?)
  function dropObjects(S, gone) {
    S.room.objects = S.room.objects.filter((o) => {
      if (!o.cells) return !(typeof o.cx === 'number' && gone(o.cx, o.cy));
      o.cells = o.cells.filter(q => !gone(q[0], q[1]));
      return o.cells.length > 0;
    });
  }
  function eraseTo(b, S, end, quiet) {
    const g = S.room.grid, d = b.d, from = d.col;
    end = Math.min(end, S.room.w);
    if (end <= from) return;
    for (let x = from; x < end; x++) for (let y = 0; y < S.room.h; y++) {
      const t = g[y][x];
      if (t === ' ') continue;
      if (!quiet) {
        const deep = inner(g, x, y);   // (all of the outline falls, and a few of the letters inside)
        if (!deep || G.hash2(x, y) < 0.2) fall(S, x, y, deep ? letter(x, y) : t, t === '#' ? (deep ? K.textDim : K.wall) : G.TILES[t].color);
      }
    }
    for (let y = 0; y < S.room.h; y++) for (let x = from; x < end; x++) g[y][x] = ' ';
    d.col = end;
    dropObjects(S, (x) => x < end);
  }

  // ---- its two tricks ----
  function startTricks(b, S) {
    const at = (S.player.x + S.player.w / 2) / C, d = b.d;
    for (const s of d.selects) if (s.t == null && at >= s.at) s.t = 0;
    for (const w of d.words) if (!w.on && at >= w.at) {
      w.on = true;
      Array.from(w.text).forEach((ch, i) => {
        const x = w.x + i * T.PITCH, g = S.room.grid, free = (y) => g[y][x] === ' ' && g[y][x + 1] === ' ';
        let y = 1;
        while (y < S.room.h - 3 && !free(y)) y++;
        let end = y;                              // the first row it can't fall through
        while (end < S.room.h && free(end)) end++;
        if (ch !== ' ' && end - y > 2) d.letters.push({ ch, x, y: y * C, py: y * C, end: end * C, t: -i * T.TYPE });
      });
    }
  }
  function runTricks(b, S, dt) {
    const d = b.d, g = S.room.grid;
    for (const s of d.selects) {
      if (s.t == null || s.done) continue;
      s.t += dt;
      if (s.t < (s.warn || T.SELECT)) continue;
      s.done = true;
      const [x0, y0, x1, y1] = s.cells;
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (g[y][x] !== ' ') { if (G.hash2(x, y) < 0.6) fall(S, x, y, g[y][x] === '#' ? letter(x, y) : g[y][x], K.spike); g[y][x] = ' '; }
      dropObjects(S, (x, y) => x >= x0 && x <= x1 && y >= y0 && y <= y1);
      S.world.shake(1, 0.12);
    }
    for (const l of d.letters) {
      l.py = l.y; l.t += dt;
      if (l.t < T.HANG) continue;
      l.y += T.FALL * C * dt;
      if (l.y + 2 * C >= l.end) { l.off = true; for (let i = 0; i < 7; i++) fall(S, l.x + Math.random() * 2 + 0.3, l.end / C - 1, l.ch, K.spike); }
      if (B.touches(S, l.x * C, l.y, 2 * C, 2 * C)) B.kill(S);
    }
    if (d.letters.length) d.letters = d.letters.filter(l => !l.off);
  }

  B.register('backspace', {
    name: 'Backspace', line: 'it deletes everything behind you', wonLine: 'end of line. run!', T,
    enter(b, S) {
      const p = S.player, d = b.d, c = b.c, at = p.x / C;
      d.loose = false; d.col = 0; d.tick = 0; d.jam = 0;
      d.selects = (c.selects || []).filter(s => s.at > at).map(s => ({ at: s.at, cells: s.cells, warn: s.warn, t: null }));
      d.words = (c.words || []).filter(w => w.at > at).map(w => ({ at: w.at, x: w.x, text: String(w.text) }));
      d.letters = [];
      b.x = Math.floor(at - c.behind) * C; b.y = p.y;   // (y: where its face is)
      if (b.mode !== 'won') eraseTo(b, S, b.x / C, true);
      this.key(b);
      S.room.exits = S.room.exits.filter(e => e.side === 'right');
    },
    key(b) {
      const at = b.c.spots && b.c.spots[b.phase];
      if (at) B.spot(b, { x: (at[0] + 0.5) * C, y: (at[1] + 0.5) * C, w: 5 * C, h: 3 * C, art: KEY });
    },
    face(b, S, dt) { b.y += (S.player.y - b.y) * (1 - Math.exp(-dt * 5)); b.d.tick = Math.max(0, b.d.tick - dt * 6); },
    update(b, S, dt) {
      const p = S.player, d = b.d, c = b.c, was = Math.floor(b.x / C);
      b.x += (c.speeds[b.phase] || c.speeds[0]) * C * dt;
      const far = p.x - c.maxBehind * C - b.x;
      if (far > 0) b.x += Math.min(far, c.catchUp * C * dt);
      if (S.world.settings.invincible) b.x = Math.min(b.x, p.x);
      if (Math.floor(b.x / C) > was) d.tick = 1;
      const e = edge(b, b.x);
      eraseTo(b, S, Math.floor(e / C + 0.35));
      this.face(b, S, dt);
      startTricks(b, S);
      runTricks(b, S, dt);
      if (p.x + T.FORGIVE * C < e) B.kill(S);
    },
    hit(b, S) {
      b.d.loose = true; b.d.jam = 1; b.d.letters = [];
      S.room.exits = S.room.exits.filter(e => e.side === 'right');   // (no arrows where it deleted the edges)
      b.px = b.x = edge(b, b.x);
      this.key(b);
      const parts = this.parts(b, S).filter((q, i) => i % 4 === 0);
      B.shatter(S, parts);
      B.say(b, 'it jammed! go on', 1.6);
    },
    rest(b, S, dt) {   // thrown back, then it shakes itself awake; if you just run on it stumbles after you
      const to = S.player.x - b.c.fallBack * C, far = S.player.x - b.c.trail * C - b.x;
      if (b.x > to) b.x = Math.max(to, b.x - 34 * C * dt);
      else if (far > 0) { b.x += Math.min(far, b.c.catchUp * C * dt); eraseTo(b, S, Math.floor(b.x / C)); }
      b.d.jam = Math.min(1, b.rest / 0.5);
      this.face(b, S, dt * 0.4);
    },
    phase(b) { b.d.loose = false; b.d.jam = 0; b.px = b.x = Math.floor(b.x / C) * C; },
    win(b, S) { b.d.letters = []; S.room.exits = S.room.exits.filter(e => e.side === 'right'); },

    // ---- drawing ----
    // its characters, row by row: a frame, the text it has eaten, and its face at your height
    parts(b, S) {
      const d = b.d, out = [], x0 = edge(b, b.x) - WIDE * C, won = b.mode === 'won', sleeps = b.mode === 'wait' && b.wait == null, jam = d.jam > 0 || won;
      const face = G.clamp(Math.round(b.y / C) - 1, 3, TALL - 5), eaten = Math.floor(b.x / C);
      const brow = jam ? '   ' : sleeps ? '   ' : '\\ /', eyes = jam ? 'x x' : sleeps ? '- -' : 'O O', mouth = jam ? '~~~' : sleeps ? ' . ' : d.tick > 0.4 ? '<==' : '<--';
      for (let r = 0; r < TALL; r++) {
        const y = (r + 1) * C, f = r - face, edgeRow = r === 0 || r === TALL - 1;
        const wob = jam && !won ? (G.hash2(r, Math.floor(S.t * 18)) - 0.5) * 7 * d.jam : 0;
        for (let c = 0; c < WIDE; c++) {
          const side = c === 0 || c === WIDE - 1;
          let ch, color = K.text;
          if (edgeRow) ch = side ? (r ? "'" : '.') : '=';
          else if (side) ch = '|';
          else if (f >= -1 && f <= 4) {
            ch = f === 0 ? brow[c - 1] : f === 1 ? eyes[c - 1] : f === 3 ? mouth[c - 1] : f === -1 || f === 4 ? '-' : ' ';
            color = f === -1 || f === 4 ? K.textDim : f === 3 ? K.warn : K.spike;
          } else { ch = letter(eaten + c + 3, r); color = K.textDim; }
          if (c === WIDE - 1) color = K.spike;
          out.push([x0 + c * C + wob, y, ch, color]);
        }
      }
      return out;
    },
    under(b, S, R, a) {   // the walls are written text
      const g = S.room.grid, x0 = Math.max(0, Math.floor(B.camX(S, a) / C)), x1 = Math.min(S.room.w - 1, x0 + CFG.VIEW_COLS);
      for (let y = 0; y < S.room.h; y++) for (let x = x0; x <= x1; x++) {
        if (!inner(g, x, y)) continue;
        let n = x;                                  // (a whole line at once: first over the walls' dots)
        while (n < x1 && inner(g, n + 1, y)) n++;
        const from = Math.max(0, B.col(S, a, x * C)), to = Math.min(CFG.VIEW_COLS, B.col(S, a, (n + 1) * C));
        if (to > from) R.fillCells(from, B.row(S, a, y * C), to - from, 1, K.bg);
        for (; x <= n; x++) B.put(R, x * C, y * C, letter(x, y), K.textDim, 0.7);
      }
    },
    over(b, S, R, a) {
      const d = b.d, g = S.room.grid;
      for (const s of d.selects) if (s.t != null && !s.done) this.drawSelect(b, S, R, a, s);
      for (const l of d.letters) if (l.t > 0) {
        const y = l.py + (l.y - l.py) * a, hang = l.t < T.HANG, k = Math.min(1, l.t / T.HANG);
        if (hang) for (let q = l.y + 2 * C; q < l.end; q += C) { R.cell(l.x * C, q, q + C >= l.end ? '_' : '.', K.spike, 0.3 + 0.6 * k); R.cell((l.x + 1) * C, q, q + C >= l.end ? '_' : '.', K.spike, 0.3 + 0.6 * k); }
        B.put(R, (l.x + 0.5) * C, y + C, l.ch, K.spike, 1, 2, 2);
      }
      if (b.mode === 'won') return;
      // the column that goes next lights up
      const x = b.px + (b.x - b.px) * a, e = edge(b, x), next = Math.floor(e / C + 0.35);
      if (b.mode === 'fight' && next < S.room.w && next >= 0) for (let y = 0; y < S.room.h; y++) if (g[y][next] === '#') R.cell(next * C, y * C, '#', K.spike, 0.75);
      const at = B.col(S, a, e) - WIDE;
      if (at > CFG.VIEW_COLS || at < -WIDE - 1) return;
      const top = B.row(S, a, C), pulse = 0.5 + 0.5 * Math.sin(S.t * 5.9);   // (blinks like a cursor, but softly)
      R.fillCells(at, top, WIDE, TALL, K.bg);
      R.fillCells(at, top, WIDE, TALL, G.mixColor(K.bg, K.spike, d.jam > 0 ? 0.08 : 0.13 + 0.12 * pulse));
      const shift = e - edge(b, b.x);
      for (const q of this.parts(b, S)) if (q[2] !== ' ') B.put(R, q[0] + shift, q[1], q[2], q[3], 1);
      if (b.mode === 'wait' && b.wait == null) for (let i = 0; i < 3; i++) { const k = (S.t * 0.5 + i / 3) % 1; R.cell(e + k * 14, b.y - 14 - k * 30, 'z', K.textDim, 1 - k); }
    },
    // like text you select: it spreads over the floor, with the marker's line at its end
    drawSelect(b, S, R, a, s) {
      const [x0, y0, x1, y1] = s.cells, n = Math.ceil((x1 - x0 + 1) * Math.min(1, s.t / 0.35)), k = s.t / (s.warn || T.SELECT), g = S.room.grid;
      const left = Math.max(0, B.col(S, a, x0 * C)), right = Math.min(CFG.VIEW_COLS, B.col(S, a, (x0 + n) * C)), y = B.row(S, a, y0 * C);
      if (right <= left) return;
      R.fillCells(left, y, right - left, y1 - y0 + 1, G.mixColor(K.bg, K.spike, 0.3 + 0.25 * k));
      for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx < x0 + n; cx++) if (g[cy][cx] !== ' ') (inner(g, cx, cy) ? B.put(R, cx * C, cy * C, letter(cx, cy), K.text, 1) : R.cell(cx * C, cy * C, g[cy][cx], K.text, 1));
      for (let cy = y0 - 1; cy <= y1 + 1; cy++) R.cell((x0 + n) * C - C / 2, cy * C, '|', K.spike, 1);
      R.label((x0 + n / 2) * C, (y0 - 1.6) * C, [['selected', K.spike]], 0.6 + 0.4 * k, 0.8);
    },
  });
})();
