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
        const min = (a) => a.reduce((p, q) => Math.min(p, q)), max = (a) => a.reduce((p, q) => Math.max(p, q));   // (Math.min(...a) breaks on huge lists)
        const x0 = min(xs), x1 = max(xs), y0 = min(ys), y1 = max(ys);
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

  // ---------- the numbers of single cells ----------
  // Some cells have a number besides their letter: which portals are linked (O: two with the same one),
  // how strong the wind is (u { }: 1 to 9) and the group of a key or a key door (k =: 1 to 9). A room has them in
  //   nums: [[x, y, n, len], ...]      the number n for the len cells from (x, y) to the right (left out: 1 cell)
  // No entry: a portal without a link, wind of the normal force, a key or a door of group 1. Never read nums directly: it can come from anyone.
  const LINKS = 99, FORCES = 9, GROUPS = 9, MAX_NUMS = 4000, WIND = G.CFG.OBJ.WIND_FORCE;
  const windy = (ch) => ch === 'u' || ch === '{' || ch === '}', keyed = (ch) => ch === 'k' || ch === '=';
  const numMax = (ch) => (ch === 'O' ? LINKS : windy(ch) ? FORCES : keyed(ch) ? GROUPS : 0);   // (0: cells without a number)
  const numStd = (ch) => (windy(ch) ? WIND : keyed(ch) ? 1 : 0);                               // what no entry means
  // -> Map 'x,y' -> n, only of cells that can have one
  function readNums(def) {
    const out = new Map(), int = Number.isInteger;
    if (!def || !Array.isArray(def.nums) || !Array.isArray(def.map)) return out;
    let left = 1e5;                             // (cells looked at: thousands of long runs over each other would take seconds)
    for (const q of def.nums.slice(0, MAX_NUMS)) {
      if (!Array.isArray(q)) continue;
      const [x, y, n] = q, len = q.length > 3 ? q[3] : 1, row = int(y) && y >= 0 ? def.map[y] : null;
      if (typeof row !== 'string' || !int(x) || x < 0 || !int(n) || n < 1 || !int(len)) continue;
      const end = Math.min(row.length, x + len);
      if (end > x && (left -= end - x) < 0) break;
      for (let i = x; i < end; i++) if (n <= numMax(row[i])) out.set(i + ',' + y, n);
    }
    return out;
  }
  // the other way: rows (texts, or arrays of characters) and get(x, y) -> n or nothing => nums, or undefined if there are none
  function writeNums(rows, get) {
    const out = [];
    for (const wind of [false, true]) {                      // (wind last: with too many entries, that is what's lost)
      for (let y = 0; y < rows.length; y++) {
        let run = null;
        for (let x = 0; x < rows[y].length; x++) {
          const ch = rows[y][x], max = numMax(ch), n = max && windy(ch) === wind ? get(x, y) : 0;
          if (!(n >= 1 && n <= max) || n === numStd(ch)) { run = null; continue; }
          if (run && run[2] === n) { run[3] = (run[3] || 1) + 1; continue; }
          if (out.length >= MAX_NUMS) return out;
          out.push(run = [x, y, n]);
        }
      }
    }
    return out.length ? out : undefined;
  }
  // put them on a definition (or take the field away)
  function setNums(def, nums) { if (nums) def.nums = nums; else delete def.nums; return def; }
  const cleanNums = (def) => { const m = readNums(def); return m.size ? writeNums(def.map, (x, y) => m.get(x + ',' + y)) : undefined; };
  // { link: [[x, y], ...] } of a room's portals; 0: those without a link
  function findPortals(def) {
    const out = {}, nums = readNums(def);
    def.map.forEach((row, y) => { if (typeof row === 'string') for (let x = row.indexOf('O'); x >= 0; x = row.indexOf('O', x + 1)) { const n = nums.get(x + ',' + y) || 0; (out[n] = out[n] || []).push([x, y]); } });
    return out;
  }
  // Levels made while 2.0 was being built had portals 1, 2 and 3 as letters, and bridges (_): turned into
  // O and thin floors here, in place
  function modern(def) {
    if (!def || !Array.isArray(def.map) || !def.map.some(r => /[123_]/.test(r))) return false;
    const nums = readNums(def), old = {};
    def.map.forEach((r, y) => String(r).replace(/[123]/g, (c, x) => { old[x + ',' + y] = +c; return c; }));
    def.map = def.map.map(r => String(r).replace(/[123]/g, 'O').replace(/_/g, '-'));
    setNums(def, writeNums(def.map, (x, y) => old[x + ',' + y] || nums.get(x + ',' + y)));
    return true;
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
    let spawns = 0;
    const nums = readNums(def), keys = new Set(), doors = new Set(), group = (x, y) => nums.get(x + ',' + y) || 1;
    let ports = 0;
    const tracks = [];
    def.map.forEach((row, y) => {
      if (typeof row !== 'string') { errors.push(label + ': row ' + y + ' is not text'); return; }
      if (row.length !== w) errors.push(label + ': row ' + y + ' is ' + row.length + ' wide, expected ' + w);
      for (let x = 0; x < row.length; x++) {
        const ch = row[x];
        if (!G.isLegend(ch)) errors.push(label + ": unknown character '" + ch + "' at column " + x + ', row ' + y);
        if (ch === '@') spawns++;
        else if (ch === 'k') keys.add(group(x, y));
        else if (ch === '=') doors.add(group(x, y));
        else if (ch === ':') tracks.push(x + ',' + y);
        else if (ch === 'O') ports++;
      }
    });
    if (ports && !errors.length) {
      const links = findPortals(def), alone = Object.keys(links).reduce((a, n) => a + (+n && links[n].length === 2 ? 0 : links[n].length), 0);
      if (alone) warnings.push(label + (alone > 1 ? ': ' + alone + ' portals have no link' : ': a portal has no link'));
    }
    const movers = findMovers(def.map);
    if (movers.list.some(m => !m.ax)) warnings.push(label + ': platform has no track');
    if (movers.list.some(m => !m.box)) warnings.push(label + ': platform is not a box');
    if (tracks.some(k => !movers.used.has(k))) warnings.push(label + ': track has no platform');
    const groups = new Set([...keys, ...doors]).size > 1;
    for (const n of [...doors].sort()) if (!keys.has(n)) warnings.push(label + ': key door ' + (groups || n > 1 ? n + ' ' : '') + 'has no key');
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
      keysLeft: 0, locks: [], lockOf: null,               // keys, the key door cells (=): [x, y, group], and the group per cell (null: all 1)
      // (only in rooms that have them:) cursor blocks (c, C) and their beat
      cursors: null, cursorOf: null, beat: 0, lit: true, curWaits: [],
      force: null,                                        // the wind's force per cell (null: it's the normal one everywhere)
    };
    const nums = readNums(def), crumbleCells = [], doorCells = [], switchCells = [], cursorCells = [], windCells = [];
    let ports = false;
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
            room.objects.push(G.Objects.key(x, y, nums.get(x + ',' + y) || 1));
            room.keysLeft++;
            ch = ' ';
            break;
          case '=':
            room.locks.push([x, y, nums.get(x + ',' + y) || 1]);
            if (nums.has(x + ',' + y)) (room.lockOf = room.lockOf || {})[y * w + x] = nums.get(x + ',' + y);
            break;
          case 'A':
          case 'B':
            switchCells.push([x, y]);
            break;
          case 'c':
          case 'C':
            cursorCells.push([x, y]);
            break;
          case 'u':
          case '{':
          case '}':
            windCells.push([x, y]);
            break;
          case 'O':
            ports = true;
            ch = ' ';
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
    // the text blocks: their rules are in G.Physics (blow, tick, warp)
    if (cursorCells.length) {
      room.cursors = [];
      room.cursorOf = {};
      for (const [sx, sy] of cursorCells) {
        if (seen.has(sx + ',' + sy)) continue;
        const kind = room.grid[sy][sx];
        const cells = floodCells(sx, sy, (x, y) => y >= 0 && y < h && x >= 0 && x < w && room.grid[y][x] === kind, seen);
        for (const [x, y] of cells) room.cursorOf[y * w + x] = room.cursors.length;
        room.cursors.push({ kind, cells });
      }
      room.objects.unshift(G.Objects.cursors(room));
    }
    if (windCells.length) {
      if (nums.size) { room.force = new Uint8Array(w * h).fill(WIND); for (const [x, y] of windCells) room.force[y * w + x] = nums.get(x + ',' + y) || WIND; }
      room.objects.unshift(G.Objects.wind(room, windCells));
    }
    const links = ports ? findPortals(def) : {};
    for (const n in links) room.objects.push(G.Objects.portal(+n, links[n]));   // (last: where you come out, nothing else has looked at yet)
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
    const open = (x, y) => { const t = room.grid[y][x]; return t === ' ' || t === '-' || t === 'u' || t === '{' || t === '}'; };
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
  const TURNED = { '<': '>', '>': '<', '(': ')', ')': '(', '{': '}', '}': '{' };
  function bare(def, flip) {
    const out = { name: def.name || '', map: def.map.map((row) => {
      const r = row.replace(/\*/g, ' ').replace(/D/g, '#');
      return flip ? Array.from(r, c => TURNED[c] || c).reverse().join('') : r;
    }) };
    if (def.bottomExit) out.bottomExit = true;
    const nums = readNums(def);
    return setNums(out, nums.size ? writeNums(out.map, (x, y) => nums.get((flip ? out.map[y].length - 1 - x : x) + ',' + y)) : undefined);
  }
  const mirror = (def) => bare(def, true);

  return { MAX_NUMS, numMax, numStd, readNums, writeNums, setNums, cleanNums, findPortals, modern, bare, mirror, tile, validateRoom, validateLevel, build, findExits, findMovers, spawnPos, collectibleIds, countCollectibles, countCollected, emptyRoomDef };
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
  const chase = () => G.CHASE_LEVELS || [];           // (the Extras page: chases and the like; key 's:<id>')
  const secretLevel = () => G.SECRET_LEVEL || null;
  // Progress is kept under the id, so a level can be renamed (a level reworked a lot gets a new id).
  const key = (lv) => 'b:' + lv.id;
  const communityKey = (lv) => 'u:' + lv.id;
  const chaseKey = (lv) => 's:' + lv.id;
  const isSecret = (lv) => !!lv && (lv.of || lv) === secretLevel();   // (its mirrored one too)
  const beaten = (lv) => G.Progress.get(key(lv)).best != null;
  // a main level opens once the one before it is beaten; a rebuilt level's old id (`was`) counts here
  // too, so what a player has opened stays open
  const passed = (lv) => beaten(lv) || (!!lv.was && G.Progress.get('b:' + lv.was).best != null);
  const unlocked = (i) => i <= 0 || passed(main()[i - 1]) || passed(main()[i]);
  // an extra level opens once main level number `after` is beaten (10 if it doesn't say)
  const extraAfter = (lv) => main()[(lv.after || PAGE) - 1];
  const extraOpen = (lv) => { const n = lv.after || PAGE; return passed(main()[n - 1]) || (n < main().length && passed(main()[n])); };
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
  const allowed = (lv) => (lv && lv.of ? beaten(lv.of) : isSecret(lv) ? gauntletVisible() : chase().includes(lv) ? extraOpen(lv) : main().includes(lv) ? unlocked(main().indexOf(lv)) : true);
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
    return main().find(l => key(l) === k) || (s && key(s) === k ? s : null) || community().find(l => communityKey(l) === k) || chase().find(l => chaseKey(l) === k) || null;
  }
  const keyOf = (lv) => (lv.of ? mirrorKey(lv) : community().includes(lv) ? communityKey(lv) : chase().includes(lv) ? chaseKey(lv) : key(lv));
  return { PAGE, mirrorOf, mirrorKey, canMirror, key, keyOf, communityKey, chaseKey, isSecret, beaten, unlocked, extraAfter, allowed, title, secret, gauntletVisible, open, next, byKey };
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
  // is the cursor block at (cx, cy) solid now? c in the first half of the beat, C in the second
  function cursorSolid(room, cx, cy, t) {
    if ((t === 'c') !== room.lit) return false;
    return !(room.curWaits.length && room.curWaits.includes(room.cursorOf[cy * room.w + cx]));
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
        if (t === ' ') continue;
        // (D: the sealed door, only in the map while it's sealed; =: a locked door, until the keys are taken)
        if (t === '#' || t === '%' || t === 'D' || t === '=') return true;
        if ((t === 'A' || t === 'B') && switchSolid(room, cx, cy, t)) return true;
        if ((t === 'c' || t === 'C') && cursorSolid(room, cx, cy, t)) return true;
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
      if (cx < 0 || cx >= room.w) continue;
      if (row[cx] === '-') return true;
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

  // ---------- cursor blocks ----------
  // One step of the room's beat (after the player moved): they swap every CURSOR_TIME seconds. A group
  // that turns solid where you are waits until you have left it.
  function tick(room, dt, p) {
    room.beat += dt;
    const lit = Math.floor(room.beat / O.CURSOR_TIME) % 2 === 0;
    if (lit !== room.lit) {
      room.lit = lit;
      const kind = lit ? 'c' : 'C', waits = [];
      room.cursors.forEach((g, i) => { if (g.kind === kind && inGroup(g, p)) waits.push(i); });
      room.curWaits = waits;
    } else if (room.curWaits.length) room.curWaits = room.curWaits.filter(i => inGroup(room.cursors[i], p));
  }

  // ---------- wind ----------
  // The column over the player's middle, from the head to a little below the feet, for wind going up
  // (so you float just above its top and can step off onto a floor there); the cell the middle is in
  // for wind to a side. A dash cuts through it, and hanging on a wall you hold on.
  const windAt = (room, x, y) => (room.force ? room.force[y * room.w + x] / O.WIND_FORCE : 1);   // (1: normal)
  function blow(room, dt, p) {
    if (p.state !== 'normal') return;
    const cx = Math.floor((p.x + p.w / 2) / C);
    if (cx < 0 || cx >= room.w) return;
    const cy = Math.floor((p.y + p.h / 2) / C), t = cy >= 0 && cy < room.h ? room.grid[cy][cx] : ' ';
    if (t === '{' || t === '}') {
      // moved, not sped up: your own running sets the speed anew in every step
      const vx = p.vx;
      p.moveX((t === '}' ? 1 : -1) * O.WIND_SIDE * windAt(room, cx, cy) * dt, room);
      p.vx = vx;
    }
    const y0 = Math.max(0, Math.floor(p.y / C)), y1 = Math.min(room.h - 1, Math.floor((p.y + p.h - 1 + O.WIND_HOVER) / C));
    for (let y = y0; y <= y1; y++) {
      if (room.grid[y][cx] !== 'u') continue;
      const k = windAt(room, cx, y), g = P.GRAVITY * dt, goal = -O.WIND_UP * k - g;         // (what gravity takes back in the next step is added)
      if (p.vy > goal) p.vy = Math.max(goal, p.vy - (p.vy > 0 ? O.WIND_CATCH : O.WIND_LIFT) * Math.max(1, k) * dt - g);
      return;
    }
  }

  // ---------- portals ----------
  // pair: the two cells; lock: the one you came out of and are still in (-1: none). Touch one and you
  // are in the middle of the other, with everything else (speed, dash) as it was. If a wall is in the
  // way there, up to PORTAL_SLIDE units beside it; if even that isn't free, nothing happens.
  // Returns the new lock.
  function warp(room, p, pair, lock) {
    const inside = (i) => overlap(p.x, p.y, p.w, p.h, pair[i][0] * C, pair[i][1] * C, C, C);
    if (lock >= 0 && inside(lock)) return lock;
    const from = inside(0) ? 0 : inside(1) ? 1 : -1;
    if (from < 0) return -1;
    const to = pair[1 - from], x = to[0] * C + Math.floor((C - p.w) / 2), y = to[1] * C + Math.floor((C - p.h) / 2);
    let best = null, far = 1e9;
    for (let dy = -O.PORTAL_SLIDE; dy <= O.PORTAL_SLIDE; dy++) {
      for (let dx = -O.PORTAL_SLIDE; dx <= O.PORTAL_SLIDE; dx++) {
        const d = dx * dx + dy * dy;
        if (d < far && !solidRect(room, x + dx, y + dy, p.w, p.h)) { best = [x + dx, y + dy]; far = d; }
      }
    }
    if (!best) return -1;
    [p.x, p.y] = best;
    return 1 - from;
  }

  return { solidRect, oneWayAt, overlap, moverAt, placeMovers, advance, swap, settle, tick, blow, windAt, warp };
})();
