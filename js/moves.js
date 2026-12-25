'use strict';
// What an admin can do to players ("admin abuse"): building blocks, and the moves made of them.
//
// TO ADD A MOVE: copy a line in LIST and change it. A push to the website is enough: the cloud server
// signs any list of blocks (cloud.py checks only its shape), and every player's own browser does the
// blocks to its own player (js/passes.js).
//   id       never change it later: the keys 7-0 remember it
//   name     up to 14 letters, note: one line under the admin panel (up to 54)
//   do       up to 8 blocks: [name, { its settings }]. Settings left out are the usual ones, see BLOCKS.
//            after: seconds this block waits (0 to 10), in every block
//            Instead of a number: 'dir', 'force' and 'time' are what the panel has set, 'x' and 'y' where you are
//   hammer   true: the Ban Hammer can do it to whoever it hits
//   calm     true: "everyone" can be you too (for things that help)
//
// TO ADD A BLOCK: a line in BLOCKS, and what it does in js/passes.js (once() or the timed ones). Older
// pages leave out blocks they don't know.
G.Moves = (function () {
  // setting: [lowest, highest, the usual one], true: on or off, 'text': words.
  // secs (how long it lasts) makes a block a timed one.
  const BLOCKS = {
    push: { deg: [-360, 360, 90], force: [0.3, 4, 1.5] },      // thrown: 0 right, 90 up, 180 left, 270 down; force 1: a spring
    die: {},                                                   // through invincibility and the patch run's undo
    kick: {},                                                  // out of the online game
    bring: { x: [0, 1e6, 0], y: [0, 1e6, 0] },                 // to where the admin is, in the same room only
    freeze: { secs: [0.5, 600, 5] },
    reverse: { secs: [0.5, 600, 10] },                         // left is right
    rules: { gravity: [0.2, 2, 1], speed: [0.5, 1.5, 1], dashes: true, stamina: true, invincible: true, secs: [0.5, 600, 10] },
    shake: { amt: [1, 8, 4], len: [0.1, 2, 0.5] },             // (len: its seconds; it isn't a timed one)
    text: { text: 'text' },                                    // in big letters
  };
  const LIST = [
    { id: 'launch', name: 'Launch', hammer: true, note: 'Direction and force: above.', do: [['push', { deg: 'dir', force: 'force' }]] },
    { id: 'kill', name: 'Kill', hammer: true, note: 'Also through invincibility. Ends a climb.', do: [['die', {}]] },
    { id: 'freeze', name: 'Freeze', hammer: true, note: 'For the time set above.', do: [['freeze', { secs: 'time' }]] },
    { id: 'bring', name: 'Bring to me', note: 'Only who is in the same room.', do: [['bring', { x: 'x', y: 'y' }]] },
    { id: 'reverse', name: 'Reverse', hammer: true, note: 'Left is right, for the time set above.', do: [['reverse', { secs: 'time' }]] },
    { id: 'god', name: 'Invincible', calm: true, note: 'For the time set above.', do: [['rules', { invincible: true, secs: 'time' }]] },
    { id: 'kick', name: 'Kick', hammer: true, note: 'Out of this game. In public ones they can\'t come back.', do: [['kick', {}]] },
    { id: 'moonshot', name: 'Moonshot', hammer: true, note: 'Straight up, and a long way down.',
      do: [['shake', {}], ['push', { deg: 90, force: 3 }], ['rules', { gravity: 0.25, secs: 10 }]] },
    { id: 'iceage', name: 'Ice age', note: 'Everybody freezes for 5 seconds.', do: [['text', { text: 'ICE AGE' }], ['freeze', { secs: 5 }]] },
    { id: 'drunk', name: 'Drunk', hammer: true, note: 'Fast, floaty and the wrong way round, for 15 seconds.',
      do: [['reverse', { secs: 15 }], ['rules', { speed: 1.3, gravity: 0.7, secs: 15 }]] },
    { id: 'judgement', name: 'Judgement', note: 'Three seconds to say goodbye.',
      do: [['text', { text: 'JUDGEMENT' }], ['shake', { amt: 3, len: 2 }], ['shake', { amt: 8, len: 1, after: 2 }], ['die', { after: 3 }]] },
  ];
  const AFTER = [0, 10, 0], MAX = 8;
  const within = (v, [lo, hi, usual]) => (typeof v === 'number' && isFinite(v) ? G.clamp(v, lo, hi) : usual);

  // Blocks from a signed paper -> [{ k: its name, after, its settings }], only known ones, inside their limits.
  function clean(raw) {
    const out = [];
    for (const b of Array.isArray(raw) ? raw.slice(0, MAX) : []) {
      const k = Array.isArray(b) && typeof b[0] === 'string' ? b[0] : '', spec = Object.prototype.hasOwnProperty.call(BLOCKS, k) ? BLOCKS[k] : null;
      if (!spec) continue;
      const from = b[1] && typeof b[1] === 'object' ? b[1] : {}, o = { k, after: within(from.after, AFTER) };
      for (const s in spec) o[s] = spec[s] === true ? from[s] === true : spec[s] === 'text' ? G.toAscii(from[s] || '').slice(0, 60) : within(from[s], spec[s]);
      out.push(o);
    }
    return out;
  }
  // A move with the panel's settings put in ({ dir, force, time, x, y }) -> blocks for the cloud server
  const fill = (move, has) => move.do.map(([k, set]) => {
    const o = {};
    for (const s in set) o[s] = s !== 'text' && typeof set[s] === 'string' ? has[set[s]] : set[s];
    return [k, o];
  });

  const secs = (s) => (s < 60 ? +s.toFixed(1) + ' s' : +(s / 60).toFixed(1) + ' min');
  // in words, for the messages: "freeze 5 s, low gravity"
  function words(blocks) {
    const out = [];
    for (const b of blocks) {
      if (b.k === 'push') out.push('launch');
      else if (b.k === 'die') out.push('kill');
      else if (b.k === 'kick') out.push('kick');
      else if (b.k === 'bring') out.push('come here');
      else if (b.k === 'freeze') out.push('freeze ' + secs(b.secs));
      else if (b.k === 'reverse') out.push('left is right ' + secs(b.secs));
      else if (b.k === 'rules') { const w = G.Passes.describe(b, true); if (w) out.push(w + ' ' + secs(b.secs)); }
    }
    return out.join(', ');
  }
  return { BLOCKS, LIST, clean, fill, words, secs, get: (id) => LIST.find(m => m.id === id) || null };
})();
