/* Beyforce — statistics maths. Pure functions over the data returned by stats_data().
   Works in the browser (window.BF_S) and in Node (require) for testing.

   Two levels of part statistics:
   - battle level: judges tap the Bey each player launches, and each battle stores a copy of both
     builds. Battle win rates and finishes per combo and part come only from these battles.
   - deck level: a part "played" a match if it was in the registered deck. Used for usage counts
     and match win rates, and for older battles recorded before Bey selection existed. */
(function (root) {
  const T = root.BF_T || (typeof require !== 'undefined' ? require('./tournament.js') : null);

  const RULES = {
    placePoints: p => (p === 1 ? 100 : p === 2 ? 75 : p <= 4 ? 55 : p <= 8 ? 35 : 0),
    swissWin: 3,
    tierWeight: { X1: 1, X2: 0.5, X3: 0 },
    // bigger events count for more: 8 players ×0.75, 16 ×1, 32 ×1.25, 64+ ×1.5
    sizeFactor: n => Math.min(1.5, Math.max(0.75, 1 + Math.log2(Math.max(n, 1) / 16) * 0.25)),
    eloStart: 1500, eloK: 32, upsetGap: 100, minMatches: 20, minBattles: 20, minMatchup: 3,
  };

  // Six-month seasons: January–June is S1, July–December is S2.
  const seasonOf = date => { const d = String(date); return `${d.slice(0, 4)} S${+d.slice(5, 7) <= 6 ? 1 : 2}`; };

  const SLOT_GROUPS = [
    ['blades', 'Blades', ['blade', 'main_blade', 'ratchet_blade']],
    ['bits', 'Bits', ['bit', 'ratchet_bit']],
    ['ratchets', 'Ratchets', ['ratchet']],
    ['lock_chips', 'Lock chips', ['lock_chip']],
    ['over_blades', 'Over blades', ['over_blade']],
    ['assist_blades', 'Assist blades', ['assist_blade']],
  ];
  const groupOfSlot = slot => (SLOT_GROUPS.find(g => g[2].includes(slot)) || [])[0];

  function build(data) {
    const C = { ...data };
    C.ev = new Map(data.events.map(e => [e.id, e]));
    C.div = new Map(data.divisions.map(d => [d.id, d]));
    C.round = new Map(data.rounds.map(r => [r.id, r]));
    C.reg = new Map(data.regs.map(r => [r.id, r]));
    C.part = new Map(data.parts.map(p => [p.id, p]));
    C.player = new Map(data.players.map(p => [p.id, p]));
    for (const m of data.matches) { const r = C.round.get(m.round_id) || {}; m.stage = r.stage || 'swiss'; m.round_no = r.number || 0; m.round = m.round_no; }
    C.battlesBy = new Map();
    for (const b of data.battles) {
      const [match_id, seq, scorer, finish, points, reason, b_side, b1, b2] = b;
      if (!C.battlesBy.has(match_id)) C.battlesBy.set(match_id, []);
      C.battlesBy.get(match_id).push({ match_id, seq, scorer, finish, points, reason, b_side, b1: b1 || null, b2: b2 || null });
    }
    for (const l of C.battlesBy.values()) l.sort((a, b) => a.seq - b.seq);
    C.mByDiv = new Map();
    for (const m of data.matches) { if (!C.mByDiv.has(m.division_id)) C.mByDiv.set(m.division_id, []); C.mByDiv.get(m.division_id).push(m); }
    C.results = results(C);
    C.elo = elo(C);
    return C;
  }

  const partName = (C, v) => { if (!v) return ''; if (v.id) { const p = C.part.get(+v.id); return p ? p.name : '#' + v.id; } return v.custom || ''; };
  const partAbbr = (C, v) => { if (!v) return ''; if (v.id) { const p = C.part.get(+v.id); return p ? (p.abbr || p.name) : ''; } return v.custom || ''; };
  const partKey = (slot, v) => (!v ? null : v.id ? 'p' + v.id : v.custom && v.custom.trim() ? 'c' + slot + ':' + v.custom.trim().toLowerCase() : null);

  // "WizardRod 1-60H", "DranBrave S6-60V", "BahamutBlitz BK1-50I" — the usual community notation
  function comboName(C, bey) {
    const p = bey.parts || {};
    const bit = p.ratchet_bit ? partAbbr(C, p.ratchet_bit) : partAbbr(C, p.bit);
    if (p.ratchet_blade) return `${partName(C, p.ratchet_blade).replace(/\s+/g, '')} ${bit}`;
    if (p.blade) return `${partName(C, p.blade).replace(/\s+/g, '')} ${p.ratchet_bit ? '' : partName(C, p.ratchet)}${bit}`.trim();
    const top = (partName(C, p.lock_chip) + partName(C, p.main_blade)).replace(/\s+/g, '');
    return `${top} ${partAbbr(C, p.over_blade)}${partAbbr(C, p.assist_blade)}${p.ratchet_bit ? '' : partName(C, p.ratchet)}${bit}`.trim();
  }
  const beyParts = bey => Object.entries(bey.parts || {}).map(([slot, v]) => ({ slot, v, key: partKey(slot, v) })).filter(x => x.key);

  // Every recorded Bey in a battle (misc points excluded): one entry per side that has a build.
  function beyBattleSides(C, keep) {
    const out = [];
    for (const m of C.matches) {
      if (!m.p2 || (keep && !keep(m))) continue;
      for (const b of C.battlesBy.get(m.id) || []) {
        if (b.finish === 'misc') continue;
        const sides = [[m.p1, b.b1, m.p2, b.b2], [m.p2, b.b2, m.p1, b.b1]];
        for (const [reg, build, oppReg, oppBuild] of sides) {
          if (!build) continue;
          out.push({ m, b, reg, build, opp: oppBuild, oppReg, won: b.scorer === reg, finish: b.finish });
        }
      }
    }
    return out;
  }

  // ---- event results: final ranking per division, cut and podium players ----
  function results(C) {
    const out = [];
    for (const d of C.divisions) {
      const ev = C.ev.get(d.event_id); if (!ev) continue;
      const regs = C.regs.filter(r => r.division_id === d.id).map(r => ({ id: r.id, name: (C.player.get(r.player_id) || {}).name || r.player_id, seed: 0, dropped: r.dropped }));
      const ms = C.mByDiv.get(d.id) || [];
      if (!regs.length || !ms.some(m => m.status === 'done')) continue;
      const ranking = T.finalRanking(regs, ms);
      const inCut = new Set(ms.filter(m => m.stage === 'cut').flatMap(m => [m.p1, m.p2]).filter(Boolean));
      const finished = ev.status === 'finished';
      out.push({ event: ev, division: d, players: regs.filter(r => !r.dropped).length, ranking, inCut, finished,
        place: new Map(ranking.map(r => [r.id, r.place])),
        swissWins: new Map(ranking.map(r => [r.id, ms.filter(m => m.stage === 'swiss' && m.status === 'done' && m.p2 && m.winner === r.id).length])) });
    }
    return out;
  }

  const passes = (C, f, eventId, divisionId) => {
    const ev = C.ev.get(eventId); if (!ev) return false;
    if (f.event && f.event !== eventId) return false;
    if (f.season && seasonOf(ev.event_date) !== f.season) return false;
    if (f.region && ev.region !== f.region) return false;
    if (f.tier && ev.tier !== f.tier) return false;
    if (f.division) { const d = C.div.get(divisionId); if (!d || d.name !== f.division) return false; }
    return true;
  };

  function seasons(C) { return [...new Set(C.events.map(e => seasonOf(e.event_date)))].sort().reverse(); }

  // ---- season ranking points ----
  function seasonPoints(C, f) {
    const rows = new Map();
    for (const R of C.results) {
      if (!R.finished || !passes(C, f, R.event.id, R.division.id)) continue;
      const w = RULES.tierWeight[R.event.tier] ?? 0; if (!w) continue;
      const size = RULES.sizeFactor(R.players);
      for (const r of R.ranking) {
        const reg = C.reg.get(r.id); if (!reg) continue;
        const base = RULES.placePoints(r.place) + RULES.swissWin * (R.swissWins.get(r.id) || 0);
        const pts = Math.round(base * w * size);
        const row = rows.get(reg.player_id) || { pid: reg.player_id, name: (C.player.get(reg.player_id) || {}).name, points: 0, events: 0, wins: 0, podiums: 0, best: 99, list: [] };
        row.points += pts; row.events++; if (r.place === 1) row.wins++; if (r.place <= 3) row.podiums++; row.best = Math.min(row.best, r.place);
        row.list.push({ event: R.event, division: R.division, place: r.place, points: pts });
        rows.set(reg.player_id, row);
      }
    }
    return [...rows.values()].sort((a, b) => b.points - a.points || a.best - b.best || a.name.localeCompare(b.name)).map((r, i) => ({ ...r, rank: i + 1 }));
  }

  // ---- skill rating (Elo) over ranked (X1/X2) matches, in the order they finished ----
  function elo(C) {
    const rating = new Map(), history = new Map(), pre = new Map(), games = new Map();
    const get = p => rating.get(p) ?? RULES.eloStart;
    const ms = C.matches.filter(m => m.status === 'done' && m.p2 && m.winner && m.confirmed_by !== 'bye')
      .filter(m => { const e = C.ev.get(m.event_id); return e && (e.tier === 'X1' || e.tier === 'X2'); })
      .sort((a, b) => String(a.confirmed_at).localeCompare(String(b.confirmed_at)));
    for (const m of ms) {
      const a = (C.reg.get(m.p1) || {}).player_id, b = (C.reg.get(m.p2) || {}).player_id; if (!a || !b) continue;
      const ra = get(a), rb = get(b); pre.set(m.id, { [a]: ra, [b]: rb });
      const ea = 1 / (1 + 10 ** ((rb - ra) / 400)), sa = m.winner === m.p1 ? 1 : 0;
      const na = ra + RULES.eloK * (sa - ea), nb = rb + RULES.eloK * ((1 - sa) - (1 - ea));
      rating.set(a, na); rating.set(b, nb);
      for (const [p, r] of [[a, na], [b, nb]]) { if (!history.has(p)) history.set(p, []); history.get(p).push({ at: m.confirmed_at, rating: Math.round(r), event: m.event_id }); games.set(p, (games.get(p) || 0) + 1); }
    }
    return { rating, history, pre, games };
  }

  // ---- a player's matches, newest last, with the views needed for their page ----
  function playerMatches(C, pid, f = {}) {
    const regIds = new Set(C.regs.filter(r => r.player_id === pid && passes(C, f, r.event_id, r.division_id)).map(r => r.id));
    return C.matches.filter(m => m.status === 'done' && (regIds.has(m.p1) || regIds.has(m.p2)))
      .sort((a, b) => String(a.confirmed_at).localeCompare(String(b.confirmed_at)))
      .map(m => {
        const me = regIds.has(m.p1) ? m.p1 : m.p2, opp = me === m.p1 ? m.p2 : m.p1;
        return { m, me, opp, bye: !m.p2, won: m.winner === me, for: me === m.p1 ? m.score1 : m.score2, against: me === m.p1 ? m.score2 : m.score1,
          oppPid: opp ? (C.reg.get(opp) || {}).player_id : null };
      });
  }

  function playerStats(C, pid, f = {}) {
    const ms = playerMatches(C, pid, f), played = ms.filter(x => !x.bye);
    const s = {
      pid, name: (C.player.get(pid) || {}).name || pid,
      events: new Set(ms.map(x => x.m.event_id)).size,
      matches: played.length, wins: played.filter(x => x.won).length, byes: ms.filter(x => x.bye).length,
      pf: played.reduce((a, x) => a + x.for, 0), pa: played.reduce((a, x) => a + x.against, 0),
      battlesWon: 0, battlesLost: 0,
      finishFor: { spin: 0, over: 0, burst: 0, extreme: 0 }, finishAgainst: { spin: 0, over: 0, burst: 0, extreme: 0 },
      miscFor: 0, faults: {}, side: { B: { w: 0, n: 0 }, X: { w: 0, n: 0 } },
      comebacks: 0, shutouts: 0, close: { w: 0, n: 0 }, firstPoint: { w: 0, n: 0 }, upsets: 0, streak: 0,
      h2h: new Map(),
    };
    let run = 0;
    for (const x of played) {
      run = x.won ? run + 1 : 0; s.streak = Math.max(s.streak, run);
      if (x.won && x.against === 0) s.shutouts++;
      if (Math.abs(x.for - x.against) <= 2) { s.close.n++; if (x.won) s.close.w++; }
      const h = s.h2h.get(x.oppPid) || { pid: x.oppPid, name: (C.player.get(x.oppPid) || {}).name || x.oppPid, w: 0, l: 0 };
      x.won ? h.w++ : h.l++; s.h2h.set(x.oppPid, h);
      const pre = C.elo.pre.get(x.m.id);
      if (pre && x.won && pre[x.oppPid] - pre[pid] >= RULES.upsetGap) s.upsets++;
      const bs = C.battlesBy.get(x.m.id) || [];
      let mine = 0, theirs = 0, worst = 0;
      bs.forEach((b, i) => {
        const iScored = b.scorer === x.me;
        if (b.finish === 'misc') { if (iScored) s.miscFor += b.points; else s.faults[b.reason || 'Other'] = (s.faults[b.reason || 'Other'] || 0) + b.points; }
        else {
          iScored ? s.battlesWon++ : s.battlesLost++;
          (iScored ? s.finishFor : s.finishAgainst)[b.finish] += b.points;
          const side = b.b_side === x.me ? 'B' : 'X'; s.side[side].n++; if (iScored) s.side[side].w++;
        }
        iScored ? (mine += b.points) : (theirs += b.points);
        worst = Math.min(worst, mine - theirs);
        if (i === 0) { s.firstPoint.n += iScored ? 1 : 0; if (iScored && x.won) s.firstPoint.w++; }
      });
      if (x.won && worst <= -2) s.comebacks++;
    }
    // events: places and top-cut conversion
    s.history = [];
    for (const R of C.results) {
      const reg = C.regs.find(r => r.player_id === pid && r.division_id === R.division.id); if (!reg || !passes(C, f, R.event.id, R.division.id)) continue;
      s.history.push({ event: R.event, division: R.division, place: R.place.get(reg.id), of: R.players, cut: R.inCut.has(reg.id), finished: R.finished, reg });
    }
    s.history.sort((a, b) => String(b.event.event_date).localeCompare(String(a.event.event_date)));
    const fin = s.history.filter(h => h.finished);
    s.best = fin.length ? Math.min(...fin.map(h => h.place)) : null;
    s.podiums = fin.filter(h => h.place <= 3).length;
    s.titles = fin.filter(h => h.place === 1).length;
    s.cuts = fin.filter(h => h.cut).length; s.cutPodiums = fin.filter(h => h.cut && h.place <= 3).length;
    s.rating = Math.round(C.elo.rating.get(pid) ?? RULES.eloStart); s.ratingHistory = C.elo.history.get(pid) || []; s.rated = C.elo.games.get(pid) || 0;
    // parts they register
    const parts = new Map(), combos = new Map();
    for (const h of s.history) for (const bey of h.reg.deck || []) {
      const cn = comboName(C, bey); combos.set(cn, (combos.get(cn) || 0) + 1);
      for (const p of beyParts(bey)) { const k = p.key; const e = parts.get(k) || { key: k, name: partName(C, p.v), slot: p.slot, n: 0 }; e.n++; parts.set(k, e); }
    }
    s.parts = [...parts.values()].sort((a, b) => b.n - a.n);
    s.combos = [...combos.entries()].map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n);
    const h2h = [...s.h2h.values()].filter(h => h.pid);
    s.h2hList = h2h.sort((a, b) => (b.w + b.l) - (a.w + a.l) || b.w - a.w);
    const min3 = h2h.filter(h => h.w + h.l >= 3);
    s.mostBeaten = h2h.slice().sort((a, b) => b.w - a.w)[0] || null;
    s.toughest = h2h.slice().sort((a, b) => b.l - a.l)[0] || null;
    s.bestWr = min3.slice().sort((a, b) => b.w / (b.w + b.l) - a.w / (a.w + a.l))[0] || null;
    s.worstWr = min3.slice().sort((a, b) => a.w / (a.w + a.l) - b.w / (b.w + b.l))[0] || null;
    s.recent = ms.slice(-15).reverse();
    // their Beys in battle (only battles where the judge recorded the Bey)
    const mine = new Set(ms.map(x => x.me));
    const bb = new Map();
    for (const x of beyBattleSides(C, m => mine.has(m.p1) || mine.has(m.p2))) {
      if (!mine.has(x.reg)) continue;
      const cn = comboName(C, x.build), e = bb.get(cn) || { name: cn, n: 0, w: 0, fin: { spin: 0, over: 0, burst: 0, extreme: 0 } };
      e.n++; if (x.won) { e.w++; e.fin[x.finish]++; } bb.set(cn, e);
    }
    s.beys = [...bb.values()].sort((a, b) => b.n - a.n);
    return s;
  }

  // ---- meta: combos and parts from registered decks ----
  // scope: 'all' every registered deck, 'cut' players who reached the top cut, 'podium' top 3 finishers
  function meta(C, f = {}, scope = 'all') {
    const regs = [];
    const R2 = new Map(C.results.map(R => [R.division.id, R]));
    for (const reg of C.regs) {
      if (!passes(C, f, reg.event_id, reg.division_id)) continue;
      const R = R2.get(reg.division_id);
      const inCut = !!(R && R.inCut.has(reg.id)), place = R ? R.place.get(reg.id) : null;
      if (scope === 'cut' && !inCut) continue;
      if (scope === 'podium' && !(R && R.finished && place && place <= 3)) continue;
      regs.push({ reg, inCut, place });
    }
    // match record per registration (for deck-level win rates)
    const rec = new Map();
    for (const m of C.matches) {
      if (m.status !== 'done' || !m.p2) continue;
      for (const id of [m.p1, m.p2]) { const r = rec.get(id) || { w: 0, n: 0 }; r.n++; if (m.winner === id) r.w++; rec.set(id, r); }
    }
    const combos = new Map(), parts = new Map(), beys = [];
    let beyCount = 0;
    for (const { reg, inCut } of regs) {
      const r = rec.get(reg.id) || { w: 0, n: 0 };
      const seen = new Set();
      for (const bey of reg.deck || []) {
        const ps = beyParts(bey); if (!ps.length) continue;
        beyCount++;
        const cn = comboName(C, bey);
        const c = combos.get(cn) || { name: cn, n: 0, decks: new Set(), cut: 0, w: 0, m: 0, bn: 0, bw: 0, wf: { spin: 0, over: 0, burst: 0, extreme: 0 }, lf: { spin: 0, over: 0, burst: 0, extreme: 0 }, vs: new Map() };
        c.n++; if (inCut) c.cut++;
        if (!c.decks.has(reg.id)) { c.decks.add(reg.id); c.w += r.w; c.m += r.n; }
        combos.set(cn, c);
        beys.push({ reg: reg.id, combo: cn, parts: ps });
        for (const p of ps) {
          const e = parts.get(p.key) || { key: p.key, name: partName(C, p.v), abbr: partAbbr(C, p.v), slot: p.slot, group: groupOfSlot(p.slot), n: 0, cut: 0, w: 0, m: 0, decks: new Set(), bn: 0, bw: 0, wf: { spin: 0, over: 0, burst: 0, extreme: 0 }, lf: { spin: 0, over: 0, burst: 0, extreme: 0 }, vs: new Map() };
          e.n++; if (inCut) e.cut++;
          if (!seen.has(p.key)) { seen.add(p.key); e.decks.add(reg.id); e.w += r.w; e.m += r.n; }
          parts.set(p.key, e);
        }
      }
    }
    // battle-level: battles where the judge recorded this player's Bey
    const scopeRegs = new Set(regs.map(r => r.reg.id));
    const emptyFin = () => ({ spin: 0, over: 0, burst: 0, extreme: 0 });
    const blank = (name, extra) => ({ name, n: 0, cut: 0, w: 0, m: 0, decks: new Set(), bn: 0, bw: 0, wf: emptyFin(), lf: emptyFin(), vs: new Map(), ...extra });
    let recorded = 0;
    for (const x of beyBattleSides(C, m => passes(C, f, m.event_id, m.division_id))) {
      if (!scopeRegs.has(x.reg)) continue;
      recorded++;
      const cn = comboName(C, x.build), oc = x.opp ? comboName(C, x.opp) : null;
      if (!combos.has(cn)) combos.set(cn, blank(cn));
      const targets = [combos.get(cn)];
      for (const p of beyParts(x.build)) {
        if (!parts.has(p.key)) parts.set(p.key, blank(partName(C, p.v), { key: p.key, abbr: partAbbr(C, p.v), slot: p.slot, group: groupOfSlot(p.slot) }));
        targets.push(parts.get(p.key));
      }
      for (const t of targets) {
        t.bn = (t.bn || 0) + 1; t.wf = t.wf || emptyFin(); t.lf = t.lf || emptyFin(); t.vs = t.vs || new Map();
        if (x.won) { t.bw = (t.bw || 0) + 1; t.wf[x.finish]++; } else t.lf[x.finish]++;
      }
      if (oc) { const c = combos.get(cn), v = c.vs.get(oc) || { name: oc, n: 0, w: 0 }; v.n++; if (x.won) v.w++; c.vs.set(oc, v); }
    }
    const fin = x => ({ ...x, decks: x.decks.size, share: beyCount ? x.n / beyCount : 0, wr: x.m >= RULES.minMatches ? x.w / x.m : null,
      bn: x.bn || 0, bw: x.bw || 0, bwr: (x.bn || 0) >= RULES.minBattles ? x.bw / x.bn : null, wf: x.wf || emptyFin(), lf: x.lf || emptyFin(),
      vs: [...(x.vs || new Map()).values()].sort((a, b) => b.n - a.n) });
    return {
      scope, beyCount, deckCount: regs.length, recorded,
      combos: [...combos.values()].map(fin).sort((a, b) => b.n - a.n || b.bn - a.bn || a.name.localeCompare(b.name)),
      parts: [...parts.values()].map(fin).sort((a, b) => b.n - a.n || b.bn - a.bn || a.name.localeCompare(b.name)),
      beys,
    };
  }

  // parts most often used together with one part, grouped by slot, plus combos that contain it
  function pairings(C, M, key) {
    const withIt = M.beys.filter(b => b.parts.some(p => p.key === key));
    const groups = new Map();
    for (const b of withIt) for (const p of b.parts) {
      if (p.key === key) continue;
      const g = groupOfSlot(p.slot); if (!groups.has(g)) groups.set(g, new Map());
      const e = groups.get(g).get(p.key) || { name: partName(C, p.v), n: 0 }; e.n++; groups.get(g).set(p.key, e);
    }
    const combos = new Map(); for (const b of withIt) combos.set(b.combo, (combos.get(b.combo) || 0) + 1);
    return {
      total: withIt.length,
      groups: SLOT_GROUPS.filter(g => groups.has(g[0])).map(([k, label]) => ({ key: k, label, rows: [...groups.get(k).values()].sort((a, b) => b.n - a.n).map(e => ({ ...e, share: e.n / withIt.length })) })),
      combos: [...combos.entries()].map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n),
    };
  }

  // ---- event and organiser insights ----
  function insights(C, f = {}) {
    const ms = C.matches.filter(m => m.status === 'done' && m.p2 && passes(C, f, m.event_id, m.division_id));
    const fin = { spin: 0, over: 0, burst: 0, extreme: 0 }, finPts = { spin: 0, over: 0, burst: 0, extreme: 0 }, misc = {};
    let battles = 0, bWins = 0, sided = 0, miscPts = 0, withBeys = 0;
    const len4 = [], len7 = [], perMatch = [];
    for (const m of ms) {
      const bs = C.battlesBy.get(m.id) || [];
      if (bs.length) perMatch.push(bs.filter(b => b.finish !== 'misc').length);
      for (const b of bs) {
        if (b.finish === 'misc') { misc[b.reason || 'Other'] = (misc[b.reason || 'Other'] || 0) + 1; miscPts += b.points; continue; }
        battles++; fin[b.finish]++; finPts[b.finish] += b.points; if (b.b1 && b.b2) withBeys++;
        if (b.b_side) { sided++; if (b.scorer === b.b_side) bWins++; }
      }
      if (m.started_at && m.confirmed_at && m.confirmed_by && m.confirmed_by !== 'organiser' && m.confirmed_by !== 'bye') {
        const mins = (new Date(m.confirmed_at) - new Date(m.started_at)) / 60000;
        if (mins > 0.3 && mins < 60) (m.target === 7 ? len7 : len4).push(mins);
      }
    }
    const avg = a => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
    return { matches: ms.length, battles, withBeys, fin, finPts, misc, miscPts, bSide: sided ? bWins / sided : null, sided,
      len4: avg(len4), len7: avg(len7), n4: len4.length, n7: len7.length, battlesPerMatch: avg(perMatch) };
  }

  const api = { RULES, SLOT_GROUPS, seasonOf, seasons, build, seasonPoints, playerStats, meta, pairings, insights, comboName, passes };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.BF_S = api;
})(typeof window !== 'undefined' ? window : this);
