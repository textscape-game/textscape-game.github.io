'use strict';
// Main loop, scene switching, and the play session (rooms, death/respawn, transitions, stats).

G.Play = (function () {
  const CFG = G.CFG, C = CFG.CELL, K = CFG.COLORS, P = CFG.P;
  const S = { t: 0, debug: false };
  const COUNTS = { dash: 'dashes', jump: 'jumps', spring: 'springs', crystal: 'crystals' };   // world.count() -> G.Stats
  // lifetime counts: not from editor playtests or assisted runs
  const counted = () => !S.fromEditor && !S.run.assisted;

  function makeWorld() {
    const w = {
      room: null, player: null, fx: null, settings: G.Settings,
      // (There are no freeze frames since 1.7: neither a dash nor a crystal pauses the game, so the
      // timer runs the same with Screen shake on or off.)
      shake(amt, dur) {
        if (!G.Settings.screenShake) return;   // Options > Screen shake (dashes, deaths, springs)
        S.shake.amt = Math.max(S.shake.amt, amt); S.shake.t = Math.max(S.shake.t, dur || 0.15);
      },
      // you are about to die: a mode or plugin may stop it (not when you asked for it with retry)
      guard: () => !S.givingUp && hook('guard'),
      onDeath(p) {
        S.run.deaths++;
        S.run.roomDeaths++;
        S.still = 0;
        S.deathT = P.DEATH_TIME;
        const y = Math.min(p.y + p.h / 2, S.room.ph - 4);
        S.fx.death(p.x + p.w / 2, y, S.fx.myColors(p.color(w)), S.fx.worn('death'));   // (your death effect: Cosmetics)
        w.shake(3, 0.25);
        if (counted()) G.Stats.add('deaths');
        check({ sinceSpawn: S.spawnT });
        G.Stats.flush();
        hook('death');
      },
      warp() { S.rush = 0.35; },   // (through a portal: the camera hurries after you)
      // the player and the objects report what you did (achievements, lifetime counts)
      count(what) {
        if (what === 'dash') S.run.dashes++;
        else if (what === 'jump') S.run.jumps++;
        if (counted()) G.Stats.add(COUNTS[what]);
      },
      // a checkpoint flag was touched: respawn there while in this room
      checkpoint(o) {
        S.checkpoint = { ri: S.roomIndex, cx: o.cx, cy: o.cy };
        for (const q of S.room.objects) if (q.type === 'checkpoint') q.on = q === o;
      },
      secure(id) {
        S.run.secured.add(id);
        if (!saves() || S.run.assisted) return;   // (with assists it counts for this run only)
        G.Progress.update(S.key, (pr) => { if (!pr.collected.includes(id)) pr.collected.push(id); });
        if (S.room.door && builtin() && G.Levels.secret().ready) S.room.door.unseal(w);   // the last one was in this very room
        check();
      },
    };
    return w;
  }

  const builtin = () => typeof S.key === 'string' && S.key.startsWith('b:');

  // Achievements, on events only (never every frame). more: what only this event knows.
  function check(more) {
    let run = null;
    if (!S.fromEditor) {   // (nothing from a playtest counts)
      const lv = G.Levels.byKey(S.key), r = S.run;
      run = Object.assign({
        index: lv === S.level && saves() ? G.TEST_LEVELS.indexOf(lv) : -1, clean: !r.assisted && !r.midStart, finished: false,
        time: r.time, deaths: r.deaths, dashes: r.dashes, jumps: r.jumps, got: r.secured.size, total: r.total,
        roomDeaths: r.roomDeaths, still: S.still, sinceSpawn: null,
      }, more);
    }
    for (const c of G.Cosmetics.check(run)) S.run.unlocked.push(c);
  }
  // standing still and being with someone don't come with an event: looked at once a second
  function checkIdle(dt) {
    S.idleT += dt;
    if (S.idleT < 1) return;
    S.idleT = 0;
    const others = G.Net && G.Net.othersIn(S.netKey, S.roomIndex);
    if ((S.still >= 60 && !G.Cosmetics.earned('afk')) || (others && others.length && !G.Cosmetics.earned('together'))) check();
  }

  // ---------- modes ----------
  // The climb, patch runs and races are a run with a `mode` (enter's arg.mode); ghosts, race
  // results and the like are `plugins`, which look at every run. Both are objects with any of these
  // functions, called with S (G.Play.state) first; where it says "true", returning true means it took
  // care of it, and neither the others nor the game do anything:
  //   start(S)              a run begins (S.level, S.key, S.run are set; S.room and S.player not yet)
  //   room(S, i, fresh)     room i was built, S.player is in it (fresh: false when back after a death)
  //   update(S, dt)         after every step, also while a room change slides past or you are dead
  //   death(S)              you just died
  //   respawn(S)   true     the death animation is over: called on every step until something happens
  //   guard(S)     true     you are about to die: true stops it (out of a pit you are thrown back up;
  //                         anywhere else it's asked again on the next step, while you still touch it)
  //   retry(S)     true     the retry key, or Retry room in the pause menu (also while dead)
  //   finish(S, res) true   out of the last room, before anything is saved (res: see finishLevel)
  //   done(S, res)          the same after saving (res.newBest, res.best); not in the editor
  //   stop(S)               the run is over: finished, quit, or another one begins
  //   under(S, R, a), over(S, R, a)   draw in the room with R.cell, R.label..., behind the players /
  //                         in front of everything (a: how far between two steps, for smooth movement)
  //   screen(S, R)          draw on the screen grid, over the HUD
  // Only for a mode:
  //   settings(S)           the settings the player and the room run with (world.settings) instead of
  //                         G.Settings: Object.assign({}, G.Settings, { airDashes: 2 }). Asked on every
  //                         step: keep one object and change it. They don't mark the run as assisted
  //   view(S)               { flip: upside down, ink: a color for everything, dark: { r: cells, a: 0..1 } }
  //   hud(S)                { left, right }: other text for the top line
  //   busy(S)               true while it reads the keys itself (a choice): no chat and no emotes then
  //   noProgress: true      best times, collectibles and unlocks are left alone
  //   after: 'name'         the scene shown after the last room instead of 'stats'
  //   again: 'Start again'  the pause menu's name for Retry room
  //   noRetry: true         there is no retry: the pause menu and the keys bar don't offer it
  //   leave(S), leaveLabel  where the pause menu's Quit goes, and its name
  // S.hold = seconds: you stand still and the clock waits (a countdown).
  const plugins = [];
  function hook(name, ...args) {
    for (const m of S.mods || []) if (m[name] && m[name](S, ...args) === true) return true;
    return false;
  }
  // the run is over for good: a menu, the editor, or the next run
  function quit() {
    if (!S.live) return;
    S.live = false;
    hook('stop');
  }
  const saves = () => !S.fromEditor && !(S.mode && S.mode.noProgress);
  const rules = () => (S.mode && S.mode.settings && S.mode.settings(S)) || G.Settings;
  function giveUp() { S.givingUp = true; S.player.die(S.world); S.givingUp = false; }

  // arg: { level, key, startRoom, fromEditor, spawnAt: {cx, cy}, netKey, mode }
  function enter(arg) {
    if (arg.resume) return;
    quit();
    S.mode = arg.mode || null;
    S.mods = (S.mode ? [S.mode] : []).concat(plugins);
    S.live = true; S.hold = 0; S.roomIndex = -1;
    S.level = arg.level;
    S.key = arg.key;
    S.fromEditor = !!arg.fromEditor;
    S.spawnRoom = arg.startRoom || 0;
    S.spawnAt = arg.spawnAt || null;
    // multiplayer: players with the same netKey see each other
    S.netKey = arg.netKey || (G.Net ? G.Net.levelKey(S.level, S.key) : null);
    S.run = {
      time: 0, deaths: 0, secured: new Set(), assisted: G.assistActive(), own: G.assistActive(), chaos: false, total: G.Level.countCollectibles(S.level),
      midStart: S.spawnRoom > 0,   // e.g. joined a friend in room 3: no best time
      dashes: 0, jumps: 0, roomDeaths: 0,
      unlocked: [],                // cosmetics earned during this run
    };
    S.still = 0; S.idleT = 0;
    S.ghost = new Set(S.fromEditor ? [] : (G.Progress.get(S.key).collected || []));
    S.fx = new G.Particles();
    if (G.Net) S.fx.rec = G.Net.recordFx;   // online: the others see your dust, dashes and deaths
    S.fx.lookNow = () => S.player.color(S.world);
    S.world = makeWorld();
    S.world.fx = S.fx;
    S.shake = { t: 0, amt: 0 }; S.trans = null; S.deathT = 0; S.done = false;
    S.checkpoint = null;
    hook('start');
    loadRoom(S.spawnRoom);
    showCard();
  }

  // "room 2/3: name" banner when entering a room, plus the room's hint lines (if any)
  function showCard() {
    const n = S.level.rooms.length;
    let text = n > 1 ? 'room ' + (S.roomIndex + 1) + '/' + n : '';
    if (S.room.name) text += (text ? ': ' : '') + S.room.name;
    S.card = text ? { text, t: 2.4 } : null;
    const hint = S.room.def.hint;
    S.hint = Array.isArray(hint) && hint.length ? { lines: hint.slice(0, 2).map(String), t: 7 } : null;
  }
  // {jump} {dash} {grab} -> the player's current keys
  function fillKeys(s) {
    return s.replace(/\{(jump|dash|grab|retry|left|right|up|down)\}/g, (m, a) => G.Binds.first(a));
  }

  function loadRoom(i) {
    const fresh = i !== S.roomIndex;
    if (fresh) S.run.roomDeaths = 0;
    S.spawnT = null;   // seconds since you came back from a death (respawn() starts it)
    S.roomIndex = i;
    if (S.checkpoint && S.checkpoint.ri !== i) S.checkpoint = null;   // it only lasts while you're in its room
    const room = G.Level.build(S.level.rooms[i], {
      roomIndex: i, taken: S.run.secured, ghost: S.ghost,
      doorOpen: builtin() && G.Levels.secret().ready,   // (level 20's sealed door)
    });
    const cp = S.checkpoint;
    if (cp) for (const o of room.objects) if (o.type === 'checkpoint' && o.cx === cp.cx && o.cy === cp.cy) o.on = true;
    const sp = cp || ((S.spawnAt && i === S.spawnRoom) ? S.spawnAt : room.spawn);
    const pos = G.Level.spawnPos(room, sp.cx, sp.cy);
    const p = new G.Player(pos.x, pos.y);
    S.world.settings = rules();
    S.world.room = room;
    S.world.player = p;
    const m = p.maxDashes(S.world);
    p.dashes = m === Infinity ? 1 : m;
    S.room = room; S.player = p;
    S.near = room.def.tall ? room.objects.map(reach) : null;
    S.fx.clear(); S.rush = 0;
    const c = camTarget();
    S.camX = c.x; S.camY = c.y;
    S.prevCamX = c.x; S.prevCamY = c.y;
    G.Stats.flush();
    hook('room', i, fresh);
  }

  // A room with `tall: true` (the climb's tower) is far higher than the screen: only the objects near
  // you move. reach(o): [top, bottom] in world units (without a place of its own: always near)
  const NEAR = 40 * C;
  function reach(o) {
    const ys = o.cells ? o.cells.map(c => c[1] * C) : typeof o.y === 'number' && o.type !== 'mover' ? [o.y] : null;
    return ys ? [Math.min(...ys), Math.max(...ys)] : [-Infinity, Infinity];
  }

  // back after a death: the same room again, with your respawn effect (under the wipe as it lifts)
  function respawn() {
    loadRoom(S.roomIndex);
    comeBack();
  }
  function comeBack() {
    S.spawnT = 0;
    const p = S.player;
    S.fx.spawn(p.x + p.w / 2, p.y + p.h - C / 2, S.fx.myColors(), S.fx.worn('spawn'));
  }

  function camTarget() {
    const p = S.player, r = S.room;
    const vw = CFG.VIEW_COLS * C, vh = CFG.VIEW_ROWS * C;
    let x = p.exactX + p.w / 2 - vw / 2, y = p.exactY + p.h / 2 - vh / 2;
    x = r.pw <= vw ? (r.pw - vw) / 2 : G.clamp(x, 0, r.pw - vw);
    y = r.ph <= vh ? (r.ph - vh) / 2 : G.clamp(y, 0, r.ph - vh);
    return { x, y };
  }

  function update() {
    const inp = G.Input.state;
    const dt = CFG.DT;
    // where things were before this step (drawing blends toward where they end up)
    S.prevCamX = S.camX; S.prevCamY = S.camY;
    S.player.savePrev();
    for (const m of S.room.movers) { m.px = m.x; m.py = m.y; }   // (they stand while you're dead)
    S.fx.savePrev();
    S.t += dt;
    if (S.card) { S.card.t -= dt; if (S.card.t <= 0) S.card = null; }
    if (S.hint) { S.hint.t -= dt; if (S.hint.t <= 0) S.hint = null; }
    if (inp.hit.pause) {
      if (S.fromEditor) { quit(); G.Editor.returnFromPlaytest(S.roomIndex); return; }
      G.Game.setScene('pause');
      return;
    }
    if (G.Admin.key({ back: 'pause', quick: true })) return;   // (an admin's key: the panel, and straight back here)
    G.Admin.play(S);                                          // (and the hammer's and the moves')
    if (inp.hit.debug) S.debug = !S.debug;
    for (const ev of inp.events) if (!ev.repeat) G.Binds.noteKey(ev.code);   // the bar shows the keys you use
    if (inp.hit.chat && G.Net && G.Net.connected && !(S.mode && S.mode.busy && S.mode.busy(S))) G.Net.chatPrompt();
    if (!S.done && !(S.hold > 0)) S.run.time += dt;
    if (G.assistActive()) S.run.assisted = S.run.own = true;
    if (!S.done && counted()) G.Stats.add('time', dt);

    if (S.trans) {
      S.trans.t += dt / S.trans.dur;
      if (S.trans.type === 'wipe' && !S.trans.midDone && S.trans.t >= 0.5) { S.trans.midDone = true; S.trans.mid(); }
      if (S.trans && S.trans.t >= 1) S.trans = null;   // (mid() can start another level: the secret door)
      S.fx.update(dt);
      hook('update', dt);
      return;
    }
    if (S.shake.t > 0) { S.shake.t -= dt; if (S.shake.t <= 0) S.shake.amt = 0; }

    S.world.settings = G.Passes.rules(rules(), S);   // (an admin's effects, online)
    const sdt = dt * S.world.settings.speed;
    const p = S.player;
    if (S.hold > 0) {   // (a countdown)
      S.hold = Math.max(0, S.hold - dt);
      S.fx.update(dt);
      hook('update', dt);
      return;
    }
    if (inp.hit.retry) {
      if (hook('retry')) return;
      if (p.state !== 'dead') giveUp();
    }
    if ((inp.hit.prevRoom || inp.hit.nextRoom) && p.state !== 'dead' && !S.mode) {
      const n = S.level.rooms.length;
      const ni = (S.roomIndex + (inp.hit.nextRoom ? 1 : -1) + n) % n;
      S.run.assisted = S.run.own = true;
      startWipe(() => { loadRoom(ni); check(); });
      return;
    }

    const bx = p.x, by = p.y;
    if (p.state === 'dead') {
      S.deathT -= sdt;
      if (S.deathT <= 0 && !hook('respawn')) startWipe(respawn);
      if (S.player !== p) return;   // (a mode began another run)
    } else {
      if (S.spawnT != null) S.spawnT += sdt;
      if (G.Passes.frozen()) p.hang(); else p.update(sdt, G.Passes.keys(inp), S.world);   // (an admin's doing, online)
    }
    if (S.near) {
      const at = p.y, list = S.room.objects, near = S.near;
      for (let i = 0; i < list.length; i++) if (near[i][1] > at - NEAR && near[i][0] < at + NEAR) list[i].update(sdt, S.world);
    } else for (const o of S.room.objects) o.update(sdt, S.world);
    S.fx.update(sdt);
    if (p.state !== 'dead') checkBounds();
    if (S.rush > 0) S.rush -= sdt;
    const c = camTarget(), k = 1 - Math.exp(-sdt * (S.rush > 0 ? 22 : 7));
    S.camX += (c.x - S.camX) * k;
    S.camY += (c.y - S.camY) * k;
    // without any input or movement (a key held or pressed, or the @ going anywhere)
    const busy = p.state === 'dead' || p.x !== bx || p.y !== by || inp.events.length > 0 || Object.values(inp.held).some(Boolean);
    S.still = busy ? 0 : S.still + dt;
    checkIdle(dt);
    hook('update', dt);
  }

  function checkBounds() {
    const p = S.player, r = S.room;
    if (p.y > r.ph) {
      if (r.bottomExit || hiddenExit(0, 1)) return exitRoom(0, 1);
      if (!S.world.settings.invincible) p.die(S.world);
      if (p.state === 'dead') return;
      p.y = r.ph - p.h; p.remY = 0; p.vy = -330; p.state = 'normal'; p.refillDash(S.world);   // (invincible, or a guard)
      return;
    }
    const cx = p.x + p.w / 2;
    if (cx < 0) return exitRoom(-1, 0);
    if (cx > r.pw) return exitRoom(1, 0);
    if (p.y + p.h < 0) return exitRoom(0, -1);
  }

  function exitRoom(dx, dy) {
    for (const o of S.room.objects) if (o.type === 'collectible' && o.state === 'follow') o.secure(S.world);
    if (hiddenExit(dx, dy)) return findGauntlet();
    const next = S.roomIndex + 1;
    if (next >= S.level.rooms.length) return finishLevel();
    const old = { room: S.room, player: S.player, camX: S.camX, camY: S.camY };
    loadRoom(next);
    showCard();
    S.trans = { type: 'slide', t: 0, dur: 0.4, dx, dy, old };
    check();
  }

  // A room's hidden way out, e.g. secret: { edge: 'bottom', from: 40, to: 44 } (cells along that edge):
  // behind level 20's sealed door, and it leads to the secret level.
  function hiddenExit(dx, dy) {
    const h = S.room.def.secret, p = S.player;
    if (!h || !builtin() || !G.SECRET_LEVEL) return false;
    if (h.edge !== (dx < 0 ? 'left' : dx > 0 ? 'right' : dy < 0 ? 'top' : 'bottom')) return false;
    const at = Math.floor((dx ? p.y + p.h / 2 : p.x + p.w / 2) / C);
    return at >= h.from && at <= h.to;
  }
  function findGauntlet() {
    G.Levels.open();
    S.done = true;
    startWipe(() => enter({ level: G.SECRET_LEVEL, key: G.Levels.key(G.SECRET_LEVEL), startRoom: 0 }));
  }

  function startWipe(mid) {
    S.trans = { type: 'wipe', t: 0, dur: 0.45, mid, midDone: false };
  }

  function finishLevel() {
    S.done = true;
    const res = {
      name: S.level.name, time: S.run.time, deaths: S.run.deaths,
      got: S.run.secured.size, total: S.run.total, assisted: S.run.assisted, chaos: S.run.chaos && !S.run.own, midStart: S.run.midStart, key: S.key,
    };
    if (S.fromEditor) {
      quit();
      G.Editor.returnFromPlaytest(S.roomIndex, 'Level complete in ' + G.fmtTime(res.time) + ', deaths ' + res.deaths);
      return;
    }
    if (hook('finish', res)) { quit(); return; }
    if (G.Net) G.Net.event({ k: 'finish', ln: res.name, time: res.time, deaths: res.deaths, assisted: res.assisted || res.midStart });
    const own = G.Levels.byKey(S.key), i = own ? G.TEST_LEVELS.indexOf(own) : -1;
    if (own) res.name = i >= 0 || own.of || G.Levels.isSecret(own) ? G.Levels.title(own) : own.name;
    const nextLv = i >= 0 ? G.TEST_LEVELS[i + 1] : null, wasOpen = !nextLv || G.Levels.unlocked(i + 1);
    if (saves()) G.Progress.update(S.key, (pr) => {
      pr.cleared = true;
      if (!res.assisted && !res.midStart && (pr.best == null || res.time < pr.best)) { pr.best = res.time; res.newBest = true; }
      res.best = pr.best;
      res.everGot = G.Level.countCollected(S.level, pr);
    });
    if (!wasOpen && G.Levels.unlocked(i + 1)) res.opened = G.Levels.title(nextLv);   // the stats screen names the level this run unlocked
    if (i >= 0 && saves() && !res.assisted && !res.midStart && !res.deaths) G.Stats.markFlawless(S.key);
    hook('done', res);
    check({ finished: true });   // (after the progress: achievements look at it)
    G.Stats.flush();
    res.unlocked = S.run.unlocked;   // cosmetics this run earned: the stats screen names them
    quit();
    G.Game.setScene((S.mode && S.mode.after) || 'stats', res);
  }

  function retryRoom() {
    if (hook('retry')) return;
    if (S.player && S.player.state !== 'dead') giveUp();
  }

  const YOU = {};   // (your @ is a new one in every room: what you wear goes on swinging)
  function draw() {
    const R = G.Render;
    if (!S.room) return;
    // blend between steps only while the game runs (behind the pause menu it stands still)
    const a = G.Game.scene === 'play' ? G.Game.alpha : 1;
    const camX = S.prevCamX + (S.camX - S.prevCamX) * a, camY = S.prevCamY + (S.camY - S.prevCamY) * a;
    let ox = 0, oy = 0;
    if (S.shake.amt > 0) {
      ox = (Math.random() * 2 - 1) * S.shake.amt * R.ux();
      oy = (Math.random() * 2 - 1) * S.shake.amt * R.uy() * 0.6;
    }
    const v = (S.mode && S.mode.view && S.mode.view(S)) || {};
    const hooks = { under: (q) => hook('under', R, q), over: (q) => hook('over', R, q) };
    const base = { flip: v.flip, ink: v.ink, world: S.world, time: S.t, clock: S.t + a * CFG.DT, who: YOU, exits: G.Settings.showExits, others: G.Net && G.Net.othersIn(S.netKey, S.roomIndex) };
    if (S.trans && S.trans.type === 'slide') {
      const t = Math.min(1, S.trans.t), e = t * t * (3 - 2 * t);
      const W = R.viewW(), H = R.viewH(), o = S.trans.old;
      R.drawWorld(Object.assign({}, base, { room: o.room, camX: o.camX, camY: o.camY, ox: -S.trans.dx * e * W, oy: -S.trans.dy * e * H, player: o.player, alpha: 1, exits: false, others: null }));
      R.drawWorld(Object.assign({}, base, { room: S.room, camX: S.camX, camY: S.camY, ox: S.trans.dx * (1 - e) * W, oy: S.trans.dy * (1 - e) * H, player: S.player, fx: S.fx, alpha: 1 }, hooks));
      ox = S.trans.dx * (1 - e) * W; oy = S.trans.dy * (1 - e) * H;
    } else {
      R.drawWorld(Object.assign({}, base, { room: S.room, camX, camY, ox, oy, player: S.player, fx: S.fx, alpha: a }, hooks));
    }
    if (v.dark) {
      const p = S.player, slide = S.trans && S.trans.type === 'slide';
      R.clipView();
      R.setView(slide ? S.camX : camX, slide ? S.camY : camY, ox, oy);
      R.drawDark(p.drawX(a) + p.w / 2, p.drawY(a) + p.h / 2, v.dark.r, v.dark.a, v.flip);
      R.ctx.restore();
    }
    if (G.Settings.counter && G.Settings.counterAt === 'above' && !S.trans) drawCounterAbove(camX, camY, ox, oy, a, v.flip);
    if (S.trans && S.trans.type === 'wipe') R.drawWipe(S.trans.t, S.t);
    const wiping = S.trans && S.trans.type === 'wipe';
    const banner = (row, text, color, fade) => {
      text = text.slice(0, CFG.VIEW_COLS - 2);
      const w = text.length + 4, col = Math.floor((CFG.VIEW_COLS - w) / 2);
      R.fillCells(col, row, w, 1, G.bgA(0.8 * fade));
      R.textCenter(row, text, color, fade);
    };
    if (S.card && !wiping) banner(CFG.VIEW_TOP + 1, S.card.text, K.text, Math.min(1, S.card.t / 0.6, (2.4 - S.card.t) / 0.25));
    if (S.hint && !wiping && G.Settings.showHints) {
      const fade = Math.min(1, S.hint.t / 0.8, (7 - S.hint.t) / 0.4);
      S.hint.lines.forEach((l, i) => banner(CFG.VIEW_TOP + 2 + i, fillKeys(l), K.accent, fade));
    }
    drawHud();
    hook('screen', R);
    if (S.debug) drawDebug();
  }

  // ---------- the dash / grab-jump counter (Options > Display) ----------
  // Dashes and grab jumps left: in a corner of the play area all the time, or above you for a
  // moment (COUNTER_SHOW seconds) after a dash or a grab jump.
  function counterParts(words) {
    const p = S.player, w = S.world;
    const num = (n) => [n === Infinity ? 'inf' : String(n), n > 0 ? K.accent : K.textDim];
    const d = num(p.dashesLeft(w)), g = num(p.grabJumpsLeft(w));
    return words ? [['dash ', K.textDim], d, ['   grab ', K.textDim], g] : [d, [' | ', K.textDim], g];
  }
  function drawCounterCorner() {
    const R = G.Render, at = G.Settings.counterAt;
    const parts = counterParts(true), len = parts.reduce((n, q) => n + q[0].length, 0);
    let row = at[0] === 't' ? CFG.VIEW_TOP : CFG.VIEW_TOP + CFG.VIEW_ROWS - 1;
    if (at === 'br' && G.Net && G.Net.connected) row--;   // (the online tag is in that corner)
    let col = at[1] === 'l' ? 1 : CFG.VIEW_COLS - 1 - len;
    R.fillCells(col - 1, row, len + 2, 1, K.bg);   // (solid: a room's walls showing through made it hard to read)
    for (const [t, c] of parts) { R.text(col, row, t, c); col += t.length; }
  }
  // above the @ (small, like the name tags online), fading out at the end
  function drawCounterAbove(camX, camY, ox, oy, a, flip) {
    const p = S.player, R = G.Render;
    if (p.countT <= 0 || p.state === 'dead') return;
    const fade = Math.min(1, p.countT / CFG.COUNTER_FADE);
    R.clipView(flip);
    R.setView(camX, camY, ox, oy);
    R.label(p.drawX(a) + p.w / 2, p.drawY(a) - 1.5 - C, counterParts(false), fade, 0.6);   // (where name tags go)
    R.ctx.restore();
  }

  // ---------- the bar at the bottom: the keys you play with (Options > Display) ----------
  // Each action shows the key you last pressed for it (G.Binds.shown), in the primary color.
  function drawBar() {
    const R = G.Render, b = G.Binds, cols = CFG.VIEW_COLS;
    let parts = S.fromEditor
      ? [['Esc', 'back to editor'], [b.shown('retry'), 'retry'], ['F1', 'debug']]
      : [[b.moveKeys(), 'move'], [b.shown('jump'), 'jump'], [b.shown('dash'), 'dash'], [b.shown('grab'), 'grab'], [b.shown('retry'), 'retry'], ['Esc', 'pause']];
    parts = parts.filter(q => q[0] && !(q[1] === 'retry' && S.mode && S.mode.noRetry));   // (an action with no key)
    const width = (list) => list.reduce((n, q) => n + q[0].length + 1 + q[1].length, 0) + 2 * (list.length - 1);
    while (parts.length > 1 && width(parts) > cols) parts.pop();   // long key names: drop the last ones
    let col = Math.max(0, Math.floor((cols - width(parts)) / 2));
    const row = CFG.SCREEN_ROWS - 1;
    for (const [key, word] of parts) {
      R.text(col, row, key, K.accent);
      R.text(col + key.length + 1, row, word, K.textDim);
      col += key.length + 1 + word.length + 2;
    }
  }

  function drawHud() {
    const R = G.Render;
    const cols = CFG.VIEW_COLS, other = (S.mode && S.mode.hud && S.mode.hud(S)) || {};
    let right = 'deaths ' + S.run.deaths;
    if (S.run.total) right += '  * ' + S.run.secured.size + '/' + S.run.total;
    if (G.Settings.showTimer) right += '  ' + G.fmtTime(S.run.time);
    const own = !S.fromEditor && G.Levels.byKey(S.key) === S.level;   // (the game's own levels show their number)
    let left = (S.fromEditor ? 'TEST ' : '') + (own ? G.Levels.title(S.level) : S.level.name);
    const n = S.level.rooms.length;
    if (n > 1) left += '  room ' + (S.roomIndex + 1) + '/' + n;
    if (other.left != null) left = other.left;
    if (other.right != null) right = other.right;
    const maxLeft = cols - right.length - 4;
    if (left.length > maxLeft) left = left.slice(0, Math.max(0, maxLeft - 1)) + '~';
    R.text(1, 0, left, K.textDim);
    R.textRight(cols - 1, 0, right, S.run.assisted ? K.warn : K.text);
    if (G.Settings.showBar) drawBar();
    if (G.Settings.counter && G.Settings.counterAt !== 'above') drawCounterCorner();
    if (G.Net) G.Net.drawHud(S);
  }

  function drawDebug() {
    const R = G.Render, p = S.player;
    const lines = [
      'state ' + p.state + (p.onGround ? ' ground' : '') + (p.slide ? ' slide' : ''),
      'pos ' + p.x + ',' + p.y + '  cell ' + Math.floor(p.cx / C) + ',' + Math.floor(p.cy / C),
      'vel ' + p.vx.toFixed(0) + ',' + p.vy.toFixed(0),
      'dashes ' + (p.maxDashes(S.world) === Infinity ? 'inf' : p.dashes) + '  stamina ' + p.stamina.toFixed(0),
      'fps ' + G.Game.fps.toFixed(0) + '  room ' + (S.roomIndex + 1) + '/' + S.level.rooms.length + '  [ ] skip',
    ];
    R.fillCells(1, 2, 34, lines.length, G.bgA(0.85));
    lines.forEach((l, i) => R.text(1, 2 + i, l, K.good));
    R.setView(S.camX, S.camY, 0, 0);
    R.clipView();
    R.debugRect(p.x, p.y, p.w, p.h, '#ff00ff');
    R.ctx.restore();
  }

  // to a menu (pause, the stats screen...): the lifetime counts are saved
  function leave() { G.Stats.flush(); }

  return {
    enter, update, draw, retryRoom, giveUp, leave, quit, plugins,
    // run.assisted: nothing is recorded. own: by the player's own assists; chaos: by an admin's effects,
    // which everyone in the game has (js/passes.js): races and party games rank those runs as usual
    ownAssist: (run) => run.assisted && (run.own || !run.chaos),
    get state() { return S; },
  };
})();

