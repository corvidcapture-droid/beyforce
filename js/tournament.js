/* Beyforce — tournament maths: standings, Swiss pairing, top cut, round robin.
   Pure functions, no database access, so they can be tested on their own. */
(function (root) {
  'use strict';

  // regs: [{id, name, seed, dropped}], matches: [{id, round_no, stage, p1, p2, score1, score2, winner, status}]
  function standings(regs, matches, stage) {
    const rows = new Map();
    for (const r of regs) rows.set(r.id, { id: r.id, name: r.name, seed: r.seed || 0, dropped: !!r.dropped, wins: 0, losses: 0, byes: 0, pf: 0, pa: 0, opps: [], played: 0 });
    const done = matches.filter(m => m.status === 'done' && (!stage || m.stage === stage));
    for (const m of done) {
      const a = rows.get(m.p1), b = m.p2 ? rows.get(m.p2) : null;
      if (!a) continue;
      if (!m.p2) { a.wins++; a.byes++; continue; }
      if (!b) continue;
      a.played++; b.played++;
      a.pf += m.score1; a.pa += m.score2; b.pf += m.score2; b.pa += m.score1;
      a.opps.push(b.id); b.opps.push(a.id);
      if (m.winner === a.id) { a.wins++; b.losses++; } else if (m.winner === b.id) { b.wins++; a.losses++; }
    }
    const list = [...rows.values()];
    for (const r of list) r.buchholz = r.opps.reduce((s, o) => s + (rows.get(o) ? rows.get(o).wins : 0), 0);
    const h2h = (x, y) => {
      const m = done.find(mm => (mm.p1 === x.id && mm.p2 === y.id) || (mm.p1 === y.id && mm.p2 === x.id));
      return m ? (m.winner === x.id ? -1 : m.winner === y.id ? 1 : 0) : 0;
    };
    list.sort((x, y) => (y.wins - x.wins) || (y.buchholz - x.buchholz) || ((y.pf - y.pa) - (x.pf - x.pa)) || h2h(x, y) || (x.seed - y.seed) || x.name.localeCompare(y.name));
    list.forEach((r, i) => { r.rank = i + 1; });
    return list;
  }

  const played = (matches, a, b) => matches.some(m => (m.p1 === a && m.p2 === b) || (m.p1 === b && m.p2 === a));

  // Swiss pairing for the next round. Returns {pairs:[[a,b]...], bye:id|null}.
  // Players are ordered by standings; each is paired with the highest-placed player they haven't met,
  // backtracking when the bottom of the table can't be paired without a rematch.
  function swissPairs(regs, matches, rng) {
    rng = rng || Math.random;
    const active = regs.filter(r => !r.dropped);
    const table = standings(active, matches, 'swiss');
    let order = table.map(r => r.id);
    const firstRound = !matches.some(m => m.stage === 'swiss');
    if (firstRound) order = shuffle(order, rng);
    else {
      // shuffle inside each win group so equal records meet random opponents
      const groups = new Map();
      for (const r of table) { if (!groups.has(r.wins)) groups.set(r.wins, []); groups.get(r.wins).push(r.id); }
      order = [...groups.keys()].sort((a, b) => b - a).flatMap(k => shuffle(groups.get(k), rng));
    }
    let bye = null;
    if (order.length % 2 === 1) {
      const hadBye = new Set(matches.filter(m => m.stage === 'swiss' && !m.p2).map(m => m.p1));
      for (let i = order.length - 1; i >= 0; i--) if (!hadBye.has(order[i])) { bye = order[i]; break; }
      if (bye === null) bye = order[order.length - 1];
      order = order.filter(id => id !== bye);
    }
    const pairs = pairUp(order, (a, b) => !played(matches, a, b)) || pairUp(order, () => true);
    return { pairs, bye };
  }

  function pairUp(ids, ok) {
    if (!ids.length) return [];
    const [a, ...rest] = ids;
    for (let i = 0; i < rest.length; i++) {
      if (!ok(a, rest[i])) continue;
      const sub = pairUp(rest.filter((_, j) => j !== i), ok);
      if (sub) return [[a, rest[i]], ...sub];
    }
    return null;
  }

  function shuffle(arr, rng) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }

  const swissRoundsFor = n => Math.max(1, Math.ceil(Math.log2(Math.max(2, n))));

  // Top cut / single elimination: seeds in standard bracket order (1v8, 4v5, 2v7, 3v6 for 8).
  function bracketOrder(size) {
    let order = [1, 2];
    while (order.length < size) {
      const n = order.length * 2 + 1;
      order = order.flatMap(s => [s, n - s]);
    }
    return order;
  }
  // seeded: array of reg ids, best first. Returns pairs with null for a bye when the field isn't a power of two.
  function firstBracketRound(seeded) {
    let size = 1; while (size < seeded.length) size *= 2;
    const order = bracketOrder(size);
    const pairs = [];
    for (let i = 0; i < order.length; i += 2) pairs.push([seeded[order[i] - 1] || null, seeded[order[i + 1] - 1] || null]);
    return pairs;
  }
  const cutSizeFor = (wanted, players) => { let s = 1; while (s * 2 <= Math.min(wanted, players)) s *= 2; return s < 2 ? 0 : s; };

  // Round robin by the circle method; round index 0-based.
  function roundRobinPairs(ids, roundIndex) {
    const list = ids.slice(); if (list.length % 2) list.push(null);
    const n = list.length, fixed = list[0], rot = list.slice(1);
    const r = roundIndex % (n - 1);
    const turned = rot.slice(r).concat(rot.slice(0, r));
    const all = [fixed, ...turned];
    const pairs = [];
    for (let i = 0; i < n / 2; i++) pairs.push([all[i], all[n - 1 - i]]);
    return pairs.map(p => (p[0] === null ? [p[1], null] : p));
  }

  const api = { standings, swissPairs, swissRoundsFor, bracketOrder, firstBracketRound, cutSizeFor, roundRobinPairs, played };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.BF_T = api;
})(this);
