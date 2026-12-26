'use strict';
// The title screen on some days of the year (by the player's own date), and the hidden words that
// can be typed there. Opening the title screen in a season once earns its achievement for good
// (js/achievements.js: winter, halloween, newyear, birthday), any year.
// Everything here is drawn in the space the title screen leaves free (BLOCKED, below): never over
// the logo, the menu, the live scene or the lines of text.
// Testing, on local pages only: ?date=2026-10-31 sets the game's clock to that day.
G.Seasons = (function () {
  const NAMES = ['winter', 'halloween', 'newyear', 'birthday'];
  const COLS = G.CFG.VIEW_COLS;

  (function testDate() {
    const s = G.devParam('date');
    if (!/^\d{4}-\d\d-\d\d$/.test(s)) return;
    const from = new Date(s + 'T12:00:00').getTime(), t0 = performance.now();
    if (isFinite(from)) G.now = () => new Date(from + performance.now() - t0);
  })();

  // ---------- which season it is ----------
  function on(date) {
    const d = date || G.now(), n = (d.getMonth() + 1) * 100 + d.getDate();   // October 31: 1031
    return {
      winter: n >= 1201 || n <= 106, halloween: n >= 1020 && n <= 1101,
      newyear: n === 1231 || n === 101, birthday: n === 1211,
    };
  }

  // ---------- the hidden words ----------
  // word -> how long its surprise lasts, in seconds. None has a letter that moves or confirms in the
  // menu with the usual keys (w, s, c, j).
  const CODES = { hello: 6, boing: 9, rain: 11, parade: 16 };
  let typed = '', show = null;   // show: { word, t }

  // ---------- what was seen and found (textscape.seasons, and in saves) ----------
  let data = null;
  function clean(raw) {
    const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}, out = { codes: {} };
    for (const n of NAMES) if (r[n] === true) out[n] = true;
    const c = r.codes && typeof r.codes === 'object' && !Array.isArray(r.codes) ? r.codes : {};
    for (const w in CODES) if (Object.prototype.hasOwnProperty.call(c, w) && c[w] === true) out.codes[w] = true;
    return out;
  }
  const load = () => data || (data = clean(G.Store.get('seasons', {})));
  const save = () => G.Store.set('seasons', data);
  G.Store.holds(() => { data = null; });
  function merge(raw) {
    const m = clean(raw), d = load(), before = JSON.stringify(d);
    for (const n of NAMES) if (m[n]) d[n] = true;
    Object.assign(d.codes, m.codes);
    if (JSON.stringify(d) === before) return false;
    save();
    return true;
  }
  G.SaveFile.addRecords('seasons', {
    all: () => clean(load()), merge,
    reset() { data = clean({}); save(); },
  });
  function summary() {
    const d = load(), out = { codes: Object.keys(d.codes).length };
    for (const n of NAMES) out[n] = !!d[n];
    return out;
  }

  // one step on the title screen
  function titleUpdate(dt, events) {
    const now = on(), d = load();
    let news = false;
    for (const n of NAMES) if (now[n] && !d[n]) { d[n] = true; news = true; }
    for (const ev of events || []) {
      if (ev.repeat || ev.ctrl || ev.alt || typeof ev.key !== 'string' || ev.key.length !== 1) continue;
      typed = (typed + ev.key.toLowerCase()).slice(-10);
      for (const w in CODES) {
        if (!typed.endsWith(w)) continue;
        typed = ''; show = { word: w, t: 0 };
        if (!d.codes[w]) { d.codes[w] = true; news = true; }
        break;
      }
    }
    if (show && (show.t += dt) > CODES[show.word]) show = null;
    if (news) { save(); G.Cosmetics.check(); }
  }

  // ---------- drawing ----------
  // where the title screen has something (js/ui.js: title, MENU_ROWS, FRAME): [col, row, width, height]
  const BLOCKED = [[7, 1, 42, 3], [2, 6, 19, 4], [2, 11, 19, 3], [2, 15, 19, 2], [22, 5, 32, 13], [2, 19, 52, 1], [8, 21, 40, 1], [0, 23, COLS, 1]];
  const taken = [];
  for (let r = 0; r < G.CFG.VIEW_ROWS + 3; r++) {
    taken.push(Array.from({ length: COLS + 2 }, (_, c) => BLOCKED.some(([x, y, w, h]) => c >= x && c < x + w && r >= y && r < y + h)));
  }
  const blocked = (c, r) => (r === 20 && G.Net && G.Net.connected ? c >= 2 && c < COLS - 2 : !!(taken[r] && taken[r][c]));
  // 1 where a character at (x, y) (in cells, with fractions) is free, going to 0 as it slides into
  // something. (up to half a cell: a small character's own ink isn't at the edge)
  function room(x, y) {
    const c = Math.floor(x), r = Math.floor(y), fx = x - c, fy = y - r;
    let hit = 0;
    if (blocked(c, r)) hit += (1 - fx) * (1 - fy);
    if (blocked(c + 1, r)) hit += fx * (1 - fy);
    if (blocked(c, r + 1)) hit += (1 - fx) * fy;
    if (blocked(c + 1, r + 1)) hit += fx * fy;
    return Math.max(0, 1 - hit * 2.5);
  }
  function put(R, ch, color, x, y, alpha, s) {
    const a = alpha * room(x, y);
    if (a > 0.02) R.glyphPx(ch, color, x * R.cw, y * R.ch, a, s || 1, s || 1);
  }

  // things falling from the top, each on its own way (the same at every moment t)
  function fall(R, t, n, speed, sway, look) {
    const H = 24;
    for (let i = 0; i < n; i++) {
      const a = G.hash2(i, 71), b = G.hash2(i, 73), v = speed * (0.6 + 0.8 * G.hash2(i, 79));
      const y = (b * H + t * v) % H - 1;
      const x = ((a * COLS + Math.sin(t * 0.5 + i) * sway) % COLS + COLS) % COLS;
      look(i, x, y);
    }
  }
  function snow(R, t) {
    const c = '#dfeaff';
    fall(R, t, 70, 1.3, 1.2, (i, x, y) => put(R, i % 4 ? '.' : '*', c, x, y, 0.4 + 0.4 * G.hash2(i, 83), i % 4 ? 1 : 0.7));
    // some has settled: on the scene's box and at the bottom
    for (let x = 0; x < COLS; x++) {
      const h = G.hash2(x >> 1, 91);
      if (x > 22 && x < 53 && h > 0.25) put(R, h > 0.75 ? '.' : '_', c, x, 4, 0.75);
      const g = G.hash2(x >> 1, 97);
      put(R, g < 0.45 ? '_' : g < 0.7 ? '.' : g < 0.85 ? '-' : ' ', c, x, 22, 0.6);
    }
  }
  // [row, speed, start]: where each bat flies
  const FLIGHTS = [[4.1, 3.1, 0], [20, 2.4, 30], [10, 3.6, 55], [0.2, 2.1, 80]];
  function bats(R, t) {
    const c = '#a58be0';
    FLIGHTS.forEach(([row, v, start], i) => {
      const way = i % 2 ? -1 : 1, u = (t * v + start) % (COLS + 40);
      const x = way > 0 ? u - 4 : COLS + 4 - u, y = row + Math.sin(t * 1.4 + i * 2) * 0.35;
      const up = Math.sin(t * 9 + i) > 0;
      put(R, up ? '\\' : '/', c, x - 0.8, y - (up ? 0.12 : 0), 0.85, 0.8);
      put(R, 'o', c, x, y, 0.85, 0.7);
      put(R, up ? '/' : '\\', c, x + 0.8, y - (up ? 0.12 : 0), 0.85, 0.8);
    });
    const o = '#ff9a3d', glow = G.mixColor('#ffb84a', '#fff0a0', 0.5 + 0.5 * Math.sin(t * 2.2));
    R.text(4, 17, '_ _', o); R.text(5, 17, ',', '#6fc05a');
    R.text(3, 18, '(', o); R.text(4, 18, '^w^', glow); R.text(7, 18, ')', o);
  }
  // one firework after another: [column, row] of each
  const SKY = [[4, 2], [51, 2], [11, 17.6], [52, 1.5], [28, 18.2], [3, 4], [45, 18.4], [18, 4.4]];
  const SPARKS = ['#ffe680', '#ff8fc7', '#8fd8ff', '#9dffa0', '#cda6ff'];
  function fireworks(R, t) {
    const EVERY = 1.6, LAST = 2.4;   // seconds
    const k = Math.floor(t / EVERY);
    for (let j = Math.max(0, k - 1); j <= k; j++) {
      const u = (t - j * EVERY) / LAST;
      if (u >= 1) continue;
      const [cx, cy] = SKY[j % SKY.length], c = SPARKS[j % SPARKS.length];
      if (u < 0.2) { put(R, '|', c, cx, cy + (0.2 - u) * 10, 0.6, 0.7); continue; }
      const w = (u - 0.2) / 0.8, r = 5 * (1 - Math.pow(1 - w, 3));   // quick at first, then hanging in the air
      const ch = w < 0.35 ? '*' : w < 0.7 ? '+' : '.';
      for (let i = 0; i < 18; i++) {
        const a = (i / 18) * Math.PI * 2 + j, q = i % 2 ? r : r * 0.55;
        put(R, ch, c, cx + Math.cos(a) * q, cy + Math.sin(a) * q / G.CFG.ASPECT + w * w * 0.8, 0.9 * (1 - w), 0.8);
      }
    }
  }
  function birthday(R, t) {
    for (let i = 0; i < 3; i++) {
      R.glyphPx('|', '#ffffff', (4 + i * 2) * R.cw, 17.1 * R.ch, 1, 0.7, 0.5);
      R.glyphPx("'", '#ffc83d', (4 + i * 2) * R.cw + Math.sin(t * 3 + i) * 0.08 * R.cw, 16.85 * R.ch, 0.75 + 0.25 * Math.sin(t * 5 + i * 2), 0.8, 0.8);
    }
    R.text(3, 18, '[', '#e0a070'); R.text(4, 18, '~~~~~', '#ff9ec4'); R.text(9, 18, ']', '#e0a070');
    R.text(25, 18, 'happy birthday, Textscape!', G.CFG.COLORS.accent);
  }

  // ---------- the surprises ----------
  const SURPRISE = {
    // an answer, typed out
    hello(R, t, left) {
      const s = 'hello, you. nice typing.';
      R.text(26, 18, '@', G.Settings.color, left);
      R.text(28, 18, s.slice(0, Math.max(0, Math.floor((t - 0.4) * 14))), G.CFG.COLORS.text, left);
    },
    // an @ bouncing on the scene's box, higher and higher
    boing(R, t, left) {
      const u = (t / 0.62) % 1, n = Math.floor(t / 0.62), top = Math.min(3.6, 0.7 + n * 0.35);
      const up = 4 * u * (1 - u), flat = Math.max(0, 1 - up * 6);
      R.glyphPx('@', n % 2 ? G.Settings.dashColor : G.Settings.color, 51 * R.cw, (4 - up * top) * R.ch, left, 1 + flat * 0.35, 1 - flat * 0.3);
    },
    // it rains letters
    rain(R, t, left) {
      const c = '#8fd8ff';
      fall(R, t + 20, 90, 7, 0, (i, x, y) => put(R, 'textscape'[i % 9], c, Math.round(x), y, 0.75 * left * Math.min(1, t), 0.8));
    },
    // an @ for every hat, on parade along the bottom
    parade(R, t) {
      const list = G.Cosmetics.list('look').filter(l => l.parts ? l.parts.length : l.draw), S = 0.6, GAP = 3.4;   // (small: the line above is text)
      const speed = (COLS + 6 + list.length * GAP) / CODES.parade;
      list.forEach((l, i) => {
        const x = t * speed - 3 - i * GAP, c = i % 2 ? G.Settings.dashColor : G.Settings.color;
        if (x < -3 || x > COLS + 3) return;
        const k = Math.sin(t * 7 + i) * 0.12;   // (marching)
        const me = () => R.glyphPx('@', c, x * R.cw - R.cw / 2, 22 * R.ch, 1, S, S, k);
        if (!l.behind) me();
        R.lookPx(l, x * R.cw, 23 * R.ch, i % 2 ? G.Settings.color : G.Settings.dashColor, { size: S, kx: k, t });
        if (l.behind) me();
      });
    },
  };

  function drawTitle(R, t) {
    const now = on();
    if (now.winter) snow(R, t);
    if (now.halloween) bats(R, t);
    if (now.newyear) fireworks(R, t);
    if (now.birthday) birthday(R, t);
    if (show) SURPRISE[show.word](R, show.t, Math.min(1, CODES[show.word] - show.t));
  }

  return { titleUpdate, drawTitle, summary, on, room, CODES: Object.keys(CODES).length, get showing() { return show && show.word; } };
})();
