'use strict';
// Room times: how far ahead or behind you are when you come into a room (Options > Room times), the time
// of every room for the results screen, and practice: one room again and again.
//   G.Splits.golds(key)       [seconds for gold in each room], or null (a level with only bronze)
//   G.Splits.practice(o)      { level, key, room, leave }: leave() goes back to where it was started
G.Splits = (function () {
  const CFG = G.CFG, K = CFG.COLORS;
  const SHOW = 2;            // seconds a +/- (or a practice time) stays
  const SLIDE = 0.4;         // the slide into a room counts for that room's time in a real run (exitRoom in js/game.js)

  const golds = (key) => G.Medals.golds(key);
  const real = (S) => !S.fromEditor && !(S.mode && S.mode.noProgress);
  const signed = (d) => (d < 0 ? '-' : '+') + Math.abs(d).toFixed(2);

  let run = null;            // { of: S.run, from: [when each room was entered], first, best, golds, split: { text, d, t } }
  const mine = (S) => (run && run.of === S.run ? run : null);

  const plugin = {
    start(S) {
      run = null;
      if (!real(S)) return;
      const g = G.Ghosts.get(S.key, S.level);      // (before this run can replace it)
      run = { of: S.run, from: [], first: S.spawnRoom, best: g && { at: g.at, t: g.t }, golds: golds(S.key), split: null };
    },
    room(S, i, fresh) {
      const r = mine(S);
      if (!r || !fresh) return;
      if (!r.from || i !== r.first + r.from.length) { r.from = null; return; }   // (skipped a room with [ or ])
      r.from.push(S.run.time);
      const kind = G.Settings.roomTimes;
      if (!i || S.run.assisted || S.run.midStart || kind === 'off') return;
      const pace = kind === 'gold' ? r.golds && r.golds.slice(0, i).reduce((n, s) => n + s, 0) : r.best && r.best.at[i] / 1000;
      if (pace == null) return;
      const d = Math.round((S.run.time - pace) * 1000) / 1000;
      r.split = { d, text: (kind === 'gold' ? 'gold ' : '') + signed(d), t: SHOW, behind: kind === 'gold' ? K.spike : K.warn };   // (the warning color looks like gold)
    },
    update(S, dt) {
      const r = mine(S);
      if (r && r.split && (r.split.t -= dt) <= 0) r.split = null;
    },
    // res.rooms, for the results screen: [{ room, name, time, gold, best }] (gold, best: null when there is none)
    done(S, res) {
      const r = mine(S);
      if (!r || !r.from || r.first + r.from.length !== S.level.rooms.length) return;
      const ends = r.from.slice(1).concat(res.time), b = r.best;
      res.rooms = r.from.map((t, k) => {
        const i = r.first + k;
        return {
          room: i, name: String(S.level.rooms[i].name || ''), time: ends[k] - t, gold: r.golds ? r.golds[i] : null,
          best: b ? ((i + 1 < b.at.length ? b.at[i + 1] : b.t) - b.at[i]) / 1000 : null,
        };
      });
      res.level = S.level;
    },
    stop(S) { if (mine(S)) run = null; },
    // under the room's banner and hints
    screen(S, R) {
      const r = mine(S);
      if (r && r.split) banner(S, R, r.split.text, r.split.d < 0 ? K.good : r.split.d > 0 ? r.split.behind : K.textDim, r.split.t);
    },
  };
  function banner(S, R, text, color, left) {
    if (S.trans && S.trans.type === 'wipe') return;
    const fade = G.clamp(Math.min(left / 0.4, (SHOW - left) / 0.15), 0, 1);
    const row = CFG.VIEW_TOP + 2 + (S.hint && G.Settings.showHints ? S.hint.lines.length : 0);
    R.fillCells(Math.floor((CFG.VIEW_COLS - text.length) / 2) - 1, row, text.length + 2, 1, G.bgA(0.8 * fade));
    R.textCenter(row, text, color, fade);
  }

  // ---------- practice (a mode of G.Play, see js/game.js) ----------
  // A level of that one room. Finishing it, or the retry key, starts it again with a new clock; a death
  // is as in the level (back at the flag, the clock runs on). Nothing is saved.
  function practice(o) {
    const of = o.level.rooms.length, all = golds(o.key);
    const level = { name: o.level.name, rooms: [o.level.rooms[o.room]] }, key = 'p:' + o.key + ':' + o.room;
    if (G.Levels.isSecret(o.level)) {   // (these names go to the others online)
      level.name = 'one room';
      level.rooms = [Object.assign({}, level.rooms[0], { name: '' })];
    }
    const m = { noProgress: true, again: 'Start again', leaveLabel: 'Leave practice', gold: all ? all[o.room] : null, last: null, best: null, told: 0 };
    let next = false;
    const go = () => G.Game.setScene('play', { level, key, netKey: key, mode: m });
    m.start = (S) => { S.run.time = o.room ? SLIDE : 0; };
    m.update = (S, dt) => { if (m.told > 0) m.told -= dt; };
    m.finish = (S) => {
      m.last = { time: S.run.time, assisted: S.run.assisted, better: !S.run.assisted && m.best != null && S.run.time < m.best };
      if (!S.run.assisted && (m.best == null || S.run.time < m.best)) m.best = S.run.time;
      m.told = SHOW;
      next = true;           // (finishLevel ends this run first: stop starts the next one)
      return true;
    };
    m.stop = () => { if (next) { next = false; go(); } };
    m.retry = () => { m.told = 0; go(); return true; };
    m.leave = o.leave;
    m.hud = (S) => ({
      left: 'practice  room ' + (o.room + 1) + '/' + of,
      right: (m.best != null ? 'best ' + m.best.toFixed(2) + '  ' : '') + (m.gold != null ? 'gold ' + m.gold.toFixed(2) + '  ' : '') + G.fmtTime(S.run.time),
    });
    m.screen = (S, R) => {
      if (!(m.told > 0) || !m.last) return;
      const l = m.last, gold = m.gold != null && l.time < m.gold && !l.assisted;
      banner(S, R, l.time.toFixed(2) + (l.assisted ? '  assisted' : gold ? '  gold' : m.gold != null ? '  gold ' + signed(l.time - m.gold) : '') + (l.better ? '  new best' : ''),
        l.assisted ? K.warn : gold ? K.gold : l.better ? K.good : K.text, m.told);
    };
    go();
  }

  G.Play.plugins.push(plugin);
  return {
    golds, practice,
    get split() { return run && run.split; },   // (tests)
  };
})();
