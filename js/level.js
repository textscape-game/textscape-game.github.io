'use strict';
// Rooms are written as arrays of equal-length strings. This file checks them and turns
// them into runtime rooms (a grid of tiles plus a list of objects).
G.Level = (function () {
  const C = G.CFG.CELL;

  function tile(room, cx, cy) {
    if (cy < 0 || cy >= room.h || cx < 0 || cx >= room.w) return ' ';
    return room.grid[cy][cx];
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
    def.map.forEach((row, y) => {
      if (typeof row !== 'string') { errors.push(label + ': row ' + y + ' is not text'); return; }
      if (row.length !== w) errors.push(label + ': row ' + y + ' is ' + row.length + ' wide, expected ' + w);
      for (let x = 0; x < row.length; x++) {
        const ch = row[x];
        if (!G.isLegend(ch)) errors.push(label + ": unknown character '" + ch + "' at column " + x + ', row ' + y);
        if (ch === '@') spawns++;
      }
    });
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
  // collected before, doorOpen: the sealed door (D, level 20) is open }
  function build(def, opts) {
    opts = opts || {};
    const map = def.map || [];
    const h = map.length;
    let w = 0;
    for (const r of map) w = Math.max(w, (r || '').length);
    const room = {
      def, name: def.name || '', w, h, pw: w * C, ph: h * C,
      bottomExit: !!def.bottomExit, grid: [], spawn: null, objects: [],
    };
    const crumbleCells = [], doorCells = [];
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
    for (const [sx, sy] of crumbleCells) {
      if (seen.has(sx + ',' + sy)) continue;
      const cells = [], stack = [[sx, sy]];
      seen.add(sx + ',' + sy);
      while (stack.length) {
        const [x, y] = stack.pop();
        cells.push([x, y]);
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = x + dx, ny = y + dy, k = nx + ',' + ny;
          if (!seen.has(k) && isCrumble(nx, ny)) { seen.add(k); stack.push([nx, ny]); }
        }
      }
      room.objects.unshift(G.Objects.crumble(cells));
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

  // the ids (room:column:row) of a level's collectibles
  function collectibleIds(level) {
    const out = [];
    (level.rooms || []).forEach((r, i) => (r.map || []).forEach((row, y) => {
      for (let x = 0; x < row.length; x++) if (row[x] === '*') out.push(i + ':' + x + ':' + y);
    }));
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

  return { tile, validateRoom, validateLevel, build, findExits, spawnPos, collectibleIds, countCollectibles, countCollected, emptyRoomDef };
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
  const isSecret = (lv) => !!lv && lv === secretLevel();
  const beaten = (lv) => G.Progress.get(key(lv)).best != null;
  // a main level opens once the one before it is beaten
  const unlocked = (i) => i <= 0 || beaten(main()[i - 1]) || beaten(main()[i]);
  const gauntletVisible = () => !!secretLevel() && (!!G.Progress.get(key(secretLevel())).opened || beaten(secretLevel()));
  const allowed = (lv) => (isSecret(lv) ? gauntletVisible() : main().includes(lv) ? unlocked(main().indexOf(lv)) : true);
  // "3. Walls", "21. The Gauntlet"
  function title(lv) {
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
    return main().find(l => key(l) === k) || (s && key(s) === k ? s : null) || community().find(l => communityKey(l) === k) || null;
  }
  const keyOf = (lv) => (community().includes(lv) ? communityKey(lv) : key(lv));
  return { PAGE, key, keyOf, communityKey, isSecret, beaten, unlocked, allowed, title, secret, gauntletVisible, open, next, byKey };
})();

// Collision helpers shared by everything that moves.
G.Physics = (function () {
  const C = G.CFG.CELL;
  function solidRect(room, x, y, w, h) {
    const x0 = Math.floor(x / C), x1 = Math.floor((x + w - 1) / C);
    const y0 = Math.floor(y / C), y1 = Math.floor((y + h - 1) / C);
    for (let cy = y0; cy <= y1; cy++) {
      if (cy < 0 || cy >= room.h) continue;
      const row = room.grid[cy];
      for (let cx = x0; cx <= x1; cx++) {
        if (cx < 0 || cx >= room.w) continue;
        const t = row[cx];
        if (t === '#' || t === '%' || t === 'D') return true;   // (D: the sealed door, only in the map while it's sealed)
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
  return { solidRect, oneWayAt, overlap };
})();
