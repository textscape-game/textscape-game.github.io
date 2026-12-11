'use strict';
// Tile legend: the characters a level map may contain.
(function () {
  const K = G.CFG.COLORS;
  G.TILES = {
    ' ': { name: 'empty', color: K.text },
    '#': { name: 'wall', solid: true, color: K.wall },
    '^': { name: 'spikes up', spike: 'up', color: K.spike },
    'v': { name: 'spikes down', spike: 'down', color: K.spike },
    '<': { name: 'spikes left', spike: 'left', color: K.spike },
    '>': { name: 'spikes right', spike: 'right', color: K.spike },
    '-': { name: 'jump-through platform', oneWay: true, color: K.platform },
    '%': { name: 'crumble block', solid: true, object: 'crumble', color: K.crumble },
    '+': { name: 'dash crystal', object: 'crystal', color: K.crystal },
    'T': { name: 'spring', object: 'spring', color: K.spring },
    '*': { name: 'collectible', object: 'collectible', color: K.collectible },
    '@': { name: 'player spawn', spawn: true, color: K.player },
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
