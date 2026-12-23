'use strict';
// Demos: a player that replays a list of keys with the real physics in a room of its own, so the
// real run, the counts, the achievements and the saves never notice it. Used for the ghost that
// shows a move (a room's `demos`, level 10) and for the live scene on the title screen (js/ui.js).
// A demo: { at: [cx, cy] (default: the room's @), keys: [[frames, 'RDx'], ...], loop: frames to
// wait at the end, steps: [[fromFrame, 'text', 'down+right+dash'], ...], label: [col, row] }
// Key letters: L R U D directions, j jump, x dash, g grab. A frame is one fixed step (CFG.DT).
G.Demo = (function () {
  const CFG = G.CFG, C = CFG.CELL, DT = CFG.DT, K = CFG.COLORS;
  const NAMES = ['left', 'right', 'up', 'down', 'jump', 'dash', 'grab'];
  const LETTERS = { L: 'left', R: 'right', U: 'up', D: 'down', j: 'jump', x: 'dash', g: 'grab' };
  const LOOP_WAIT = 60;
  const HOLD = 34;         // real frames a slow loop stands still at each new step, so it can be read
  const GHOST_ALPHA = 0.75, TRAIL_LIFE = 8, TEXT = 0.85;   // (TEXT: a letter's size, as in a room's signs)
  const hints = () => (G.Settings || G.DEFAULT_SETTINGS).showHints;

  function keysDown(str) {
    const out = {};
    for (const n of NAMES) out[n] = false;
    for (const c of String(str || '')) if (LETTERS[c]) out[LETTERS[c]] = true;
    return out;
  }
  const NONE = keysDown(''), IDLE = { held: NONE, hit: NONE };
  // the key list as one input for every frame, made once ({ held, hit } as G.Input.state has them)
  function makeTape(list) {
    const tape = [];
    let prev = NONE;
    for (const [frames, str] of list) {
      const held = keysDown(str), hit = {};
      for (const n of NAMES) hit[n] = held[n] && !prev[n];
      const first = { held, hit }, rest = { held, hit: NONE };
      for (let i = 0; i < frames; i++) tape.push(i ? rest : first);
      if (frames > 0) prev = held;
    }
    return tape;
  }

  // effects for a runner that shows none: everything js/particles.js has, doing nothing
  let silent = null;
  function quietFx() {
    if (!silent) {
      silent = { list: [] };
      for (const n of Object.getOwnPropertyNames(G.Particles.prototype)) if (n !== 'constructor') silent[n] = () => {};
    }
    return silent;
  }

  // opts: { fx: its own particles (with what you wear), alternate: every other loop at half speed,
  // starting with the first, and standing still for a moment at each of spec.steps }
  function runner(def, spec, opts) {
    opts = opts || {};
    const tape = makeTape(spec.keys || []);
    const wait = spec.loop == null ? LOOP_WAIT : spec.loop;
    const stops = new Set(opts.alternate ? (spec.steps || []).map(s => s[0]).filter(f => f > 0) : []);
    const fx = opts.fx ? new G.Particles() : quietFx();
    const world = {
      room: null, player: null, fx, settings: Object.assign({}, G.DEFAULT_SETTINGS),
      shake() {}, count() {}, secure() {}, checkpoint() {},
      onDeath(p) {
        if (opts.fx) fx.death(p.x + p.w / 2, Math.min(p.y + p.h / 2, r.room.ph - 4), fx.myColors(p.color(world)), fx.worn('death'));
        r.died = true;
        r.endAt = r.frame + Math.round(CFG.P.DEATH_TIME / DT);
      },
    };

    const r = {
      world, room: null, player: null, fx,
      frame: 0, endAt: 0, loops: -1,   // endAt: the frame this loop is over at
      done: false, result: null,       // result (set with done): { died, left, frame, x, y, cx, cy }
      gone: false, died: false,        // gone: the side of the room it left by
      hold: 0,                         // frames left to stand still
      p: 0, rate: 1, stepped: false,   // p: how far into the next step (below 1 at half speed)

      // start the loop again, in a fresh room
      restart() {
        const again = r.died;
        const room = G.Level.build(def, { noDemos: true });
        room.objects = room.objects.filter(o => o.type !== 'demo');
        const at = spec.at ? { cx: spec.at[0], cy: spec.at[1] } : room.spawn;
        const pos = G.Level.spawnPos(room, at.cx, at.cy);
        const p = new G.Player(pos.x, pos.y);
        r.room = world.room = room;
        r.player = world.player = p;
        r.frame = 0; r.endAt = tape.length + wait; r.loops++;
        r.done = false; r.gone = false; r.died = false; r.hold = 0; r.p = 0; r.stepped = false;
        if (opts.fx) {
          fx.clear();
          if (again) fx.spawn(p.x + p.w / 2, p.y + p.h - C / 2, fx.myColors(), fx.worn('spawn'));
        }
      },

      // one call per real step. slow: half speed (left out: opts.alternate decides); scale: how much
      // game time the real step is, in fixed steps (the game speed assist)
      update(slow, scale) {
        if (r.done) r.restart();
        const half = slow != null ? slow : !!opts.alternate && r.loops % 2 === 0;
        r.rate = (scale == null ? 1 : scale) * (half ? 0.5 : 1);
        r.stepped = false;
        if (r.hold > 0) { r.hold--; r.rate = 0; return; }
        r.p += r.rate;
        while (r.p >= 1 - 1e-6 && !r.done) {
          r.p = Math.max(0, r.p - 1); r.step(); r.stepped = true;
          if (half && stops.has(r.frame)) { r.hold = HOLD; r.p = 1; break; }
        }
      },

      // one fixed step, in the game's order: the player, then the objects
      step() {
        const p = r.player, room = r.room;
        p.savePrev();
        if (opts.fx) fx.savePrev();
        if (!r.gone && p.state !== 'dead') p.update(DT, tape[r.frame] || IDLE, world);
        for (const o of room.objects) o.update(DT, world);
        if (opts.fx) fx.update(DT);
        r.frame++;
        if (!r.gone && p.state !== 'dead') bounds();
        if (r.frame >= r.endAt) {
          r.done = true;
          r.result = {
            died: r.died, left: r.gone, frame: r.frame, x: p.x, y: p.y,
            cx: Math.floor(p.cx / C), cy: Math.floor(p.cy / C),
          };
        }
      },

      // where to draw between the last two steps (a: G.Game.alpha)
      blend(a) { return Math.min(1, r.p + a * r.rate); },
    };

    // out of the room: this loop is nearly over
    function bounds() {
      const p = r.player, room = r.room, cx = p.x + p.w / 2;
      const side = p.y > room.ph ? 'bottom' : cx < 0 ? 'left' : cx > room.pw ? 'right' : p.y + p.h < 0 ? 'top' : null;
      if (!side) return;
      if (side === 'bottom' && !room.bottomExit) { p.die(world); return; }
      for (const o of room.objects) if (o.type === 'collectible' && o.state === 'follow') o.secure(world);
      r.gone = side;
      r.endAt = Math.min(r.endAt, r.frame + wait);
    }

    if (opts.fx) fx.lookNow = () => r.player.color(world);
    r.restart();
    return r;
  }

  // ---------- the ghost in a level ----------
  const keyName = (a) => (G.Binds.ACTIONS.includes(a) ? G.Binds.first(a) : a);

  // A room object: a see-through @ that does the move again and again, and the steps as text.
  // It plays in its own copy of the room. Hidden with Options > hints off.
  function ghost(def, demo) {
    const lines = (demo.steps || []).map(s => ({
      from: s[0], actions: s[2] ? String(s[2]).split('+') : [],
      parts: [[String(s[1]), K.text], ['', K.text]],   // the text, then its keys
    }));
    const label = demo.label || [2, 2];
    const trail = [0, 1, 2, 3].map(() => ({ x: 0, y: 0, sx: 1, sy: 1, life: 0 }));
    let run = null, at = 0, loop = 0, ticks = 0, slot = 0, draws = 0;
    const get = () => run || (run = runner(def, demo, { alternate: true }));

    function drawSteps(frame) {
      if (draws++ % 30 === 0) {   // your keys (they can be changed in Options meanwhile)
        for (const l of lines) l.parts[1][0] = l.actions.length ? '  ' + l.actions.map(keyName).join(' + ') : '';
      }
      let now = -1;
      for (let i = 0; i < lines.length; i++) if (lines[i].from <= frame) now = i;
      for (let i = 0; i < lines.length; i++) {
        const parts = lines[i].parts, on = i === now;
        parts[0][1] = on ? K.text : K.textDim;
        parts[1][1] = on ? K.accent : K.textDim;
        const n = parts[0][0].length + parts[1][0].length;
        // (label() centers: this puts the first letter at the label's column)
        G.Render.label((label[0] + n * TEXT / 2) * C, (label[1] + i) * C, parts, on ? 1 : 0.85, TEXT);
      }
    }

    return {
      type: 'demo',
      get runner() { return run; },
      update(dt) {
        if (!hints()) return;
        const r = get();
        r.update(null, dt / DT);
        at = performance.now();
        if (r.loops !== loop) { loop = r.loops; for (const q of trail) q.life = 0; }
        if (!r.stepped) return;
        ticks++;
        for (const q of trail) if (q.life > 0) q.life--;
        const p = r.player;
        if (p.state === 'dash' && !r.gone && ticks % 2 === 0) {
          const q = trail[slot++ % trail.length];
          q.x = p.x + p.w / 2 - C / 2; q.y = p.y + p.h - C;
          q.sx = p.sx; q.sy = p.sy; q.life = TRAIL_LIFE;
        }
      },
      render(view) {
        if (!hints()) return;
        const r = get(), p = r.player, color = K.accent2;
        // (not updated lately, as in a room change: hold still instead of blending back and forth)
        const f = r.blend(performance.now() - at > 50 || view.a == null ? 1 : view.a);
        for (const q of trail) if (q.life > 0) view.cell(q.x, q.y, '@', color, 0.4 * q.life / TRAIL_LIFE, q.sx, q.sy);
        if (!r.gone && p.state !== 'dead') {
          view.cell(p.drawX(f) + p.w / 2 - C / 2, p.drawY(f) + p.h - C, '@', color, GHOST_ALPHA, p.sx, p.sy, p.drawLean(f));
        }
        drawSteps(r.frame);
      },
    };
  }

  // the room objects for a room definition's demos (G.Level.build adds them)
  const objects = (def) => (def.demos || []).map(d => ghost(def, d));

  return { runner, objects };
})();
