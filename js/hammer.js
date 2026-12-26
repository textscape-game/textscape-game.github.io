'use strict';
// The admins' Ban Hammer, swung with a key (js/admin.js): a big one in front of whoever swings it.
//   { k: 'swing', d: 1 or -1 }   an event that only makes others see it, and only from a player with a
//                                signed admin pass (js/passes.js). What it does to whoever it hits is a
//                                move like any other, signed for them (G.Admin): a faked swing hits nobody.
G.Hammer = (function () {
  const CFG = G.CFG, K = CFG.COLORS, C = CFG.CELL;
  const N = () => G.Net;
  const LONG = 0.42;                      // seconds a swing is on the screen
  const DOWN = 0.13;                      // ...and when it hits
  const EVERY = 0.8;                      // seconds between two of mine
  const REACH = 5.5 * C, BEHIND = 0.8 * C, HIGH = 3.4 * C;   // from my middle to theirs
  const FLAT = 1 / CFG.ASPECT;            // a cell is taller than wide: keeps the swing round
  const now = () => performance.now() / 1000;
  const swings = new Map();               // player (0: me) -> { at, dir }
  let mine = null;                        // my swing that hasn't come down yet: { at, dir, hit }

  function onEvent(m, p) {
    const s = swings.get(p.id), t = now();
    if (s && t - s.at < EVERY * 0.6) return;
    swings.set(p.id, { at: t, dir: m.d === -1 ? -1 : 1 });
  }
  // hit: called with the players under it when it comes down. false: not again yet.
  function swing(S, hit) {
    const s = swings.get(0), t = now();
    if (s && t - s.at < EVERY) return false;
    const dir = S.player.facing < 0 ? -1 : 1;
    swings.set(0, mine = { at: t, dir, hit });
    N().event({ k: 'swing', d: dir });
    return true;
  }
  // everyone it reaches: in my room, in front of me
  function under(S, dir) {
    const p = S.player;
    return (N().othersIn(S.netKey, S.roomIndex) || []).filter((q) => {
      const dx = (q.rx + p.w / 2 - p.cx) * dir, dy = q.ry + p.h / 2 - p.cy;
      return !q.dead && dx > -BEHIND && dx < REACH && Math.abs(dy) < HIGH;
    });
  }
  // on every step of a level (js/admin.js)
  function update(S) {
    if (!mine || now() - mine.at < DOWN) return;
    const m = mine;
    mine = null;
    if (S.player.state === 'dead') return;
    S.world.shake(2.5, 0.18);
    m.hit(under(S, m.dir), m.dir);
  }

  // ---------- drawing ----------
  const parts = [];
  const look = { id: 'swing', parts };
  const put = (ch, x, y, s, r, color, a) => parts.push({ ch, x, y, s, r, color, a, free: true });
  // t: seconds into the swing. The angle goes from behind the shoulder over the head to the ground.
  function build(t, dir) {
    parts.length = 0;
    const k = Math.min(1, t / DOWN), deg = -70 + 158 * k * k + (t > DOWN ? 6 * Math.exp(-(t - DOWN) * 18) * Math.sin((t - DOWN) * 60) : 0);
    const fade = Math.min(1, (LONG - t) / 0.12);
    const at = (d, along, across) => {
      const a = d * Math.PI / 180, ux = Math.sin(a), uy = -Math.cos(a);
      return [dir * (ux * along - uy * across), -4 + (uy * along + ux * across) * FLAT];
    };
    if (t < DOWN + 0.08) {                // where it came from, a faint arc
      for (let i = 1; i <= 5; i++) { const [x, y] = at(deg - i * 13 * k, 34, 0); put('#', x, y, 1.1, dir * (deg - i * 13 * k), K.accent2, fade * (0.3 - i * 0.05)); }
    }
    for (let i = 0; i < 4; i++) { const [x, y] = at(deg, 5 + i * 6.2, 0); put('|', x, y, 1.15, dir * deg, '#b98a5a', fade); }
    for (const along of [28.5, 35.5]) for (const across of [-7.5, 0, 7.5]) {
      const [x, y] = at(deg, along, across);
      put('#', x, y, 1.35, dir * deg, along > 30 === across > 0 ? '#eef2fb' : '#b9c4d8', fade);
    }
    if (t > DOWN) {                       // it hits the ground: sparks along it
      const u = (t - DOWN) / (LONG - DOWN);
      for (let i = 0; i < 6; i++) put(i % 2 ? '*' : '.', dir * (32 + (i - 2.5) * (5 + 14 * u)), 3 - Math.sin(Math.min(1, u * 1.5) * Math.PI) * (4 + (i * 7) % 9), 0.8, 0, i % 2 ? K.gold : K.text, 1 - u);
    }
  }
  // x, y: the bottom middle of the player's @
  function draw(id, x, y, alpha) {
    const s = swings.get(id), t = s ? now() - s.at : LONG;
    if (t >= LONG || t < 0) return;
    build(t, s.dir);
    G.Render.drawLook(look, x, y, K.text, { alpha: alpha == null ? 1 : alpha, facing: 1, t });
  }
  G.Play.plugins.push({
    over(S, R, a) {
      const p = S.player;
      if (!swings.size || !p) return;
      if (p.state !== 'dead') draw(0, p.drawX(a) + p.w / 2, p.drawY(a) + p.h, 1);
      for (const q of N().othersIn(S.netKey, S.roomIndex) || []) {
        if (!q.dead && swings.has(q.id) && q.grants && q.grants.includes('admin')) draw(q.id, q.rx + p.w / 2, q.ry + p.h, 1);
      }
    },
    stop() { mine = null; },
  });
  // Another game, or new numbers in this one (js/net.js): a swing on its way down belongs to the old one.
  function left() { mine = null; swings.clear(); }
  return { onEvent, swing, update, under, left, EVERY, DOWN, get swings() { return swings; } };
})();
