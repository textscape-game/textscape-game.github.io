'use strict';
// The patch run: random rooms of the main levels, one after the other and getting harder, with 3 lives.
// After every room you pick 1 of 3 patches (upgrades); every fifth room offers a bug (a curse for a few
// rooms) for one patch more. The score is the number of rooms cleared. A random run has every room once,
// the run of the day some of them; whoever clears them all has won.
//   G.Patch.make(seed, day)   { rooms: [{ lv, room, flip }], level }: the same seed gives the same rooms
//   G.Patch.offer(seed, i, n) all patches in the order they are offered after room i (n: 1 = the extra one)
//   G.Patch.start(o)          starts a run: { kind: 'random' | 'day', seed }
//   G.Patch.summary()         { best, bestDay, days, runs, bugs, all }   (all: how many rooms there are)
// The patches never touch the player's code or G.Settings: they are the mode's own settings, its guard
// (see js/game.js) and small changes to the player's speed after a step.
G.Patch = (function () {
  const CFG = G.CFG, C = CFG.CELL, K = CFG.COLORS, P = CFG.P, W = CFG.VIEW_COLS, VT = CFG.VIEW_TOP, VH = CFG.VIEW_ROWS;

  // ---------- the numbers to tune ----------
  const T = {
    LIVES: 3, MAX_LIVES: 5,
    // the rooms: EASY of levels 1-6, then MID of levels 7-9, then levels 11-20 with an easier one after every BREATHER
    EASY: 8, MID: 5, BREATHER: 2,
    FIRST: 6.5,            // the first room: at most this many of the test player's seconds
    LONG: 10,              // rooms longer than this come late
    // the run of the day: so many rooms, the first DAY_EASY of levels 1-9, the others of all of 11-20
    DAY_ROOMS: 25, DAY_EASY: 8,
    // the choice (seconds)
    CARDS: 3,
    LOCK: 0.35,            // nothing can be chosen this long after the cards show
    READY: 0.35,           // the room stands still this long after the choice
    RARE: 0.5, PRO: 2.5,   // how likely rare patches are (common ones: 1); times this with "pro license"
    // the patches
    UNDO_ROOMS: 3,         // an undo comes back after this many rooms
    GRACE: 1,              // after a patch saved you nothing hurts for this long
    BOUNCE: 190,           // the push off a commented-out spike (a jump is 125, held for a moment)
    FALL: 0.7,             // whitespace: falling speed, times this for each
    JUMP: 1.18,            // caps lock: a jump's speed, times this for each (about 1 cell higher)
    SLOWER: 0.1,           // debugger: this much slower for each
    LONGER: 0.4,           // em dash: a dash takes this much longer for each (about 30% further)
    RELOAD: 0.25,          // hot reload: this long after a dash, still in the air
    // the bugs
    BUG_EVERY: 5, FASTER: 1.15,
    // after a run
    WAIT: 0.4,             // jump and Enter do nothing for this long, so a last jump can't restart
    KEEP_DAYS: 60,         // days of the run of the day that are remembered
    DAY_COUNTS: 5,         // rooms to clear in a run of the day, for the day to count (achievements)
  };
  const MILES = { 10: '10 rooms! That is a good run.', 20: '20 rooms! Few get this far.', 30: '30 rooms! What a build.', 40: '40 rooms! Is this still you playing?', 50: '50 rooms! Almost all of them.' };
  const DAY_MILES = { 10: '10 rooms! That is a good run.', 20: '20 rooms! Almost there.' };

  // The patches. text: its card (words of at most 11 letters), more: a line under the cards, max: how
  // often it can be taken, code: in the bottom line, art: 3 rows of 9.
  const PATCHES = {
    undo: { name: 'undo', code: '^Z', rare: true, max: 2, text: 'a deadly hit puts you back on safe ground', more: 'works once, then again after ' + T.UNDO_ROOMS + ' rooms', art: ['@ <---.  ', '###   |  ', '  # ^^\'  '] },
    paste: { name: 'copy paste', code: '^V', rare: true, max: 1, text: 'a second dash in the air', more: 'both come back when you land', art: ['  1   2  ', '@--> --> ', '         '] },
    tap: { name: 'double tap', code: 'x2', rare: true, max: 1, text: 'a second jump in the air', more: 'press jump again while you are in the air', art: ['     .-@ ', '  .-\'    ', '@\'       '] },
    wrap: { name: 'soft wrap', code: 'wr', max: 1, text: 'a pit throws you back up', more: 'once each time you start a room', art: ['    @    ', '##  |  ##', '##  \'  ##'] },
    comment: { name: 'comment out', code: '//', max: 1, text: 'the first spike you hit does nothing', more: 'once each time you start a room, red squares too', art: ['    @    ', ' // ^^^  ', '#########'] },
    space: { name: 'whitespace', code: '__', max: 2, text: 'you fall 30% slower', more: 'hold down to fall as fast as always', art: ['  .---.  ', '   \\ /   ', '    @    '] },
    caps: { name: 'caps lock', code: 'AA', max: 2, text: 'your jumps go higher', more: 'about one cell more, wall jumps too', art: ['     @   ', '  .  |   ', '  |  |   '] },
    sticky: { name: 'sticky keys', code: '&&', max: 1, text: 'hold on to walls forever', more: 'grabbing never tires you, jump up any wall', art: ['    ##   ', '   @##   ', '    ##   '] },
    slow: { name: 'debugger', code: '||', max: 3, text: 'the game runs 10% slower', more: 'more time for everything', art: ['  .-|-.  ', ' (  \'- ) ', '  \'---\'  '] },
    reload: { name: 'hot reload', code: '+1', max: 2, text: 'a used dash comes back in the air', more: 'by itself, once each time you start a room', art: ['   .->   ', '  ( @ )  ', '   \'-\'   '] },
    long: { name: 'em dash', code: '--', max: 2, text: 'your dash goes 30% further', more: 'mind where it ends', art: ['         ', '@------->', '         '] },
    backup: { name: 'backup', code: '<3', max: 99, text: 'one more life', more: 'you can have ' + T.MAX_LIVES + ' at most', art: [' .-. .-. ', ' \'.   .\' ', '   \'.\'   '] },
    skip: { name: 'page down', code: 'PgDn', max: 3, text: 'skip a room when you want to', more: '', art: ['#####  ##', '@ --->>  ', '#####  ##'] },
    tab: { name: 'new tab', code: '[+]', max: 1, text: '4 patches to pick from', more: 'every time from now on', art: ['[ ] [ ]  ', '         ', '[ ] [+]  '] },
    pro: { name: 'pro license', code: '$$', max: 1, text: 'rare patches come more often', more: 'the golden ones', art: ['    .    ', '  --*--  ', '    \'    '] },
  };
  const IDS = Object.keys(PATCHES);
  // The bugs. rooms: how long they stay
  const BUGS = {
    dark: { name: 'lights out', text: 'you only see a circle around you', rooms: 3 },
    flash: { name: 'sleep mode', text: 'it is dark, a dash lights up the room', rooms: 3 },
    flip: { name: 'upside down', text: 'the picture is turned, the keys are not', rooms: 2 },
    ink: { name: 'plain text', text: 'everything is in one color', rooms: 3 },
    fast: { name: 'overclocked', text: 'the game runs 15% faster', rooms: 3 },
    strict: { name: 'strict mode', text: 'a death costs 2 lives', rooms: 3 },
  };
  const LIGHT = { dark: { r: 13, a: 0.94 }, flash: { r: 9, a: 0.96 } };   // the light: how far you see, how dark the rest is
  const FLASH = 1.2, FLASH_IN = 0.08, FLASH_FULL = 0.35;

  // ---------- which rooms ----------
  function shuffle(list, r) {
    const a = list.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }
  // every room that can come: { lv: index of the level, room: index in it, secs }: not
  // level 10 (it explains things with demos and signs), nor 20-3 (the sealed door).
  let rooms = null;
  function pool() {
    if (rooms) return rooms;
    rooms = [];
    (G.TEST_LEVELS || []).forEach((l, lv) => l.rooms.forEach((def, room) => {
      if (def.demos || def.signs || def.secret || (lv === 19 && room === 2)) return;
      rooms.push({ lv, room, secs: G.Medals.secs(l.id, room) || 8 });
    }));
    return rooms;
  }
  // Every room once. Levels 1-6, then 7-9, then 11-20 with the easier rooms left over in between (the last
  // room is one of the hard ones).
  function order(seed) {
    const r = G.rng('patch rooms ' + seed), byLevel = (a, b) => a.lv - b.lv;
    const all = shuffle(pool(), r), group = (a, b) => all.filter(q => q.lv >= a && q.lv < b).sort((x, y) => (x.secs > T.LONG) - (y.secs > T.LONG));
    const easy = group(0, 6), mid = group(6, 10), hard = group(10, 99).map(q => [q, q.lv + r() * 2.5]).sort((a, b) => a[1] - b[1]).map(a => a[0]);
    const one = Math.max(0, easy.findIndex(q => q.lv < 3 && q.secs <= T.FIRST));
    const first = easy.splice(one, 1), breaths = Math.floor((hard.length - 1) / T.BREATHER);
    const a = easy.splice(0, T.EASY - 1), b = mid.splice(0, T.MID);
    const rest = shuffle(easy.concat(mid), r).sort((x, y) => (x.secs > T.LONG) - (y.secs > T.LONG));
    while (rest.length > breaths) { const q = rest.shift(); (q.lv < 6 ? a : b).push(q); }
    const out = first.concat(a.sort(byLevel), b.sort(byLevel));
    hard.forEach((q, i) => { out.push(q); if ((i + 1) % T.BREATHER === 0 && i < hard.length - 1 && rest.length) out.push(rest.shift()); });
    return out.map((q) => ({
      lv: q.lv, room: q.room,
      flip: G.Levels.canMirror(G.TEST_LEVELS[q.lv], q.room) && G.rng('patch flip ' + seed + ' ' + q.lv + ' ' + q.room)() < 0.4,
    }));
  }
  const bares = {};   // (rooms without collectibles and hints, made once)
  function bareOf(q) {
    const k = q.lv + ' ' + q.room + ' ' + q.flip;
    return bares[k] || (bares[k] = G.Level.bare(G.TEST_LEVELS[q.lv].rooms[q.room], q.flip));
  }
  // n of a list at even steps, the first and the last among them
  const thin = (list, n) => (n >= list.length ? list : Array.from({ length: n }, (_, i) => list[Math.round(i * (list.length - 1) / (n - 1))]));
  function make(seed, day) {
    let list = order(String(seed));
    if (day) {
      const hard = list.findIndex(q => q.lv >= 10);
      list = thin(list.slice(0, hard), T.DAY_EASY).concat(thin(list.slice(hard), T.DAY_ROOMS - T.DAY_EASY));
    }
    return { rooms: list, level: { name: 'Patch run', rooms: list.map(bareOf) } };
  }

  // ---------- which patches and bugs ----------
  // All patches in the order they are offered after room i, whatever you hold: what you can't take is
  // left out and the next ones move up, so everyone with the same seed gets the same offers.
  function offer(seed, i, n, pro) {
    const r = G.rng('patch offer ' + seed + ' ' + i + ' ' + (n || 0));
    return IDS.map(id => [id, Math.pow(r(), 1 / (PATCHES[id].rare ? T.RARE * (pro ? T.PRO : 1) : 1))])
      .sort((a, b) => b[1] - a[1]).map(a => a[0]);
  }
  // the bug offered after room i: all of them in turn
  function bugAt(seed, i) {
    const n = Math.floor(i / T.BUG_EVERY) - 1, list = Object.keys(BUGS);
    return shuffle(list, G.rng('patch bugs ' + seed + ' ' + Math.floor(n / list.length)))[n % list.length];
  }

  // ---------- records ----------
  // { best, bestTime, bestDay, runs, bugs, days: { '2026-12-24': { c: rooms, t: seconds } } }
  // (best: the most rooms in any run; bestDay: the most in a run of the day; bugs: taken and survived)
  // In 2.0 a run of the day could be longer than DAY_ROOMS: cut to that, so it can still be reached.
  const num = (v, max) => (typeof v === 'number' && isFinite(v) && v > 0 ? Math.min(v, max) : 0);
  const roomsOf = (v) => (num(v, 1e9) > 1000 ? 0 : Math.floor(num(v, 1000)));   // (more can't be)
  const dayRooms = (v) => Math.min(T.DAY_ROOMS, roomsOf(v));
  const timeOf = (v) => num(v, 1e6) || null;
  const better = (c, t, c0, t0) => c > c0 || (c === c0 && c > 0 && t != null && (t0 == null || t < t0));
  const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
  function clean(raw) {
    const r = obj(raw), days = {}, d = obj(r.days), limit = G.today(-1);   // (a day ahead: another time zone)
    const names = Object.keys(d).filter(k => /^\d{4}-\d\d-\d\d$/.test(k) && k <= limit && roomsOf(obj(d[k]).c));
    for (const k of names.sort().slice(-T.KEEP_DAYS)) days[k] = { c: dayRooms(d[k].c), t: timeOf(d[k].t) };
    const bestDay = Object.values(days).reduce((m, q) => Math.max(m, q.c), dayRooms(r.bestDay)), best = roomsOf(r.best);
    return {
      best: Math.max(best, bestDay), bestTime: best >= bestDay && best ? timeOf(r.bestTime) : null, bestDay,
      runs: Math.floor(num(r.runs, 1e7)), bugs: Math.floor(num(r.bugs, 1e7)), days,
    };
  }
  let rec = null;
  const all = () => rec || (rec = clean(G.Store.get('patch', {})));
  const save = (r) => { rec = clean(r); G.Store.set('patch', rec); };
  const dayBest = (date) => { const d = all().days[date]; return d ? d.c : 0; };
  // joins two records, the better one of each; true if something new came in
  function merge(raw) {
    const a = all(), b = clean(raw), days = Object.assign({}, a.days);
    for (const k in b.days) if (!days[k] || better(b.days[k].c, b.days[k].t, days[k].c, days[k].t)) days[k] = b.days[k];
    const top = better(b.best, b.bestTime, a.best, a.bestTime) ? b : a, before = JSON.stringify(a);
    save({ best: top.best, bestTime: top.bestTime, bestDay: Math.max(a.bestDay, b.bestDay), runs: Math.max(a.runs, b.runs), bugs: Math.max(a.bugs, b.bugs), days });
    return JSON.stringify(rec) !== before;
  }
  G.SaveFile.addRecords('patch', { all, merge, reset: () => save({}) });
  G.Store.holds(() => { rec = null; });
  const summary = () => { const r = all(); return { best: r.best, bestDay: r.bestDay, days: Object.values(r.days).filter(d => d.c >= T.DAY_COUNTS).length, runs: r.runs, bugs: r.bugs, all: pool().length }; };

  // ---------- a run (a mode of G.Play, see js/game.js) ----------
  const NAMES = { random: 'Patch run', day: 'Run of the day' };
  const newSeed = () => Math.random().toString(36).slice(2, 10).padEnd(8, '0');
  // the key that skips a room: the first of these you don't play with
  const skipCode = () => ['KeyN', 'KeyP', 'KeyO', 'Tab'].find(c => !G.Binds.usesOf(c).length) || 'KeyN';

  function start(o) {
    o = o || {};
    const kind = NAMES[o.kind] ? o.kind : 'random', date = G.today();
    const seed = kind === 'day' ? date : o.seed != null && o.seed !== '' ? String(o.seed) : newSeed();
    const run = make(seed, kind === 'day'), key = 'q:' + seed;
    const m = {
      noProgress: true, leaveLabel: 'End the run', again: 'Retry (uses a life)',
      kind, seed, run, lives: T.LIVES, cleared: 0, res: null, best: 0, told: false,
      held: {},              // id -> how often you took it
      undo: [],              // for each undo: rooms until it's back (0: ready)
      once: {},              // what is left in this room: { wrap, comment, reload }
      skips: 0, skipped: 0, skipKey: '',   // skips: in hand, skipped: taken in this run
      bug: null, bugs: 0,    // bug: { id, left }; bugs: survived
      pick: null, queue: [], grace: 0, saved: null,
    };
    const have = (id) => m.held[id] || 0;
    const can = (id) => (id === 'backup' ? m.lives < T.MAX_LIVES : id === 'skip' ? m.skipped < PATCHES.skip.max   // (else you could skip to the end)
      : id === 'pro' && IDS.every(q => !PATCHES[q].rare || have(q) >= PATCHES[q].max) ? false : have(id) < PATCHES[id].max);
    const bugged = (id) => !!m.bug && m.bug.id === id;
    m.speed = () => (1 - T.SLOWER * have('slow')) * (bugged('fast') ? T.FASTER : 1);

    // ---- the settings the room runs with ----
    const st = {};
    m.settings = () => {
      const g = Object.assign(st, G.Settings);
      g.speed *= m.speed();
      if (have('sticky')) g.infStamina = true;
      if (have('paste') && g.airDashes !== 0) g.airDashes += have('paste');
      if (m.grace > 0) g.invincible = true;
      return g;
    };

    // ---- rooms ----
    let spots = [], air = 0, dashes = 0, jumps = 0, vy0 = 0, since = 0, lit = FLASH, glow = 0;
    const fresh = (S) => {   // (a new @: also back after a death)
      spots = []; air = 1; vy0 = 0; since = 0; lit = 0; m.grace = 0; m.saved = null;
      dashes = S.run.dashes; jumps = S.run.jumps;
      m.once = { wrap: have('wrap'), comment: have('comment'), reload: have('reload') };
      m.skipKey = skipCode();
    };
    const card = (S, t) => { S.card = { text: 'room ' + (S.roomIndex + 1) + (S.room.name ? ': ' + S.room.name : ''), t }; };
    m.start = () => { m.best = kind === 'day' ? dayBest(date) : all().best; };
    m.room = (S, i, isNew) => {
      fresh(S);
      if (!isNew || !i) return;
      m.cleared = i;
      m.undo = m.undo.map(n => Math.max(0, n - 1));
      if (m.bug && --m.bug.left <= 0) { m.bug = null; m.bugs++; }
      const n = IDS.filter(can).length;          // (after about 25 rooms you can have every patch: then you just go on)
      m.queue = i % T.BUG_EVERY === 0 && n > 1 ? ['bug', 'patch'] : ['patch'];
      S.hold = Infinity;                       // (until you have chosen)
      m.head = (kind === 'day' ? DAY_MILES : MILES)[i] || '';
      if (!m.head && m.best && i > m.best && !m.told && !S.run.assisted) { m.told = true; m.head = 'A new best!'; }
      next(S, 0);
    };

    // ---- the choice ----
    function next(S, n) {
      const what = m.queue.shift(), i = m.cleared;
      m.pick = null;
      if (!what) {
        S.hold = T.READY;
        S.player.refillDash(S.world); fresh(S);
        card(S, 1.8);
        return;
      }
      if (what === 'bug') { m.pick = { kind: 'bug', bug: bugAt(seed, i), cards: ['take', 'no'], sel: 1, t: 0 }; return; }
      const cards = offer(seed, i, n, have('pro')).filter(can).slice(0, T.CARDS + have('tab'));
      if (!cards.length) { next(S, n + 1); return; }   // (you have everything there is)
      m.pick = { kind: 'patch', cards, sel: Math.min(1, cards.length - 1), t: 0, n };
    }
    function choose(S, k) {
      const q = m.pick, id = q.cards[k];
      if (q.kind === 'bug') {
        if (id === 'take') { m.bug = { id: q.bug, left: BUGS[q.bug].rooms }; m.queue.push('patch'); }
        next(S, 0);
        return;
      }
      m.held[id] = have(id) + 1;
      if (id === 'backup') m.lives++;
      else if (id === 'skip') { m.skips++; m.skipped++; }
      else if (id === 'undo') m.undo.push(0);
      S.world.settings = m.settings();   // (the new dash is there when it refills)
      next(S, q.n + 1);
    }
    function choosing(S, dt) {
      const q = m.pick, inp = G.Input.state;
      S.card = null;
      q.t += dt;
      if (q.t < T.LOCK || G.Input.typing) return;   // (typing: Enter opened the chat)
      const d = (inp.rep.mRight ? 1 : 0) - (inp.rep.mLeft ? 1 : 0);
      if (d) q.sel = (q.sel + d + q.cards.length) % q.cards.length;
      const digit = inp.events.map(e => (e.repeat ? null : /^(?:Digit|Numpad)([1-9])$/.exec(e.code))).find(Boolean);
      if (digit && digit[1] <= q.cards.length) choose(S, digit[1] - 1);
      else if (inp.hit.confirm) choose(S, q.sel);
    }

    // ---- staying alive ----
    // What is about to kill you: 'pit', 'crush' (a moving platform) or 'spike', and which way out of it
    function cause(S) {
      const p = S.player, hit = (x, y, w, h) => G.Physics.overlap(p.x, p.y, p.w, p.h, x, y, w, h);
      if (p.y > S.room.ph) return { kind: 'pit' };
      if (S.room.movers.some(q => hit(q.x, q.y, q.w, q.h))) return { kind: 'crush' };
      const at = { '^': [0, -1], 'v': [0, 1], '<': [-1, 0], '>': [1, 0] };
      for (let y = Math.floor(p.y / C); y <= Math.floor((p.y + p.h - 1) / C); y++) {
        for (let x = Math.floor(p.x / C); x <= Math.floor((p.x + p.w - 1) / C); x++) {
          const t = G.Level.tile(S.room, x, y);
          if (at[t]) return { kind: 'spike', dir: at[t] };
          if (t !== 'X') continue;
          const dx = p.cx - (x + 0.5) * C, dy = p.cy - (y + 0.5) * C;
          return { kind: 'spike', dir: Math.abs(dx) > Math.abs(dy) ? [Math.sign(dx), 0] : [0, Math.sign(dy) || -1] };
        }
      }
      return { kind: 'crush' };
    }
    m.guard = (S) => {
      if (m.grace > 0) return true;
      const c = cause(S), i = m.undo.findIndex(n => !n);
      if (c.kind === 'pit' && m.once.wrap > 0) { m.once.wrap--; c.by = 'wrap'; }
      else if (c.kind === 'spike' && m.once.comment > 0) { m.once.comment--; c.by = 'comment'; }
      else if (i >= 0) { m.undo[i] = T.UNDO_ROOMS; c.by = 'undo'; }
      else return false;
      m.saved = c; m.grace = T.GRACE;
      S.world.settings = m.settings();   // (for the rest of this step too)
      return true;
    };
    // the rest of it, once the step is over: out of the spikes, or back to where you last stood
    function rescue(S) {
      const p = S.player, c = m.saved, ch = PATCHES[c.by].code.split('');
      m.saved = null;
      S.fx.burst(p.cx, Math.min(p.cy, S.room.ph - 4), K.good, ch, 10, 90);
      if (c.by === 'comment') {
        p.state = 'normal'; p.dashTimer = 0; p.slide = false; p.varJumpTimer = 0; p.forceMoveTimer = 0;
        p.vx = c.dir[0] ? c.dir[0] * T.BOUNCE : p.vx * 0.5;
        p.vy = c.dir[1] < 0 ? -T.BOUNCE : c.dir[1] > 0 ? T.BOUNCE / 2 : Math.min(p.vy, -T.BOUNCE / 2);
      } else if (c.by === 'undo') {
        const to = spots.slice().reverse().find(q => safe(S, q.x, q.y)) || G.Level.spawnPos(S.room, (S.checkpoint || S.room.spawn).cx, (S.checkpoint || S.room.spawn).cy);
        p.state = 'normal'; p.dashTimer = 0; p.slide = false; p.varJumpTimer = 0; p.forceMoveTimer = 0;
        p.x = to.x; p.y = to.y; p.vx = p.vy = p.remX = p.remY = 0;
        p.savePrev();
        S.fx.burst(p.cx, p.cy, K.good, ch, 10, 60);
      }
      if (c.by !== 'wrap') { p.stamina = P.STAMINA_MAX; p.dashRefillCooldown = 0; p.refillDash(S.world); }   // (a pit: js/game.js does it)
      vy0 = p.vy;
    }
    // Is it safe to stand there? On a wall or a thin floor (nothing that moves, falls or swaps), and free
    function safe(S, x, y) {
      const p = S.player, room = S.room, row = (y + p.h) / C, near = 3;
      if (p.collideAt(room, x, y) || row !== Math.floor(row)) return false;
      for (const q of [x, x + p.w - 1]) if (!'#-'.includes(G.Level.tile(room, Math.floor(q / C), row))) return false;
      for (const q of [x - near, x + p.w - 1 + near]) if ('^v<>X'.includes(G.Level.tile(room, Math.floor(q / C), row - 1))) return false;
      return true;
    }
    function remember(S) {
      const p = S.player, last = spots[spots.length - 1];
      if (!p.onGround || p.state !== 'normal' || (last && last.x === p.x && last.y === p.y) || !safe(S, p.x, p.y)) return;
      if (last && last.y === p.y && Math.abs(last.x - p.x) < C) { if (spots.length > 1) spots.pop(); }   // (walking along: one place)
      spots.push({ x: p.x, y: p.y });
      if (spots.length > 12) spots.shift();
    }

    // ---- moving: small changes after the player's own step ----
    function moves(S, dt) {
      const p = S.player, inp = G.Input.state;
      if (p.onGround || p.state === 'climb') air = 1;
      // a second jump, unless you are about to land: then the press waits for the ground, as always
      if (have('tap') && air && p.state === 'normal' && p.jumpBuffer > 0 && !p.onGround && !(p.jumpGrace > 0)) {
        const far = p.vy > 0 ? Math.ceil(p.vy * p.jumpBuffer) : 0;
        let land = false;
        for (let i = 0; i < far && !land; i++) land = p.groundAt(S.room, p.x, p.y + i);
        if (!land) {
          air = 0;
          p.jump((inp.held.right ? 1 : 0) - (inp.held.left ? 1 : 0), S.world);
          p.pushed = null;
          S.fx.burst(p.cx, p.y + p.h, K.accent, ['-', '.'], 6, 50);
        }
      }
      if (S.run.jumps !== jumps) {
        jumps = S.run.jumps;
        // (autoJump: a spring threw you in the same step)
        if (have('caps') && p.vy < 0 && p.varJumpTimer > 0 && !p.autoJump) p.vy = p.varJumpSpeed = p.varJumpSpeed * Math.pow(T.JUMP, have('caps'));
      }
      if (S.run.dashes !== dashes) {
        dashes = S.run.dashes; since = 0; lit = 0;
        if (have('long') && p.state === 'dash') p.dashTimer += P.DASH_TIME * T.LONGER * have('long');
      }
      if (have('space') && p.state === 'normal' && !p.onGround && p.vy > 0 && !inp.held.down) {
        const f = Math.pow(T.FALL, have('space'));
        if (p.vy > vy0) p.vy = Math.max(0, vy0) + (p.vy - Math.max(0, vy0)) * f;
        p.vy = Math.min(p.vy, p.maxFall * f);
      }
      vy0 = p.vy;
      if (p.state === 'normal') since += dt;
      if (m.once.reload > 0 && p.state === 'normal' && !p.onGround && p.dashes <= 0 && since > T.RELOAD) {
        m.once.reload--;
        p.dashes = 1;
        S.fx.sparkle(p.cx, p.cy, K.crystal, 6);
      }
    }
    m.update = (S, dt) => {
      lit += dt;
      glow = lit < FLASH_FULL ? Math.min(1, glow + dt / FLASH_IN) : Math.max(0, glow - dt / (FLASH - FLASH_FULL));
      if (S.trans || m.res) { if (m.pick) S.card = null; return; }
      if (m.pick) { choosing(S, dt); return; }
      const p = S.player;
      if (S.hold > 0 || p.state === 'dead') return;
      if (m.saved) rescue(S);
      else if (m.grace > 0) m.grace -= dt;
      remember(S);
      moves(S, dt * S.world.settings.speed);
      if (m.skips > 0 && G.Input.state.events.some(e => e.code === m.skipKey && !e.repeat)) {
        m.skips--;
        m.held.skip = m.skips;
        m.grace = T.GRACE;
        p.state = 'normal'; p.vx = p.vy = 0; p.x = S.room.pw + 4 * C; p.y = G.clamp(p.y, 0, S.room.ph - 2 * C);   // (out of the room: on to the next)
        p.savePrev();
      }
    };

    // ---- the end ----
    m.death = (S) => {
      m.lives = Math.max(0, m.lives - (bugged('strict') ? 2 : 1));
      if (!m.lives) { end(S); S.done = true; }   // (done: the clock stops)
    };
    m.respawn = () => {
      if (m.lives) return false;
      if (G.Game.scene === 'play') G.Game.setScene('patchdone', { m });
      return true;
    };
    m.busy = () => !!m.pick;    // (Enter and the numbers choose: no chat, no emotes)
    m.retry = () => !!m.pick;   // (nothing to retry while you choose; else it's a death like any other)
    // The run is over, however it ended: the score is saved, once.
    function end(S, won) {
      if (m.res) return;
      if (won) {
        m.cleared = run.rooms.length;
        if (m.bug && m.bug.left <= 1) m.bugs++;   // (this was its last room)
      }
      m.res = { rooms: m.cleared, time: S.run.time, won: !!won, dead: !m.lives, assisted: S.run.assisted, newBest: false, best: m.best, bestTime: null, at: S.room ? S.room.name : '' };
      if (S.run.assisted || (!m.cleared && !S.run.deaths)) return;   // (left before anything happened)
      const r = all(), c = m.cleared, t = S.run.time, days = Object.assign({}, r.days), d = days[date] || { c: 0, t: null }, daily = kind === 'day';
      const top = better(c, t, r.best, r.bestTime), t0 = daily ? d.t : r.bestTime;
      if (daily && better(c, t, d.c, d.t)) days[date] = { c, t };
      m.res.newBest = c > m.best || (!!won && better(c, t, m.best, t0));   // (all of them again: faster)
      m.res.bestTime = won && !m.res.newBest ? t0 : null;
      save({ best: top ? c : r.best, bestTime: top ? t : r.bestTime, bestDay: daily ? Math.max(c, r.bestDay) : r.bestDay, runs: r.runs + 1, bugs: r.bugs + m.bugs, days });
      G.Cosmetics.check();
    }
    m.finish = (S) => { end(S, true); G.Game.setScene('patchdone', { m }); return true; };
    m.stop = (S) => end(S);
    m.leave = () => G.Game.setScene('patch');

    // ---- drawing ----
    const seen = { flip: false, ink: null, dark: null }, dark = { r: 0, a: 0 };
    m.view = () => {
      const l = m.bug && LIGHT[m.bug.id];
      seen.flip = bugged('flip'); seen.ink = bugged('ink') ? K.accent : null; seen.dark = null;
      if (l) { dark.r = l.r; dark.a = l.a * (bugged('flash') ? 1 - glow : 1); seen.dark = dark; }
      return seen;
    };
    m.hud = (S) => ({
      left: NAMES[kind] + '  room ' + Math.min(S.roomIndex + 1, run.rooms.length) + '/' + run.rooms.length,
      right: '<3 '.repeat(m.lives).trim() + (G.Settings.showTimer ? '  ' + G.fmtTime(m.res ? m.res.time : S.run.time) : ''),
    });
    m.over = (S, R, a) => {
      const p = S.player;
      if (p.state === 'dead' || m.res) return;
      const x = p.drawX(a) + p.w / 2 - C / 2, y = p.drawY(a) + p.h - C;
      if (m.grace > 0 && !m.pick) {   // nothing can hurt you: a ring of characters around you
        const t = (S.t + a * CFG.DT) * 5, al = Math.min(1, m.grace / 0.3);
        for (let i = 0; i < 8; i++) { const w = t + i * Math.PI / 4; R.cell(x + Math.cos(w) * C * 1.5, y + Math.sin(w) * C * 1.1, i % 2 ? '+' : '*', K.good, al * 0.9); }
      } else if (m.undo.includes(0)) {   // an undo is ready
        R.cell(x - C * 0.95, y, '[', K.good, 0.55); R.cell(x + C * 0.95, y, ']', K.good, 0.55);
      }
    };
    m.screen = (S, R) => {
      if (m.pick) { if (!S.trans) drawPick(R, m); return; }
      if (!m.res && !(S.trans && S.trans.type === 'wipe')) drawChips(R, m);
    };
    G.Game.setScene('play', { level: run.level, key, netKey: key, mode: m });
    const S = G.Play.state;
    S.hold = T.READY;
    card(S, 2.4);
  }

  // ---------- drawing ----------
  // The patches you hold as short codes, bright while they can still help you in this room, and the bug.
  function chips(m) {
    const out = [], on = K.good, off = K.textDim;
    m.undo.forEach(n => out.push(['^Z' + (n || ''), n ? off : on]));
    for (const id of ['comment', 'wrap', 'reload']) if (m.held[id]) out.push([PATCHES[id].code, m.once[id] > 0 ? on : off]);
    for (const id of IDS) {
      const n = m.held[id];
      if (n && !['undo', 'comment', 'wrap', 'reload', 'backup', 'skip', 'tab', 'pro'].includes(id)) out.push([PATCHES[id].code + (n > 1 ? n : ''), PATCHES[id].rare ? K.gold : K.text]);
    }
    if (m.skips) out.push([G.Input.keyName(m.skipKey) + ': skip' + (m.skips > 1 ? ' x' + m.skips : ''), K.accent]);
    return out;
  }
  function drawChips(R, m) {
    let row = VT + VH - 1, col = 1;
    if ((G.Net && G.Net.inGame) || (G.Settings.counter && /^b/.test(G.Settings.counterAt))) row--;   // (what else is in that row)
    const bug = m.bug ? ' ' + BUGS[m.bug.id].name + ', ' + m.bug.left + (m.bug.left > 1 ? ' rooms ' : ' room ') : '';
    const list = chips(m), len = list.reduce((n, q) => n + q[0].length + 1, 1);
    if (list.length) R.fillCells(0, row, Math.min(len, W - bug.length), 1, G.bgA(0.85));
    for (const [t, color] of list) {
      if (col + t.length > W - bug.length - 1) break;
      R.text(col, row, t, color); col += t.length + 1;
    }
    if (bug) { R.fillCells(W - bug.length, row, bug.length, 1, G.bgA(0.85)); R.text(W - bug.length, row, bug, K.warn); }
  }
  function wrap(text, w) {
    const out = [''];
    for (const word of text.split(' ')) {
      const i = out.length - 1;
      if (out[i] && out[i].length + 1 + word.length > w) out.push(word); else out[i] += (out[i] ? ' ' : '') + word;
    }
    return out;
  }
  // a line of text on a solid background, centered in the cells from col on (all of them: the screen)
  function line(R, row, text, color, col, w) {
    const c = (col || 0) + Math.floor(((w || W) - text.length) / 2);
    R.fillCells(c, row, text.length, 1, K.bg);
    R.text(c, row, text, color);
  }
  // "undo, em dash x2"
  const heldText = (m) => IDS.filter(id => m.held[id]).map(id => PATCHES[id].name + (m.held[id] > 1 ? ' x' + m.held[id] : '')).join(', ');
  const ART = { '@': 'accent', '^': 'spike', '#': 'wall' };
  function drawCard(R, m, id, k, col, row, w, h, on) {
    const q = PATCHES[id], mid = (r, text, color) => line(R, r, text, color, col, w);
    const main = q.rare ? K.gold : K.text;
    R.box(col, row, w, h, on ? (q.rare ? K.gold : K.accent) : K.box);
    mid(row, ' ' + (k + 1) + ' ', on ? K.accent : K.textDim);
    q.art.forEach((line, i) => {
      const c0 = col + Math.floor((w - 9) / 2);
      for (let x = 0; x < line.length; x++) if (line[x] !== ' ') R.text(c0 + x, row + 2 + i, line[x], K[ART[line[x]]] || main);
    });
    mid(row + 6, q.name, q.rare ? K.gold : on ? K.accent : K.text);
    if (q.rare) mid(row + 7, 'rare', K.gold);
    wrap(q.text, w - 2).forEach((t, i) => mid(row + 9 + i, t, on ? K.text : K.signText));
    const n = m.held[id] || 0;
    if (id === 'skip' && m.skipped) mid(row + h - 2, 'had ' + m.skipped + '/' + q.max, K.good);
    else if (n && q.max < 9) mid(row + h - 2, 'have ' + n + '/' + q.max, K.good);
    else if (id === 'skip') mid(row + h - 2, 'key ' + G.Input.keyName(m.skipKey), K.accent);
  }
  function drawPick(R, m) {
    const q = m.pick, n = q.cards.length, fade = Math.min(1, q.t / 0.12), ready = q.t >= T.LOCK;
    R.fillCells(0, VT, W, VH, G.bgA(0.78 * fade));
    if (fade < 1) return;
    R.titleCenter(2, 'ROOM ' + m.cleared + ' CLEARED');
    const keys = 'left/right, then ' + G.Binds.first('jump') + '   or ' + (n > 2 ? '1-' + n : '1, 2');
    if (q.kind === 'bug') {
      const b = BUGS[q.bug];
      line(R, 3, m.head || 'Something is wrong with the next rooms...', m.head ? K.good : K.textDim);
      R.box(5, 5, W - 10, 6, K.warn);
      line(R, 5, ' a bug ', K.warn);
      R.textCenter(7, b.name, K.warn);
      R.textCenter(8, b.text, K.text);
      R.textCenter(9, 'for ' + b.rooms + ' rooms', K.text);
      [['take the bug', 'and pick one', 'more patch now'], ['no thanks', 'nothing', 'changes']].forEach((t, i) => {
        const on = q.sel === i, col = 5 + i * 24, w = 22;
        R.box(col, 12, w, 7, on ? K.accent : K.box);
        t.forEach((s, j) => line(R, 14 + j, s, j ? (on ? K.text : K.signText) : on ? K.accent : K.text, col, w));
        line(R, 12, ' ' + (i + 1) + ' ', on ? K.accent : K.textDim, col, w);
      });
    } else {
      line(R, 3, m.head || (q.n ? 'and one more, for the bug' : 'pick a patch'), m.head ? K.good : K.textDim);
      const w = n > 3 ? 13 : 17, x0 = Math.floor((W - n * w - (n - 1)) / 2);
      q.cards.forEach((id, i) => { if (i !== q.sel) drawCard(R, m, id, i, x0 + i * (w + 1), 4, w, 15, false); });
      drawCard(R, m, q.cards[q.sel], q.sel, x0 + q.sel * (w + 1), 4, w, 15, true);
      const id = q.cards[q.sel], skip = 'press ' + G.Input.keyName(m.skipKey) + ' in a room, it counts as cleared';
      line(R, 19, id === 'skip' ? skip : PATCHES[id].more, K.accent);
      const held = heldText(m);
      if (held) line(R, 20, held.length > W - 4 ? held.slice(0, W - 7) + '...' : held, K.textDim);
    }
    line(R, VT + VH - 1 - (G.Net && G.Net.inGame ? 1 : 0), keys, ready ? K.text : K.textDim);
  }

  // ---------- the end, over the frozen room ----------
  const done = {
    enter(arg) { this.m = arg.m; this.t = 0; },
    update() {
      const hit = G.Input.state.hit, S = G.Play.state;
      this.t += CFG.DT;
      S.fx.savePrev(); S.fx.update(CFG.DT);   // (the rest of the death effect)
      if (hit.pause || hit.back) { G.Play.quit(); G.Game.setScene('patch'); }
      else if (hit.retry || (this.t > T.WAIT && (hit.jump || hit.confirm))) start({ kind: this.m.kind });
    },
    draw() {
      const R = G.Render, m = this.m, o = m.res, day = m.kind === 'day';
      G.Play.draw();
      const held = wrap(heldText(m) || 'none', 27).slice(0, 6), h = 14 + held.length, top = VT + Math.floor((VH - h) / 2);
      R.box(6, top, W - 12, h);
      if (o.won) R.textCenter(top + 1, day ? '* RUN COMPLETE *' : '* YOU CLEARED EVERY ROOM *', K.gold);
      else R.titleCenter(top + 1, 'OUT OF LIVES');
      R.textCenter(top + 3, o.won ? 'all ' + o.rooms + ' rooms' : o.rooms + (o.rooms === 1 ? ' room cleared' : ' rooms cleared'), K.text);
      if (o.assisted) R.textCenter(top + 4, 'assists on: no record', K.warn);
      else if (o.newBest) R.textCenter(top + 4, day ? "today's new best!" : 'new best!', K.good);
      else R.textCenter(top + 4, (day ? "today's best " : 'best ') + (o.bestTime != null ? G.fmtTime(o.bestTime) : Math.max(o.best, o.rooms)), K.textDim);
      const put = (r, a, b) => { R.text(10, top + r, a, K.textDim); R.text(21, top + r, b, K.text); };
      put(6, 'time', G.fmtTime(o.time));
      if (!o.won) put(7, 'last room', (o.at || '-').slice(0, 27));
      put(8, 'bugs', m.bugs ? m.bugs + ' survived' : '-');
      put(9, 'patches', '');
      held.forEach((t, i) => R.text(21, top + 9 + i, t, K.text));
      R.textCenter(top + h - 3, G.Binds.first('jump') + ' or Enter: again', this.t > T.WAIT ? K.accent : K.textDim);
      R.textCenter(top + h - 2, 'Esc: back', K.textDim);
    },
  };

  // ---------- the menu ----------
  const menu = {
    enter() {
      this.menu = new G.Menu([
        { label: 'Random run', action: () => start({ kind: 'random' }) },
        { label: 'Run of the day', action: () => start({ kind: 'day' }) },
        { label: 'Back', action: () => G.Game.setScene('title') },
      ]);
    },
    update() {
      if (G.Input.state.hit.back) { G.Game.setScene('title'); return; }
      this.menu.update();
    },
    draw() {
      const R = G.Render, r = all(), today = r.days[G.today()] || { c: 0, t: null }, n = pool().length, i = this.menu.sel;
      const far = (c, of, t) => (!c ? '' : c < of ? c + '/' + of : 'all ' + of + (t != null ? '  ' + G.fmtTime(t) : ''));
      R.titleCenter(2, 'PATCH RUN');
      R.textCenter(4, 'Room after room, harder and harder, with ' + T.LIVES + ' lives.', K.text);
      R.textCenter(5, 'After every room you pick a patch that helps you.', K.textDim);
      R.textCenter(6, 'Every ' + T.BUG_EVERY + ' rooms a bug asks if you want it...', K.textDim);
      this.menu.draw(9, 18);
      R.textCenter(13, i === 0 ? 'all ' + n + ' rooms, each one once, in a new order' : i === 1 ? T.DAY_ROOMS + ' rooms, the same for everyone, new every day' : '', K.textDim);
      const put = (row, name, v) => { R.text(11, row, name, K.textDim); R.textRight(45, row, String(v || '-'), v ? K.accent : K.textDim); };
      put(16, 'most rooms', far(r.best, n, r.bestTime));
      put(17, "today's best", far(today.c, T.DAY_ROOMS, today.t));
      put(18, 'runs', r.runs);
      put(19, 'bugs survived', r.bugs);
      if (G.assistActive()) R.textCenter(21, 'assists are on: nothing will be recorded', K.warn);
      R.textCenter(CFG.SCREEN_ROWS - 1, 'Enter choose   Esc back', K.textDim);
    },
  };
  G.Game.register('patch', menu);
  G.Game.register('patchdone', done);

  return { make, offer, bugAt, start, summary, pool, T, PATCHES, BUGS, reload: () => { rec = null; } };
})();
