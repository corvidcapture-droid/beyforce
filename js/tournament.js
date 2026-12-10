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

  /* Time plan: how many Swiss rounds (and how big a top cut) fit before the end time.
     divs: [{ players, swissDone }]. All divisions share the stadiums.
     o: { minsLeft, stations, matchMins, finalMins, breakMins, cut, maxSwiss, roundOpen } */
  function timePlan(divs, o) {
    const st = Math.max(1, o.stations || 1);
    const waves = matches => Math.ceil(matches / st);
    const swissMins = waves(divs.reduce((a, d) => a + Math.floor(d.players / 2), 0)) * o.matchMins + o.breakMins;
    const cutMinsFor = cut => {
      let mins = 0;
      const sizes = divs.map(d => cutSizeFor(cut, d.players)).filter(Boolean);
      for (let size = Math.max(0, ...sizes); size >= 2; size /= 2) {
        const matches = sizes.reduce((a, c) => a + (c >= size ? size / 2 : 0), 0);
        mins += waves(matches) * (size === 2 ? o.finalMins : o.matchMins) + o.breakMins;
      }
      return mins;
    };
    const done = Math.max(0, ...divs.map(d => d.swissDone));
    const maxSwiss = o.maxSwiss || Math.max(1, ...divs.map(d => swissRoundsFor(d.players)));
    // time still needed for a round that's in progress: count half a round
    const left = o.minsLeft - (o.roundOpen ? swissMins / 2 : 0);
    // Try the chosen cut and every smaller one. Score = Swiss rounds + a third of a point per bracket round,
    // so a smaller cut wins only when it buys a whole extra Swiss round. Ties keep the bigger cut.
    // An event with a top cut keeps at least a final; dropping the cut completely is the last resort.
    const options = [o.cut, ...[16, 8, 4, 2].filter(c => c < o.cut)];
    let best = null;
    const tryCut = cut => {
      const cm = cutMinsFor(cut);
      const swiss = Math.max(done, 1, Math.min(maxSwiss, done + Math.max(0, Math.floor((left - cm) / swissMins))));
      const needMins = (swiss - done) * swissMins + cm + (o.roundOpen ? swissMins / 2 : 0);
      const plan = { swiss, cut, swissMins, cutMins: cm, needMins, fits: needMins <= o.minsLeft, score: swiss + (cut ? Math.log2(cut) / 3 : 0) };
      if (!best || (plan.fits && !best.fits) || (plan.fits === best.fits && (plan.fits ? plan.score > best.score : plan.needMins < best.needMins))) best = plan;
    };
    options.forEach(tryCut);
    if (!best.fits && o.cut) tryCut(0);
    return best;
  }

  /* Official tournament ranking for prize-giving.
     Bracket results come first: champion, runner-up, then players knocked out in each earlier
     bracket round (ordered by their Swiss standing). Everyone else follows in Swiss order.
     matches need .stage and .round (round number within its stage). */
  function finalRanking(regs, matches) {
    const swiss = standings(regs, matches, 'swiss');
    const swissPos = new Map(swiss.map(r => [r.id, r.rank]));
    const cut = matches.filter(m => m.stage === 'cut' && m.p2);
    const out = [];
    const add = (ids, place, note) => ids.sort((a, b) => (swissPos.get(a) || 999) - (swissPos.get(b) || 999))
      .forEach((rid, i) => { const r = swiss.find(x => x.id === rid); if (r && !out.some(o => o.id === rid)) out.push({ ...r, place: place + i, note }); });
    if (cut.length) {
      const rounds = [...new Set(cut.map(m => m.round))].sort((a, b) => b - a);
      const last = cut.filter(m => m.round === rounds[0]);
      const finalDone = last.length === 1 && last[0].status === 'done' && last[0].winner;
      if (finalDone) {
        const f = last[0], loser = f.winner === f.p1 ? f.p2 : f.p1;
        add([f.winner], 1, 'Champion'); add([loser], 2, 'Runner-up');
      }
      for (const rn of rounds.slice(finalDone ? 1 : 0)) {
        const ms = cut.filter(m => m.round === rn);
        const losers = ms.filter(m => m.status === 'done' && m.winner).map(m => (m.winner === m.p1 ? m.p2 : m.p1));
        const label = ms.length === 2 ? 'Semi-finalist' : ms.length === 4 ? 'Quarter-finalist' : `Top ${ms.length * 2}`;
        add(losers, out.length + 1, label);
      }
      // players still in an unfinished bracket round
      const still = cut.filter(m => m.status !== 'done').flatMap(m => [m.p1, m.p2]);
      add(still, out.length + 1, 'In the bracket');
    }
    for (const r of swiss) if (!out.some(o => o.id === r.id)) out.push({ ...r, place: out.length + 1, note: '' });
    return out;
  }

  const api = { finalRanking, timePlan, standings, swissPairs, swissRoundsFor, bracketOrder, firstBracketRound, cutSizeFor, roundRobinPairs, played };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.BF_T = api;
})(this);
