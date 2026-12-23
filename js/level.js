'use strict';
// Rooms are written as arrays of equal-length strings. This file checks them and turns
// them into runtime rooms (a grid of tiles plus a list of objects).
G.Level = (function () {
  const C = G.CFG.CELL;

  function tile(room, cx, cy) {
    if (cy < 0 || cy >= room.h || cx < 0 || cx >= room.w) return ' ';
    return room.grid[cy][cx];
  }

  // Moving platforms: each connected block of '~' is one (its bounding box), and a straight line of ':'
  // starting right beside it is its track: left/right of it, or else above/below it.
  // Returns { list: [{ cx, cy, cols, rows, ax: 'x'|'y'|'', line, n0, n1, box }], used: Set of 'x,y' }
  // (cells; n0/n1: track cells before and after it, line: the row or column the track is in; box:
  // the '~' cells really are a rectangle; used: the track cells that belong to a platform)
  function findMovers(map) {
    const at = (x, y) => (typeof map[y] === 'string' ? map[y][x] : undefined);
    const run = (x, y, dx, dy) => { let n = 0; while (at(x + dx * n, y + dy * n) === ':') n++; return n; };
    const seen = new Set(), used = new Set(), list = [];
    for (let y = 0; y < map.length; y++) {
      for (let x = 0; typeof map[y] === 'string' && x < map[y].length; x++) {
        if (map[y][x] !== '~' || seen.has(x + ',' + y)) continue;
        const cells = floodCells(x, y, (cx, cy) => at(cx, cy) === '~', seen);
        const xs = cells.map(c => c[0]), ys = cells.map(c => c[1]);
        const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
        const m = { cx: x0, cy: y0, cols: x1 - x0 + 1, rows: y1 - y0 + 1, ax: '', line: y0, n0: 0, n1: 0 };
        m.box = cells.length === m.cols * m.rows;
        const best = (ax, line, n0, n1) => { if (n0 + n1 > m.n0 + m.n1) Object.assign(m, { ax, line, n0, n1 }); };
        for (let r = y0; r <= y1; r++) best('x', r, run(x0 - 1, r, -1, 0), run(x1 + 1, r, 1, 0));
        if (!m.ax) for (let c = x0; c <= x1; c++) best('y', c, run(c, y0 - 1, 0, -1), run(c, y1 + 1, 0, 1));
        for (let i = 1; i <= m.n0; i++) used.add(m.ax === 'x' ? (x0 - i) + ',' + m.line : m.line + ',' + (y0 - i));
        for (let i = 1; i <= m.n1; i++) used.add(m.ax === 'x' ? (x1 + i) + ',' + m.line : m.line + ',' + (y1 + i));
        list.push(m);
      }
    }
    return { list, used };
  }

  // the cells touching (x, y) for which is(x, y) holds, itself included; seen: 'x,y' already taken
  function floodCells(x, y, is, seen) {
    const cells = [], stack = [[x, y]];
    seen.add(x + ',' + y);
    while (stack.length) {
      const [cx, cy] = stack.pop();
      cells.push([cx, cy]);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = cx + dx, ny = cy + dy, k = nx + ',' + ny;
        if (!seen.has(k) && is(nx, ny)) { seen.add(k); stack.push([nx, ny]); }
      }
    }
    return cells;
  }

  // Returns { errors: [], warnings: [] } for one room definition.
  function validateRoom(def, label) {
    const errors = [], warnings = [];
    label = label || 'room';
    if (!def || !Array.isArray(def.map) || def.map.length === 0) {
      errors.push(label + ': map is missing or empty');
      return { errors, warnings };
    }
    const w = typeof def.map[0] === 'string' ? def.map[0].length : 0;
    let spawns = 0, keys = 0, doors = 0;
    const tracks = [];
    def.map.forEach((row, y) => {
      if (typeof row !== 'string') { errors.push(label + ': row ' + y + ' is not text'); return; }
      if (row.length !== w) errors.push(label + ': row ' + y + ' is ' + row.length + ' wide, expected ' + w);
      for (let x = 0; x < row.length; x++) {
        const ch = row[x];
        if (!G.isLegend(ch)) errors.push(label + ": unknown character '" + ch + "' at column " + x + ', row ' + y);
        if (ch === '@') spawns++;
        else if (ch === 'k') keys++;
        else if (ch === '=') doors++;
        else if (ch === ':') tracks.push(x + ',' + y);
      }
    });
    const movers = findMovers(def.map);
    if (movers.list.some(m => !m.ax)) warnings.push(label + ': platform has no track');
    if (movers.list.some(m => !m.box)) warnings.push(label + ': platform is not a box');
    if (tracks.some(k => !movers.used.has(k))) warnings.push(label + ': track has no platform');
    if (doors && !keys) warnings.push(label + ': locked door has no key');
    if (spawns === 0) errors.push(label + ': no spawn (@)');
    if (spawns > 1) errors.push(label + ': ' + spawns + ' spawns (@), needs exactly 1');
    if (w < G.CFG.VIEW_COLS || def.map.length < G.CFG.VIEW_ROWS) {
      warnings.push(label + ': smaller than the screen (' + w + 'x' + def.map.length + ', screen is ' +
        G.CFG.VIEW_COLS + 'x' + G.CFG.VIEW_ROWS + ')');
    }
    return { errors, warnings };
  }

  function validateLevel(level) {
    const errors = [], warnings = [];
    if (!level || !Array.isArray(level.rooms) || level.rooms.length === 0) {
      errors.push((level && level.name || 'level') + ': has no rooms');
      return { errors, warnings };
    }
    level.rooms.forEach((r, i) => {
      const v = validateRoom(r, (level.name || 'level') + ' / room ' + (i + 1) + (r && r.name ? ' "' + r.name + '"' : ''));
      errors.push(...v.errors); warnings.push(...v.warnings);
    });
    return { errors, warnings };
  }

  // opts: { roomIndex, taken: Set of collectible ids already secured this run, ghost: Set of ids
  // collected before, doorOpen: the sealed door (D, level 20) is open, noDemos: no demo ghosts }
  function build(def, opts) {
    opts = opts || {};
    const map = def.map || [];
    const h = map.length;
    let w = 0;
    for (const r of map) w = Math.max(w, (r || '').length);
    const room = {
      def, name: def.name || '', w, h, pw: w * C, ph: h * C,
      bottomExit: !!def.bottomExit, grid: [], spawn: null, objects: [],
      movers: [], mt: 0,                                  // moving platforms and their clock
      flip: false, waits: [], switches: null, groupOf: null,   // switch blocks (A, B)
      keysLeft: 0, locks: [],                             // keys and the locked door cells (=)
    };
    const crumbleCells = [], doorCells = [], switchCells = [];
    for (let y = 0; y < h; y++) {
      const src = map[y] || '';
      const row = new Array(w);
      for (let x = 0; x < w; x++) {
        let ch = src[x] || ' ';
        if (!G.isLegend(ch)) ch = ' ';
        switch (ch) {
          case '@':
            if (!room.spawn) room.spawn = { cx: x, cy: y };
            ch = ' ';
            break;
          case '+':
            room.objects.push(G.Objects.crystal(x, y));
            ch = ' ';
            break;
          case 'T':
            room.objects.push(G.Objects.spring(x, y));
            ch = ' ';
            break;
          case 'F':
            room.objects.push(G.Objects.checkpoint(x, y));
            ch = ' ';
            break;
          case '*': {
            const id = (opts.roomIndex | 0) + ':' + x + ':' + y;
            if (!(opts.taken && opts.taken.has(id))) {
              room.objects.push(G.Objects.collectible(x, y, id, !!(opts.ghost && opts.ghost.has(id))));
            }
            ch = ' ';
            break;
          }
          case '%':
            crumbleCells.push([x, y]);
            break;
          case '~':                           // (platforms are not tiles: see below)
          case ':':
            ch = ' ';
            break;
          case '(':
          case ')':
            room.objects.push(G.Objects.sideSpring(x, y, ch === ')' ? 1 : -1));
            ch = ' ';
            break;
          case 'k':
            room.objects.push(G.Objects.key(x, y));
            room.keysLeft++;
            ch = ' ';
            break;
          case '=':
            room.locks.push([x, y]);
            break;
          case 'A':
          case 'B':
            switchCells.push([x, y]);
            break;
          case 'D':                           // solid while sealed, nothing once open
            doorCells.push([x, y]);
            if (opts.doorOpen) ch = ' ';
            break;
        }
        row[x] = ch;
      }
      room.grid.push(row);
    }
    // group touching crumble blocks so they fall together
    const seen = new Set();
    const isCrumble = (x, y) => y >= 0 && y < h && x >= 0 && x < w && room.grid[y][x] === '%';
    let crumbles = 0;
    for (const [sx, sy] of crumbleCells) {
      if (seen.has(sx + ',' + sy)) continue;
      room.objects.unshift(G.Objects.crumble(floodCells(sx, sy, isCrumble, seen)));
      crumbles++;
    }
    // platforms, drawn over their tracks (which are drawn first of all)
    const movers = findMovers(map).list;
    if (movers.length) {
      room.movers = movers.map(m => G.Objects.mover(m));
      room.objects.splice(crumbles, 0, ...room.movers);
      room.objects.unshift(G.Objects.tracks(movers));
    }
    // touching switch blocks of one letter are a group (they wait for you as one)
    if (switchCells.length) {
      room.switches = [];
      room.groupOf = {};
      for (const [sx, sy] of switchCells) {
        if (seen.has(sx + ',' + sy)) continue;
        const kind = room.grid[sy][sx];
        const same = (x, y) => y >= 0 && y < h && x >= 0 && x < w && room.grid[y][x] === kind;
        const cells = floodCells(sx, sy, same, seen);
        for (const [x, y] of cells) room.groupOf[y * w + x] = room.switches.length;
        room.switches.push({ kind, cells });
      }
      room.objects.unshift(G.Objects.switches(room));
    }
    if (doorCells.length) {
      // its label goes below it, where the shaft it closes opens up; a door in the floor has it above
      const x0 = Math.min(...doorCells.map(c => c[0])), x1 = Math.max(...doorCells.map(c => c[0]));
      const floor = def.secret && def.secret.edge === 'bottom', rows = doorCells.map(c => c[1]);
      let ly = floor ? Math.min(...rows) - 3 : Math.max(...rows) + 1;   // (the label's row)
      while (!floor && ly < h - 2 && (room.grid[ly][x0 - 1] !== ' ' || room.grid[ly][x1 + 1] !== ' ')) ly++;
      room.door = G.Objects.door(doorCells, !!opts.doorOpen, ly - 0.5);
      room.objects.push(room.door);
    }
    if (!room.spawn) room.spawn = { cx: 2, cy: Math.max(0, h - 3) };
    room.exits = findExits(room);
    // level 10's ghosts showing a move (built-in levels only, js/demo.js)
    if (def.demos && G.Demo && !opts.noDemos) room.objects.push(...G.Demo.objects(def));
    return room;
  }

  // Openings in the room's edges: [{ side: left|right|top|bottom, a, b }] (cell range along the edge).
  // Leaving through any of them goes to the next room.
  function findExits(room) {
    const out = [];
    if (!room.w || !room.h) return out;
    const open = (x, y) => { const t = room.grid[y][x]; return t === ' ' || t === '-'; };
    const scan = (side, n, at) => {
      let s = -1;
      for (let i = 0; i <= n; i++) {
        const o = i < n && at(i);
        if (o && s < 0) s = i;
        else if (!o && s >= 0) { out.push({ side, a: s, b: i - 1 }); s = -1; }
      }
    };
    scan('left', room.h, (y) => open(0, y));
    scan('right', room.h, (y) => open(room.w - 1, y));
    scan('top', room.w, (x) => open(x, 0));
    if (room.bottomExit) scan('bottom', room.w, (x) => open(x, room.h - 1));
    return out;
  }

  // Player top-left position for standing in cell (cx, cy).
  function spawnPos(room, cx, cy) {
    const P = G.CFG.P;
    return { x: cx * C + Math.floor((C - P.W) / 2), y: cy * C + C - P.H };
  }

  // Where a room's collectibles are, as 'column:row'. Kept per map: the level select and the sealed
  // door count every level's on every frame. (A changed room gets a new map array, in the editor too.)
  const starsOf = new WeakMap();
  function mapStars(map) {
    let out = starsOf.get(map);
    if (!out) {
      out = [];
      map.forEach((row, y) => { for (let x = 0; x < row.length; x++) if (row[x] === '*') out.push(x + ':' + y); });
      starsOf.set(map, out);
    }
    return out;
  }
  // the ids (room:column:row) of a level's collectibles
  function collectibleIds(level) {
    const out = [];
    (level.rooms || []).forEach((r, i) => { if (r.map) for (const at of mapStars(r.map)) out.push(i + ':' + at); });
    return out;
  }
  const countCollectibles = (level) => collectibleIds(level).length;
  // how many of them are in saved progress (ids of collectibles that are no longer there don't count)
  function countCollected(level, progress) {
    const have = new Set((progress && progress.collected) || []);
    return collectibleIds(level).filter(id => have.has(id)).length;
  }

  function emptyRoomDef(name) {
    const W = G.CFG.VIEW_COLS, H = G.CFG.VIEW_ROWS;
    const map = [];
    for (let y = 0; y < H; y++) {
      let row = '';
      for (let x = 0; x < W; x++) {
        const edge = y === 0 || y >= H - 2 || x === 0 || (x === W - 1 && y < H - 6);
        row += edge ? '#' : ' ';
      }
      map.push(row);
    }
    map[H - 3] = map[H - 3].slice(0, 3) + '@' + map[H - 3].slice(4);
    return { name: name || '', map };
  }

  // A copy of a room without what belongs to its level: collectibles, hints, signs, demo ghosts, the
  // sealed door and its secret way out. flip: turned left to right as well.
  const TURNED = { '<': '>', '>': '<', '(': ')', ')': '(' };
  function bare(def, flip) {
    const out = { name: def.name || '', map: def.map.map((row) => {
      const r = row.replace(/\*/g, ' ').replace(/D/g, '#');
      return flip ? Array.from(r, c => TURNED[c] || c).reverse().join('') : r;
    }) };
    if (def.bottomExit) out.bottomExit = true;
    return out;
  }
  const mirror = (def) => bare(def, true);

  return { bare, mirror, tile, validateRoom, validateLevel, build, findExits, findMovers, spawnPos, collectibleIds, countCollectibles, countCollected, emptyRoomDef };
})();

