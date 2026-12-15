'use strict';
// Tile legend: the characters a level map may contain, with their color on screen, their name in
// the editor (at most 12 letters) and, if it differs from the map character, the glyph drawn.
// What each one does lives in the code that handles it: walls and crumble blocks in G.Physics,
// spikes and death squares in the player, objects (crystal, spring, collectible, checkpoint) in G.Objects.
(function () {
  const K = G.CFG.COLORS;
  G.TILES = {
    ' ': { name: 'eraser', color: K.text },
    '#': { name: 'wall', color: K.wall },
    '^': { name: 'spike up', color: K.spike },
    'v': { name: 'spike down', color: K.spike },
    '<': { name: 'spike left', color: K.spike },
    '>': { name: 'spike rt', color: K.spike },
    '-': { name: 'platform', color: K.platform },
    '%': { name: 'crumble', color: K.crumble },
    '+': { name: 'crystal', get color() { return K.crystal; } },   // the player's secondary color
    'T': { name: 'spring', color: K.spring },
    '*': { name: 'collect', color: K.collectible },
    '@': { name: 'spawn', get color() { return K.accent; } },     // the player's primary color
    'F': { name: 'checkpoint', color: K.checkpoint },               // a flag: respawn here (this room)
    'X': { name: 'death square', color: K.spike, glyph: '#' },      // kills from every side
    'D': { name: 'sealed door', color: K.door, glyph: '|' },        // built-in levels only (level 20's secret): the editor turns it into a wall
  };

  // The editor's tile groups: a number key opens a group, a second number picks a tile in it
  // (3 then 5 = death square). The palette row shows them in this order.
  G.TILE_GROUPS = [
    { name: 'ground', tiles: ['#', '-', '%'] },
    { name: 'player', tiles: ['@', 'F'] },
    { name: 'hazards', tiles: ['^', 'v', '<', '>', 'X'] },
    { name: 'objects', tiles: ['+', 'T', '*'] },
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
  };
})();