G.Game = (function () {
  const scenes = {};
  let scene = null, sceneName = '';
  let last = 0, acc = 0, fps = 60, fpsT = 0, fpsN = 0;
  let alpha = 1;   // how far we are between the last two simulation steps (0..1), for drawing
  let error = null;

  function register(name, obj) { scenes[name] = obj; }

  function setScene(name, arg) {
    if (!scenes[name]) throw new Error('unknown scene ' + name);
    if (scene && scene.leave) scene.leave(name);
    sceneName = name;
    scene = scenes[name];
    if (scene.enter) scene.enter(arg || {});
  }

  function showError(e) {
    error = e;
    console.error(e);
    try { document.title = 'ERROR: ' + (e && e.message ? e.message : e); } catch (_) { /* ignore */ }
  }

  function frame(now) {
    let dt = (now - last) / 1000;
    last = now;
    if (!(dt >= 0)) dt = 0;
    if (dt > 0.25) dt = 0.25;
    acc += dt;
    fpsT += dt; fpsN++;
    if (fpsT >= 0.5) { fps = fpsN / fpsT; fpsT = 0; fpsN = 0; }
    try {
      let n = 0;
      while (acc >= G.CFG.DT && n < G.CFG.MAX_STEPS) {
        G.Input.step();
        if (G.Party) G.Party.update(G.CFG.DT);   // races: the invitation can be answered anywhere
        scene.update();
        acc -= G.CFG.DT;
        n++;
      }
      if (n >= G.CFG.MAX_STEPS) acc = 0;
      alpha = G.clamp(acc / G.CFG.DT, 0, 1);
      if (G.Net) G.Net.tick(dt);
      draw();
    } catch (e) {
      showError(e);
    }
    if (error) {
      const R = G.Render;
      R.fillCells(0, 0, G.CFG.VIEW_COLS, 2, '#300');
      R.text(0, 0, 'Error: ' + String(error.message || error).slice(0, 48), G.CFG.COLORS.error);
      R.text(0, 1, 'See the browser console (F12) for details.', G.CFG.COLORS.text);
    }
    requestAnimationFrame(frame);
  }

  function draw() {
    G.Render.clear();
    scene.draw();
    if (G.Passes) G.Passes.draw();       // an admin's big letters
    if (G.UI && G.UI.drawOverlay) G.UI.drawOverlay();   // text box (chat etc.) on top of any scene
  }

  function boot() {
    G.loadSettings();
    G.Cosmetics.check();   // achievements earned by progress from before (or a new achievement)
    G.Binds.load();
    G.Render.init(document.getElementById('screen'));
    G.builtinProblems = [];
    [].concat(G.TEST_LEVELS, G.SECRET_LEVEL || [], G.CHASE_LEVELS || [], G.COMMUNITY_LEVELS || []).forEach((lv) => {
      const v = G.Level.validateLevel(lv);
      G.builtinProblems.push(...v.errors);
    });
    G.builtinProblems.forEach((e) => console.error('[level check] ' + e));
    if (window.matchMedia) G.UI.phoneCheck(window.matchMedia);   // a phone: say that it needs a keyboard
    G.Move.start();   // saves brought from the old address (#move=...): the title screen asks
    G.Share.start();  // a link to a level (#level=...): the title screen asks
    const fromLogin = G.Cloud.start();   // back from logging in with Discord (#cloud=...): Options shows how it went

    const q = new URLSearchParams(location.search);
    if (q.has('selftest')) {
      setScene('selftest');
    } else if (fromLogin) {
      setScene('options', { back: 'title', cloud: true });
    } else if (q.has('room') && !q.has('level') && scenes.multi) {
      setScene('multi', { back: 'title', join: q.get('room'), on: q.get('on') || '' });   // an invite link: join that game (on: which server)
    } else if (q.has('level') && G.devLocal()) {   // (testing, on local pages only: on the website it would skip the locks)
      const all = [].concat(G.TEST_LEVELS, G.SECRET_LEVEL || [], G.CHASE_LEVELS || []);
      const li = G.clamp(parseInt(q.get('level'), 10) || 0, 0, all.length - 1);
      const lv = all[li];
      const ri = G.clamp(parseInt(q.get('room'), 10) || 0, 0, lv.rooms.length - 1);
      setScene('play', { level: lv, key: G.Levels.keyOf(lv), startRoom: ri });
    } else if (q.has('scene')) {
      const s = q.get('scene');
      if (s === 'editor') {
        const l = G.Custom.list()[0] || G.Custom.create(null, 'New level');
        setScene('editor', { levelId: l.id, roomIdx: 0 });
      } else if (s === 'select-edit') setScene('select', { mode: 'edit' });
      else if (scenes[s]) setScene(s, { mode: 'play' });
      else setScene('title');
    } else {
      setScene('title');
    }
    // optional warm-up (?frames=N) simulates N steps right away, e.g. for screenshots
    const warm = Math.min(600, parseInt(q.get('frames'), 10) || 0);
    for (let i = 0; i < warm; i++) { G.Input.step(); scene.update(); }
    draw();
    last = performance.now();
    requestAnimationFrame(frame);
  }

  // run n simulation steps right now (used by automated checks)
  function step(n) {
    for (let i = 0; i < (n || 1); i++) { G.Input.step(); if (G.Party) G.Party.update(G.CFG.DT); scene.update(); }
    alpha = 1;
    draw();
  }

  return {
    register, setScene, boot, showError, step,
    get scene() { return sceneName; },
    get current() { return scene; },
    get fps() { return fps; },
    get alpha() { return alpha; },
  };
})();

G.Game.register('play', G.Play);

window.addEventListener('error', (e) => { if (G.Game) G.Game.showError(e.error || e.message); });
window.addEventListener('DOMContentLoaded', () => {
  try { G.Game.boot(); } catch (e) { G.Game.showError(e); }
});
