'use strict';
// Level objects. Each has update(dt, world) and render(view), where view.cell(x, y, ch, color, alpha)
// draws one glyph whose cell's top-left corner is at world position (x, y).
G.Objects = (function () {
  const C = G.CFG.CELL;
  const K = G.CFG.COLORS;
  const O = G.CFG.OBJ;
  const overlap = G.Physics.overlap;   // (level.js, loaded before this file)
  const alive = (p) => p && p.state !== 'dead';

  // Dash crystal: refills your dash (and stamina). Its color is the player's secondary color.
  function crystal(cx, cy) {
    return {
      type: 'crystal', cx, cy, x: cx * C, y: cy * C, active: true, timer: 0, t: Math.random() * 6,
      update(dt, world) {
        this.t += dt;
        if (!this.active) {
          this.timer -= dt;
          if (this.timer <= 0) { this.active = true; world.fx.sparkle(this.x + C / 2, this.y + C / 2, K.crystal, 5); }
          return;
        }
        const p = world.player;
        if (alive(p) && overlap(p.x, p.y, p.w, p.h, this.x - 2, this.y - 2, C + 4, C + 4) && p.useRefill(world)) {
          this.active = false;
          this.timer = O.CRYSTAL_RESPAWN;   // (no freeze frames: the game never pauses for it)
          world.fx.burst(this.x + C / 2, this.y + C / 2, K.crystal, ['+', 'x', '.'], 10, 90);
          if (world.count) world.count('crystal');
        }
      },
      render(v) {
        if (!this.active) { v.cell(this.x, this.y, '.', K.crystalOff); return; }
        const bob = Math.sin(this.t * 3) * 1.2;
        v.cell(this.x, this.y + bob, (Math.floor(this.t * 2.5) % 4 === 0) ? 'x' : '+', K.crystal);
      },
    };
  }

  function spring(cx, cy) {
    return {
      type: 'spring', cx, cy, x: cx * C, y: cy * C, cool: 0,
      update(dt, world) {
        if (this.cool > 0) this.cool -= dt;
        const p = world.player;
        if (!alive(p) || this.cool > 0) return;
        if (p.vy >= 0 && overlap(p.x, p.y, p.w, p.h, this.x, this.y + 3, C, C - 3)) {
          p.springBounce(world);
          this.cool = 0.25;
          world.shake(1, 0.1);
          world.fx.dust(this.x + C / 2, this.y + C, 5, 0);
          if (world.count) world.count('spring');
        }
      },
      render(v) {
        v.cell(this.x, this.y, this.cool > 0.12 ? '_' : 'T', K.spring);
      },
    };
  }

  // Side spring: on a wall, it throws you away from it (dir 1: to the right) and a bit up.
  function sideSpring(cx, cy, dir) {
    return {
      type: 'sidespring', cx, cy, dir, x: cx * C, y: cy * C, cool: 0,
      update(dt, world) {
        if (this.cool > 0) this.cool -= dt;
        const p = world.player;
        if (!alive(p) || this.cool > 0 || !p.sideReady(this.dir)) return;
        if (!overlap(p.x, p.y, p.w, p.h, this.x + (this.dir > 0 ? 0 : C / 2), this.y, C / 2, C)) return;
        p.sideBounce(this.dir, world);
        this.cool = 0.25;
        world.shake(1, 0.1);
        world.fx.dust(this.x + (this.dir > 0 ? 0 : C), this.y + C / 2 + 2, 5, this.dir);
        if (world.count) world.count('spring');
      },
      render(v) {
        if (this.cool > 0.12) v.cell(this.x - this.dir * 2.5, this.y, '|', K.spring);   // squashed to the wall
        else v.cell(this.x, this.y, this.dir > 0 ? ')' : '(', K.spring);
      },
    };
  }

  // A moving platform (m: what G.Level.findMovers found). G.Physics moves it; this draws it.
  function mover(m) {
    const x = m.cx * C, y = m.cy * C;
    return {
      type: 'mover', x, y, w: m.cols * C, h: m.rows * C, x0: x, y0: y,
      ax: m.ax, len0: m.n0 * C, len1: m.n1 * C, vx: 0, vy: 0, px: x, py: y,
      update() {},
      render(v) {
        const a = v.a == null ? 1 : v.a;
        const dx = this.px + (this.x - this.px) * a, dy = this.py + (this.y - this.py) * a;
        for (let j = 0; j < this.h; j += C) for (let i = 0; i < this.w; i += C) v.cell(dx + i, dy + j, '#', K.mover);
      },
    };
  }

  // the dotted lines the platforms run on, their home places included
  function tracks(movers) {
    const dots = [];
    for (const m of movers) {
      if (!m.ax) continue;
      const from = (m.ax === 'x' ? m.cx : m.cy) - m.n0;
      const n = m.n0 + m.n1 + (m.ax === 'x' ? m.cols : m.rows);
      for (let i = 0; i < n; i++) dots.push(m.ax === 'x' ? [from + i, m.line] : [m.line, from + i]);
    }
    return {
      type: 'tracks', dots,
      update() {},
      render(v) { for (const [x, y] of dots) v.cell(x * C, y * C - 2, '.', K.moverTrack); },
    };
  }

  // Keys: take every one in the room and its locked doors (=) open. Drawn as a little o-' .
  function key(cx, cy) {
    return {
      type: 'key', cx, cy, x: cx * C, y: cy * C, taken: false, t: Math.random() * 5,
      update(dt, world) {
        this.t += dt;
        const p = world.player;
        if (this.taken || !alive(p) || !overlap(p.x, p.y, p.w, p.h, this.x - 2, this.y - 2, C + 4, C + 4)) return;
        this.taken = true;
        world.fx.burst(this.x + C / 2, this.y + C / 2, K.key, ['*', '+', '.'], 10, 80);
        const room = world.room;
        room.keysLeft--;
        if (room.keysLeft > 0) return;
        for (const [x, y] of room.locks) {
          room.grid[y][x] = ' ';
          world.fx.burst(x * C + C / 2, y * C + C / 2, K.key, ['=', '-', '.'], 4, 60);
        }
        room.exits = G.Level.findExits(room);   // (a door in an edge is a way out now)
        world.shake(1, 0.1);
      },
      render(v) {
        if (this.taken) return;
        const y = this.y + Math.sin(this.t * 3) * 1.2;
        v.cell(this.x - 2.2, y, 'o', K.key);
        v.cell(this.x + 1.6, y + 2.9, '-', K.key);    // ('-' is drawn high, as a thin floor)
        v.cell(this.x + 3, y + 3, "'", K.key);
      },
    };
  }

  // Switch blocks (A and B cells): drawn solid or as a faint outline; every dash swaps them.
  function switches(room) {
    return {
      type: 'switches', flip: room.flip, flash: 0,
      update(dt) {
        if (this.flash > 0) this.flash -= dt;
        if (this.flip !== room.flip) { this.flip = room.flip; this.flash = O.SWITCH_FLASH; }
      },
      render(v) {
        room.switches.forEach((g, i) => {
          const on = (g.kind === 'B') === room.flip, waiting = on && room.waits.includes(i);
          const [ch, color] = g.kind === 'A' ? ['&', K.switchA] : ['8', K.switchB];
          for (const [x, y] of g.cells) {
            if (!on || waiting) { v.cell(x * C, y * C, ':', color, waiting ? 0.75 : 0.4); continue; }
            v.cell(x * C, y * C, ch, color);
            if (this.flash > 0) v.cell(x * C, y * C, ch, '#ffffff', this.flash / O.SWITCH_FLASH * 0.7);
          }
        });
      },
    };
  }

  // Crumble blocks shake when touched, fall apart, and come back after O.CRUMBLE_GONE seconds.
  // Coming back is animated (look only): for the last O.CRUMBLE_REFORM seconds the pieces fly
  // back up from where the debris fell, swirl into place and the block fades in, then it flashes
  // once as it turns solid. Only that last moment changes the map, the same as before.
  const POP = 0.2;                 // the flash and slight swell when it turns solid
  const POP_COLOR = '#fff2dc';
  function crumble(cells) {
    // three pieces per cell, each with its own start spot, swirl and delay (fixed, so they don't flicker)
    const pieces = cells.map(([x, y]) => [0, 1, 2].map((j) => {
      const a = G.hash2(x * 5 + j * 17, y * 11 + j * 3);
      const b = G.hash2(y * 7 + j * 29, x * 13 + j);
      const c = G.hash2(x + j * 41, y * 19 + 7);
      return {
        dx: (a - 0.5) * 2.6 * C,                            // spread sideways
        dy: (0.6 + b * 1.6) * C,                            // lying below the block, where the debris fell
        swirl: (c < 0.5 ? -1 : 1) * (0.25 + c * 0.4) * C,   // sideways bulge on the way up
        delay: c * 0.3,                                     // fraction of the reform time
        ch: ['.', ',', "'"][j],
      };
    }));
    return {
      type: 'crumble', cells, state: 'solid', timer: 0, t: 0, pop: 0,
      touched(p) {
        for (const [x, y] of this.cells) {
          const bx = x * C, by = y * C;
          if (p.onGround && overlap(p.x, p.y + 1, p.w, p.h, bx, by, C, C)) return true;
          if (p.state === 'climb' && overlap(p.x + p.facing, p.y, p.w, p.h, bx, by, C, C)) return true;
          if (p.pushed && overlap(p.pushed.x, p.pushed.y, p.w, p.h, bx, by, C, C)) return true;   // jumped off it at once
        }
        return false;
      },
      update(dt, world) {
        const p = world.player, room = world.room;
        this.t += dt;
        if (this.pop > 0) this.pop -= dt;
        if (this.state === 'solid') {
          if (alive(p) && this.touched(p)) { this.state = 'shaking'; this.timer = O.CRUMBLE_SHAKE; }
        } else if (this.state === 'shaking') {
          this.timer -= dt;
          if (this.timer <= 0) {
            this.state = 'gone';
            this.timer = O.CRUMBLE_GONE;
            for (const [x, y] of this.cells) { room.grid[y][x] = ' '; world.fx.crumble(x * C + C / 2, y * C + C / 2); }
          }
        } else if (this.state === 'gone') {
          this.timer -= dt;
          if (this.timer <= 0) {
            const blocked = alive(p) && this.cells.some(([x, y]) => overlap(p.x, p.y, p.w, p.h, x * C, y * C, C, C));
            if (!blocked) {
              this.state = 'solid';
              this.pop = POP;
              for (const [x, y] of this.cells) {
                room.grid[y][x] = '%';
                world.fx.burst(x * C + C / 2, y * C + C / 2, K.crumbleShake, ["'", '.'], 2, 35);
              }
            }
          }
        }
      },
      render(v) {
        if (this.state === 'gone') { this.renderReform(v); return; }
        const shaking = this.state === 'shaking';
        const pop = this.pop > 0 ? this.pop / POP : 0;      // 1 -> 0 just after turning solid
        const sc = 1 + 0.2 * pop;
        for (const [x, y] of this.cells) {
          const ox = shaking ? (Math.random() * 2 - 1) : 0;
          const oy = shaking ? (Math.random() - 0.5) : 0;
          v.cell(x * C + ox, y * C + oy, '%', shaking && Math.random() < 0.5 ? K.crumbleShake : K.crumble, 1, sc, sc);
          if (pop > 0) v.cell(x * C, y * C, '%', POP_COLOR, pop * 0.8, sc, sc);
        }
      },
      // broken: a faint mark, then (for the last CRUMBLE_REFORM seconds) the pieces coming back
      renderReform(v) {
        const k = O.CRUMBLE_REFORM > 0 ? G.clamp(1 - this.timer / O.CRUMBLE_REFORM, 0, 1) : 0;
        const waiting = this.timer <= 0;                   // ready, but the player is in the way
        this.cells.forEach(([x, y], i) => {
          if (k < 1) v.cell(x * C, y * C, '.', K.crumbleGone, 1 - k);
          if (k <= 0) return;
          for (const pc of pieces[i]) {
            // waiting: hover close by, wobbling, until there is room
            const q = waiting ? 0.8 : G.clamp((k - pc.delay) / (1 - pc.delay), 0, 1);
            if (q <= 0) continue;
            const e = q * q * (3 - 2 * q);                   // ease in and out
            let px = x * C + pc.dx * (1 - e) + Math.sin(e * Math.PI) * pc.swirl;
            let py = y * C + pc.dy * (1 - e);
            if (waiting) {
              px += Math.sin(this.t * 9 + pc.delay * 20) * 1.2;
              py += Math.cos(this.t * 7 + pc.delay * 30) * 1.2;
            }
            // fade in on the way, then hand over to the block as they arrive
            const a = (0.35 + 0.65 * q) * (q > 0.85 ? 1 - (q - 0.85) / 0.15 * 0.7 : 1);
            v.cell(px, py, q < 0.55 ? pc.ch : ':', K.crumble, waiting ? 0.6 : a);
          }
          const solidA = waiting ? 0.25 : G.clamp((k - 0.7) / 0.3, 0, 1) * 0.85;
          if (solidA > 0) v.cell(x * C, y * C, '%', K.crumble, solidA);
        });
      },
    };
  }

  function collectible(cx, cy, id, ghost) {
    return {
      type: 'collectible', id, ghost, x: cx * C, y: cy * C, hx: cx * C, hy: cy * C, px: cx * C, py: cy * C,
      state: 'idle', t: Math.random() * 5, secureT: 0,
      update(dt, world) {
        this.t += dt;
        this.px = this.x; this.py = this.y;
        const p = world.player;
        if (this.state === 'idle') {
          if (alive(p) && overlap(p.x, p.y, p.w, p.h, this.hx - 2, this.hy - 2, C + 4, C + 4)) {
            this.state = 'follow';
            world.fx.sparkle(this.x + C / 2, this.y + C / 2, K.collectible, 6);
          }
        } else if (this.state === 'follow') {
          if (!p) return;
          const tx = p.x + p.w / 2 - C / 2 - p.facing * 10, ty = p.y - 8;
          const k = 1 - Math.exp(-dt * 10);
          this.x += (tx - this.x) * k;
          this.y += (ty - this.y) * k;
          if (alive(p) && p.onGround) {
            this.secureT += dt;
            if (this.secureT >= O.COLLECT_SECURE) this.secure(world);
          } else {
            this.secureT = 0;
          }
        }
      },
      secure(world) {
        if (this.state === 'secured') return;
        this.state = 'secured';
        world.secure(this.id);
        world.fx.burst(this.x + C / 2, this.y + C / 2, K.collectible, ['*', '+', '.'], 14, 80);
      },
      render(v) {
        if (this.state === 'secured') return;
        const ch = Math.sin(this.t * 4) > 0.85 ? '+' : '*';
        const bob = this.state === 'idle' ? Math.sin(this.t * 3) * 1.2 : 0;
        const a = v.a == null ? 1 : v.a;
        const x = this.px + (this.x - this.px) * a, y = this.py + (this.y - this.py) * a;
        v.cell(x, y + bob, ch, this.ghost && this.state === 'idle' ? K.collectibleGhost : K.collectible);
      },
    };
  }

  // Checkpoint flag (F): touching it makes it the room's respawn point until you leave the room.
  // The flag lights up and waves; the one touched last wins.
  function checkpoint(cx, cy) {
    return {
      type: 'checkpoint', cx, cy, x: cx * C, y: cy * C, on: false, t: Math.random() * 5, pop: 0,
      update(dt, world) {
        this.t += dt;
        if (this.pop > 0) this.pop = Math.max(0, this.pop - dt);
        const p = world.player;
        if (this.on || !alive(p) || !overlap(p.x, p.y, p.w, p.h, this.x, this.y, C, C)) return;
        world.checkpoint(this);
        this.pop = 0.25;
        world.fx.burst(this.x + C / 2, this.y + C / 2, K.checkpoint, ['*', '+', '.'], 12, 75);
      },
      render(v) {
        const s = 1 + this.pop * 1.2;                                  // a little swell when touched
        const wave = this.on ? Math.sin(this.t * 3.5) * 0.08 : 0;       // a lit flag waves
        v.cell(this.x, this.y, 'F', this.on ? K.checkpoint : K.checkpointOff, 1, s, s, wave);
      },
    };
  }

  // The sealed door of the last main level (D cells): solid until every main level is beaten and every
  // collectible in them is found (G.Levels.secret). A small label beside it (row ly) says how far you are.
  function door(cells, open, ly) {
    const xs = cells.map(c => c[0]), mid = (Math.min(...xs) + Math.max(...xs) + 1) / 2 * C;
    return {
      type: 'door', cells, open, t: 0, pop: 0,
      update(dt) { this.t += dt; if (this.pop > 0) this.pop = Math.max(0, this.pop - dt); },
      // everything is found: the door opens for good
      unseal(world) {
        if (this.open) return;
        this.open = true; this.pop = 0.5;
        for (const [x, y] of cells) {
          world.room.grid[y][x] = ' ';
          world.fx.burst(x * C + C / 2, y * C + C / 2, K.door, ['|', '*', '.'], 6, 70);
        }
      },
      render(v) {
        if (this.open) for (const [x, y] of cells) v.cell(x * C, y * C, '|', K.door, 0.14 + 0.06 * Math.sin(this.t * 2 + x) + this.pop);
        if (!G.Levels) return;
        const s = G.Levels.secret();
        const part = (n, of) => [n + '/' + of, n >= of ? K.good : K.textDim];
        const lines = this.open ? [[['open', K.good]]] : [[['* ', K.collectible], part(s.stars, s.allStars)], [['beaten ', K.textDim], part(s.beaten, s.levels)]];
        lines.forEach((parts, i) => G.Render.label(mid, (ly + i * 0.8) * C, parts, 0.9, 0.75));
      },
    };
  }

  return { crystal, spring, sideSpring, mover, tracks, key, switches, crumble, collectible, checkpoint, door };
})();
