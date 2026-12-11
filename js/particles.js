'use strict';
// ASCII particles. Positions are the glyph's center, in world units.
G.Particles = class {
  // rec (optional): told about the player's own effects (dust, dash burst, trail, death), so
  // multiplayer can show them on your ghost to the others (G.Net.recordFx).
  constructor() { this.list = []; this.rec = null; }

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

  dust(x, y, n, dirX) {
    if (this.rec) this.rec('u', x, y, n, dirX || 0);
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

  dashBurst(x, y, dx, dy, color) {
    if (this.rec) this.rec('b', x, y, dx, dy);
    for (let i = 0; i < 6; i++) {
      const a = Math.atan2(-dy, -dx) + (Math.random() - 0.5) * 1.4;
      const s = 50 + Math.random() * 60;
      this.add({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, drag: 5, life: 0.25 + Math.random() * 0.15, chars: ['*', '+', '.'], color });
    }
  }

  // fading copy of the player glyph
  trail(p, color) {
    if (this.rec) this.rec('t', p.x + p.w / 2, p.y + p.h - G.CFG.CELL / 2, p.sx, p.sy);
    this.add({ x: p.x + p.w / 2, y: p.y + p.h - G.CFG.CELL / 2, ch: '@', color, life: 0.22, sx: p.sx, sy: p.sy, trail: true });
  }

  death(x, y, color) {
    if (this.rec) this.rec('x', x, y);
    const n = 14;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      this.add({ x, y, vx: Math.cos(a) * 140, vy: Math.sin(a) * 140, drag: 3.5, life: 0.55, chars: ['@', 'O', 'o', '*', '+', '.'], color });
    }
    for (let i = 0; i < 8; i++) {
      const a = Math.random() * Math.PI * 2, s = 30 + Math.random() * 50;
      this.add({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, drag: 2, life: 0.5 + Math.random() * 0.3, chars: ['x', '+', '.'], color: '#ffffff' });
    }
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
