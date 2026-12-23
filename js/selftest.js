'use strict';
// Scripted checks of the movement and the built-in levels. Open index.html?selftest,
// or Options > Run self-test. Results also go to document.title and #selftest-out.
G.SelfTest = (function () {
  const CFG = G.CFG, C = CFG.CELL, DT = CFG.DT, P = CFG.P;
  const KEYS = ['left', 'right', 'up', 'down', 'jump', 'dash', 'grab'];

  function rowsOf(w, h, fn) {
    const rows = [];
    for (let y = 0; y < h; y++) { let s = ''; for (let x = 0; x < w; x++) s += fn(x, y); rows.push(s); }
    return rows;
  }
  // closed box with a floor (rows >= floorY are wall)
  function boxRoom(w, h, floorY, extra) {
    return G.Level.build({ name: 'test', map: rowsOf(w, h, (x, y) => {
      const e = extra && extra(x, y);
      if (e) return e;
      return (y === 0 || y >= floorY || x === 0 || x === w - 1) ? '#' : ' ';
    }) }, { roomIndex: 0 });
  }
  function mkWorld(room, settings) {
    const w = {
      room, fx: new G.Particles(), dead: false, player: null,
      settings: Object.assign({}, G.DEFAULT_SETTINGS, settings || {}),
      shake() {}, onDeath() { w.dead = true; }, secure() {}, checkpoint() {},
    };
    return w;
  }
  function mkPlayer(world, cx, cy) {
    const pos = G.Level.spawnPos(world.room, cx, cy);
    const p = new G.Player(pos.x, pos.y);
    world.player = p;
    return p;
  }
  // script(frame, player) returns the held keys for that frame.
  function sim(world, p, frames, script, each) {
    let prev = {};
    for (let f = 0; f < frames; f++) {
      const held = script(f, p) || {};
      const inp = { held: {}, hit: {} };
      for (const k of KEYS) { inp.held[k] = !!held[k]; inp.hit[k] = !!held[k] && !prev[k]; }
      prev = inp.held;
      p.update(DT, inp, world);
      for (const o of world.room.objects) o.update(DT, world);
      if (each && each(f, p) === false) break;
    }
  }

  function run() {
    const results = [];
    const T = (name, fn) => {
      try {
        const r = fn();
        results.push({ name, pass: !!r.pass, info: r.info || '' });
      } catch (e) {
        results.push({ name, pass: false, info: 'error: ' + e.message });
        console.error(e);
      }
    };

    T('levels pass the checker', () => {
      const errs = [];
      G.TEST_LEVELS.forEach(lv => errs.push(...G.Level.validateLevel(lv).errors));
      return { pass: errs.length === 0, info: errs.length ? errs[0] : G.TEST_LEVELS.length + ' levels ok' };
    });

    const jumpRise = (holdFrames) => {
      const w = mkWorld(boxRoom(56, 22, 20)); const p = mkPlayer(w, 10, 19);
      const y0 = p.y; let minY = p.y;
      sim(w, p, 90, f => ({ jump: f < holdFrames }), (f, q) => { minY = Math.min(minY, q.y); });
      return (y0 - minY) / C;
    };
    T('held jump ~3.5 rows', () => {
      const r = jumpRise(90);
      return { pass: r >= 3.0 && r <= 3.8, info: r.toFixed(2) + ' rows' };
    });
    T('tapped jump ~1.3 rows', () => {
      const r = jumpRise(1);
      return { pass: r >= 1.0 && r <= 1.7, info: r.toFixed(2) + ' rows' };
    });

    T('run speed ~11 cols/s', () => {
      const w = mkWorld(boxRoom(56, 22, 20)); const p = mkPlayer(w, 3, 19);
      let x30 = 0;
      sim(w, p, 60, () => ({ right: true }), (f, q) => { if (f === 29) x30 = q.x; });
      const speed = (p.x - x30) / (30 * DT) / C;
      return { pass: speed >= 10.5 && speed <= 12, info: speed.toFixed(2) + ' cols/s' };
    });

    T('full speed / turn <= 3 frames', () => {
      const w = mkWorld(boxRoom(56, 22, 20)); const p = mkPlayer(w, 20, 19);
      let start = -1, turn = -1;
      sim(w, p, 40, f => (f < 20 ? { right: true } : { left: true }), (f, q) => {
        if (start < 0 && q.vx >= P.MAX_RUN) start = f + 1;
        if (f >= 20 && turn < 0 && q.vx <= -P.MAX_RUN) turn = f - 19;
      });
      return { pass: start > 0 && start <= 3 && turn > 0 && turn <= 3, info: 'start ' + start + 'f, turn ' + turn + 'f' };
    });

    T('dash ~5 cells, 8 ways', () => {
      const dirs = [[1, 0], [-1, 0], [0, -1], [0, 1], [1, -1], [-1, -1], [1, 1], [-1, 1]];
      const bad = [];
      let sample = '';
      for (const [dx, dy] of dirs) {
        const w = mkWorld(boxRoom(80, 60, 59)); const p = mkPlayer(w, 40, 30);
        const x0 = p.x, y0 = p.y;
        let wasDash = false, ex = 0, ey = 0;
        const held = { left: dx < 0, right: dx > 0, up: dy < 0, down: dy > 0 };
        sim(w, p, 30, f => Object.assign({ dash: f === 0 }, held), (f, q) => {
          if (q.state === 'dash') wasDash = true;
          else if (wasDash) { ex = q.x - x0; ey = q.y - y0; return false; }
        });
        const dist = Math.hypot(ex, ey) / C;
        const okDir = Math.sign(ex) === dx && Math.sign(ey) === dy;
        const ratio = dx && dy ? Math.abs(ex) / Math.abs(ey) : 1;
        if (!wasDash || !okDir || dist < 4.5 || dist > 5.8 || ratio < 0.8 || ratio > 1.25) bad.push(dx + ',' + dy + '=' + dist.toFixed(1));
        if (dx === 1 && dy === 0) sample = dist.toFixed(2) + ' cells';
      }
      return { pass: bad.length === 0, info: bad.length ? 'bad: ' + bad.join(' ') : sample };
    });

    T('no passing through walls', () => {
      const w = mkWorld(boxRoom(56, 22, 20, (x, y) => (x === 30 && y > 0 && y < 20 ? '#' : null)), { airDashes: 0 });
      const p = mkPlayer(w, 20, 19);
      let ok = true;
      sim(w, p, 150, f => ({ right: true, dash: f % 12 === 0, jump: f % 30 === 5 }), (f, q) => {
        if (f % 20 === 10) q.vx = 4000;
        if (q.x + q.w > 30 * C) ok = false;
      });
      return { pass: ok, info: ok ? 'stopped at x=' + p.x : 'went through at x=' + p.x };
    });

    T('wall jump pushes away', () => {
      const w = mkWorld(boxRoom(56, 22, 20, (x, y) => (x === 30 && y > 0 && y < 20 ? '#' : null)));
      const p = mkPlayer(w, 29, 10);
      p.x = 30 * C - p.w;
      const x0 = p.x;
      let vx1 = 0;
      sim(w, p, 10, f => ({ right: true, jump: f === 0 }), (f, q) => { if (f === 0) vx1 = q.vx; });
      return { pass: vx1 < 0 && p.x < x0 - 4, info: 'vx ' + vx1.toFixed(0) + ', moved ' + (p.x - x0) };
    });

    T('stamina drains, refills', () => {
      const w = mkWorld(boxRoom(56, 22, 20, (x, y) => (x === 30 && y > 0 && y < 20 ? '#' : null)));
      const p = mkPlayer(w, 29, 10);
      p.x = 30 * C - p.w;
      let climbed = false;
      sim(w, p, 60, () => ({ grab: true, right: true }), (f, q) => { if (q.state === 'climb') climbed = true; });
      const after = p.stamina;
      sim(w, p, 120, () => ({}));
      return { pass: climbed && after < P.STAMINA_MAX - 5 && p.stamina === P.STAMINA_MAX, info: after.toFixed(0) + ' then ' + p.stamina.toFixed(0) };
    });

    const wallRoom = () => boxRoom(56, 40, 38, (x, y) => (x === 30 && y > 0 && y < 38 ? '#' : null));
    // jump at a tall wall and grab it; returns the world and player, clinging
    const grabWall = () => {
      const w = mkWorld(wallRoom()); const p = mkPlayer(w, 28, 37);
      sim(w, p, 40, f => ({ right: true, jump: f < 12, grab: f > 8 }), (f, q) => q.state !== 'climb');
      return { w, p };
    };
    T('grab holds, up does not climb', () => {
      const { w, p } = grabWall();
      if (p.state !== 'climb') return { pass: false, info: 'did not grab' };
      const y0 = p.y;
      sim(w, p, 60, () => ({ grab: true, up: true, right: true }));
      return { pass: p.state === 'climb' && p.y >= y0 - 1, info: 'moved ' + (y0 - p.y) + ' units up' };
    });
    T('climb-jump hops up the wall', () => {
      const { w, p } = grabWall();
      if (p.state !== 'climb') return { pass: false, info: 'did not grab' };
      const y0 = p.y, s0 = p.stamina;
      let minY = p.y;
      sim(w, p, 40, f => ({ grab: true, jump: f < 20 }), (f, q) => { minY = Math.min(minY, q.y); });
      const rows = (y0 - minY) / C;
      return { pass: rows > 3 && s0 - p.stamina >= P.CLIMB_JUMP_COST - 1, info: rows.toFixed(1) + ' rows, -' + (s0 - p.stamina).toFixed(0) + ' stamina' };
    });
    T('hanging on runs out, lets go', () => {
      const { w, p } = grabWall();
      let letGo = -1;
      sim(w, p, 900, () => ({ grab: true, right: true }), (f, q) => { if (q.state !== 'climb') { letGo = f; return false; } });
      const secs = letGo * DT;
      return { pass: letGo > 0 && p.stamina <= 0 && secs > 9 && secs < 13, info: 'let go after ' + secs.toFixed(1) + ' s' };
    });

    // Options > Hold jump to grab: jump at the wall and keep holding jump (never the grab key)
    const jumpGrabWall = (on) => {
      const w = mkWorld(wallRoom(), { jumpGrab: on }); const p = mkPlayer(w, 28, 37);
      sim(w, p, 60, () => ({ right: true, jump: true }), (f, q) => q.state !== 'climb');
      return { w, p };
    };
    T('hold jump to grab: holding jump clings to a wall', () => {
      const on = jumpGrabWall(true), off = jumpGrabWall(false);
      if (on.p.state !== 'climb') return { pass: false, info: 'did not grab (off: ' + off.p.state + ')' };
      sim(on.w, on.p, 30, () => ({ right: true, jump: true }));
      return { pass: on.p.state === 'climb' && off.p.state !== 'climb', info: 'held on: ' + on.p.state + ', option off: ' + off.p.state };
    });
    T('hold jump to grab: letting go of jump lets go', () => {
      const { w, p } = jumpGrabWall(true);
      if (p.state !== 'climb') return { pass: false, info: 'did not grab' };
      sim(w, p, 2, () => ({ right: true }));
      return { pass: p.state === 'normal', info: p.state };
    });
    T('hold jump to grab: a wall jump stays a wall jump', () => {
      // in the air, touching the wall on the right, a jump press with nothing else held
      const kick = (keys) => {
        const w = mkWorld(wallRoom(), { jumpGrab: true }); const p = mkPlayer(w, 28, 20);
        p.x = 30 * C - p.w; p.vy = 0; p.facing = 1;
        sim(w, p, 8, () => Object.assign({ jump: true }, keys));
        return p;
      };
      const a = kick({}), b = kick({ grab: true });   // b, with the grab key: a climb jump (the setup works)
      return { pass: a.vx < 0 && a.stamina === P.STAMINA_MAX && b.stamina < P.STAMINA_MAX,
        info: 'vx ' + a.vx.toFixed(0) + ', stamina ' + a.stamina.toFixed(0) + ' (grab key: ' + b.stamina.toFixed(0) + ')' };
    });

    T('re-dash after crystal is kept', () => {
      // dash right into a crystal, press dash again right away (during the dash's cooldown):
      // the second dash must still happen
      const w = mkWorld(boxRoom(80, 30, 28, (x, y) => (x === 24 && y === 10 ? '+' : null)));
      const p = mkPlayer(w, 20, 10);
      p.y = 10 * C; p.dashes = 1;
      let dashes = 0, wasDash = false, got = false;
      sim(w, p, 60, f => ({ right: true, dash: f === 0 || f === 6 }), (f, q) => {
        if (q.state === 'dash' && !wasDash) dashes++;
        wasDash = q.state === 'dash';
        if (!w.room.objects[0].active) got = true;
      });
      return { pass: got && dashes === 2, info: (got ? 'crystal taken, ' : 'missed crystal, ') + dashes + ' dashes' };
    });

    const ledgeRoom = () => boxRoom(56, 22, 20, (x, y) => (y >= 20 && x > 20 ? ' ' : null));
    const leaveFrame = () => {
      const w = mkWorld(ledgeRoom()); const p = mkPlayer(w, 16, 19);
      let lf = -1;
      sim(w, p, 60, () => ({ right: true }), (f, q) => { if (lf < 0 && !q.groundAt(w.room, q.x, q.y)) { lf = f; return false; } });
      return lf;
    };
    const jumpAfterLeaving = (late) => {
      const lf = leaveFrame();
      const w = mkWorld(ledgeRoom()); const p = mkPlayer(w, 16, 19);
      let jumped = false;
      sim(w, p, lf + late + 10, f => ({ right: true, jump: f >= lf + late }), (f, q) => { if (q.vy < -100) jumped = true; });
      return jumped;
    };
    T('coyote time (3 frames)', () => {
      const ok = jumpAfterLeaving(3);
      return { pass: ok, info: ok ? 'jumped' : 'did not jump' };
    });
    T('no jump 10 frames late', () => {
      const late = jumpAfterLeaving(10);
      return { pass: !late, info: late ? 'jumped (coyote too long)' : 'fell, as expected' };
    });

    T('jump buffer', () => {
      const w0 = mkWorld(boxRoom(56, 22, 20)); const p0 = mkPlayer(w0, 10, 15);
      let land = -1;
      sim(w0, p0, 60, () => ({}), (f, q) => { if (land < 0 && q.groundAt(w0.room, q.x, q.y)) { land = f; return false; } });
      const w = mkWorld(boxRoom(56, 22, 20)); const p = mkPlayer(w, 10, 15);
      let jumped = false;
      sim(w, p, land + 12, f => ({ jump: f >= land - 3 }), (f, q) => { if (f > land && q.vy < -100) jumped = true; });
      return { pass: land > 0 && jumped, info: jumped ? 'jumped on landing' : 'no jump' };
    });

    T('spike direction rule', () => {
      const spikes = (x, y) => (y === 19 && x >= 10 && x <= 14 ? '^' : null);
      const w1 = mkWorld(boxRoom(56, 22, 20, spikes)); const p1 = mkPlayer(w1, 12, 16);
      sim(w1, p1, 40, () => ({}), () => !w1.dead);
      const w2 = mkWorld(boxRoom(56, 22, 20, spikes)); const p2 = mkPlayer(w2, 12, 19);
      p2.vy = -200; // standing inside the spike cell, but moving up and out
      sim(w2, p2, 1, () => ({}));
      return { pass: w1.dead && !w2.dead, info: 'in: ' + (w1.dead ? 'dead' : 'alive') + ', out: ' + (w2.dead ? 'dead' : 'alive') };
    });

    T('death square kills from every side, forgives its edge', () => {
      const deathAt = (cx, cy) => (x, y) => (x === cx && y === cy ? 'X' : null);
      const w1 = mkWorld(boxRoom(56, 22, 20, deathAt(20, 19))); const p1 = mkPlayer(w1, 16, 19);
      sim(w1, p1, 60, () => ({ right: true }), () => !w1.dead);            // walking into its side
      const w2 = mkWorld(boxRoom(56, 22, 20, deathAt(20, 19))); const p2 = mkPlayer(w2, 20, 15);
      sim(w2, p2, 60, () => ({}), () => !w2.dead);                         // falling onto it
      const w3 = mkWorld(boxRoom(56, 22, 20, deathAt(20, 16))); const p3 = mkPlayer(w3, 20, 19);
      sim(w3, p3, 60, f => ({ jump: f < 20 }), () => !w3.dead);            // jumping up into it
      const w4 = mkWorld(boxRoom(56, 22, 20, deathAt(21, 19))); const p4 = mkPlayer(w4, 20, 19);
      sim(w4, p4, 30, () => ({}));                                         // standing right next to it
      // DEATH_SQUARE_INSET into its cell is forgiven, one unit more is not
      const w5 = mkWorld(boxRoom(56, 22, 20, deathAt(21, 19))); const p5 = mkPlayer(w5, 20, 19);
      p5.x = 21 * C + P.DEATH_SQUARE_INSET - p5.w; sim(w5, p5, 30, () => ({}));
      const w6 = mkWorld(boxRoom(56, 22, 20, deathAt(21, 19))); const p6 = mkPlayer(w6, 20, 19);
      p6.x = 21 * C + P.DEATH_SQUARE_INSET - p6.w + 1; sim(w6, p6, 30, () => ({}));
      const st = [w1, w2, w3, w4, w5, w6].map(w => (w.dead ? 'dead' : 'alive'));
      return { pass: w1.dead && w2.dead && w3.dead && !w4.dead && !w5.dead && w6.dead, info: 'side, above, below, next to, grazing, 1 deeper: ' + st.join(', ') };
    });

    T('crystal refills dash', () => {
      const w = mkWorld(boxRoom(56, 22, 20, (x, y) => (x === 20 && y === 10 ? '+' : null)));
      const p = mkPlayer(w, 20, 10);
      p.dashes = 0;
      sim(w, p, 1, () => ({}));
      return { pass: p.dashes === 1, info: 'dashes ' + p.dashes };
    });

    T('spring launch ~7 rows', () => {
      const w = mkWorld(boxRoom(56, 22, 20, (x, y) => (x === 20 && y === 19 ? 'T' : null)));
      const p = mkPlayer(w, 20, 17);
      const floorY = 20 * C;
      let minBottom = Infinity;
      sim(w, p, 90, () => ({}), (f, q) => { minBottom = Math.min(minBottom, q.y + q.h); });
      const rows = (floorY - minBottom) / C;
      return { pass: rows >= 6 && rows <= 8.5, info: rows.toFixed(2) + ' rows' };
    });

    T('crumble block breaks', () => {
      const w = mkWorld(boxRoom(56, 22, 20, (x, y) => (y === 12 && x >= 10 && x <= 12 ? '%' : null)));
      const p = mkPlayer(w, 11, 11);
      let broke = -1;
      sim(w, p, 120, () => ({}), (f) => { if (broke < 0 && w.room.grid[12][11] === ' ') broke = f; });
      return { pass: broke > 15 && broke < 60, info: broke > 0 ? 'after ' + broke + ' frames' : 'did not break' };
    });

    // leaving a crumble block in the same step you touch it still sets it off (each case: one frame of contact)
    T('crumble block breaks when you jump off at once', () => {
      const floor = (x, y) => (y === 20 && x > 5 && x < 50 ? '%' : y > 20 ? ' ' : null);
      const wall = (x, y) => (x === 30 && y > 0 && y < 38 ? '%' : null);
      const hit = (room, x, y, set, script) => {
        const w = mkWorld(room), p = mkPlayer(w, x, y), o = room.objects.find(q => q.type === 'crumble');
        set(p); sim(w, p, 14, script); return o.state !== 'solid';
      };
      const onFloor = (script) => hit(boxRoom(56, 22, 20, floor), 10, 17, p => { p.vy = 100; }, script);
      const onWall = (script, vy) => hit(boxRoom(56, 40, 38, wall), 28, 20, p => { p.x = 30 * C - p.w; p.vy = vy || 0; p.facing = 1; }, script);
      const cases = {
        'jump': onFloor(f => ({ jump: f >= 2 })),
        'dash-jump': hit(boxRoom(56, 22, 20, floor), 10, 19, p => { p.y -= 3; p.vy = 100; }, f => ({ right: true, down: true, dash: f === 0, jump: f >= 1 })),
        'wall jump': onWall(() => ({ jump: true })),
        'grab jump': onWall(() => ({ jump: true, grab: true }), -60),
        'wall bounce': onWall(f => ({ up: true, dash: f === 0, jump: f >= 2 })),
      };
      const off = hit(boxRoom(56, 40, 38, wall), 20, 20, () => {}, () => ({ jump: true }));   // (not near it: stays)
      const bad = Object.keys(cases).filter(k => !cases[k]);
      return { pass: !bad.length && !off, info: bad.length ? 'stayed solid: ' + bad.join(', ') : off ? 'broke untouched' : Object.keys(cases).join(', ') };
    });
    // the reform animation is look only: the block is empty for the whole CRUMBLE_GONE time, then solid
    T('crumble block comes back', () => {
      const w = mkWorld(boxRoom(56, 22, 20, (x, y) => (y === 12 && x >= 10 && x <= 12 ? '%' : null)));
      const p = mkPlayer(w, 11, 11);
      let broke = -1, back = -1;
      sim(w, p, 260, () => ({}), (f) => {
        const t = w.room.grid[12][11];
        if (broke < 0 && t === ' ') broke = f;
        if (broke >= 0 && back < 0 && t === '%') back = f;
      });
      const want = Math.round(CFG.OBJ.CRUMBLE_GONE / DT);
      return { pass: broke > 0 && back > 0 && Math.abs(back - broke - want) <= 2, info: back > 0 ? 'gone for ' + (back - broke) + ' frames (want ' + want + ')' : 'did not come back' };
    });

    // ---------- moving platforms, side springs, keys, switch blocks ----------
    // a box room (floor from row 20) with extra cells: { 'x,y': ch }
    const roomWith = (cells) => boxRoom(56, 22, 20, (x, y) => cells[x + ',' + y] || null);
    // the same character at x0..x1, y0..y1
    const fill = (cells, ch, x0, x1, y0, y1) => {
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) cells[x + ',' + y] = ch;
      return cells;
    };
    const wideCells = () => fill(fill({}, '~', 10, 12, 12, 12), ':', 13, 20, 12, 12);   // 8 cells to the right
    const liftCells = () => fill(fill({}, '~', 10, 12, 14, 14), ':', 11, 11, 8, 13);    // 6 cells up

    T('moving platform carries you there and back', () => {
      const ride = (cells, cy) => {
        const w = mkWorld(roomWith(cells)); const p = mkPlayer(w, 11, cy);
        const m = w.room.movers[0], at = p.x - m.x;
        let off = 0, far = 0;
        sim(w, p, 170, () => ({}), () => {
          if (!p.onGround || p.y + p.h !== m.y || p.x - m.x !== at) off++;
          far = Math.max(far, Math.abs(m.x - m.x0) + Math.abs(m.y - m.y0));
        });
        return { off, far, dead: w.dead };
      };
      const a = ride(wideCells(), 11), b = ride(liftCells(), 13);
      return { pass: a.far === 8 * C && b.far === 6 * C && !a.off && !b.off && !a.dead && !b.dead,
        info: 'went ' + a.far + '/' + b.far + ', frames off it ' + a.off + '/' + b.off };
    });

    T('moving platform carries you hanging', () => {
      const w = mkWorld(roomWith(fill(fill({}, '~', 20, 20, 9, 12), ':', 21, 26, 9, 9)));
      const p = mkPlayer(w, 19, 10), m = w.room.movers[0];
      p.x = m.x - p.w;
      let off = 0, far = p.x;
      const x0 = p.x;
      sim(w, p, 90, () => ({ grab: true, right: true }), (f, q) => {
        if (f > 1 && (q.state !== 'climb' || q.x + q.w !== m.x)) off++;
        far = Math.max(far, q.x);
      });
      return { pass: !off && far - x0 >= 5 * C && !w.dead, info: 'carried ' + (far - x0) + ', frames off it ' + off };
    });

    T('jump off a moving platform gains speed', () => {
      const jump = (cells, cy) => {
        const w = mkWorld(roomWith(cells)); const p = mkPlayer(w, 11, cy);
        let vx = 0, vy = 0;
        sim(w, p, 60, f => ({ jump: f === 10 }), (f, q) => { if (f === 10) { vx = q.vx; vy = q.vy; } });
        const m = w.room.movers[0];
        return { vx, vy, back: !w.dead && p.y + p.h <= m.y };
      };
      const a = jump(wideCells(), 11), b = jump(liftCells(), 13), v = CFG.OBJ.MOVER_SPEED;
      return { pass: a.vx === v && a.vy === -P.JUMP_SPEED && b.vy === -P.JUMP_SPEED - v && b.back,
        info: 'vx ' + a.vx.toFixed(0) + ', up ' + (-b.vy).toFixed(0) + (b.back ? '' : ', sank into it') };
    });

    T('squeezed by a moving platform: dead', () => {
      const push = (wall) => {
        const cells = fill(fill({}, '~', 20, 21, 19, 19), ':', 22, 29, 19, 19);
        if (wall) fill(cells, '#', 30, 30, 1, 19);
        const w = mkWorld(roomWith(cells)); const p = mkPlayer(w, 28, 19);
        sim(w, p, 70, () => ({}), () => !w.dead);
        return { dead: w.dead, x: p.x };
      };
      const a = push(true), b = push(false);
      return { pass: a.dead && !b.dead && b.x >= 30 * C, info: 'wall: ' + (a.dead ? 'dead' : 'alive') + ', none: pushed to ' + b.x };
    });

    T('side spring throws you off, refills', () => {
      const hit = (dir) => {
        const wx = dir < 0 ? 30 : 10;
        const cells = fill({}, '#', wx, wx, 1, 19);
        cells[(wx + dir) + ',18'] = dir < 0 ? '(' : ')';
        const w = mkWorld(roomWith(cells)); const p = mkPlayer(w, wx + dir, 16);
        p.x = dir < 0 ? wx * C - p.w : (wx + 1) * C;
        p.dashes = 0; p.stamina = 0;
        let got = null;
        sim(w, p, 40, () => ({}), (f, q) => { if (q.vx !== 0) { got = [q.vx, q.vy, q.dashes, q.stamina]; return false; } });
        return got || [0, 0, 0, 0];
      };
      const l = hit(-1), r = hit(1);
      const ok = (g, d) => g[0] === d * P.SIDE_SPRING_H && g[1] === -P.SIDE_SPRING_V && g[2] === 1 && g[3] === P.STAMINA_MAX;
      // speed you already have that way and upward is added, speed against it is not taken off
      const add = (vx, vy) => { const w = mkWorld(roomWith({})), p = mkPlayer(w, 20, 10); p.vx = vx; p.vy = vy; p.sideBounce(1, w); return [p.vx, p.vy]; };
      const a = add(100, -50), b = add(-100, 50), H = P.SIDE_SPRING_H, V = P.SIDE_SPRING_V;
      const stacks = a[0] === H + 100 && a[1] === -V - 50 && b[0] === H && b[1] === -V;
      return { pass: ok(l, -1) && ok(r, 1) && stacks, info: '( vx ' + l[0] + ', ) vx ' + r[0] + ', dashes ' + l[2] + '/' + r[2] };
    });

    T('all keys open the locked doors', () => {
      const cells = fill({}, '=', 30, 30, 1, 19);
      cells['12,19'] = 'k'; cells['18,19'] = 'k';
      const w = mkWorld(roomWith(cells)); const p = mkPlayer(w, 8, 19);
      let early = null;
      sim(w, p, 200, () => ({ right: true }), () => {
        if (early === null && w.room.keysLeft === 1) early = w.room.grid[19][30];
      });
      return { pass: early === '=' && w.room.keysLeft === 0 && w.room.grid[5][30] === ' ' && p.x > 31 * C,
        info: 'after one key: ' + early + ', left ' + w.room.keysLeft + ', x ' + p.x };
    });

    T('dash swaps switch blocks, no trap', () => {
      const w = mkWorld(roomWith(fill(fill({}, 'B', 18, 23, 10, 10), 'A', 40, 40, 15, 15)));
      const p = mkPlayer(w, 20, 10);
      const solid = (cx, cy) => G.Physics.solidRect(w.room, cx * C, cy * C, C, C);
      const before = solid(40, 15) && !solid(20, 10);
      let waited = false;
      sim(w, p, 12, f => ({ right: true, dash: f === 0 }), () => { if (w.room.waits.length) waited = true; });
      return { pass: before && waited && !w.room.waits.length && !solid(40, 15) && solid(20, 10) && p.x > 24 * C,
        info: (waited ? 'waited, ' : 'did not wait, ') + 'x ' + p.x + ', B ' + (solid(20, 10) ? 'solid' : 'open') };
    });

    T('plain rooms have no new objects', () => {
      const r = boxRoom(56, 22, 20);
      return { pass: r.movers.length === 0 && !r.switches && r.keysLeft === 0 && !r.locks.length,
        info: 'movers ' + r.movers.length + ', switches ' + !!r.switches };
    });

    T('checker warns about loose parts', () => {
      const warns = (cells) => {
        const map = rowsOf(56, 22, (x, y) => cells[x + ',' + y] || (x === 2 && y === 2 ? '@' : ' '));
        return G.Level.validateRoom({ map }, 'r');
      };
      const bad = warns({ '10,5': '~', '20,8': ':', '30,9': '=' });
      const good = warns(Object.assign(wideCells(), { '30,9': '=', '31,9': 'k' }));
      return { pass: !bad.errors.length && bad.warnings.length === 3 && !good.errors.length && !good.warnings.length,
        info: bad.warnings.length + ' and ' + good.warnings.length + ' warnings' };
    });

    return results;
  }

  // ---------- scene ----------
  const scene = {
    enter(arg) {
      this.back = arg.back || 'title';
      this.optionsBack = arg.optionsBack || 'title';   // where the Options screen we came from goes back to
      this.results = run();
      const pass = this.results.filter(r => r.pass).length;
      const summary = 'SELFTEST ' + pass + '/' + this.results.length + (pass === this.results.length ? ' PASS' : ' FAIL');
      document.title = summary;
      const out = document.getElementById('selftest-out');
      if (out) out.textContent = summary + '\n' + this.results.map(r => (r.pass ? 'PASS ' : 'FAIL ') + r.name + ' : ' + r.info).join('\n');
      console.log(out ? out.textContent : summary);
    },
    update() {
      const inp = G.Input.state;
      if (inp.hit.back || inp.hit.confirm) G.Game.setScene(this.back === 'options' ? 'options' : 'title', { back: this.optionsBack });
    },
    draw() {
      const R = G.Render, K = CFG.COLORS;
      const pass = this.results.filter(r => r.pass).length;
      R.textCenter(1, 'SELF-TEST  ' + pass + '/' + this.results.length + ' passed', pass === this.results.length ? K.good : K.error);
      this.results.forEach((r, i) => {
        const row = 3 + i;
        R.text(1, row, r.pass ? 'ok  ' : 'FAIL', r.pass ? K.good : K.error);
        R.text(6, row, r.name.slice(0, 26), K.text);
        R.text(33, row, r.info.slice(0, 23), K.textDim);
      });
      R.textCenter(CFG.SCREEN_ROWS - 2, 'Esc back', K.textDim);
    },
  };
  G.Game.register('selftest', scene);

  return { run };
})();