// The game's own levels: their keys (progress, multiplayer), what is unlocked, the secret level.
//   G.TEST_LEVELS       the main levels (js/levels/main.js): { id, name, rooms }
//   G.SECRET_LEVEL      The Gauntlet (same file)
//   G.COMMUNITY_LEVELS  players' levels that come with the game (js/levels/community.js)
// "Beaten" always means a best time: a run without assists, started in the first room.
G.Levels = (function () {
  const PAGE = 10;                                    // levels on a page of the level select
  const main = () => G.TEST_LEVELS || [];
  const community = () => G.COMMUNITY_LEVELS || [];
  const secretLevel = () => G.SECRET_LEVEL || null;
  // Progress is kept under the id, so a level can be renamed (a level reworked a lot gets a new id).
  const key = (lv) => 'b:' + lv.id;
  const communityKey = (lv) => 'u:' + lv.id;
  const isSecret = (lv) => !!lv && (lv.of || lv) === secretLevel();   // (its mirrored one too)
  const beaten = (lv) => G.Progress.get(key(lv)).best != null;
  // a main level opens once the one before it is beaten; a rebuilt level's old id (`was`) counts here
  // too, so what a player has opened stays open
  const passed = (lv) => beaten(lv) || (!!lv.was && G.Progress.get('b:' + lv.was).best != null);
  const unlocked = (i) => i <= 0 || passed(main()[i - 1]) || passed(main()[i]);
  const gauntletVisible = () => !!secretLevel() && (!!G.Progress.get(key(secretLevel())).opened || beaten(secretLevel()));
  // Mirror levels: every main level (and The Gauntlet) turned left to right, open once the normal one
  // is beaten. { id, name, rooms, of: the normal level }, made when first needed; key 'x:<id>'.
  // Rooms left out of them (level id -> room indexes): the sloppy test player couldn't do them that way round.
  const NO_MIRROR = { l08b: [1], l11b: [1] };
  const canMirror = (lv, i) => !(NO_MIRROR[lv.id] || []).includes(i);
  const mirrors = new WeakMap();
  function mirrorOf(lv) {
    let m = mirrors.get(lv);
    if (!m) { m = { id: lv.id, name: lv.name, of: lv, rooms: lv.rooms.filter((r, i) => canMirror(lv, i)).map(G.Level.mirror) }; mirrors.set(lv, m); }
    return m;
  }
  const mirrorKey = (lv) => 'x:' + lv.id;
  const allowed = (lv) => (lv && lv.of ? beaten(lv.of) : isSecret(lv) ? gauntletVisible() : main().includes(lv) ? unlocked(main().indexOf(lv)) : true);
  // "3. Walls", "21. The Gauntlet"
  function title(lv) {
    if (lv.of) return title(lv.of) + ' (mirror)';
    const i = isSecret(lv) ? main().length : main().indexOf(lv);
    return (i >= 0 ? (i + 1) + '. ' : '') + lv.name;
  }
  // The sealed door in the last level opens when every main level is beaten and every collectible
  // in them is found. It stays open after that.
  function secret() {
    const list = main();
    const r = { beaten: 0, levels: list.length, stars: 0, allStars: 0, opened: gauntletVisible() };
    for (const lv of list) {
      const pr = G.Progress.get(key(lv));
      if (pr.best != null) r.beaten++;
      r.stars += G.Level.countCollected(lv, pr);
      r.allStars += G.Level.countCollectibles(lv);
    }
    r.ready = r.opened || (r.beaten >= r.levels && r.stars >= r.allStars);
    return r;
  }
  function open() { if (secretLevel()) G.Progress.update(key(secretLevel()), (pr) => { pr.opened = true; }); }
  // the first main level that is open and not beaten yet (then The Gauntlet, once found), or null
  function next() {
    const lv = main().find((l, i) => unlocked(i) && !beaten(l));
    if (lv) return lv;
    return gauntletVisible() && !beaten(secretLevel()) ? secretLevel() : null;
  }
  // any of the game's levels by its key, or null
  function byKey(k) {
    if (typeof k !== 'string') return null;
    const s = secretLevel();
    if (k.startsWith('x:')) {
      const lv = main().concat(s || []).find(l => mirrorKey(l) === k);
      return lv ? mirrorOf(lv) : null;
    }
    return main().find(l => key(l) === k) || (s && key(s) === k ? s : null) || community().find(l => communityKey(l) === k) || null;
  }
  const keyOf = (lv) => (lv.of ? mirrorKey(lv) : community().includes(lv) ? communityKey(lv) : key(lv));
  return { PAGE, mirrorOf, mirrorKey, canMirror, key, keyOf, communityKey, isSecret, beaten, unlocked, allowed, title, secret, gauntletVisible, open, next, byKey };
})();

