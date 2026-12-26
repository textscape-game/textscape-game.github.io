'use strict';
// Tile legend: the characters a level map may contain, with their color on screen, their name in
// the editor (at most 11 letters) and, if it differs from the map character, the glyph drawn.
// (Colors are getters: some follow the player's two colors, G.theme in js/config.js.)
// What each one does lives in the code that handles it: walls and crumble blocks in G.Physics,
// spikes and death squares in the player, objects (crystal, spring, collectible, checkpoint) in G.Objects.
(function () {
  const K = G.CFG.COLORS;
  G.TILES = {
    ' ': { name: 'eraser', get color() { return K.text; } },
    '#': { name: 'wall', get color() { return K.wall; } },
    '^': { name: 'spike up', get color() { return K.spike; } },
    'v': { name: 'spike down', get color() { return K.spike; } },
    '<': { name: 'spike left', get color() { return K.spike; } },
    '>': { name: 'spike rt', get color() { return K.spike; } },
    '-': { name: 'platform', get color() { return K.platform; } },
    '%': { name: 'crumble', get color() { return K.crumble; } },
    '+': { name: 'crystal', get color() { return K.crystal; } },   // the player's secondary color
    'T': { name: 'spring', get color() { return K.spring; } },
    '*': { name: 'collect', get color() { return K.collectible; } },
    '@': { name: 'spawn', get color() { return K.accent; } },     // the player's primary color
    'F': { name: 'checkpoint', get color() { return K.checkpoint; } },               // a flag: respawn here (this room)
    'X': { name: 'red square', get color() { return K.spike; }, glyph: '#' },      // kills from every side
    'D': { name: 'sealed door', get color() { return K.door; }, glyph: '|' },        // built-in levels only (level 20's secret): the editor turns it into a wall
    '~': { name: 'moving box', get color() { return K.mover; }, glyph: '#' },      // a box of them is one moving platform
    ':': { name: 'track', get color() { return K.moverTrack; } },                    // a straight line of it beside a platform
    '(': { name: 'spring left', get color() { return K.spring; } },                  // side springs: ( sits on a wall at its right
    ')': { name: 'spring rt', get color() { return K.spring; } },                 // ) on a wall at its left
    'k': { name: 'key', get color() { return K.key; } },                             // all keys of a group (nums, js/level.js) open its doors
    '=': { name: 'key door', get color() { return K.key; } },
    'A': { name: 'switch A', get color() { return K.switchA; }, glyph: '&' },        // switch blocks: every dash swaps which is solid
    'B': { name: 'switch B', get color() { return G.mixColor(K.bg, K.switchB, 0.55); }, glyph: '8' },   // (open at first: faint)
    'O': { name: 'portal', get color() { return K.portals[0]; } },                       // in one, out of the one it's linked to (nums, js/level.js)
    'u': { name: 'wind up', get color() { return K.wind; }, glyph: '"' },            // moving air: carries you along
    '{': { name: 'wind left', get color() { return K.wind; } },
    '}': { name: 'wind right', get color() { return K.wind; } },
    'c': { name: 'cursor on', get color() { return K.cursor; }, glyph: 'I' },        // blink on one beat: this one starts solid,
    'C': { name: 'cursor off', get color() { return G.mixColor(K.bg, K.cursor, 0.45); }, glyph: 'I' },   // this one open
  };

  // The editor's tile groups: a number key opens a group, a second number picks a tile in it
  // (3 then 5 = death square). The palette row shows them in this order.
  G.TILE_GROUPS = [
    { name: 'ground', tiles: ['#', '-', '%'] },
    { name: 'player', tiles: ['@', 'F'] },
    { name: 'hazards', tiles: ['^', 'v', '<', '>', 'X'] },
    { name: 'objects', tiles: ['+', 'T', '*', '(', ')'] },
    { name: 'gadgets', tiles: ['~', ':', 'k', '=', 'A', 'B'] },
    { name: 'more', tiles: ['O', 'u', '{', '}', 'c', 'C'] },
  ];
  // every brush: the eraser, then the groups' tiles
  G.PALETTE = [' '].concat(...G.TILE_GROUPS.map(g => g.tiles));

  G.isLegend = (ch) => Object.prototype.hasOwnProperty.call(G.TILES, ch);

  // Small per-glyph nudges (fraction of a cell) so characters sit where their hitbox is.
  G.GLYPH_NUDGE = {
    '-': [0, -0.36],
    '^': [0, 0.22],
    'v': [0, -0.16],
    '*': [0, 0.14],
    '<': [0.12, 0],
    '>': [-0.12, 0],
    '(': [0.2, 0],
    ')': [-0.2, 0],
  };
})();
