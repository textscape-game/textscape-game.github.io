'use strict';
// Cosmetics: every item, grouped by slot. This is the file to add one to; its achievement, if it
// needs a new one, goes in js/achievements.js, and js/cosmetics.js does the rest (the Cosmetics
// screen, the shop, saving, drawing, showing your choice to other players online).
// Ids are unique over all slots, at most 20 characters, and never change once released: saves and
// other players' games know cosmetics by their id. name: at most 13 letters; desc: at most 40.
// ('quicksilver' was a trail in 1.11, 'cursor' a look in 2.0: never use those ids again.)
//
// { id, slot, name, desc, unlock, price, ... }
//  - grant: 'tester' or 'admin' instead of both: comes with the Discord login, and other players see it only
//    with a signed pass (js/passes.js). The Cosmetics screen hides an admin's from everyone else.
//  - unlock: the id of the achievement that earns it; price: collectibles it costs in the shop.
//    Never both. Neither (unlock: null, no price): free. was: a retired achievement (G.RETIRED) that gave
//    it before: whoever has that one keeps the item.
//  - The first item of each slot is its free default. It looks as the game did before there was
//    anything to choose.
//  - col (given to every effect): { primary, secondary, look } (look: the @'s color right now).
//    (x, y) is the middle of the @.
//  - fx.add({ x, y, vx, vy, g, drag, life, ch or chars, color, fade, sx, sy }) adds a particle
//    (js/particles.js). A world unit is taller than it is wide on screen (CFG.ASPECT): for a round
//    shape, multiply the y part by FLAT. A blank ' ' at the start of chars makes a particle wait.
//
// slot 'look': something on your @. Its colors: your secondary color, and the primary once your
//   dash is used up (when the @ itself turns secondary), so it stands out from the @.
//     parts: [{ ch, x, y, s, k, r }]: a character and where its middle goes, in world units from
//       the @'s bottom middle (x to the right, y up is negative; the @'s cell is 8 x 8 units, so
//       y = -8 is the top of its cell, and the letter itself reaches to about y = -6.5);
//       s: its size (1 = a normal character, 0.5 = half); k: a slant like italic text (0.3 leans
//       right, -0.3 left); r: turned around its middle, in degrees clockwise (180: upside down);
//       a (optional): how solid it is, 0 to 1;
//       color (optional): a fixed color instead; fade: true with it: from that color at the letter's
//       top to the look's own (secondary or primary) at its bottom.
//       free: true (optional, with physics): left behind in the room, so it doesn't stretch or lean with the @.
//       Parts move with the @: they squash, stretch and lean with it. A character's own ink is not
//       in the middle of its cell: ' and ^ sit high, . , and _ low; allow for it in y.
//     mirror: true flips it to the side the @ faces (for one-sided things: x and k change sign, and
//       brackets, slashes, < and > swap).
//     behind: true (optional): drawn behind the @, not over it.
//     draw(put, t, b) (optional, for anything that moves): called every frame; put(part) draws one
//       part as above; t: seconds, for animation; b: how the @ moves, for physics (js/sway.js: use
//       its lag or chain, so it trails, swings and never comes off). Keep it calm, and reuse the part
//       objects. Give `top` too (world units it reaches above the @'s cell), so other players' name
//       tags make room. With physics leave out mirror, and use b.f for the side instead.
// slot 'death': burst(fx, x, y, col): where you die. At most 40 particles; the screen wipes about
//   0.6 s later.
// slot 'trail': trail(fx, p, col, i): called every 0.035 s in a dash (about 5 times).
//   p = { x, y (the middle), sx, sy (the @'s stretch), dx, dy (the dash's direction, may be 0, 0) },
//   i: a running number. At most 3 particles a call, life at most 0.6.
//   burst(fx, x, y, dx, dy, col) (optional): replaces the burst at the start of a dash.
// slot 'spawn': spawn(fx, x, y, col): coming back after a death, while the screen wipes back in.
//   Over within 0.6 s.
// slot 'dust': puff(fx, x, y, n, dirX, col): jumps, landings and walls; (x, y) is where the dust
//   comes from. n = 1 to 8: at most n particles, life at most 0.7. dirX: which way it is kicked.
//
// Effects are decoration: nothing that hides spikes for long or looks like a hazard (^ v < > X in
// red), a crystal or a collectible you could pick up.
G.COSMETICS = (function () {
  const TAU = Math.PI * 2;
  const FLAT = 1 / G.CFG.ASPECT;   // y times this: the same distance on screen as x
  const WHITE = '#ffffff', GOLD = '#ffe680';
  const RAINBOW = ['#ff5d6c', '#ff9f43', '#ffd84d', '#6ddc6a', '#5fb4ff', '#b18cff'];
  const rnd = (a, b) => a + Math.random() * (b - a);
  const pick = (a) => a[(Math.random() * a.length) | 0];

  // n particles flying out from (x, y), round on screen. o: the rest of each particle.
  function ring(fx, x, y, n, speed, o, turn) {
    for (let i = 0; i < n; i++) {
      const a = ((i + (turn || 0)) / n) * TAU;
      fx.add(Object.assign({ x, y, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed * FLAT }, o));
    }
  }
  // o, invisible for `wait` seconds, then showing the glyphs one after another over `show` seconds.
  // (It moves while it waits.)
  function after(o, wait, show, glyphs) {
    const slot = show / glyphs.length, chars = [];
    for (let i = Math.round(wait / slot); i > 0; i--) chars.push(' ');
    chars.push(...glyphs);
    o.ch = ' '; o.chars = chars; o.life = chars.length * slot;
    return o;
  }
  // a particle at s times the size, its middle still at o.y (scaling keeps the bottom in place)
  function mini(s, o) {
    o.sx = o.sy = s; o.y -= (1 - s) * G.CFG.CELL / 2;
    return o;
  }
  // a dash's direction as a unit vector ([0, 0] if unknown), and the stroke that runs along it
  function heading(dx, dy) {
    const l = Math.hypot(dx || 0, dy || 0) || 1;
    return [(dx || 0) / l, (dy || 0) / l];
  }
  const stroke = (dx, dy) => (!dy ? '-' : !dx ? '|' : dx * dy < 0 ? '/' : '\\');
  // one dust particle like the plain puff's, changed by o
  function mote(fx, x, y, dirX, o) {
    fx.add(Object.assign({
      x: x + rnd(-3, 3), y: y - 2, vx: rnd(-30, 30) + (dirX || 0) * 40, vy: -rnd(0, 25),
      g: 60, drag: 3, life: rnd(0.3, 0.5),
    }, o));
  }

  const PEN = '#ff6f7d';   // the red pen's ink (lighter than the spikes' red)
  // The word a dash writes: which one, and how many letters are out. One for each player, told apart by
  // their colors (an effect isn't told whose it is; two alike only share a word).
  const SOUNDS = ['zoom', 'whee', 'zing', 'whir'];   // (a dash has time for 4 letters)
  let words = {};
  function said(col) {
    const k = col.primary + col.secondary;
    if (!words[k]) {
      if (Object.keys(words).length > 60) words = {};
      words[k] = { word: SOUNDS[0], n: 0, turn: 0 };
    }
    return words[k];
  }

  // ---------- looks that move (js/sway.js; their parts are made once and moved each frame) ----------
  // Speeds: running is 90 units a second, falling 160, a dash 240.
  const { lag, chain } = G.Sway;
  const blade = [
    { ch: '(', x: 0.5, y: -7.4, s: 0.55, r: 90 }, { ch: '(', x: 0.6, y: -6.7, s: 0.75, r: 90 },   // the cap
    { ch: '|', x: 0, y: -8.5, s: 0.3 },                                                            // its pin
    { ch: '-', x: 0, y: -9.7, s: 0.85, color: '#ff8a5c' }, { ch: '-', x: 0, y: -9.7, s: 0.85, color: '#ffd84d' },
    { ch: 'o', x: 0, y: -9.7, s: 0.35, color: WHITE },
  ];
  const BLADE = { k: 260, c: 14, gain: 0.02, side: 1.1, up: 0.6, down: 0.4 };
  function propeller(put, t, b) {
    // the faster you go the faster it spins, and it keeps some of that for a while
    const g = lag(b, 'top', BLADE), m = b.m, want = 6 + Math.min(18, Math.hypot(b.vx, b.vy) * 0.12);
    m.spin = m.spin || 6;
    m.spin += (want - m.spin) * Math.min(1, b.dt * (want > m.spin ? 14 : 1.6));
    m.turn = (m.turn == null ? t * 6 : m.turn) + m.spin * b.dt;
    const w = Math.cos(m.turn) * 2.3;   // the two blades swap sides: seen from the side, it turns
    blade[2].k = g.x / 4.2; blade[2].x = g.x / 2;
    blade[3].x = g.x + w; blade[4].x = g.x - w; blade[5].x = g.x;
    blade[3].y = -9.7 + g.y - g.x * w * 0.12; blade[4].y = -9.7 + g.y + g.x * w * 0.12;   // (it tips over)
    blade[5].y = -9.7 + g.y;
    for (const q of blade) put(q);
  }
  const haloTop = { ch: '(', x: 0.6, y: 0, s: 0.65, r: 90 };      // two arcs make a flat ring
  const haloBottom = { ch: ')', x: 0.6, y: 0, s: 0.65, r: 90 };
  const HALO = { k: 120, c: 11, gain: 0.03, side: 3, up: 2.4, down: 1.1 };   // (down: it stays off your head)
  function halo(put, t, b) {
    const g = lag(b, 'ring', HALO), bob = Math.sin(t * 2) * 0.4 + g.y;
    haloTop.x = haloBottom.x = 0.6 + g.x;
    haloTop.r = haloBottom.r = 90 - g.x * 6;
    haloTop.y = -10.3 + bob; haloBottom.y = -9.1 + bob;
    put(haloTop); put(haloBottom);
  }
  const zs = [{ ch: 'z', x: 0, y: 0, s: 1 }, { ch: 'z', x: 0, y: 0, s: 1 }];
  const ZS = { k: 60, c: 9, gain: 0.05, side: 8, up: 5, down: 4 };
  function snooze(put, t, b) {
    const g = lag(b, 'zs', ZS);
    for (let i = 0; i < 2; i++) {
      const q = zs[i], u = (t / 2.6 + i / 2) % 1;   // drifts up and away, growing; the further, the more it is left behind
      q.x = b.side * (2.5 + u * 4) + g.x * (0.25 + u * 0.75); q.y = -7.8 - u * 4.5 + g.y * u; q.s = 0.35 + u * 0.35;
      put(q);
    }
  }
  const friend = { ch: '@', x: -4.6, y: 0, s: 0.42, r: 0 };   // on your left shoulder, whichever way you face
  const FRIEND = { k: 210, c: 10, gain: 0.022, side: 1.3, up: 1.8, down: 0.3 };   // (hops when you fall, holds on when you dash)
  function shoulder(put, t, b) {
    const g = lag(b, 'friend', FRIEND);
    friend.x = -4.6 + g.x; friend.r = g.x * 16;
    friend.y = -6.3 + Math.sin(t * 2) * 0.25 + g.y;   // (its middle: its feet are at shoulder height)
    put(friend);
  }

  const flame = { ch: "'", x: 0, y: 0, s: 0.5, color: '#ffd84d' };
  const cakeParts = [{ ch: '=', x: -1.5, y: -7.9, s: 0.68, color: '#ff9ec4' }, { ch: '=', x: 1.5, y: -7.9, s: 0.68, color: '#ff9ec4' },
    { ch: '|', x: 0, y: -10, s: 0.36, color: WHITE }];
  const FLAME = { k: 320, c: 16, gain: 0.018, side: 1.5, up: 0.8, down: 0.3 };
  function cake(put, t, b) {
    const g = lag(b, 'flame', FLAME);
    for (const q of cakeParts) put(q);
    // the flame leans away from the wind and gets small in it
    flame.s = 0.5 - Math.min(0.16, Math.abs(g.x) * 0.1);
    flame.k = g.x * 0.22;
    flame.x = Math.sin(t * 3) * 0.15 + g.x * 0.2; flame.y = -11.2 + g.y * 0.5; put(flame);
  }
  const pole = { ch: '|', x: 0, y: -9.4, s: 0.7, k: 0, color: '#c3ccda' };
  const cloth = [0, 1, 2, 3, 4, 5].map(i => ({ ch: '~', x: 0, y: 0, s: 0.62 - (i >> 1) * 0.05, r: 0 }));
  const POLE = { k: 420, c: 13, gain: 0.007, side: 1.2, up: 0, down: 0 };
  const CLOTH = { x: 0, y: -11.3, n: 3, seg: 2.3, weight: 150, air: 7, wind: 55, wave: 11, keep: 1, floor: -9.6 };
  function flag(put, t, b) {
    const g = lag(b, 'pole', POLE);   // the pole bends a little, the cloth flies from its top
    pole.k = g.x / 9.8; pole.x = g.x / 2; CLOTH.x = g.x;
    put(pole);
    chain(b, 'cloth', CLOTH).forEach((q, i) => {
      const a = q.r * Math.PI / 180;
      for (let row = 0; row < 2; row++) {   // two rows, the second under the first
        const p = cloth[i * 2 + row];
        p.x = q.x - Math.sin(a) * row * 1.6; p.y = q.y + Math.cos(a) * row * 1.15; p.r = q.r;
        put(p);
      }
    });
  }

  // the moon goes around you: it isn't drawn while it is behind the @
  const moonParts = [{ ch: 'o', x: 0, y: 0, s: 0.5, color: '#f2efdc' }, { ch: '.', x: 0, y: 0, s: 0.45, color: '#8f97ab' }];
  const MOON = { k: 45, c: 6, gain: 0.035, side: 4.5, up: 4, down: 2.5 };   // (slow: it takes a while to catch up)
  function moon(put, t, b) {
    const g = lag(b, 'moon', MOON);
    const [m, dot] = moonParts, a = t * 1.7, near = Math.sin(a);   // near: 1 in front of you, -1 behind
    m.x = Math.cos(a) * 6.8 + g.x; m.y = -4 + near * 1.7 + g.y; m.s = 0.5 + near * 0.12;
    if (near < 0 && Math.abs(m.x) < 4.2 && Math.abs(m.y + 4) < 4) return;
    put(m);
    dot.x = m.x - Math.cos(a) * 2.4 * Math.sign(near || 1); dot.y = m.y - 1.2;
    if (Math.abs(dot.x) > 4.6) put(dot);
  }
  // a scarf: around the neck, its end in the wind behind you. No physics (the user found it goofy):
  // it only turns to lie along a dash, trailing it
  const scarfParts = [{ ch: '=', x: -1.7, y: -0.9, s: 0.62 }, { ch: '=', x: 1.7, y: -0.9, s: 0.62 }];
  const scarfEnds = [0, 1, 2, 3].map(i => ({ ch: '~', x: 0, y: 0, s: 0.72 - i * 0.08, r: 0 }));
  function scarf(put, t, b) {
    for (const q of scarfParts) put(q);
    const A = G.CFG.ASPECT, m = b.m, to = b.dash ? Math.atan2(b.vy * A, b.vx * b.f) : 0;   // 0: straight back
    m.turn = (m.turn || 0) + (to - (m.turn || 0)) * (1 - Math.exp(-40 * b.dt));
    const cos = Math.cos(m.turn), sin = Math.sin(m.turn);
    scarfEnds.forEach((q, i) => {
      const x = -1.8 - i * 2.1, y = (-i * 0.35 + Math.sin(t * 5 - i * 1.1) * (0.25 + i * 0.3)) * A;   // from the knot
      q.x = b.f * (-2.6 + x * cos - y * sin); q.y = -1.3 + (x * sin + y * cos) / A;
      q.r = b.f * m.turn * 180 / Math.PI;
      put(q);
    });
  }

  // fireflies: five lights that wander around you, each glowing and fading in its own time. Each is on a
  // spring of its own, so a dash pulls them out into a line behind you
  const FLIES = [[0.9, 1.3, 0, 210], [0.7, 1.1, 1.5, 130], [1.1, 0.8, 2.6, 85], [0.8, 0.9, 3.9, 58], [1.0, 1.2, 5.2, 42]]
    .map(([wx, wy, at, k], i) => ({ wx, wy, at, name: 'fly' + i, side: 2.5 + i * 1.6, o: { k, c: 1.7 * Math.sqrt(k), gain: 0.05 + i * 0.008, side: 2.5 + i * 1.6, up: 2 + i * 0.5, down: 0.8 } }));
  const flyParts = [{ ch: '.', x: 0, y: 0, s: 2.3, a: 0 }, { ch: '.', x: 0, y: 0, s: 1.35, a: 0 }, { ch: '.', x: 0, y: 0, s: 0.7, a: 1, color: '#fff8d6' }];   // the glow, twice, and the light
  const DOT = 1.55;   // the ink of . is this far below the middle of its cell (at size 1)
  function fireflies(put, t, b) {
    for (const f of FLIES) {
      const g = lag(b, f.name, f.o), pull = Math.min(1, Math.abs(g.x) / f.side);   // (pulled along: they wander less)
      const x = Math.cos(t * f.wx + f.at) * (7.6 - 4.4 * pull) + g.x;
      const y = Math.min(-1.2, -5.4 + Math.sin(t * f.wy + f.at * 1.7) * (4.4 - 2.8 * pull) + g.y);
      const lit = 0.5 + 0.5 * Math.sin(t * (1.5 + f.wy * 0.5) + f.at * 3);
      flyParts[0].a = 0.05 + 0.25 * lit; flyParts[1].a = 0.15 + 0.45 * lit; flyParts[2].a = 0.35 + 0.65 * lit;
      for (const q of flyParts) { q.x = x; q.y = y - DOT * q.s; put(q); }
    }
  }
  // a cape of static: hangs down your back, streams out behind you when you run or dash, lifts when
  // you fall. Its letters change a few at a time, never all at once
  const CAPE = { k: 130, c: 17, gain: 0.024, side: 2.6, up: 1.9, down: 0.2 };
  const NOISE = [['#', '%', '#', '&'], ['%', '#', '=', '%'], ['=', '%', '+', '='], [':', '-', '.', ':']];   // thick at the shoulders, torn at the end
  const thread = { ch: '#', x: 0, y: 0, s: 0.58, color: null };
  function cape(put, t, b) {
    const g = lag(b, 'cape', CAPE), s = b.side;
    let dx = g.x - s * 0.3, dy = 1 + g.y;            // which way it hangs...
    if (dx * s > -0.25) dx = -s * 0.25;              // ...never over your face
    const l = Math.hypot(dx, dy) || 1, wind = Math.min(1, (Math.abs(g.x) + Math.abs(g.y)) / 2);
    dx /= l; dy /= l;
    const gap = 2.7 + Math.abs(dy) * 0.9;            // (letters are taller than wide)
    for (let i = 0; i < 4; i++) {
      const wave = Math.sin(t * 7 - i * 1.1) * 0.35 * i * wind;
      for (let j = 0; j < 2; j++) {
        const far = i * gap, wide = j * (2.4 + Math.abs(dx) * 1.2) + wave;
        const n = i * 2 + j, h = G.hash2(n, Math.floor(t * 1.8 + n * 0.37));
        thread.ch = NOISE[i][(h * 4) | 0];
        thread.color = h * 7 % 1 < 0.22 ? '#e6ecf5' : null;
        thread.x = -s * (3.4 + dy * wide) + dx * far; thread.y = Math.min(-1.2, -6.4 + (dy * far - s * dx * wide) * FLAT);
        put(thread);
      }
    }
  }

  // the testers' magnifying glass: held out in front of you, looking around; a glint runs over the glass
  const glass = [{ ch: '/', x: 0, y: 0, s: 0.5, r: 0, color: '#b98a5a' }, { ch: 'O', x: 0, y: 0, s: 0.78, r: 0 }, { ch: "'", x: 0, y: 0, s: 0.5, color: WHITE, a: 0 }];
  const GLASS = { k: 190, c: 12, gain: 0.02, side: 1.8, up: 1.6, down: 1.2 };
  function magnifier(put, t, b) {
    const g = lag(b, 'glass', GLASS), s = b.side, look = Math.sin(t * 1.3) * 0.7;   // (it searches, up and down)
    const x = s * 6.2 + g.x, y = -5.4 + look + g.y;
    glass[0].ch = s < 0 ? '\\' : '/'; glass[0].x = x - s * 2; glass[0].y = y + 2.5; glass[0].k = -g.x * 0.08;
    glass[1].x = x; glass[1].y = y;
    glass[2].a = Math.max(0, Math.sin(t * 1.9)) ** 4; glass[2].x = x - 0.6; glass[2].y = y + 0.6;
    for (const q of glass) put(q);
  }
  // the admins' hammer: carried over the shoulder; it swings down when you dash
  const hammer = [{ ch: '|', x: 0, y: 0, s: 0.72, r: 0, color: '#b98a5a' }, { ch: '#', x: 0, y: 0, s: 0.72, r: 0 }, { ch: '#', x: 0, y: 0, s: 0.72, r: 0 }];
  const HAMMER = { k: 150, c: 10, gain: 0.02, side: 1.6, up: 1.4, down: 0.8 };
  function banhammer(put, t, b) {
    const g = lag(b, 'hammer', HAMMER), s = b.side, m = b.m, to = b.dash ? 78 : -38;   // degrees from upright, toward the front
    m.at = m.at == null ? to : m.at + (to - m.at) * (1 - Math.exp(-(b.dash ? 34 : 9) * b.dt));
    const deg = m.at + Math.sin(t * 2) * 2 - g.y * 7, a = deg * Math.PI / 180, dx = Math.sin(a) * s, dy = -Math.cos(a) * FLAT;
    const hx = -s * 2.6 + g.x * 0.3, hy = -3.2;                // the hand
    const [stick, h1, h2] = hammer;
    stick.x = hx + dx * 3.2; stick.y = hy + dy * 3.2; stick.r = deg * s;
    const cx = hx + dx * 7.4, cy = hy + dy * 7.4;              // the head, across the stick
    h1.x = cx - dy / FLAT * 1.7; h1.y = cy + dx * 1.7 * FLAT; h2.x = cx + dy / FLAT * 1.7; h2.y = cy - dx * 1.7 * FLAT;
    h1.r = h2.r = deg * s;
    for (const q of hammer) put(q);
  }

  // ---------- the golden wings (gold on every level) ----------
  // Two fans of curved feathers that breathe a little and have a glint run through them. No physics (the
  // user found it awful): they keep their shape. They grow out of the @'s back, so they
  // are drawn behind it. Moving leaves a trail of stars.
  const GOLDS = ['#b9811f', '#dca02a', '#ffcc33', '#ffe07a', '#fff6cf'];   // (few colors: each letter is painted once per color)
  const FEATHERS = [   // r: how far along the arm it grows, a: its angle at rest (degrees above the horizon), s: its size, c: its gold
    { r: 3.4, a: 59, s: 0.8, c: 2 }, { r: 3, a: 43, s: 0.8, c: 1 }, { r: 2.4, a: 26, s: 0.72, c: 2 }, { r: 1.8, a: 7, s: 0.6, c: 1 }, { r: 1.2, a: -13, s: 0.46, c: 0 },
    { r: 1.4, a: 63, s: 0.46, c: 3 }, { r: 1.8, a: 35, s: 0.42, c: 3 },   // the short ones over the long
  ];
  const ARM = 53;   // the arm's angle (degrees above the horizon)
  const plume = { ch: ')', x: 0, y: 0, s: 1, r: 0, color: GOLD };
  const star = { ch: '*', x: 0, y: 0, s: 0.5, color: GOLD, free: true };
  const STAR_LIFE = 0.45, STAR_EVERY = 8, STARS = 16;   // seconds; world units between two; the most there are at once
  function wings(put, t, b) {
    const A = G.CFG.ASPECT;
    stars(put, b);
    const shine = (t * 0.42) % 1 * 3.4;   // a glint runs out along the wing, then a rest
    for (let side = -1; side <= 1; side += 2) {
      const arm = (ARM + Math.sin(t * 1.9 - 1) * 3) * Math.PI / 180, ux = Math.cos(arm), uy = -Math.sin(arm);
      for (let i = 0; i < FEATHERS.length; i++) {
        const F = FEATHERS[i], along = i < 5 ? (4 - i) / 4 : (7 - i) / 4;
        const a = (F.a + Math.sin(t * 1.9 - along * 1.1) * 4) * Math.PI / 180, dx = Math.cos(a), dy = -Math.sin(a);
        const reach = F.s * 4.6;        // from where it grows to its middle
        plume.ch = side > 0 ? ')' : '(';
        plume.x = side * (0.4 + ux * F.r + dx * reach); plume.y = -2.7 + (uy * F.r + dy * reach) / A;
        plume.s = F.s; plume.r = -side * (a * 180 / Math.PI + 90);
        const lit = Math.abs(shine - along - (side > 0 ? 0 : 0.12));
        plume.color = GOLDS[lit < 0.13 ? 4 : lit < 0.26 ? Math.min(4, F.c + 1) : F.c];
        plume.fade = i < 5;   // the long ones turn into your color toward the tip (the secondary, the primary once the dash is used)
        put(plume);
      }
    }
  }
  // the trail: a star every few units of the way you went. Each stays where it was left and burns
  // out; standing still there are none
  function stars(put, b) {
    const m = b.m, list = m.stars || (m.stars = []);
    if (b.jump) list.length = 0;
    for (const q of list) { q.t += b.dt; q.x -= b.mx; q.y -= b.my; }
    while (list.length && list[0].t >= STAR_LIFE) list.shift();
    const way = Math.hypot(b.mx, b.my);
    m.way = (m.way || 0) + way;
    while (m.way >= STAR_EVERY && way > 0) {   // (evenly along the way, however long a frame takes)
      m.way -= STAR_EVERY; m.n = (m.n || 0) + 1;
      const back = 5 + m.way, up = [-3.6, -6, -1.8, -4.8][m.n % 4];   // (behind you, not on you)
      list.push({ x: -b.mx / way * back, y: up - b.my / way * back, t: 0 });
      if (list.length > STARS) list.shift();
    }
    for (const q of list) {
      const u = q.t / STAR_LIFE;
      star.ch = u < 0.45 ? '*' : u < 0.75 ? '+' : '.';
      star.x = q.x; star.y = q.y; star.s = 0.55 - u * 0.25; star.color = GOLDS[u < 0.3 ? 4 : u < 0.6 ? 3 : 2];
      put(star);
    }
  }

  return [
    // ---------- on your @ ----------
    { id: 'none', slot: 'look', name: 'Nothing', desc: 'Just your @.', unlock: null, parts: [] },
    { id: 'ears', slot: 'look', name: 'Ears', desc: 'Two little cat ears.', unlock: 'explorer',   // (V upside down: points up)
      parts: [{ ch: 'V', x: -2.3, y: -7.3, s: 0.5, k: -0.25, r: 180 }, { ch: 'V', x: 2.3, y: -7.3, s: 0.5, k: 0.25, r: 180 }] },
    { id: 'crown', slot: 'look', name: 'Crown', desc: 'For a true champion.', unlock: 'gauntlet',
      parts: [{ ch: 'v', x: -2.4, y: -8.8, s: 0.6 }, { ch: 'v', x: 0, y: -8.8, s: 0.6 }, { ch: 'v', x: 2.4, y: -8.8, s: 0.6 },
        { ch: '-', x: -1.4, y: -7.1, s: 0.8 }, { ch: '-', x: 1.4, y: -7.1, s: 0.8 }] },   // (the band)
    { id: 'sprout', slot: 'look', name: 'Sprout', desc: 'Something is growing on you.', unlock: null, price: 1,
      parts: [{ ch: '|', x: 0, y: -7.7, s: 0.42, color: '#5fb85a' }, { ch: 'v', x: 0, y: -9.4, s: 0.62, color: '#8fe06a' }] },
    { id: 'antenna', slot: 'look', name: 'Antenna', desc: 'Now receiving: nothing.', unlock: null, price: 1, mirror: true,
      parts: [{ ch: '|', x: 0, y: -7.9, s: 0.55, k: -0.3 }, { ch: 'o', x: -2.1, y: -10.1, s: 0.5, color: WHITE }] },
    { id: 'party', slot: 'look', name: 'Party Hat', desc: 'Every run is a celebration.', unlock: null, price: 1,
      parts: [{ ch: '/', x: -1.6, y: -8, s: 0.6 }, { ch: '\\', x: 1.6, y: -8, s: 0.6 },
        { ch: 'o', x: 0, y: -10.5, s: 0.45, color: WHITE }] },
    { id: 'horns', slot: 'look', name: 'Horns', desc: 'Only slightly up to no good.', unlock: null, price: 2,
      parts: [{ ch: '(', x: -3, y: -7.9, s: 0.55, k: 0.12 }, { ch: ')', x: 3, y: -7.9, s: 0.55, k: -0.12 }] },
    { id: 'bunny', slot: 'look', name: 'Bunny', desc: 'Long ears for high jumps.', unlock: null, price: 2,
      parts: [{ ch: '(', x: -2.6, y: -8.7, s: 0.72, k: -0.18 }, { ch: ')', x: -0.5, y: -8.7, s: 0.72, k: -0.18 },
        { ch: '(', x: 0.5, y: -8.7, s: 0.72, k: 0.18 }, { ch: ')', x: 2.6, y: -8.7, s: 0.72, k: 0.18 }] },
    { id: 'tophat', slot: 'look', name: 'Top Hat', desc: 'Very distinguished.', unlock: null, price: 3, top: 4,
      parts: [{ ch: '[', x: -1.1, y: -9, s: 0.68 }, { ch: ']', x: 1.1, y: -9, s: 0.68 },
        { ch: '-', x: 0, y: -7.7, s: 0.8, color: WHITE },          // the band
        { ch: '_', x: 0, y: -10.4, s: 1.15 }] },                  // the brim (_ sits low: its middle goes high)
    { id: 'propeller', slot: 'look', name: 'Propeller', desc: 'Does not help you fly. Sorry.', unlock: null, price: 4,
      top: 3, draw: propeller },
    { id: 'halo', slot: 'look', name: 'Halo', desc: 'For leaving no collectible behind.', unlock: 'starall',
      top: 4, draw: halo },
    { id: 'sleepy', slot: 'look', name: 'Sleepy', desc: 'Five more minutes...', unlock: 'afk',
      top: 5, draw: snooze },
    { id: 'laurel', slot: 'look', name: 'Laurel Wreath', desc: 'Rest on it. You earned it.', unlock: 'flawless',
      parts: [
        // two branches around the top of the head, open in the middle, their leaves pointing along them
        { ch: 'v', x: -3.7, y: -5.7, s: 0.45, r: -15 }, { ch: 'v', x: 3.7, y: -5.7, s: 0.45, r: 15 },
        { ch: 'v', x: -3.5, y: -7, s: 0.45, r: 10 }, { ch: 'v', x: 3.5, y: -7, s: 0.45, r: -10 },
        { ch: 'v', x: -2.6, y: -8.2, s: 0.45, r: 40 }, { ch: 'v', x: 2.6, y: -8.2, s: 0.45, r: -40 }] },
    { id: 'buddy', slot: 'look', name: 'Buddy', desc: 'A very small friend on your shoulder.', unlock: 'together',
      top: 1, draw: shoulder },
    { id: 'flower', slot: 'look', name: 'Flower', desc: 'Freshly picked.', unlock: null, price: 1, mirror: true,
      parts: [{ ch: '*', x: -2.6, y: -6.9, s: 0.75, color: '#ff9ec4' }, { ch: '.', x: -2.6, y: -8, s: 0.55, color: GOLD }] },
    { id: 'wizard', slot: 'look', name: 'Wizard Hat', desc: 'You shall pass. Probably.', unlock: null, price: 2, mirror: true,
      parts: [{ ch: '/', x: -1.5, y: -9, s: 0.7 }, { ch: '\\', x: 1.3, y: -9, s: 0.7 },
        { ch: '~', x: -2, y: -7.1, s: 0.7 }, { ch: '~', x: 2, y: -7.1, s: 0.7 },   // the brim
        { ch: '*', x: -0.1, y: -8.3, s: 0.4, color: GOLD }] },
    { id: 'phones', slot: 'look', name: 'Headphones', desc: 'The music is all in your head.', unlock: null, price: 2,
      parts: [{ ch: '(', x: 0.5, y: -6.6, s: 0.95, r: 90 }, { ch: '[', x: -3.9, y: -3.6, s: 0.55 }, { ch: ']', x: 3.9, y: -3.6, s: 0.55 }] },
    { id: 'medal', slot: 'look', name: 'Medal', desc: 'Ten times gold.', unlock: 'gold10',
      parts: [{ ch: '\\', x: -1.8, y: -1.9, s: 0.5 }, { ch: '/', x: 1.8, y: -1.9, s: 0.5 }, { ch: 'O', x: 0, y: -0.5, s: 0.55, color: '#ffcc33' }] },   // (around the neck)
    { id: 'flag', slot: 'look', name: 'Summit Flag', desc: 'You were here. Very high up.', unlock: 'climb300',
      top: 5, draw: flag },
    { id: 'santa', slot: 'look', name: 'Santa Hat', desc: 'It was snowing when you came by.', unlock: 'winter', mirror: true,
      parts: [{ ch: '/', x: -1.4, y: -8.6, s: 0.62, color: '#e8505c' }, { ch: '\\', x: 1.4, y: -8.6, s: 0.62, color: '#e8505c' },
        { ch: '-', x: -1.8, y: -7, s: 0.8, color: WHITE }, { ch: '-', x: 1.8, y: -7, s: 0.8, color: WHITE },
        { ch: 'o', x: -1.1, y: -10.6, s: 0.45, color: WHITE }] },
    { id: 'pumpkin', slot: 'look', name: 'Pumpkin', desc: 'Grown on the title screen.', unlock: 'halloween', top: 4,
      parts: [{ ch: '(', x: -2.5, y: -8.5, s: 0.55, color: '#ff9a3d' }, { ch: ')', x: 2.5, y: -8.5, s: 0.55, color: '#ff9a3d' },
        { ch: '(', x: -0.9, y: -8.5, s: 0.55, color: '#ffb868' }, { ch: ')', x: 0.9, y: -8.5, s: 0.55, color: '#ffb868' }, { ch: ',', x: 0.2, y: -11.7, s: 0.5, color: '#6fc05a' }] },
    { id: 'cake', slot: 'look', name: 'Birthday Cake', desc: 'Textscape is one year older.', unlock: 'birthday', top: 5, draw: cake },
    { id: 'shades', slot: 'look', name: 'Shades', desc: 'Too cool for spikes.', unlock: null, price: 2,
      parts: [{ ch: 'D', x: -1.8, y: -4.3, s: 0.55, r: 90 }, { ch: 'D', x: 1.8, y: -4.3, s: 0.55, r: 90 },
        { ch: '-', x: 0, y: -4.9, s: 0.5 }, { ch: '-', x: -3.6, y: -4.9, s: 0.4 }, { ch: '-', x: 3.6, y: -4.9, s: 0.4 }] },
    { id: 'scarf', slot: 'look', name: 'Scarf', desc: 'Always a little wind, just for you.', unlock: null, price: 3,
      top: 0, draw: scarf },
    { id: 'mustache', slot: 'look', name: 'Mustache', desc: 'Grown overnight.', unlock: null, price: 1,
      parts: [{ ch: '(', x: -2.3, y: -2.2, s: 0.4, r: 80 }, { ch: '(', x: 2.3, y: -2.2, s: 0.4, r: 100 }] },
    { id: 'moon', slot: 'look', name: 'Moon', desc: 'You went so high that it followed you.', unlock: 'climb150', top: 0, draw: moon },
    { id: 'goldwings', slot: 'look', name: 'Golden Wings', desc: 'Twenty golds, hammered into feathers.', unlock: 'goldall', top: 1, behind: true, draw: wings },
    { id: 'fireflies', slot: 'look', name: 'Fireflies', desc: 'The good kind of bugs.', unlock: 'bugs15', was: 'bossback', top: 3, behind: true, draw: fireflies },
    { id: 'cape', slot: 'look', name: 'Static Cape', desc: 'Cut from the static. Tickles a bit.', unlock: 'signalclean', was: 'bossnull', top: 0, behind: true, draw: cape },
    { id: 'hotfix', slot: 'look', name: 'Hotfix', desc: 'Good enough for now.', unlock: null, price: 3, mirror: true,
      // a plaster, stuck on at an angle
      parts: [[-1.5, '#e3a578'], [1.5, '#e3a578'], [0, '#fff0de']].flatMap(([d, color]) => ['=', '-'].map(ch => ({ ch, x: 1.4 + d * 0.86, y: -6 - d * 0.5 * FLAT, s: 0.56, r: -30, color }))) },
    { id: 'magnifier', slot: 'look', name: 'Magnifier', desc: 'Found it. Filed it. Next.', unlock: null, grant: 'tester', top: 0, draw: magnifier },
    { id: 'banhammer', slot: 'look', name: 'Ban Hammer', desc: 'Handle with care. Or do not.', unlock: null, grant: 'admin', top: 6, draw: banhammer },

    // ---------- death effects ----------
    { id: 'classic', slot: 'death', name: 'Classic', desc: 'A burst of @s.', unlock: null,
      burst(fx, x, y, col) {
        const n = 14;
        for (let i = 0; i < n; i++) {
          const a = (i / n) * Math.PI * 2;
          fx.add({ x, y, vx: Math.cos(a) * 140, vy: Math.sin(a) * 140, drag: 3.5, life: 0.55, chars: ['@', 'O', 'o', '*', '+', '.'], color: col.look });
        }
        for (let i = 0; i < 8; i++) {
          const a = Math.random() * Math.PI * 2, s = 30 + Math.random() * 50;
          fx.add({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, drag: 2, life: 0.5 + Math.random() * 0.3, chars: ['x', '+', '.'], color: '#ffffff' });
        }
      } },
    { id: 'shatter', slot: 'death', name: 'Shatter', desc: 'Your @ breaks into tumbling shards.', unlock: 'graduate',
      burst(fx, x, y, col) {
        const spin = ['/', '-', '\\', '|'];
        for (let i = 0; i < 12; i++) {
          const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.6, s = 70 + Math.random() * 90;   // mostly up
          const r = i % 4, chars = [];
          for (let j = 0; j < 8; j++) chars.push(spin[(r + j * (i % 2 ? 1 : 3)) % 4]);       // half turn each way
          fx.add({ x: x + (Math.random() - 0.5) * 6, y: y + (Math.random() - 0.5) * 6, vx: Math.cos(a) * s, vy: Math.sin(a) * s,
            g: 420, drag: 0.8, life: 0.75 + Math.random() * 0.35, chars, color: i % 2 ? col.primary : col.secondary });
        }
        for (let i = 0; i < 6; i++) {
          const a = Math.random() * Math.PI * 2, s = 40 + Math.random() * 40;
          fx.add({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, drag: 3, life: 0.35 + Math.random() * 0.2, ch: '.', color: '#ffffff' });
        }
      } },
    { id: 'pop', slot: 'death', name: 'Pop', desc: 'One clean ring. Pop.', unlock: null, price: 1,
      burst(fx, x, y, col) {
        ring(fx, x, y, 20, 200, { drag: 7, life: 0.5, chars: ['O', 'O', 'o', 'o', '.'], color: col.look });   // stops 27 units out
        ring(fx, x, y, 8, 80, { drag: 7, life: 0.3, chars: ['o', '.'], color: WHITE }, 0.5);
      } },
    { id: 'scatter', slot: 'death', name: 'Scatter', desc: 'You were made of letters all along.', unlock: null, price: 1,
      burst(fx, x, y, col) {
        const word = 'textscape';
        for (let i = 0; i < word.length; i++) {   // an arch, far enough apart to read for a moment
          const d = i - (word.length - 1) / 2;
          fx.add({ x: x + d * 2, y, vx: d * 46, vy: -150 + Math.abs(d) * 11, g: 420, drag: 1.5, life: 0.8, ch: word[i], color: col.look });
        }
        for (let i = 0; i < 10; i++) {
          fx.add(mini(0.7, { x, y, vx: rnd(-110, 110), vy: rnd(-90, 40), g: 420, drag: 1.5, life: rnd(0.4, 0.65),
            ch: pick('abcdefghijklmnopqrstuwyz'), color: i % 2 ? col.primary : col.secondary }));
        }
      } },
    { id: 'confetti', slot: 'death', name: 'Confetti', desc: 'Congratulations! You died.', unlock: null, price: 1,
      burst(fx, x, y) {
        const flips = [['-', '/', '|', '\\', '-', '/'], ['|', '\\', '-', '/', '|', '\\'], ['=', '-', '"', '-', '=', '-']];
        const colors = ['#ff6b9d', '#ffd84d', '#63d3c8', '#7dff8a', '#b18cff', WHITE];
        for (let i = 0; i < 32; i++) {   // thrown up, then fluttering down (drag keeps the fall slow)
          fx.add({ x, y, vx: rnd(-140, 140), vy: rnd(-240, -60), g: 300, drag: 3.5, life: rnd(0.75, 1),
            chars: flips[i % 3], color: colors[i % colors.length] });
        }
      } },
    { id: 'static', slot: 'death', name: 'Static', desc: 'Signal lost.', unlock: null, price: 2,
      burst(fx, x, y, col) {
        const cyan = '#4ff0ff', pink = '#ff4fd8';
        fx.add({ x: x - 1, y, vx: -90, drag: 9, life: 0.45, chars: ['@', '@', '#', '=', '-'], color: pink });   // colors split
        fx.add({ x: x + 1, y, vx: 90, drag: 9, life: 0.45, chars: ['@', '@', '#', '=', '-'], color: cyan });
        for (let row = 0; row < 5; row++) {      // torn lines, every other one the other way
          const way = row % 2 ? 1 : -1, v = rnd(110, 230);
          for (let i = 0; i < 4; i++) {
            fx.add(mini(0.75, { x: x + (i - 1.5) * 4, y: y + (row - 2) * 4, vx: way * v, drag: 9, life: rnd(0.35, 0.55),
              chars: ['=', '=', '-', '-', '.'], color: [col.look, cyan, WHITE, pink][(row + i) % 4] }));
          }
        }
        for (let i = 0; i < 10; i++) {           // noise
          fx.add(mini(0.6, after({ x: x + rnd(-22, 22), y: y + rnd(-12, 12), color: WHITE }, rnd(0, 0.25), 0.2,
            [pick(':;01'), pick(':.')])));
        }
      } },
    { id: 'fountain', slot: 'death', name: 'Fountain', desc: 'Up you go, one last time.', unlock: null, price: 2,
      burst(fx, x, y, col) {
        for (let i = 0; i < 34; i++) {   // rises 15 to 50 units in a narrow spray, then rains back
          fx.add({ x: x + rnd(-2, 2), y, vx: rnd(-34, 34), vy: -rnd(125, 235), g: 520, drag: 0.3, life: rnd(0.6, 0.9),
            chars: ['O', 'o', 'o', "'", '.', '.'], color: [col.look, col.primary, col.secondary, WHITE][i % 4] });
        }
      } },
    { id: 'implode', slot: 'death', name: 'Implode', desc: 'In, then very much out.', unlock: null, price: 3,
      burst(fx, x, y, col) {
        // drag below 0 speeds a particle up: a slow start, then a rush. In 0.3 s it covers 0.8 v
        for (let i = 0; i < 22; i++) {
          const a = (i / 22) * TAU, r = i % 2 ? 36 : 29, dx = Math.cos(a) * r, dy = Math.sin(a) * r * FLAT;
          fx.add({ x: x + dx, y: y + dy, vx: -dx / 0.8, vy: -dy / 0.8, drag: -6, life: 0.3, fade: false,
            chars: ['.', ':', 'o', 'o'], color: i % 2 ? col.secondary : col.look });
        }
        // ...and the shockwave, once they have arrived
        ring(fx, x, y, 16, 12, after({ drag: -5, color: WHITE, fade: false }, 0.3, 0.27, ['O', 'o', '.']));
      } },
    { id: 'fireworks', slot: 'death', name: 'Fireworks', desc: 'Go out with a bang.', unlock: null, price: 3,
      burst(fx, x, y, col) {
        for (let i = 0; i < 3; i++) {   // the rocket
          fx.add({ x, y: y + i * 2, vy: -180 + i * 40, life: 0.2, ch: i ? '.' : '|', color: WHITE });
        }
        const shells = [[-19, -22, 0.14, col.primary], [20, -30, 0.22, '#ff6b9d'], [0, -40, 0.3, col.secondary]];
        for (const [dx, dy, wait, color] of shells) {
          ring(fx, x + dx, y + dy, 12, 125, after({ drag: 5, g: 50, color }, wait, 0.4, ['*', '+', '.', '.']), wait * 4);
        }
      } },
    { id: 'ghost', slot: 'death', name: 'Ghost', desc: 'A thousand deaths leave a mark.', unlock: 'deaths1000',
      burst(fx, x, y, col) {
        const pale = G.mixColor(col.look, WHITE, 0.65);
        // one shape: the same speed and drag keep its pieces together while it rises
        const rise = (o) => fx.add(Object.assign({ vx: 9, vy: -62, drag: 1.5, life: 1.1 }, o));
        rise({ x, y, ch: '@', color: pale });
        rise({ x, y: y - 7, ch: '-', color: GOLD });
        rise({ x: x - 1, y: y + 6, ch: '~', color: pale });
        rise(mini(0.7, { x: x - 2.5, y: y + 9, ch: '~', color: pale }));
        rise(mini(0.7, { x: x - 4.5, y: y + 12, ch: '.', color: pale }));
        ring(fx, x, y, 10, 90, { drag: 6, life: 0.4, chars: [':', '.'], color: col.look });
      } },
    { id: 'starfall', slot: 'death', name: 'Starfall', desc: 'The sky pays its respects.', unlock: 'star20',
      burst(fx, x, y) {
        const vx = 75, vy = 160;
        for (let i = 0; i < 9; i++) {
          const wait = i * 0.035, show = 0.21, way = wait + show;   // it lands as its time ends
          const tx = x + ((i * 4) % 9 - 4) * 7 + rnd(-2, 2), ty = y + rnd(-3, 9);
          const sx = tx - vx * way, sy = ty - vy * way, color = i % 3 ? '#f2f6ff' : '#8fd8ff';
          const fall = (ox, oy, ch) => fx.add(after({ x: sx + ox, y: sy + oy, vx, vy, color, fade: false }, wait, show, Array(7).fill(ch)));
          fall(0, 0, '*'); fall(-2.6, -5.5, '\\'); fall(-5.2, -11, '.');
          fx.add(after({ x: tx, y: ty, color }, way, 0.2, ['+', '+', '.', '.']));
        }
      } },
    { id: 'phoenix', slot: 'death', name: 'Phoenix', desc: 'Ash now. Back in a moment.', unlock: 'onelife',
      burst(fx, x, y, col) {
        const hot = ['#ff5a2a', '#ff8a3d', '#ffc14d'];
        for (let i = 0; i < 12; i++) {   // you fall apart
          fx.add({ x: x + rnd(-4, 4), y: y + rnd(-4, 4), vx: rnd(-45, 45), vy: rnd(-40, 0), g: 320, life: rnd(0.4, 0.65),
            chars: ['@', 'o', ':', '.'], color: i % 3 ? col.look : '#9a918a' });
        }
        for (let i = 0; i < 22; i++) {   // the embers rise (g below 0)
          fx.add(after({ x: x + rnd(-13, 13), y: y + rnd(0, 7), vx: rnd(-12, 12), vy: -rnd(5, 30), g: -150, color: hot[i % 3] },
            rnd(0.04, 0.3), 0.4, ['*', '+', "'", '.']));
        }
        // and something with wings shows above them
        const bird = (ox, glyphs) => fx.add(after({ x: x + ox, y: y - 17, vy: -30, color: GOLD, fade: false }, 0.33, 0.33, glyphs));
        bird(0, ['@', '@', '@']); bird(-7, ['\\', '-', '\\']); bird(7, ['/', '-', '/']);
      } },
    { id: 'backspace', slot: 'death', name: 'Backspace', desc: 'Deleted, one letter at a time.', unlock: null, price: 1,
      burst(fx, x, y, col) {
        const word = 'oh no', slot = 0.05, slots = 17;
        for (let i = 0; i <= word.length; i++) {   // the letters go from the right, the cursor ahead of them
          const letter = [], cursor = [];
          for (let j = 0; j < slots; j++) {
            const left = G.clamp(word.length - Math.floor((j - 6) / 2), 0, word.length);
            letter.push(i < left && i < word.length ? word[i] : ' ');
            cursor.push(i === left ? '_' : ' ');
          }
          const at = { x: x + (i - word.length / 2) * 7.5, y, life: slot * slots, fade: false };
          if (i < word.length) fx.add(Object.assign({ ch: letter[0], chars: letter, color: col.look }, at));
          fx.add(Object.assign({ ch: cursor[0], chars: cursor, color: WHITE }, at));
        }
      } },
    { id: 'twin', slot: 'death', name: 'Reflection', desc: 'You and your mirror self part ways.', unlock: 'mirror10',
      burst(fx, x, y, col) {
        for (let way = -1; way <= 1; way += 2) {   // two of you, each leaving a fading row of itself
          const color = way < 0 ? col.primary : col.secondary;
          for (let i = 0; i < 6; i++) {
            fx.add({ x: x + way * 2, y, vx: way * (150 - i * 20), vy: 0, drag: 4, life: 0.75 - i * 0.07, chars: i ? ['o', ':', '.'] : ['@', '@', '@', 'o', '.'], color });
          }
        }
        for (let j = -2; j <= 2; j++) fx.add({ x, y: y + j * 7, vy: j * 14, drag: 2, life: 0.5, chars: ['|', '|', ':', '.'], color: WHITE });   // the glass
      } },
    { id: 'countdown', slot: 'death', name: 'Midnight', desc: '3, 2, 1... and again.', unlock: 'newyear',
      burst(fx, x, y, col) {
        ['3', '2', '1'].forEach((ch, i) => fx.add(after({ x, y: y - 2, color: i % 2 ? WHITE : GOLD, fade: false }, i * 0.11, 0.11, [ch])));
        const colors = [GOLD, col.primary, col.secondary, '#ff8fc7'];
        for (let k = 0; k < 2; k++) {
          ring(fx, x, y - 2, k ? 10 : 16, k ? 80 : 160, after({ drag: 5, g: 60, color: colors[k * 2 + 1] }, 0.33, 0.5, ['*', '+', "'", '.']), k / 2);
        }
        for (let i = 0; i < 8; i++) {
          fx.add(after({ x: x + rnd(-26, 26), y: y + rnd(-22, 10), color: pick(colors) }, rnd(0.4, 0.6), 0.3, ['.', '+', '.']));
        }
      } },

    { id: 'tombstone', slot: 'death', name: 'Tombstone', desc: 'Here lies an @. Again.', unlock: null, price: 2,
      burst(fx, x, y, col) {
        const grey = '#aab3c5', rows = [' .-. ', '/   \\', '|RIP|', '|   |'];
        rows.forEach((row, j) => {   // it rises out of the ground, then stands there
          for (let i = 0; i < 5; i++) {
            if (row[i] === ' ') continue;
            const up = 22, drag = 9;   // (it slows down to a stop after up units)
            fx.add({ x: x + (i - 2) * 6, y: y - 21 + j * 8 + up, vy: -up * drag, drag, life: 1.05, ch: row[i], color: 'RIP'.includes(row[i]) ? col.look : grey });
          }
        });
        for (let i = 0; i < 12; i++) {   // the dirt
          fx.add({ x: x + rnd(-15, 15), y: y + 6, vx: rnd(-50, 50), vy: -rnd(40, 110), g: 420, drag: 1, life: rnd(0.35, 0.6),
            ch: pick([',', '.', "'"]), color: i % 2 ? '#a08a6a' : '#7d6a50' });
        }
      } },
    { id: 'abducted', slot: 'death', name: 'Abducted', desc: 'They only wanted the @.', unlock: null, price: 3,
      burst(fx, x, y, col) {
        const top = y - 34, ship = (ox, oy, ch, color, k) => {   // it hovers, then is gone sideways (drag below 0: a slow start)
          fx.add(mini(k || 1, { x: x + ox, y: top + oy, life: 0.6, fade: false, ch, color }));
          fx.add(mini(k || 1, after({ x: x + ox, y: top + oy, color }, 0.6, 0.02, [ch])));
          fx.add(mini(k || 1, after({ x: x + ox - 45 * 0.62, y: top + oy + 12 * 0.62, vx: 45, vy: -12, color, fade: false }, 0.62, 0.35, [ch, ch, ch, '.'])));
        };
        [[-13, '<'], [-7, '='], [0, '='], [7, '='], [13, '>']].forEach(([ox, ch]) => ship(ox, 0, ch, '#b9c4da'));
        ship(0, -5, 'n', '#8fe8ff', 0.9);
        for (let j = 1; j <= 4; j++) {   // the beam, wider at the bottom
          for (let k = -1; k <= 1; k += 2) fx.add({ x: x + k * (3 + j * 1.8), y: top + j * 8, life: 0.55, fade: false, chars: j % 2 ? [':', '.', ':', '.', ':'] : ['.', ':', '.', ':', '.'], ch: ':', color: '#9dff9a' });
        }
        for (let i = 0; i < 3; i++) fx.add(mini(1 - i * 0.2, { x, y: y + i * 6, vy: -62, life: 0.5 + i * 0.03, fade: false, chars: i ? ['.', ':', '.'] : ['@', '@', '@', 'o'], ch: '@', color: i ? WHITE : col.look }));
      } },
    { id: 'meltdown', slot: 'death', name: 'Meltdown', desc: 'That one was a bit much.', unlock: 'dailyhard',
      burst(fx, x, y, col) {
        fx.add({ x, y, vy: 9, life: 0.5, ch: '@', chars: ['@', '@', 'a', 'o', '_'], color: col.look, fade: false });
        for (let i = 0; i < 9; i++) {   // drips, each with a thinning tail above it
          const dx = (i - 4) * 2.6 + rnd(-0.6, 0.6), g = rnd(45, 150), wait = rnd(0, 0.2), c = i % 3 ? col.look : col.secondary;
          for (let j = 0; j < 3; j++) {
            fx.add(mini(1 - j * 0.2, after({ x: x + dx, y: y + 2 - j * 3, vy: 6 - j * 2, g: g * (1 - j * 0.18), color: c }, wait, 0.8, j ? ['|', ':', '.'] : ['o', 'o', 'o', '.'])));
          }
        }
        for (let i = 0; i < 6; i++) fx.add(mini(0.8, after({ x: x + (i - 2.5) * 5, y: y + 5, vx: (i - 2.5) * 5, color: col.primary }, 0.45, 0.5, ['_', '_', '.'])));   // the puddle
      } },
    { id: 'reboot', slot: 'death', name: 'Full Reboot', desc: 'Every room went into this one.', unlock: 'patchall',
      // Blocks from the rooms fly out, hang there, and all snap back to where you were.
      burst(fx, x, y, col) {
        const C = G.CFG.COLORS, HANG = 0.306, BACK = 0.204, STOP = 18, RUSH = 14;   // (seconds; a bit over 18 and 30 steps)
        const blocks = [['#', C.wall], ['%', C.crumble], ['&', C.switchA], ['=', C.mover], ['O', C.portals[0]], ['8', C.switchB], ['I', C.cursor],
          ['#', C.wall], ['~', C.wind], ['O', C.portals[1]], ['%', C.crumble], ['=', C.mover], ['&', C.switchA], ['I', C.cursor]];
        // how far a speed of 1 gets in its steps, so that they stop exactly there
        const reach = (drag, time) => { let v = 1, far = 0; for (let n = Math.floor(time / G.CFG.DT); n > 0; n--) { v *= Math.exp(-drag * G.CFG.DT); far += v * G.CFG.DT; } return far; };
        // (drag below 0 speeds a particle up: it hardly moves while it waits, then rushes in)
        const out = reach(STOP, HANG), back = reach(-RUSH, HANG + BACK);
        blocks.forEach(([ch, color], i) => {
          const a = ((i + 0.5) / blocks.length) * TAU, r = i % 2 ? 40 : 27, dx = Math.cos(a) * r, dy = Math.sin(a) * r * FLAT;
          fx.add({ x, y, vx: dx / out, vy: dy / out, drag: STOP, life: HANG, fade: false, ch, color });
          fx.add(after({ x: x + dx, y: y + dy, vx: -dx / back, vy: -dy / back, drag: -RUSH, fade: false, color }, HANG, BACK, [ch, ch, ch, ch]));
        });
        fx.add(after({ x, y, color: col.look, fade: false, sx: 1.3, sy: 1.3 }, HANG + BACK, 0.2, ['@', '@', '@', '.']));
        ring(fx, x, y, 10, 60, after({ drag: 2, color: col.look }, HANG + BACK, 0.25, ['=', '-', '.']), 0.5);
      } },
    { id: 'balloons', slot: 'death', name: 'Balloons', desc: 'The party goes on without you.', unlock: 'games10',
      burst(fx, x, y, col) {
        const colors = ['#ff7fb5', '#ffd84d', col.look, '#c39bff', '#8fe388'];
        for (let i = 0; i < 5; i++) {   // each with its string under it; some burst early
          const way = i - 2, o = { vx: way * 34 + rnd(-6, 6), vy: -rnd(26, 40) - (2 - Math.abs(way)) * 14, g: -50, drag: 1.6, life: 0.95 - Math.abs(way) * 0.08, fade: false };
          const at = { x: x + way * 2.5, y: y - 2 };
          fx.add(Object.assign({ chars: ['o', 'O', 'O', 'O', 'O', 'O', 'O', 'O', 'O', '*', '.'], color: colors[i], sx: 1.25, sy: 1.25 }, o, at));
          for (let j = 0; j < 2; j++) fx.add(mini(0.6, Object.assign({ chars: j ? ['(', ')', '(', ')', '.'] : [')', '(', ')', '(', '.'], color: '#aab3c5' }, o, { x: at.x, y: at.y + 6.4 + j * 4.2 })));
        }
        ring(fx, x, y, 8, 70, { drag: 5, life: 0.35, chars: ['+', '.'], color: WHITE });
      } },
    { id: 'kill9', slot: 'death', name: 'Kill Dash 9', desc: 'No goodbyes, no cleanup.', unlock: null, grant: 'admin',
      burst(fx, x, y, col) {
        const word = 'kill -9', slot = 0.03, slots = 13;   // typed fast; all of it goes at once, with Enter
        for (let i = 0; i < word.length; i++) {
          const chars = [];
          for (let j = 0; j < slots; j++) chars.push(j < i ? ' ' : word[i]);
          if (word[i] !== ' ') fx.add({ x: x + (i - 3) * 7, y: y - 2, ch: chars[0], chars, life: slot * slots, color: i > 4 ? '#ff9f43' : WHITE, fade: false });
        }
        for (let i = 0; i < 12; i++) {                   // everything it was made of leaves at once
          const a = (i / 12) * TAU;
          fx.add(after({ x, y, vx: Math.cos(a) * 95, vy: Math.sin(a) * 95 * FLAT, drag: 2.2, color: i % 3 ? col.look : '#ff9f43' }, 0.36, 0.42, i % 3 ? ['@', '@', '0', '.'] : ['9', '9', '9', '.']));
        }
      } },

    // ---------- dash trails ----------
    // (echo has no function: the engine's own fading copies of your @ are what you get without one)
    { id: 'echo', slot: 'trail', name: 'Echo', desc: 'Fading copies of your @.', unlock: null },
    { id: 'sparks', slot: 'trail', name: 'Sparks', desc: 'Friction does that.', unlock: null, price: 1,
      trail(fx, p) {
        const [dx, dy] = heading(p.dx, p.dy);
        for (let i = 0; i < 3; i++) {
          fx.add({ x: p.x - dx * 4, y: p.y - dy * 4, vx: -dx * rnd(10, 60) + rnd(-45, 45), vy: -dy * rnd(10, 60) + rnd(-60, 20),
            g: 320, drag: 2, life: rnd(0.22, 0.4), chars: ["'", "'", '.'], color: pick([WHITE, '#ffd27a', '#ff9f43']) });
        }
      },
      burst(fx, x, y, dx, dy) {
        const back = Math.atan2(-(dy || 0), -(dx || 0));
        for (let i = 0; i < 9; i++) {
          const a = back + rnd(-1.1, 1.1), s = rnd(60, 140);
          fx.add({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, g: 320, drag: 4, life: rnd(0.25, 0.4),
            chars: ['*', "'", '.'], color: i % 2 ? WHITE : '#ffd27a' });
        }
      } },
    { id: 'dots', slot: 'trail', name: 'Dots', desc: 'Follow the dotted line.', unlock: null, price: 1,
      trail(fx, p, col) {
        fx.add({ x: p.x, y: p.y - 0.5, life: 0.55, chars: ['o', 'o', 'o', 'o', '.'], color: col.look });
      } },
    { id: 'dashes', slot: 'trail', name: 'Speedlines', desc: 'You are going very fast. Look.', unlock: null, price: 1,
      trail(fx, p, col, i) {
        const [dx, dy] = heading(p.dx, p.dy), ch = stroke(dx, dy);
        const flat = !dx && !dy;   // unknown: lines above and below
        const nx = flat ? 0 : -dy, ny = (flat ? 1 : dx) * FLAT;   // across the dash
        for (let k = -1; k <= 1; k += 2) {
          const off = k * (i % 2 ? 7 : 10), back = i % 2 ? 2 : 6;
          fx.add({ x: p.x + nx * off - dx * back, y: p.y + ny * off - dy * back, life: 0.26, ch, color: i % 2 ? col.look : WHITE });
        }
      } },
    { id: 'binary', slot: 'trail', name: 'Binary', desc: 'Leaves a trail of pure data.', unlock: null, price: 2,
      trail(fx, p, col) {
        for (let k = -1; k <= 1; k += 2) {
          fx.add(mini(0.8, { x: p.x + rnd(-2, 2), y: p.y + k * 3.5 + rnd(-1.5, 1.5), vy: 14, life: rnd(0.4, 0.55),
            ch: Math.random() < 0.5 ? '0' : '1', color: k < 0 ? col.look : '#6dff9a' }));
        }
      } },
    { id: 'bubbles', slot: 'trail', name: 'Bubbles', desc: 'You were not even underwater.', unlock: null, price: 2,
      trail(fx, p) {
        for (let i = 0; i < 2; i++) {
          fx.add(mini(i ? 0.65 : 0.95, { x: p.x + rnd(-4, 4), y: p.y + rnd(-3, 3), vx: rnd(-12, 12), vy: -rnd(8, 28), g: -30, drag: 1,
            life: rnd(0.4, 0.6), chars: ['o', 'o', 'O', 'O', "'"], color: pick(['#9fe3ff', '#d6f4ff', '#6cc8f0']) }));
        }
      } },
    { id: 'comet', slot: 'trail', name: 'Comet', desc: 'A bright tail, thick to thin.', unlock: null, price: 3,
      trail(fx, p, col) {
        const [dx, dy] = heading(p.dx, p.dy);
        // older particles are further back and have shrunk: the tail tapers by itself
        fx.add({ x: p.x - dx * 3, y: p.y - dy * 3, life: 0.36, chars: ['@', 'O', 'o', ':', '.'], color: col.look });
        for (let k = -1; k <= 1; k += 2) {
          fx.add(mini(0.8, { x: p.x - dx * 5 - dy * k * 5, y: p.y - dy * 5 + dx * k * 5 * FLAT, vx: -dx * 30, vy: -dy * 30, drag: 4,
            life: 0.28, chars: ['o', ':', '.'], color: WHITE }));
        }
      } },
    { id: 'notes', slot: 'trail', name: 'Notes', desc: 'Dash to your own tune.', unlock: null, price: 3,
      trail(fx, p, col, i) {
        const color = ['#ff8fc7', '#8fd8ff', '#ffe27a', '#9dffa0'][i % 4];
        const o = { vx: i % 2 ? 9 : -9, vy: -24, drag: 1.5, life: 0.55, color };
        const x = p.x, y = p.y + (i % 2 ? -3 : 3);
        fx.add(mini(0.75, Object.assign({ x, y, ch: 'o' }, o)));                         // the head, the stem
        fx.add(mini(0.75, Object.assign({ x: x + 1.7, y: y - 3.2, ch: '|' }, o)));
        if (i % 2) fx.add(mini(0.6, Object.assign({ x: x + 3.4, y: y - 4.6, ch: '\\' }, o)));   // every other one has a flag
      } },
    { id: 'rainbow', slot: 'trail', name: 'Rainbow', desc: 'All of the colors. All of them.', unlock: null, price: 4,
      trail(fx, p, col, i) {
        const [dx, dy] = heading(p.dx, p.dy);
        fx.add({ x: p.x, y: p.y, ch: '@', color: RAINBOW[i % 6], life: 0.5, sx: p.sx || 1, sy: p.sy || 1 });
        fx.add({ x: p.x - dx * 4.2, y: p.y - dy * 4.2, ch: '@', color: G.mixColor(RAINBOW[i % 6], RAINBOW[(i + 5) % 6], 0.5),
          life: 0.45, sx: p.sx || 1, sy: p.sy || 1 });   // half way between the last one and this one
      },
      burst(fx, x, y, dx, dy) {
        const back = Math.atan2(-(dy || 0), -(dx || 0));
        for (let i = 0; i < 6; i++) {
          const a = back + (i - 2.5) * 0.36;   // a fan, in order
          fx.add({ x, y, vx: Math.cos(a) * 110, vy: Math.sin(a) * 110, drag: 5, life: 0.4, chars: ['o', 'o', '.'], color: RAINBOW[i] });
        }
      } },
    { id: 'lightning', slot: 'trail', name: 'Lightning', desc: 'Faster than the thunder.', unlock: 'marathon',
      trail(fx, p, col, i) {
        const [dx, dy] = heading(p.dx, p.dy);
        const diag = dx && dy, up = i % 2 ? -1 : 1;
        // a jagged line along the dash (never /\/\/\ side by side: that looks like spikes)
        const a = diag || !dy ? '-' : up > 0 ? '/' : '\\', b = diag ? '|' : up > 0 ? '/' : '\\';
        fx.add({ x: p.x - dx * 4.2, y: p.y - dy * 4.2 + (dy ? 0 : up * 3), life: 0.3, ch: a, color: '#fff27a' });
        fx.add({ x: p.x, y: p.y, life: 0.3, ch: b, color: '#fff27a' });
        fx.add(mini(0.6, { x: p.x + rnd(-7, 7), y: p.y + rnd(-6, 6), life: 0.18, ch: "'", color: i % 2 ? WHITE : col.secondary }));
      },
      burst(fx, x, y, dx, dy) {
        const back = Math.atan2(-(dy || 0), -(dx || 0));
        for (let i = 0; i < 4; i++) {   // four forks
          const a = back + (i - 1.5) * 0.7, cx = Math.cos(a), cy = Math.sin(a);
          for (let j = 1; j <= 2; j++) {
            const side = j === 1 ? 2 : -2;
            fx.add(mini(0.8, { x: x + cx * j * 6 - cy * side, y: y + (cy * j * 6 + cx * side) * FLAT, vx: cx * 40, vy: cy * 40 * FLAT, drag: 5,
              life: 0.22 + j * 0.04, ch: stroke(j === 1 ? cx : -cx, cy || 1), color: j === 1 ? WHITE : '#fff27a' }));
          }
        }
      } },
    { id: 'afterburn', slot: 'trail', name: 'Afterburn', desc: 'Engines on. Stand clear.', unlock: 'dash1000',
      trail(fx, p) {
        let [dx, dy] = heading(p.dx, p.dy);
        if (!dx && !dy) dy = -1;   // unknown: the flame points down
        const x = p.x - dx * 6, y = p.y - dy * 6;
        fx.add({ x, y, vx: -dx * 30 + rnd(-10, 10), vy: -dy * 30 + rnd(-10, 10), drag: 4, life: 0.18, chars: ['@', 'O', 'o'], color: '#fff3b0' });
        fx.add({ x: x - dx * 3, y: y - dy * 3, vx: -dx * 80 + rnd(-25, 25), vy: -dy * 80 + rnd(-25, 25), drag: 5, life: 0.3,
          chars: ['O', '*', '+', '.'], color: pick(['#ff9a3d', '#ff5a2a']) });
        fx.add({ x: x - dx * 5, y: y - dy * 5, vx: rnd(-8, 8), vy: -rnd(5, 18), life: 0.55, chars: [' ', 'o', 'o', '.', '.'], color: '#7b7f8a' });
      },
      burst(fx, x, y, dx, dy) {
        const back = Math.atan2(-(dy || 0), -(dx || 0));
        for (let i = 0; i < 10; i++) {   // a backfire
          const a = back + rnd(-0.55, 0.55), s = rnd(70, 180);
          fx.add({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, drag: 7, life: rnd(0.22, 0.35),
            chars: ['@', '*', '+', '.'], color: ['#fff3b0', '#ff9a3d', '#ff5a2a'][i % 3] });
        }
      } },
    { id: 'leaves', slot: 'trail', name: 'Leaves', desc: 'No dash needed to earn these.', unlock: 'nodash',
      trail(fx, p, col, i) {
        const [dx, dy] = heading(p.dx, p.dy);
        for (let k = 0; k < 2; k++) {   // tumbling
          fx.add(mini(0.85, { x: p.x + rnd(-4, 4), y: p.y + rnd(-5, 5), vx: -dx * rnd(0, 40) + rnd(-25, 25), vy: -dy * 25 - rnd(5, 35),
            g: 130, drag: 2.5, life: rnd(0.45, 0.6), chars: k ? ['~', "'", '-', ',', '~'] : [',', '~', "'", '-', '~'],
            color: ['#8fd16a', '#c9d35a', '#e0a040', '#5fae5a'][(i + k * 2) % 4] }));
        }
      } },
    { id: 'ribbon', slot: 'trail', name: 'Ribbon', desc: 'Tied to nothing in particular.', unlock: null, price: 2,
      trail(fx, p, col, i) {
        const [dx, dy] = heading(p.dx, p.dy), flat = !dx && !dy;
        const a = i * 1.3;   // a wave along the dash, in two strands
        for (let k = -1; k <= 1; k += 2) {
          const off = Math.sin(a) * 5 * k;
          fx.add(mini(0.9, { x: p.x - dx * 3 - dy * off, y: p.y - dy * 3 + (flat ? 1 : dx) * off * FLAT, life: 0.5, ch: '~',
            color: k > 0 ? col.primary : col.secondary }));
        }
      } },
    { id: 'checkered', slot: 'trail', name: 'Checkered', desc: 'First over the line.', unlock: 'racewin',
      trail(fx, p, col, i) {
        const [dx, dy] = heading(p.dx, p.dy), flat = !dx && !dy;
        for (let k = -1; k <= 1; k++) {   // a flag, three squares high
          const nx = flat ? 0 : -dy, ny = (flat ? 1 : dx) * FLAT;
          fx.add(mini(0.85, { x: p.x + nx * k * 5 - dx * 3, y: p.y + ny * k * 5 - dy * 3, life: 0.45, ch: '#', color: (i + k) % 2 ? WHITE : '#59606e' }));
        }
      } },

    { id: 'glitch', slot: 'trail', name: 'Glitch', desc: 'Your outline is out of sync.', unlock: null, price: 2,
      trail(fx, p, col, i) {
        const [dx, dy] = heading(p.dx, p.dy), flat = !dx && !dy, off = i % 2 ? 3.2 : 5;
        const nx = flat ? 1 : -dy, ny = (flat ? 0 : dx) * FLAT;   // across the dash: one color to each side
        const o = { ch: '@', life: 0.36, sx: p.sx || 1, sy: p.sy || 1 };
        fx.add(Object.assign({ x: p.x + nx * off, y: p.y + ny * off, color: '#ff4fd8' }, o));
        fx.add(Object.assign({ x: p.x - nx * off, y: p.y - ny * off, color: '#4ff0ff' }, o));
        fx.add(mini(0.8, { x: p.x + rnd(-9, 9), y: p.y + rnd(-7, 7), life: 0.16, ch: pick('=-#%'), color: WHITE }));
      } },
    { id: 'aurora', slot: 'trail', name: 'Aurora', desc: 'Northern lights at any time of day.', unlock: 'daily15',
      trail(fx, p, col, i) {
        const sway = Math.sin(i * 0.9) * 2.5, hues = ['#6dffb0', '#58e0d8', '#a98bff'];
        for (let k = 0; k < 3; k++) {   // a curtain: green at the bottom, violet and thin at the top
          fx.add({ x: p.x + sway * (k + 1) * 0.5, y: p.y + 3 - k * 6.5 + sway, vx: (i % 2 ? 5 : -5) * k, vy: -5 - k * 3, life: 0.6 - k * 0.06,
            chars: [['|', '|', '|', ':'], ['|', '|', ':', '.'], [':', ':', "'", '.']][k], color: hues[k] });
        }
      } },
    { id: 'soundfx', slot: 'trail', name: 'Sound Effect', desc: 'Every dash writes its own sound.', unlock: 'blocks',
      trail(fx, p, col) {
        const s = said(col), back = p.dx < 0 || (!p.dx && p.dy < 0);   // (it can be read whichever way you dash)
        const n = s.n++, ch = s.word[back ? 3 - n : n];
        if (ch) fx.add({ x: p.x - (p.dx || 0) * 3, y: p.y - (p.dy || 0) * 3, vy: -5, life: 0.6, chars: [ch, ch, ch, ch, ch, '.'], color: n % 2 ? WHITE : col.look, sx: 1.15, sy: 1.15 });
      },
      burst(fx, x, y, dx, dy, col) {
        const s = said(col);
        s.n = 0; s.word = SOUNDS[s.turn++ % SOUNDS.length];
        const [ux, uy] = heading(dx, dy);
        for (let k = -1; k <= 1; k++) fx.add(mini(0.7, { x: x - ux * 4, y: y - uy * 4, vx: -ux * 60 - uy * k * 45, vy: -uy * 60 + ux * k * 45 * FLAT, drag: 5, life: 0.3, chars: [stroke(dx, dy), '.'], color: col.look }));
      } },
    { id: 'eureka', slot: 'trail', name: 'Found One', desc: 'What is that? Oh. A bug!', unlock: null, grant: 'tester',
      trail(fx, p, col, i) {                             // question marks that find their answer
        fx.add(mini(1.1, { x: p.x, y: p.y + (i % 2 ? 3 : -3), vy: -6, life: 0.6, chars: ['?', '?', '?', '!', '!'], color: i % 2 ? col.look : '#ffd84d' }));
      } },

    // ---------- respawn effects ----------
    // (plain has no function: you just appear)
    { id: 'plain', slot: 'spawn', name: 'Plain', desc: 'You simply appear.', unlock: null },
    { id: 'gather', slot: 'spawn', name: 'Gather', desc: 'Pull yourself together.', unlock: null, price: 1,
      spawn(fx, x, y, col) {
        for (let i = 0; i < 16; i++) {   // no drag: start + speed x life ends on you
          const a = (i / 16) * TAU, r = i % 2 ? 50 : 38, dx = Math.cos(a) * r, dy = Math.sin(a) * r * FLAT;
          const life = i % 2 ? 0.46 : 0.38;
          fx.add({ x: x + dx, y: y + dy, vx: -dx / life, vy: -dy / life, life, fade: false, ch: pick('abcdefgikmnoprsuwyz'),
            color: i % 4 ? col.look : WHITE });
        }
        ring(fx, x, y, 8, 25, after({ color: WHITE }, 0.44, 0.14, ['+', '.']));
      } },
    { id: 'ring', slot: 'spawn', name: 'Ring', desc: 'Makes a ripple.', unlock: null, price: 1,
      spawn(fx, x, y, col) {
        ring(fx, x, y, 18, 170, { drag: 6, life: 0.45, chars: ['o', 'o', 'o', '.'], color: col.look });   // to 27 units
        ring(fx, x, y, 18, 120, after({ drag: 6, color: WHITE }, 0.2, 0.32, ['o', '.', '.']), 0.5);
      } },
    { id: 'blink', slot: 'spawn', name: 'Blink', desc: 'A glint, and there you are.', unlock: null, price: 1,
      spawn(fx, x, y, col) {
        const arms = [[1, 0, '-'], [-1, 0, '-'], [0, 1, '|'], [0, -1, '|']];
        for (const [dx, dy, ch] of arms) {
          for (let j = 1; j <= 3; j++) {   // three speeds make each arm of the cross grow
            fx.add(after({ x: x + dx * 5, y: y + dy * 5, vx: dx * j * 34, vy: dy * j * 34 * FLAT, drag: 4, color: j === 3 ? col.look : WHITE },
              0.18, 0.36, [ch, ch, '.']));
          }
        }
      } },
    { id: 'drop', slot: 'spawn', name: 'Drop', desc: 'Delivered from above.', unlock: null, price: 2,
      spawn(fx, x, y, col) {
        // falls 44 units in 0.3 s: g = 2 x 44 / 0.3^2
        const fall = (oy, ch, color) => fx.add({ x, y: y - 44 + oy, g: 960, life: 0.3, fade: false, ch, color });
        fall(0, '@', col.look); fall(-9, '|', WHITE); fall(-16, ':', WHITE);
        for (let i = 0; i < 8; i++) {      // the landing
          const way = i % 2 ? 1 : -1;
          fx.add(after({ x: x + way * 3, y: y + 2, vx: way * (14 + i * 5), vy: -i * 1.5, drag: 1, color: G.CFG.COLORS.dust },
            0.3, 0.27, ['o', '.', '.']));
        }
      } },
    { id: 'typed', slot: 'spawn', name: 'Typed', desc: 'Ready when you are.', unlock: null, price: 2,
      spawn(fx, x, y, col) {
        const word = 'ready', slot = 0.06, slots = 10;
        for (let i = 0; i <= word.length; i++) {   // one letter after another, the cursor ahead of them
          const letter = [], cursor = [];
          for (let j = 0; j < slots; j++) {
            letter.push(j > i && i < word.length ? word[i] : ' ');
            cursor.push(j === i || (i === word.length && j > i) ? '_' : ' ');
          }
          const at = { x: x + (i - word.length / 2) * 7.5, y: y - 12, life: slot * slots, fade: false };
          if (i < word.length) fx.add(Object.assign({ ch: ' ', chars: letter, color: col.look }, at));
          fx.add(Object.assign({ ch: ' ', chars: cursor, color: WHITE }, at));
        }
      } },
    { id: 'beam', slot: 'spawn', name: 'Beam', desc: 'Beamed back in.', unlock: null, price: 2,
      spawn(fx, x, y) {
        for (let j = 0; j < 6; j++) {   // two walls of light, built from the top down
          for (let k = -1; k <= 1; k += 2) {   // 0.04 s a step, all gone together at 0.48 s
            fx.add(after({ x: x + k * 7.5, y: y - (5 - j) * 8, color: '#9ff6ff', fade: false }, j * 0.04, (12 - j) * 0.04,
              Array(11 - j).fill('|').concat(':')));
          }
        }
        for (let i = 0; i < 4; i++) {   // rings running up inside
          const wait = 0.1 + i * 0.08;   // (it moves while it waits: start that much lower)
          fx.add(after({ x, y: y + 4 + 75 * wait, vy: -75, color: WHITE }, wait, 0.2, ['=', '=', '-', '-']));
        }
      } },
    { id: 'spiral', slot: 'spawn', name: 'Spiral', desc: 'Wound back into place.', unlock: null, price: 3,
      spawn(fx, x, y, col) {
        // drawn from the outside in, just under two turns, a point every 7 units along the way
        for (let a = 0, r = 36, i = 0; r > 6; a += 7 / r, r = 36 - a * 2.6, i++) {
          fx.add(after({ x: x + Math.cos(a) * r, y: y + Math.sin(a) * r * FLAT, color: i % 3 ? col.look : WHITE, fade: false },
            ((36 - r) / 30) * 0.36, 0.2, ['O', 'o', '.', '.']));
        }
      } },
    { id: 'elevator', slot: 'spawn', name: 'Elevator', desc: 'Ding. Your floor.', unlock: null, price: 1,
      spawn(fx, x, y, col) {
        for (let way = -1; way <= 1; way += 2) {   // two doors, closed for a moment, then open
          for (let j = -1; j <= 1; j++) {
            fx.add({ x: x + way * 3, y: y + j * 8 - 2, vx: 0, life: 0.2, fade: false, ch: '|', color: col.look });
            fx.add(after({ x: x + way * (3 - 40 * 0.2), y: y + j * 8 - 2, vx: way * 40, color: col.look, fade: false }, 0.2, 0.32, ['|', '|', ':', '.']));
          }
        }
        fx.add(after({ x, y: y - 20, color: GOLD }, 0.12, 0.36, ['*', 'o', '.']));   // the bell
      } },

    { id: 'portal', slot: 'spawn', name: 'Portal', desc: 'You took the short way.', unlock: null, price: 2,
      spawn(fx, x, y, col) {
        const n = 18;   // a thin line opens into an oval, lets you out and closes again
        for (let i = 0; i < n; i++) {
          const a = (i / n) * TAU, w = Math.cos(a) * 15, h = Math.sin(a) * 23 * FLAT, color = i % 2 ? col.secondary : col.primary;
          const ch = Math.abs(Math.cos(a)) < 0.35 ? '-' : (Math.cos(a) > 0) ? ')' : '(';
          fx.add({ x, y: y - 1 + h, vx: w / 0.2, life: 0.2, fade: false, ch, color });
          fx.add(after({ x: x + w * 2.1, y: y - 1 + h, vx: -w / 0.2 , color, fade: false }, 0.22, 0.2, [ch]));
        }
        for (let i = 0; i < 6; i++) fx.add(after({ x: x + rnd(-8, 8), y: y + rnd(-12, 10), vy: -20, color: WHITE }, rnd(0.1, 0.3), 0.22, ['+', '.', '.']));
      } },
    { id: 'sunrise', slot: 'spawn', name: 'Sunrise', desc: 'Thirty mornings, and here is another.', unlock: 'daily30',
      spawn(fx, x, y) {
        fx.add({ x, y: y + 6, vy: -70, drag: 5, life: 0.55, ch: 'O', sx: 2.6, sy: 2.6, color: '#ffb54d' });   // the sun comes up behind you
        for (let i = 0; i < 9; i++) {   // rays, one after another from the middle out
          const a = -Math.PI / 2 + (i - 4) * 0.36, cx = Math.cos(a), cy = Math.sin(a), wait = 0.08 + Math.abs(i - 4) * 0.035;
          for (let j = 0; j < 2; j++) {
            const r = 21 + j * 8, v = 28;
            fx.add(after({ x: x + cx * (r - v * wait), y: y - 6 + cy * (r - v * wait) * FLAT * 1.4, vx: cx * v, vy: cy * v * FLAT * 1.4, color: j ? '#ff8f5a' : '#ffd36b' }, wait, 0.3,
              [Math.abs(cx) < 0.3 ? '|' : Math.abs(cx) > 0.8 ? '-' : cx > 0 ? '/' : '\\', '.', '.']));
          }
        }
        for (let i = -3; i <= 3; i++) fx.add({ x: x + i * 8, y: y + 7, life: 0.5, ch: '_', color: i % 2 ? '#ff8f5a' : '#ff6b7d' });   // the horizon
      } },
    { id: 'decrypt', slot: 'spawn', name: 'Decrypt', desc: 'Access granted.', unlock: 'codesall',
      spawn(fx, x, y, col) {
        const any = '#$%&+=?!0123456789abcdefxyz';
        for (let r = -1; r <= 1; r++) {   // a block of noise; the letters further out give up first
          for (let c = -3; c <= 3; c++) {
            const far = Math.abs(c) + Math.abs(r) * 1.5, chars = Array.from({ length: Math.max(2, Math.round(10 - far * 1.7)) }, () => pick(any));
            if (!far) continue;
            chars.push('.');
            fx.add({ x: x + c * 8, y: y + r * 8, life: chars.length * 0.048, ch: chars[0], chars, fade: false, color: r ? col.secondary : (c % 2 ? col.primary : WHITE) });
          }
        }
        fx.add(after({ x: x - 13, y, vx: 0, color: WHITE, fade: false }, 0.42, 0.14, ['[', '['])); fx.add(after({ x: x + 13, y, color: WHITE, fade: false }, 0.42, 0.14, [']', ']']));
      } },
    { id: 'corrected', slot: 'spawn', name: 'Corrected', desc: 'One mistake fewer.', unlock: 'blocksclean', was: 'bosspen',
      spawn(fx, x, y) {
        const all = 24, at = (o, wait) => {   // there from `wait` (0..1) on, then all go together
          const chars = Array.from({ length: all }, (_, i) => (i < wait * all ? ' ' : i < all - 2 ? o.ch : '.'));
          fx.add(Object.assign(o, { chars, ch: ' ', life: 0.6, fade: false, color: PEN }));
        };
        for (let i = 0; i < 13; i++) {   // a red pen draws a circle around you, not quite closed, as one does by hand
          const u = i / 12, a = -2 + u * TAU * 0.96, r = 16 + u * 1.5, dx = -Math.sin(a), dy = Math.cos(a);
          const ch = Math.abs(dy) > Math.abs(dx) * 2 ? '|' : Math.abs(dx) > Math.abs(dy) * 1.6 ? '-' : dx * dy < 0 ? '/' : '\\';
          at({ x: x + Math.cos(a) * r, y: y + Math.sin(a) * r * FLAT, ch }, u * 0.45);
        }
        at({ x: x + 20, y: y - 6, ch: '\\' }, 0.52); at({ x: x + 25, y: y - 8, ch: '/', sx: 1.1, sy: 1.1 }, 0.58); at({ x: x + 30, y: y - 15, ch: '/', sx: 1.1, sy: 1.1 }, 0.62);   // a tick
      } },

    // ---------- jump and landing dust ----------
    // (puff has no function: the engine's own dust is what you get without one)
    { id: 'puff', slot: 'dust', name: 'Puff', desc: 'A little dust.', unlock: null },
    { id: 'sparkle', slot: 'dust', name: 'Sparkle', desc: 'Squeaky clean jumps.', unlock: null, price: 1,
      puff(fx, x, y, n, dirX) {
        for (let i = 0; i < n; i++) {
          mote(fx, x, y, dirX, { g: -25, vy: -rnd(8, 35), chars: ['+', '*', '+', '.'], color: i % 2 ? WHITE : '#bfe6ff' });
        }
      } },
    { id: 'pebbles', slot: 'dust', name: 'Pebbles', desc: 'Watch where you kick those.', unlock: null, price: 1,
      puff(fx, x, y, n, dirX) {
        for (let i = 0; i < n; i++) {
          mote(fx, x, y, dirX, { vy: -rnd(45, 85), g: 420, drag: 1.5, life: rnd(0.3, 0.45),
            ch: i % 3 ? '.' : 'o', color: i % 2 ? '#c2b39a' : '#8c8070', fade: false });
        }
      } },
    { id: 'snow', slot: 'dust', name: 'Snow', desc: 'Fresh powder.', unlock: null, price: 1,
      puff(fx, x, y, n, dirX) {
        for (let i = 0; i < n; i++) {
          mote(fx, x, y, dirX, { vy: -rnd(20, 45), g: 70, drag: 3.5, life: rnd(0.45, 0.7),
            chars: i % 2 ? ['*', '*', '.'] : ['.'], color: i % 3 ? WHITE : '#cfe6ff' });
        }
      } },
    { id: 'digits', slot: 'dust', name: 'Digits', desc: 'Every step is counted.', unlock: null, price: 1,
      puff(fx, x, y, n, dirX, col) {
        for (let i = 0; i < n; i++) {
          mote(fx, x, y, dirX, { y: y - 3, vy: -rnd(25, 55), drag: 4, ch: String((Math.random() * 10) | 0),
            color: i % 2 ? col.look : '#8fd8ff', sx: 0.75, sy: 0.75 });
        }
      } },
    { id: 'soap', slot: 'dust', name: 'Soap', desc: 'Bubbles underfoot.', unlock: null, price: 2,
      puff(fx, x, y, n, dirX) {
        for (let i = 0; i < n; i++) {
          mote(fx, x, y, dirX, { vy: -rnd(10, 30), g: -35, life: rnd(0.45, 0.7), chars: ['o', 'o', 'O', 'O', "'"],
            color: ['#ffc4ec', '#bff3ff', '#d8ccff'][i % 3] });
        }
      } },
    { id: 'petals', slot: 'dust', name: 'Petals', desc: 'Spring is in your step.', unlock: null, price: 2,
      puff(fx, x, y, n, dirX) {
        const turns = [[',', '~', "'", '~'], ["'", '-', ',', '-']];
        for (let i = 0; i < n; i++) {
          mote(fx, x, y, dirX, { vy: -rnd(25, 55), g: 90, life: rnd(0.45, 0.7), chars: turns[i % 2],
            color: ['#ff9ec4', '#ffc7dd', '#ff77ac'][i % 3] });
        }
      } },
    { id: 'embers', slot: 'dust', name: 'Embers', desc: 'Hot on your heels.', unlock: null, price: 3,
      puff(fx, x, y, n, dirX) {
        for (let i = 0; i < n; i++) {
          mote(fx, x, y, dirX, { vy: -rnd(10, 30), g: -90, drag: 2.5, life: rnd(0.4, 0.7), chars: ['*', "'", "'", '.'],
            color: ['#ff5a2a', '#ff8a3d', '#ffc14d'][i % 3] });
        }
      } },
    { id: 'mist', slot: 'dust', name: 'Mist', desc: 'You were barely here.', unlock: null, price: 1,
      puff(fx, x, y, n, dirX) {
        for (let i = 0; i < n; i++) {
          mote(fx, x, y, dirX, { vx: rnd(-22, 22) + (dirX || 0) * 25, vy: -rnd(2, 12), g: -10, drag: 2, life: rnd(0.45, 0.7),
            chars: ['~', '~', '-', '.'], color: i % 2 ? '#c9d6ea' : '#93a3bd' });
        }
      } },

    { id: 'splash', slot: 'dust', name: 'Splash', desc: 'Straight through the puddle.', unlock: null, price: 1,
      puff(fx, x, y, n, dirX) {
        for (let i = 0; i < n; i++) {   // drops, up and out to both sides
          const way = i % 2 ? 1 : -1;
          mote(fx, x, y, dirX, { x: x + way * rnd(0, 3), vx: way * rnd(25, 65) + (dirX || 0) * 30, vy: -rnd(45, 95), g: 380, drag: 1, life: rnd(0.32, 0.5),
            chars: i % 3 ? ["'", ',', '.'] : ['o', 'o', '.'], color: ['#7fd0ff', '#c4ecff', '#4aa8f0'][i % 3] });
        }
      } },
    { id: 'ripples', slot: 'dust', name: 'Ripples', desc: 'The floor felt that.', unlock: null, price: 1,
      puff(fx, x, y, n, dirX, col) {
        for (let i = 0; i < n; i++) {   // rings along the floor, seen from the side: one behind the other
          const way = i % 2 ? 1 : -1, ring2 = i >> 1;
          fx.add(mini(0.9 - ring2 * 0.12, after({ x: x + way * 3, y: y - 2, vx: way * (95 - ring2 * 18) + (dirX || 0) * 15, drag: 4.5, color: ring2 % 2 ? WHITE : col.look },
            ring2 * 0.05, 0.4, [way > 0 ? ')' : '(', way > 0 ? ')' : '(', '-', '.'])));
        }
      } },
    { id: 'bugs', slot: 'dust', name: 'Bugs', desc: 'Known issues. They run when you land.', unlock: 'bugs5',
      puff(fx, x, y, n, dirX) {
        for (let i = 0; i < n; i++) {   // little ones that scurry off along the floor, legs going
          const way = i % 2 ? 1 : -1, fast = 28 + (i >> 1) * 17 + rnd(0, 12);   // (each pair at its own speed: they don't pile up)
          mote(fx, x, y, 0, { x: x + way * rnd(1, 4), y: y - 3.4, vx: way * fast + (dirX || 0) * 45, vy: 0, g: 0, drag: 0.6, life: rnd(0.45, 0.7),
            chars: i % 2 ? ['m', 'n', 'm', 'n', 'm', 'n', '.'] : ['n', 'm', 'n', 'm', 'n', 'm', '.'], color: ['#a5d65f', '#e0b050', '#7fbf6a'][i % 3], sx: 0.72, sy: 0.72 });
        }
      } },
  ];
})();