// Collision helpers shared by everything that moves.
G.Physics = (function () {
  const C = G.CFG.CELL;
  const P = G.CFG.P, O = G.CFG.OBJ;
  // is the switch block at (cx, cy) solid now? A until the first dash, then B, and so on; a group
  // that turned solid around you waits until you are out of it
  function switchSolid(room, cx, cy, t) {
    if ((t === 'B') !== !!room.flip) return false;
    return !(room.waits && room.waits.length && room.waits.includes(room.groupOf[cy * room.w + cx]));
  }
  // skip: a moving platform to leave out
  function solidRect(room, x, y, w, h, skip) {
    const x0 = Math.floor(x / C), x1 = Math.floor((x + w - 1) / C);
    const y0 = Math.floor(y / C), y1 = Math.floor((y + h - 1) / C);
    for (let cy = y0; cy <= y1; cy++) {
      if (cy < 0 || cy >= room.h) continue;
      const row = room.grid[cy];
      for (let cx = x0; cx <= x1; cx++) {
        if (cx < 0 || cx >= room.w) continue;
        const t = row[cx];
        // (D: the sealed door, only in the map while it's sealed; =: a locked door, until the keys are taken)
        if (t === '#' || t === '%' || t === 'D' || t === '=') return true;
        if ((t === 'A' || t === 'B') && switchSolid(room, cx, cy, t)) return true;
      }
    }
    const movers = room.movers;
    if (movers) {
      for (let i = 0; i < movers.length; i++) {
        const m = movers[i];
        if (m !== skip && x < m.x + m.w && x + w > m.x && y < m.y + m.h && y + h > m.y) return true;
      }
    }
    return false;
  }
  // Is there a jump-through platform whose top edge is exactly pixel row yRow, under [x, x+w)?
  function oneWayAt(room, x, w, yRow) {
    if (((yRow % C) + C) % C !== 0) return false;
    const cy = yRow / C;
    if (cy < 0 || cy >= room.h) return false;
    const x0 = Math.floor(x / C), x1 = Math.floor((x + w - 1) / C);
    const row = room.grid[cy];
    for (let cx = x0; cx <= x1; cx++) {
      if (cx >= 0 && cx < room.w && row[cx] === '-') return true;
    }
    return false;
  }
  function overlap(ax, ay, aw, ah, bx, by, bw, bh) {
    return ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by;
  }

  // ---------- moving platforms ----------
  // where a platform is on its track at time t: off (units from its start) and v (units a second)
  function moverAt(m, t) {
    const v = O.MOVER_SPEED, wait = O.MOVER_WAIT, span = m.len0 + m.len1;
    if (!span) return { off: 0, v: 0 };
    const go = span / v;
    // it starts at its place in the map, going right/down if there is track there
    let u = (t + (m.len1 > 0 ? m.len0 / v : go + wait)) % (2 * (go + wait));
    if (u < go) return { off: v * u - m.len0, v };
    u -= go;
    if (u < wait) return { off: m.len1, v: 0 };
    u -= wait;
    if (u < go) return { off: m.len1 - v * u, v: -v };
    return { off: -m.len0, v: 0 };
  }
  // put every platform where it is at room.mt (so room.mt is all there is to their state)
  function placeMovers(room) {
    for (const m of room.movers) {
      const s = moverAt(m, room.mt), off = Math.round(s.off);
      m.x = m.x0 + (m.ax === 'x' ? off : 0); m.y = m.y0 + (m.ax === 'y' ? off : 0);
      m.vx = m.ax === 'x' ? s.v : 0; m.vy = m.ax === 'y' ? s.v : 0;
    }
  }
  // move the player unit by unit, stopping at anything solid but platform `skip`; true if all the way
  function shift(room, p, dx, dy, skip) {
    for (let i = Math.abs(dx); i > 0; i--) {
      const s = Math.sign(dx);
      if (solidRect(room, p.x + s, p.y, p.w, p.h, skip)) return false;
      p.x += s;
    }
    for (let i = Math.abs(dy); i > 0; i--) {
      const s = Math.sign(dy);
      if (solidRect(room, p.x, p.y + s, p.w, p.h, skip) || (s > 0 && oneWayAt(room, p.x, p.w, p.y + p.h))) return false;
      p.y += s;
    }
    return true;
  }
  // squeezed: a few units to the side of the platform's way still gets you free (only a corner caught)
  function slipOut(room, p, sideways) {
    for (let i = 1; i <= P.CORNER_CORRECT; i++) {
      for (const j of [-i, i]) {
        const x = p.x + (sideways ? 0 : j), y = p.y + (sideways ? j : 0);
        if (!solidRect(room, x, y, p.w, p.h)) { p.x = x; p.y = y; return true; }
      }
    }
    return false;
  }
  // One step of the platforms (from Player.update, before the player moves): they carry a player
  // who stands on one or hangs on its side, push one who is in the way, and kill one with no room.
  function advance(room, dt, p, world) {
    const movers = room.movers;
    placeMovers(room);
    // who rides which, before anything moves
    let ride = null;
    for (const m of movers) {
      const on = p.state === 'climb'
        ? (p.facing > 0 ? p.x + p.w === m.x : p.x === m.x + m.w) && p.y < m.y + m.h && p.y + p.h > m.y
        : p.vy >= 0 && p.y + p.h === m.y && p.x < m.x + m.w && p.x + p.w > m.x;
      if (on) { ride = m; break; }
    }
    for (const m of movers) { m.px = m.x; m.py = m.y; }
    room.mt += dt;
    placeMovers(room);
    if (ride) {
      if (shift(room, p, ride.x - ride.px, ride.y - ride.py, ride) && (ride.vx || ride.vy)) {
        p.liftX = ride.vx; p.liftY = ride.vy; p.liftT = O.LIFT_TIME;
      }
    }
    for (const m of movers) {
      if (!overlap(p.x, p.y, p.w, p.h, m.x, m.y, m.w, m.h)) continue;
      const mx = m.x - m.px, my = m.y - m.py;
      if (!mx && !my) continue;
      // out on the side it is moving toward
      const dx = mx > 0 ? m.x + m.w - p.x : mx < 0 ? m.x - (p.x + p.w) : 0;
      const dy = my > 0 ? m.y + m.h - p.y : my < 0 ? m.y - (p.y + p.h) : 0;
      // (with the invincibility assist you stay where you are until it leaves)
      if (!shift(room, p, dx, dy, m) && !slipOut(room, p, !!mx) && !world.settings.invincible) { p.die(world); return; }
    }
  }

  // ---------- switch blocks ----------
  const inGroup = (g, p) => g.cells.some(([x, y]) => overlap(p.x, p.y, p.w, p.h, x * C, y * C, C, C));
  // a dash swaps them; a group that turns solid where you are waits until you have left it
  function swap(room, p) {
    room.flip = !room.flip;
    const kind = room.flip ? 'B' : 'A', waits = [];
    room.switches.forEach((g, i) => { if (g.kind === kind && inGroup(g, p)) waits.push(i); });
    room.waits = waits;
  }
  function settle(room, p) { room.waits = room.waits.filter(i => inGroup(room.switches[i], p)); }

  return { solidRect, oneWayAt, overlap, moverAt, placeMovers, advance, swap, settle };
})();
