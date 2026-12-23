'use strict';
// Cosmetics: every item, grouped by slot. This is the file to add one to; its achievement, if it
// needs a new one, goes in js/achievements.js, and js/cosmetics.js does the rest (the Cosmetics
// screen, the shop, saving, drawing, showing your choice to other players online).
// Ids are unique over all slots, at most 20 characters, and never change once released: saves and
// other players' games know cosmetics by their id. name: at most 13 letters; desc: at most 40.
//
// { id, slot, name, desc, unlock, price, ... }
//  - unlock: the id of the achievement that earns it; price: collectibles it costs in the shop.
//    Never both. Neither (unlock: null, no price): free.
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
//       color (optional): a fixed color instead.
//       Parts move with the @: they squash, stretch and lean with it. A character's own ink is not
//       in the middle of its cell: ' and ^ sit high, . , and _ low; allow for it in y.
//     mirror: true flips it to the side the @ faces (for one-sided things: x and k change sign).
//     draw(put, t) (optional, for anything fancier): called every frame; put(part) draws one part
//       as above; t: seconds, for animation. Keep it calm, and reuse the part objects. Give `top`
//       too (world units it reaches above the @'s cell), so other players' name tags make room.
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
// slot 'pet': a small creature that follows you (js/cosmetics.js moves it). About 0.7 of the @'s size.
//   parts, or draw(put, t), as for a look, drawn facing right around its own bottom middle (y up is
//   negative); it is turned by itself: x, k, r and brackets, < > and slashes swap sides. A part
//   without a color has your secondary color. up: how high it floats; bob, pace: how far and how
//   fast it bobs up and down.
// slot 'theme': colors: what G.useTheme (js/config.js) takes; null: the usual ones. Made with
//   palette() below. local-tests/t_cos2.js checks that text can be read and dangers stand out.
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

  // ---------- animated looks (their parts are made once and moved each frame) ----------
  const blade = [
    { ch: '(', x: 0.5, y: -7.4, s: 0.55, r: 90 }, { ch: '(', x: 0.6, y: -6.7, s: 0.75, r: 90 },   // the cap
    { ch: '|', x: 0, y: -8.5, s: 0.3 },                                                            // its pin
    { ch: '-', x: 0, y: -9.7, s: 0.85, color: '#ff8a5c' }, { ch: '-', x: 0, y: -9.7, s: 0.85, color: '#ffd84d' },
    { ch: 'o', x: 0, y: -9.7, s: 0.35, color: WHITE },
  ];
  function propeller(put, t) {
    const w = Math.cos(t * 6) * 2.3;   // the two blades swap sides: seen from the side, it turns
    blade[3].x = w; blade[4].x = -w;
    for (const q of blade) put(q);
  }
  const haloTop = { ch: '(', x: 0.6, y: 0, s: 0.65, r: 90 };      // two arcs make a flat ring
  const haloBottom = { ch: ')', x: 0.6, y: 0, s: 0.65, r: 90 };
  function halo(put, t) {
    const bob = Math.sin(t * 2) * 0.4;
    haloTop.y = -10.3 + bob; haloBottom.y = -9.1 + bob;
    put(haloTop); put(haloBottom);
  }
  const zs = [{ ch: 'z', x: 0, y: 0, s: 1 }, { ch: 'z', x: 0, y: 0, s: 1 }];
  function snooze(put, t) {
    for (let i = 0; i < 2; i++) {
      const q = zs[i], u = (t / 2.6 + i / 2) % 1;   // drifts up and away, growing
      q.x = 2.5 + u * 4; q.y = -7.8 - u * 4.5; q.s = 0.35 + u * 0.35;
      put(q);
    }
  }
  const friend = { ch: '@', x: -4.6, y: 0, s: 0.42 };   // on your left shoulder, whichever way you face
  function shoulder(put, t) {
    friend.y = -6.3 + Math.sin(t * 2) * 0.25;   // (its middle: its feet are at shoulder height)
    put(friend);
  }

  // ---------- animated hats of 1.11 ----------
  const flame = { ch: "'", x: 0, y: 0, s: 0.5, color: '#ffd84d' };
  const cakeParts = [{ ch: '=', x: -1.5, y: -7.9, s: 0.68, color: '#ff9ec4' }, { ch: '=', x: 1.5, y: -7.9, s: 0.68, color: '#ff9ec4' },
    { ch: '|', x: 0, y: -10, s: 0.36, color: WHITE }];
  function cake(put, t) {
    for (const q of cakeParts) put(q);
    flame.x = Math.sin(t * 3) * 0.15; flame.y = -11.2; put(flame);
  }
  const pole = { ch: '|', x: 0, y: -9.4, s: 0.7, color: '#c3ccda' }, cloth = { ch: '~', x: 1.9, y: -11, s: 0.75 }, cloth2 = { ch: '~', x: 1.9, y: -9.8, s: 0.75 };
  function flag(put, t) {
    cloth.k = cloth2.k = Math.sin(t * 2.5) * 0.25;
    put(pole); put(cloth); put(cloth2);
  }

  // ---------- pets (the parts that move) ----------
  const batBody = { ch: 'o', x: 0, y: -2.4, s: 0.5, color: '#a58be0' }, batEars = { ch: '"', x: 0, y: -4, s: 0.32, color: '#a58be0' };
  const wingL = { ch: '/', x: -2.4, y: -2.8, s: 0.5, color: '#8a72c4' }, wingR = { ch: '\\', x: 2.4, y: -2.8, s: 0.5, color: '#8a72c4' };
  function bat(put, t) {
    const w = Math.sin(t * 7);
    wingL.r = 25 + w * 28; wingR.r = -25 - w * 28;
    put(wingL); put(wingR); put(batBody); put(batEars);
  }
  const beeParts = [{ ch: '(', x: -1.9, y: -2, s: 0.45, color: '#ffd84d' }, { ch: '|', x: -0.7, y: -2, s: 0.4, color: '#a8842a' },
    { ch: '|', x: 0.4, y: -2, s: 0.4, color: '#ffd84d' }, { ch: ')', x: 1.6, y: -2, s: 0.45, color: '#ffd84d' }];
  const beeWing = { ch: 'v', x: 0, y: -4.4, s: 0.45, color: '#d6f0ff' };
  function bee(put, t) {
    for (const q of beeParts) put(q);
    beeWing.k = Math.sin(t * 16) * 0.3; put(beeWing);
  }
  const fishParts = [{ ch: '(', x: 0.2, y: -2.4, s: 0.62, color: '#6cc8f0' }, { ch: ')', x: 2, y: -2.4, s: 0.62, color: '#6cc8f0' },
    { ch: "'", x: 1.8, y: -2, s: 0.4, color: WHITE }], fin = { ch: '>', x: -2.3, y: -2.4, s: 0.5, color: '#ffb067' };
  function fish(put, t) {
    for (const q of fishParts) put(q);
    fin.k = Math.sin(t * 5) * 0.25; put(fin);
  }
  const wispCore = { ch: 'o', x: 0, y: -3, s: 0.5, color: '#d8f4ff' };
  const wispTail = [0, 1, 2].map(() => ({ ch: '.', x: 0, y: 0, s: 0.4, color: '#8fd8ff' }));
  function wisp(put, t) {
    put(wispCore);
    wispTail.forEach((q, i) => {   // sparks that sink away behind it
      const u = (t * 0.7 + i / 3) % 1;
      q.x = -u * 4 + Math.sin(t * 2 + i * 2) * 0.5; q.y = -3 + u * 3.4; q.s = 0.5 * (1 - u) + 0.08;
      put(q);
    });
  }

  // ---------- themes ----------
  // A theme's colors from its main ones: the quiet shades in between are mixed. (In more: any other name.)
  function palette(main, more) {
    const [bg, wall, text, textDim, accent, accent2, spike, platform, crumble, spring, collectible, exit, checkpoint, key, mover, switchA, switchB] = main.split(' ');
    const light = G.luminance(bg) > 0.3, dim = (c, k) => G.mixColor(bg, c, k);
    return Object.assign({
      bg, wall, text, textDim, accent, accent2, spike, platform, crumble, spring, collectible, exit, checkpoint, key, mover, switchA, switchB,
      bgDot: dim(wall, 0.4), wallInner: dim(wall, 0.38), box: dim(wall, 0.65), dust: dim(wall, 0.8),
      crumbleShake: G.mixColor(crumble, text, 0.45), crumbleGone: dim(crumble, 0.3), collectibleGhost: dim(collectible, 0.45),
      checkpointOff: dim(checkpoint, 0.45), door: collectible, moverTrack: dim(mover, 0.5), signText: G.mixColor(text, wall, 0.12),
      playerTired: spike, warn: collectible, error: spike, good: checkpoint, gold: spring,
      editorDot: dim(wall, 0.15), editorOutside: G.mixColor(bg, '#000000', light ? 0.12 : 0.4), editorEdge: dim(wall, 0.35),
      editorHover: light ? 'rgba(0,0,0,0.08)' : 'rgba(255,255,255,0.08)',
    }, more);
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
    { id: 'sleepy', slot: 'look', name: 'Sleepy', desc: 'Five more minutes...', unlock: 'afk', mirror: true,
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
    { id: 'flag', slot: 'look', name: 'Summit Flag', desc: 'You were here. Very high up.', unlock: 'climb300', mirror: true,
      top: 5, draw: flag },
    { id: 'santa', slot: 'look', name: 'Santa Hat', desc: 'It was snowing when you came by.', unlock: 'winter', mirror: true,
      parts: [{ ch: '/', x: -1.4, y: -8.6, s: 0.62, color: '#e8505c' }, { ch: '\\', x: 1.4, y: -8.6, s: 0.62, color: '#e8505c' },
        { ch: '-', x: -1.8, y: -7, s: 0.8, color: WHITE }, { ch: '-', x: 1.8, y: -7, s: 0.8, color: WHITE },
        { ch: 'o', x: -1.1, y: -10.6, s: 0.45, color: WHITE }] },
    { id: 'pumpkin', slot: 'look', name: 'Pumpkin', desc: 'Grown on the title screen.', unlock: 'halloween', top: 4,
      parts: [{ ch: '(', x: -2.5, y: -8.5, s: 0.55, color: '#ff9a3d' }, { ch: ')', x: 2.5, y: -8.5, s: 0.55, color: '#ff9a3d' },
        { ch: '(', x: -0.9, y: -8.5, s: 0.55, color: '#ffb868' }, { ch: ')', x: 0.9, y: -8.5, s: 0.55, color: '#ffb868' }, { ch: ',', x: 0.2, y: -11.7, s: 0.5, color: '#6fc05a' }] },
    { id: 'cake', slot: 'look', name: 'Birthday Cake', desc: 'Textscape is one year older.', unlock: 'birthday', top: 5, draw: cake },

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

    // ---------- pets ----------
    { id: 'nopet', slot: 'pet', name: 'None', desc: 'You travel alone.', unlock: null },
    { id: 'snail', slot: 'pet', name: 'Snail', desc: 'Keeps up somehow.', unlock: null, price: 2,
      parts: [{ ch: '_', x: -1.2, y: -2.9, s: 0.7, color: '#a9cf8a' }, { ch: '_', x: 1.4, y: -2.9, s: 0.7, color: '#a9cf8a' },
        { ch: '6', x: -1, y: -3.1, s: 0.62, color: '#d9a066' }, { ch: 'Y', x: 3.2, y: -2.6, s: 0.45, color: '#a9cf8a' }] },
    { id: 'duck', slot: 'pet', name: 'Duck', desc: 'Has opinions about water.', unlock: null, price: 2, up: 0.3, bob: 0.3, pace: 3,
      parts: [{ ch: 'D', x: -0.6, y: -1.7, s: 0.62, r: 90, color: '#ffe27a' }, { ch: 'o', x: 1.7, y: -4, s: 0.5, color: '#ffe27a' },
        { ch: '-', x: 3.6, y: -3.7, s: 0.35, color: '#ff9f43' }] },
    { id: 'bee', slot: 'pet', name: 'Bee', desc: 'Busy, but never too busy for you.', unlock: null, price: 2, up: 4, bob: 1.1, pace: 3.2, draw: bee },
    { id: 'cat', slot: 'pet', name: 'Cat', desc: 'Follows you. Would never admit it.', unlock: null, price: 3,
      parts: [{ ch: 'n', x: -0.6, y: -2.1, s: 0.62, color: '#e0b080' }, { ch: 'o', x: 2, y: -3.7, s: 0.5, color: '#e0b080' },
        { ch: '"', x: 2, y: -4.5, s: 0.42, color: '#e0b080' }, { ch: ')', x: -3, y: -3.4, s: 0.45, color: '#e0b080' }] },
    { id: 'fish', slot: 'pet', name: 'Air Fish', desc: 'Nobody told it about water.', unlock: 'daily15', up: 2.5, bob: 1, pace: 1.8, draw: fish },
    { id: 'bat', slot: 'pet', name: 'Bat', desc: 'Likes it high up.', unlock: 'climb150', up: 4.5, bob: 0.9, pace: 2.2, draw: bat },
    { id: 'robot', slot: 'pet', name: 'Robot', desc: 'Beep. It finds you impressive.', unlock: 'dailyhard', up: 0.8, bob: 0.4, pace: 1.6,
      parts: [{ ch: '[', x: -1.6, y: -2.9, s: 0.58, color: '#b9c4da' }, { ch: ']', x: 1.6, y: -2.9, s: 0.58, color: '#b9c4da' },
        { ch: ':', x: 0.4, y: -3, s: 0.5, r: 90, color: '#5ff1ff' }, { ch: "'", x: 0, y: -5.2, s: 0.45, color: '#ffcc33' }] },
    { id: 'wisp', slot: 'pet', name: 'Wisp', desc: 'It heard you typing.', unlock: 'codesall', up: 3, bob: 1.2, pace: 1.5, draw: wisp },

    // ---------- themes ----------
    { id: 'dark', slot: 'theme', name: 'Dark', desc: 'The usual colors.', unlock: null, colors: null },
    { id: 'terminal', slot: 'theme', name: 'Terminal', desc: 'Green on black, as it once was.', unlock: null, price: 2,
      colors: palette('#050f08 #3f9c58 #9dffb6 #4f9a66 #4dff88 #6fdcff #ff5a4f #a8925a #d9a24a #ffe94f #fff3a0 #d6ffe0 #7dff5a #ff9ad0 #2fc7a0 #4fa0ff #c0e84a') },
    { id: 'amber', slot: 'theme', name: 'Amber', desc: 'A warm old monitor.', unlock: null, price: 2,
      colors: palette('#140c04 #a87636 #ffd596 #a5783f #ffb52e #6fe0d6 #ff4a55 #8f7a5a #d8b48a #fff07a #ffe0a0 #f6e6c8 #8fe0a0 #ff9ac8 #5fb58a #6aa8ff #a8d84a') },
    { id: 'paper', slot: 'theme', name: 'Paper', desc: 'Ink on paper. Mind the red.', unlock: null, price: 3,
      colors: palette('#f4efe2 #6a6456 #2c2a26 #7c7564 #174f95 #7a35b0 #d0102c #8a6238 #9a5c10 #857000 #8a6208 #007a70 #1a7a38 #b83a86 #2f8a68 #2a62d0 #5c7a00',
        { playerTwoDash: '#b0207a', silver: '#6c7480', bronze: '#9c5a28', gold: '#8a6208' }) },
    { id: 'ice', slot: 'theme', name: 'Ice', desc: 'Cold, clear and quiet.', unlock: null, price: 2,
      colors: palette('#0a1724 #9cc4de #e4f4ff #6f93ae #86e4ff #cda6ff #ff4f62 #b59472 #e8a86a #ffe35a #fff0a8 #7ff0dc #8dffb0 #ff9ccc #3fbf9c #4f8cff #c4ea6a') },
    { id: 'forest', slot: 'theme', name: 'Forest', desc: 'Moss, bark and a bit of sky.', unlock: null, price: 2,
      colors: palette('#0c1712 #838c6a #e0eed4 #80916f #b0e870 #86d4ff #ff5058 #b08650 #eca858 #ffe04a #fff0a0 #a0f0d8 #6cf09a #ff9acc #3cb494 #5a98ff #d0e850') },
    { id: 'blueprint', slot: 'theme', name: 'Blueprint', desc: 'Every line where it should be.', unlock: 'silverall',
      colors: palette('#0c2857 #8fb2ea #ecf3ff #88a4d8 #ffffff #7df0e6 #ff7078 #b08a68 #f0b878 #ffe35a #fff2b0 #c8dcff #8affb0 #ffa8e4 #4cc8a4 #5c9cff #cdee6a') },
    { id: 'sunset', slot: 'theme', name: 'Sunset', desc: 'For thirty good days.', unlock: 'daily30',
      colors: palette('#22102c #a184b8 #ffe6d6 #a27f9c #ffa070 #79d8ff #ff3f55 #b87f56 #eab05c #ffe25a #fff0b0 #ffc4e4 #9cf0a0 #ff80d0 #45bfa0 #6a90ff #c8e860') },
  ];
})();
