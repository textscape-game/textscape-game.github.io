'use strict';
// Physics for the cosmetics on an @ that move (slot 'look', the ones with a draw function in
// js/cosmetics-items.js): they trail behind when you run or dash, get pushed down when you jump, lift
// when you fall, and swing on when you stop. For show only: nothing here touches the game.
//
// Everything is kept relative to the @ and has a limit, so nothing can come off it, whatever happens
// (a teleport to another room, a lag spike, another player's jumpy connection).
//
// draw(put, t, b): b is the wearer's body, one for each player:
//   b.vx, b.vy   how fast the @ moves (world units a second, y down; smoothed)
//   b.f          the side it faces (1 or -1); b.side: the same, but it takes a moment to turn;  b.m: an object to keep things in between frames
//   b.dt         seconds since the last frame (0: draw the same again)
//   b.jump       it is suddenly somewhere else (another room, back from a death), or wasn't drawn for a while
//   b.mx, b.my   how far the @ went in that time (0 after a teleport)
// b.dash is true in a dash.
// G.Sway.lag(b, name, o)     one thing on a spring -> { x, y }: how far it is from its place now
// G.Sway.chain(b, name, o)   a flag's cloth -> its points, each hanging on the one before
// Cost: a few dozen sums per @ and frame. The drawing costs more than all of this.
G.Sway = (function () {
  const FLAT = G.CFG.ASPECT;       // chains count y in screen proportions (x units), so they keep their length when they turn
  const STEP = 1 / 90;             // no physics step is longer than this: the same at 30, 60 or 144 frames a second
  const MAX_DT = 0.05;             // after a pause or a lag spike: go on from here, don't catch up
  const TELEPORT = 30;             // more world units than this in a frame is a new place, not a move
  const bodies = new WeakMap();    // who wears it -> its body (gone with the player)

  // o: { who (an object that stays the same for one wearer), clock (seconds), x, y (the @, world units), facing }
  function body(look, o) {
    const who = o.who || look, x = o.x || 0, y = o.y || 0;
    const now = o.clock != null ? o.clock : o.t || 0;
    let b = bodies.get(who);
    if (!b || b.id !== look.id) {
      b = { id: look.id, t: now, x, y, vx: 0, vy: 0, mx: 0, my: 0, dt: 0, dash: false, jump: false, f: 1, side: o.facing < 0 ? -1 : 1, m: {} };
      bodies.set(who, b);
    }
    b.f = o.facing < 0 ? -1 : 1;
    const dt = now - b.t;
    b.dt = b.mx = b.my = 0;
    b.jump = Math.abs(dt) > 0.25;
    if (dt < -0.25) { b.t = now; b.x = x; b.y = y; }   // (another run: its clock starts over)
    if (!(dt > 0)) return b;                           // the same moment again (paused, or drawn twice)
    b.t = now;
    b.dt = Math.min(dt, MAX_DT);
    b.side += (b.f - b.side) * (1 - Math.exp(-14 * b.dt));
    const dx = x - b.x, dy = y - b.y;
    b.x = x; b.y = y;
    if (Math.abs(dx) + Math.abs(dy) < TELEPORT) {
      b.mx = dx; b.my = dy;
      // a dash: suddenly this fast (a long fall gets there too, but slowly)
      const ux = dx / dt, uy = dy / dt;
      if (Math.hypot(ux, uy) < 195) b.dash = false;
      else if (Math.hypot(ux - b.vx, uy - b.vy) > 45) b.dash = true;
      const k = 1 - Math.exp(-30 * b.dt);
      b.vx += (dx / dt - b.vx) * k; b.vy += (dy / dt - b.vy) * k;
    } else b.jump = true;
    return b;
  }

  // Something on a spring. o: { k (how stiff), c (how soon it calms down; below 2 x the root of k it
  // swings past), gain (units of lag for each unit a second), side, up, down (its limits, in units) }
  const soft = (v, max) => (max > 0 ? max * Math.tanh(v / max) : 0);
  function lag(b, name, o) {
    const s = b.m[name] || (b.m[name] = { x: 0, y: 0, u: 0, v: 0 });
    if (!b.dt) return s;
    const tx = soft(-b.vx * o.gain, o.side), ty = soft(-b.vy * o.gain, b.vy > 0 ? o.up : o.down);
    const n = Math.ceil(b.dt / STEP), h = b.dt / n;
    for (let i = 0; i < n; i++) {
      s.u += (o.k * (tx - s.x) - o.c * s.u) * h; s.v += (o.k * (ty - s.y) - o.c * s.v) * h;
      s.x += s.u * h; s.y += s.v * h;
      if (Math.abs(s.x) > o.side) { s.x = o.side * Math.sign(s.x); s.u = 0; }
      if (s.y < -o.up) { s.y = -o.up; s.v = 0; } else if (s.y > o.down) { s.y = o.down; s.v = 0; }
    }
    return s;
  }

  // Points one after another, the first tied to (x, y), in world units from the @'s bottom middle.
  // o: { x, y, n (how many), seg (their distance, in x units), weight, air (how much the air holds
  // it), wind (behind you, units a second), wave (how much it flutters), keep (never closer to your
  // middle than this, on the side you turn your back to: not in front of you, not under your feet),
  // floor (never lower than this y) }
  // Gives [{ x, y (world units: the middle of each piece), r (its direction, degrees) }, ...]
  function chain(b, name, o) {
    const f = b.f, ax = o.x, ay = o.y * FLAT;
    let c = b.m[name];
    if (!c) {
      c = b.m[name] = { p: [], out: [] };
      for (let i = 0; i < o.n; i++) {
        c.p.push({ x: ax - f * o.seg * (i + 1), y: ay, u: 0, v: 0 });
        c.out.push({ x: 0, y: 0, r: 0 });
      }
    }
    if (b.dt) {
      const n = Math.ceil(b.dt / STEP), h = b.dt / n, floor = o.floor * FLAT;
      const vx = b.mx / b.dt, vy = b.my * FLAT / b.dt;           // the @'s own speed
      const wx = -f * o.wind, hold = 1 - Math.exp(-o.air * h);
      const ex = wx - vx, ey = -vy, blow = Math.hypot(ex, ey) || 1;   // the air as the @ feels it
      const flutter = o.wave * Math.min(3, 0.6 + blow / 70);
      for (let j = 0; j < n; j++) {
        const t = b.t - b.dt + (j + 1) * h;
        let qx = ax, qy = ay;
        for (let i = 0; i < o.n; i++) {
          const q = c.p[i], w = Math.sin(t * (8 + blow * 0.05) - i * 1.25) * flutter * (0.5 + i * 0.35);
          q.u += (wx - ey / blow * w - q.u) * hold;
          q.v += (ex / blow * w - q.v) * hold + o.weight * h;
          // it stays where it is in the world while the @ moves on...
          let x = q.x + (q.u - vx) * h, y = q.y + (q.v - vy) * h;
          // ...but behind you (when you turn around it swings over, it doesn't jump)
          const near = o.keep + i * 0.95 + x * f;   // (further out for each point: a fold opens again)
          if (near > 0) x -= f * Math.min(near, 130 * h);
          // ...above the floor, and as far from the point before as always
          let dx = x - qx, dy = Math.min(y, floor) - qy;
          const d = Math.hypot(dx, dy);
          if (d > 0.001) { dx *= o.seg / d; dy *= o.seg / d; } else { dx = -f * o.seg; dy = 0; }
          if (qy + dy > floor) { dy = floor - qy; dx = (Math.sign(dx) || -f) * Math.sqrt(Math.max(0, o.seg * o.seg - dy * dy)); }
          x = qx + dx; y = qy + dy;
          q.u = G.clamp((x - q.x) / h + vx, -500, 500); q.v = G.clamp((y - q.y) / h + vy, -500, 500);
          q.x = x; q.y = y;
          if (!isFinite(x + y + q.u + q.v)) { b.m[name] = null; return []; }   // (never seen: start over)
          qx = x; qy = y;
        }
      }
    }
    let qx = ax, qy = ay;
    c.p.forEach((q, i) => {
      const g = c.out[i];
      g.x = (qx + q.x) / 2; g.y = (qy + q.y) / 2 / FLAT;
      g.r = Math.atan2(q.y - qy, q.x - qx) * 180 / Math.PI;
      if (g.r > 90) g.r -= 180; else if (g.r < -90) g.r += 180;   // (a ~ is the same upside down)
      qx = q.x; qy = q.y;
    });
    return c.out;
  }

  return { body, lag, chain };
})();
