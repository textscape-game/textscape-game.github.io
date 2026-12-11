'use strict';
// Tile legend: the characters a level map may contain, with their color on screen and their
// name in the editor's palette (at most 10 letters). What each one does lives in the code that
// handles it: walls and crumble blocks in G.Physics, spikes in the player, objects in G.Objects.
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
    '+': { name: 'crystal', color: K.crystal },
    'T': { name: 'spring', color: K.spring },
    '*': { name: 'collect', color: K.collectible },
    '@': { name: 'spawn', color: K.player },
  };

  // Editor palette order. Number keys 1..9,0 pick the entries after the eraser.
  G.PALETTE = [' ', '#', '@', '^', 'v', '<', '>', '-', '%', '+', 'T', '*'];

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
