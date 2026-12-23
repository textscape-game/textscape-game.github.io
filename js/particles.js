'use strict';
// ASCII particles. Positions are the glyph's center, in world units.
G.Particles = class {
  // rec (optional): told about the player's own effects (dust, dash burst, trail, death), so
  // multiplayer can show them on your ghost to the others (G.Net.recordFx).
  // lookNow (optional): () => the color of your @ right now, for cosmetic effects.
  // The effects a cosmetic can change (dust, dash burst, trail) play what you wear. For another
  // player's, pass who = { cos, col }: their cosmetics (G.Cosmetics.fromWire) and colors.
  constructor() { this.list = []; this.rec = null; this.lookNow = null; this.trails = 0; }

  worn(slot) { const c = G.Cosmetics.equipped(slot); return c ? c.id : null; }
  myColors(look) {
    const S = G.Settings || G.DEFAULT_SETTINGS;
    return { primary: S.color, secondary: S.dashColor, look: look || (this.lookNow && this.lookNow()) || S.color };
  }

  clear() { this.list.length = 0; }

  add(o) {
    if (this.list.length > 600) this.list.shift();
    const p = Object.assign({ x: 0, y: 0, vx: 0, vy: 0, g: 0, drag: 0, life: 0.5, ch: '.', color: '#fff', fade: true, sx: 1, sy: 1 }, o);
    p.max = p.life;
    p.px = p.x; p.py = p.y;
    this.list.push(p);
  }

  // positions before the next step, so drawing can blend between steps
  savePrev() {
    for (const p of this.list) { p.px = p.x; p.py = p.y; }
  }

  update(dt) {
    const L = this.list;
    for (let i = L.length - 1; i >= 0; i--) {
      const p = L[i];
      p.life -= dt;
      if (p.life <= 0) { L.splice(i, 1); continue; }
      p.vy += p.g * dt;
      if (p.drag) { const k = Math.exp(-p.drag * dt); p.vx *= k; p.vy *= k; }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.chars) p.ch = p.chars[Math.min(p.chars.length - 1, Math.floor((1 - p.life / p.max) * p.chars.length))];
    }
  }

  dust(x, y, n, dirX, who) {
    if (this.rec) this.rec('u', x, y, n, dirX || 0);
    if (G.Cosmetics.dust(this, x, y, n, dirX || 0, who ? who.col : this.myColors(), who ? who.cos.u : this.worn('dust'))) return;
    const chars = ['.', ',', "'", '.'];
    for (let i = 0; i < n; i++) {
      this.add({
        x: x + (Math.random() * 6 - 3), y: y - 2,
        vx: (Math.random() * 2 - 1) * 30 + (dirX || 0) * 40, vy: -Math.random() * 25,
        g: 60, drag: 3, life: 0.25 + Math.random() * 0.25,
        ch: chars[(Math.random() * chars.length) | 0], color: G.CFG.COLORS.dust,
      });
    }
  }

  burst(x, y, color, chars, n, speed) {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + Math.random() * 0.4;
      const s = speed * (0.6 + Math.random() * 0.6);
      this.add({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, drag: 4, life: 0.35 + Math.random() * 0.25, chars, color });
    }
  }

  sparkle(x, y, color, n) {
    for (let i = 0; i < n; i++) {
      this.add({
        x: x + (Math.random() * 12 - 6), y: y + (Math.random() * 12 - 6),
        vy: -10 - Math.random() * 15, life: 0.3 + Math.random() * 0.3, chars: ['+', '*', '.'], color,
      });
    }
  }

  dashBurst(x, y, dx, dy, color, who) {
    if (this.rec) this.rec('b', x, y, dx, dy);
    if (G.Cosmetics.dashBurst(this, x, y, dx, dy, who ? who.col : this.myColors(color), who ? who.cos.t : this.worn('trail'))) return;
    for (let i = 0; i < 6; i++) {
      const a = Math.atan2(-dy, -dx) + (Math.random() - 0.5) * 1.4;
      const s = 50 + Math.random() * 60;
      this.add({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, drag: 5, life: 0.25 + Math.random() * 0.15, chars: ['*', '+', '.'], color });
    }
  }

  // the dash trail: fading copies of the player glyph, unless you wear another one
  trail(p, color, who) {
    const x = p.x + p.w / 2, y = p.y + p.h - G.CFG.CELL / 2;
    if (this.rec) this.rec('t', x, y, p.sx, p.sy);
    const at = { x, y, sx: p.sx, sy: p.sy, dx: p.dashDirX || 0, dy: p.dashDirY || 0 };
    if (G.Cosmetics.trail(this, at, who ? who.col : this.myColors(color), this.trails++, who ? who.cos.t : this.worn('trail'))) return;
    this.add({ x, y, ch: '@', color, life: 0.22, sx: p.sx, sy: p.sy, trail: true });
  }

  // col: { primary, secondary, look } (the player's colors, and the @'s at that moment);
  // effect: a death effect's id (unknown or missing: the classic burst)
  death(x, y, col, effect) {
    if (this.rec) this.rec('x', x, y);
    if (!G.Cosmetics.death(this, x, y, col, effect)) this.burst(x, y, col.look, ['@', '*', '.'], 14, 140);
  }

  // coming back after a death; the default respawn effect is nothing
  spawn(x, y, col, effect) {
    if (this.rec) this.rec('r', x, y);
    G.Cosmetics.spawn(this, x, y, col, effect);
  }

  crumble(x, y) {
    const chars = ['%', ':', '.'];
    for (let i = 0; i < 2; i++) {
      this.add({
        x: x + (Math.random() * 6 - 3), y, vx: (Math.random() - 0.5) * 30, vy: -10 - Math.random() * 20,
        g: 400, life: 0.5 + Math.random() * 0.3, chars, color: G.CFG.COLORS.crumble,
      });
    }
  }
};
