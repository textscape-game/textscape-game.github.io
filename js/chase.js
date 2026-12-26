'use strict';
// The chase levels (js/levels/chase.js): a wall of static comes in from the left, and it never turns back.
// It touches you: you die, and the room (or your flag) starts again with the static further back.
// A plugin of G.Play (see js/game.js): it runs in every room that has `chase`, however you got there.
//   chase: { speed, delay, behind, maxBehind }    any of the numbers below, for that room only
G.Chase = (function () {
  const CFG = G.CFG, C = CFG.CELL;

  // ---------- the numbers to tune (cells, seconds) ----------
  const T = {
    speed: 6,          // cells a second (you run 11, a whole route is more like 7-9)
    delay: 0.5,        // it waits this long after you first move
    behind: 14,        // where it starts: this far to the left of you
    maxBehind: 40,     // never further behind you than this
    FORGIVE: 0.4,      // how deep you may be in it
    WARN: 45,          // its distance is shown when it's out of view but nearer than this
  };

  let m = null;        // { of: S.run, c: the room's numbers, x: its edge, px: a step ago, wait, x0, y0 }
  const mine = (S) => (m && m.of === S.run ? m : null);

  const plugin = {
    start() { m = null; },
    room(S) {
      const c = S.room.def.chase, p = S.player;
      m = null;
      if (!c) return;
      m = { of: S.run, c: Object.assign({}, T, c), x: 0, px: 0, wait: null, x0: p.x, y0: p.y };
      m.x = m.px = p.x - m.c.behind * C;
    },
    update(S, dt) {
      if (!mine(S)) return;
      const p = S.player, c = m.c;
      m.px = m.x;
      if (S.trans || S.done || S.hold > 0 || p.state === 'dead') return;
      if (m.wait == null) {
        if (Math.abs(p.x - m.x0) <= 1 && Math.abs(p.y - m.y0) <= 1) return;
        m.wait = c.delay;
      }
      const rules = S.world.settings;                      // (G.Settings with a patch's, a game's or an admin's laid over)
      dt *= rules.speed;
      if (m.wait > 0) m.wait -= dt; else m.x += c.speed * C * dt;
      m.x = Math.max(m.x, p.x - c.maxBehind * C);
      if (rules.invincible) m.x = Math.min(m.x, p.x);   // (it stays at your back)
      else if (p.x + c.FORGIVE * C < m.x) p.die(S.world);
    },
    // (no stop: practice begins its next run from there, and start clears this)
    over(S, R, a) { if (mine(S)) G.Climb.drawStatic(S, R, a, m, true); },
    screen(S, R) {
      if (!mine(S) || m.wait == null || S.trans) return;
      const far = (S.player.x - m.x) / C;
      if (m.x < S.camX && far < T.WARN) G.Climb.warn(R, ' static ' + Math.max(1, Math.ceil(far)) + ' behind ', far < 15);
    },
  };
  G.Play.plugins.push(plugin);
  return { T, get state() { return m; } };   // (state: tests)
})();
