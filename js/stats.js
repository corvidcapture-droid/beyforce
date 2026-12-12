/* Beyforce — public statistics pages: rankings, player pages, parts and combos (meta), insights. */
let STATS = null, STATS_AT = 0;
async function loadStats() {
  if (STATS && Date.now() - STATS_AT < 60000) return STATS;
  const data = await rpc('stats_data');
  STATS = BF_S.build(data); STATS_AT = Date.now();
  return STATS;
}
const pct = (x, d = 0) => (x == null || isNaN(x) ? '—' : (x * 100).toFixed(d) + '%');
const plink = (pid, name) => `<a href="#/player/${encodeURIComponent(pid)}">${esc(name || pid)}</a>`;
const bar = (x, max) => `<span class="sbar"><i style="width:${max ? Math.round((x / max) * 100) : 0}%"></i></span>`;

// shared filter bar: season, division, region, tier (and event for insights)
function statFilters(C, f, opts = {}) {
  const seasons = BF_S.seasons(C);
  const divs = [...new Set(C.divisions.map(d => d.name))];
  const regions = [...new Set(C.events.map(e => e.region).filter(Boolean))];
  const sel = (id, label, all, list, cur) => `<label class="sf"><span>${label}</span><select id="${id}">${all ? `<option value="">${all}</option>` : ''}${list.map(v => { const [val, txt] = Array.isArray(v) ? v : [v, v]; return `<option value="${esc(val)}" ${cur === val ? 'selected' : ''}>${esc(txt)}</option>`; }).join('')}</select></label>`;
  return `<div class="sfilters">
    ${sel('f-season', 'Season', opts.allSeasons ? 'All time' : '', seasons, f.season)}
    ${sel('f-division', 'Division', 'All', divs, f.division)}
    ${sel('f-region', 'Region', 'All', regions, f.region)}
    ${opts.noTier ? '' : sel('f-tier', 'Tier', 'All', ['X1', 'X2', 'X3'], f.tier)}
    ${opts.events ? sel('f-event', 'Event', 'All', C.events.slice().reverse().map(e => [e.id, `${e.name} (${e.event_date})`]), f.event) : ''}
  </div>`;
}
function readFilters(f) {
  for (const k of ['season', 'division', 'region', 'tier', 'event']) { const el = $('#f-' + k); if (el) f[k] = el.value; }
  return f;
}
// passes() treats a division filter as a division name
const F = f => ({ ...f, division: f.division || '' });

PAGES.rankings = async main => {
  main.innerHTML = '<section class="wrap"><p class="muted">Loading rankings…</p></section>';
  const C = await loadStats();
  const seasons = BF_S.seasons(C);
  const f = { season: seasons[0] || '', division: '', region: '', tier: '' };
  let view = 'points';
  const draw = () => {
    const rows = BF_S.seasonPoints(C, F(f));
    const elo = [...C.elo.rating.entries()].map(([pid, r]) => ({ pid, name: (C.player.get(pid) || {}).name || pid, r: Math.round(r), games: C.elo.games.get(pid) || 0 }))
      .filter(x => !f.division && !f.region ? true : C.regs.some(g => g.player_id === x.pid && BF_S.passes(C, F({ ...f, season: '', tier: '' }), g.event_id, g.division_id)))
      .sort((a, b) => b.r - a.r);
    main.innerHTML = `<section class="wrap"><h1>Rankings</h1>
      <div class="tabs">${[['points', 'Season points'], ['elo', 'Skill rating']].map(([k, l]) => `<button class="${view === k ? 'on' : ''}" data-view="${k}">${l}</button>`).join('')}</div>
      ${statFilters(C, f, { noTier: view === 'elo' })}
      ${view === 'points' ? (rows.length ? `<div class="panel scroll"><table class="t"><thead><tr><th>#</th><th>Player</th><th class="num">Points</th><th class="num">Events</th><th class="num">Wins</th><th class="num">Podiums</th><th class="num">Best</th></tr></thead><tbody>
        ${rows.map(r => `<tr><td>${r.rank}</td><td>${plink(r.pid, r.name)}</td><td class="num"><b>${r.points}</b></td><td class="num">${r.events}</td><td class="num">${r.wins}</td><td class="num">${r.podiums}</td><td class="num">${r.best}</td></tr>`).join('')}
        </tbody></table></div>` : '<div class="panel"><p class="muted">No finished ranked events match these filters.</p></div>')
        + `<details class="panel"><summary><b>How points work</b></summary><p>1st 100 · 2nd 75 · 3rd–4th 55 · 5th–8th 35, plus 3 for each Swiss match won (byes don't count).</p>
          <p>Tier: X1 counts in full, X2 at half, X3 doesn't count. Event size: 8 players ×0.75, 16 ×1, 32 ×1.25, 64 or more ×1.5. Seasons run January–June (S1) and July–December (S2).</p></details>`
      : `<div class="panel scroll"><table class="t"><thead><tr><th>#</th><th>Player</th><th class="num">Rating</th><th class="num">Ranked matches</th></tr></thead><tbody>
        ${elo.map((r, i) => `<tr><td>${i + 1}</td><td>${plink(r.pid, r.name)}</td><td class="num"><b>${r.r}</b></td><td class="num">${r.games}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">No ranked matches yet.</td></tr>'}
        </tbody></table><p class="muted" style="margin-top:10px">Elo-style rating across all X1 and X2 matches: everyone starts at 1500, and beating a higher-rated player earns more. It never resets between seasons.</p></div>`}
    </section>`;
    $$('[data-view]').forEach(b => b.onclick = () => { view = b.dataset.view; draw(); });
    $$('.sfilters select').forEach(s => s.onchange = () => { readFilters(f); draw(); });
  };
  draw();
};

function sparkline(hist) {
  if (hist.length < 2) return '';
  const w = 600, h = 120, rs = hist.map(x => x.rating), lo = Math.min(...rs, 1500) - 10, hi = Math.max(...rs, 1500) + 10;
  const X = i => (i / (hist.length - 1)) * w, Y = r => h - ((r - lo) / (hi - lo)) * h;
  return `<svg viewBox="0 0 ${w} ${h}" class="spark" preserveAspectRatio="none" role="img" aria-label="Rating history">
    <line x1="0" x2="${w}" y1="${Y(1500)}" y2="${Y(1500)}" class="base"/>
    <polyline points="${hist.map((x, i) => `${X(i).toFixed(1)},${Y(x.rating).toFixed(1)}`).join(' ')}"/></svg>`;
}

PAGES.player = async (main, [pid]) => {
  main.innerHTML = '<section class="wrap"><p class="muted">Loading…</p></section>';
  const C = await loadStats();
  const own = S.user && ((S.players || []).some(p => p.id === pid) || (S.account && S.account.is_organiser));
  if (!C.player.has(pid)) {
    if (!own) { main.innerHTML = `<section class="wrap"><h1>Player not found</h1><p class="muted">No results for ${esc(pid)} yet.</p></section>`; return; }
    const me = (S.players || []).find(p => p.id === pid);
    main.innerHTML = `<section class="wrap"><a href="#/account">← Account</a><h1>${esc(me ? shownName(me) : pid)}</h1><div id="pdecks"></div><div class="panel"><p class="muted" style="margin:0">No event results yet. Stats appear here after the first event.</p></div></section>`;
    savedDecksPanel($('#pdecks'), pid, (S.players || []).some(p => p.id === pid) ? 'Your decks' : 'Saved decks');
    return;
  }
  const f = { season: '', division: '', region: '', tier: '' };
  const draw = () => {
    const s = BF_S.playerStats(C, pid, F(f));
    const fins = ['spin', 'over', 'burst', 'extreme'], maxF = Math.max(1, ...fins.map(k => Math.max(s.finishFor[k], s.finishAgainst[k])));
    const faults = Object.entries(s.faults).sort((a, b) => b[1] - a[1]);
    const stat = (v, l) => `<div class="kpi"><b>${v}</b><span>${l}</span></div>`;
    main.innerHTML = `<section class="wrap"><a href="#/rankings">← Rankings</a><h1>${esc(s.name)}</h1>
      ${own ? '<div id="pdecks"></div>' : ''}
      ${statFilters(C, f, { allSeasons: true })}
      <div class="kpis">${stat(s.rating, 'Skill rating')}${stat(s.events, 'Events')}${stat(s.best ? '#' + s.best : '—', 'Best finish')}${stat(s.titles, 'Titles')}${stat(s.podiums, 'Podiums')}
        ${stat(`${s.wins}–${s.matches - s.wins}`, 'Match W–L')}${stat(pct(s.matches ? s.wins / s.matches : null), 'Match win rate')}${stat(`${s.battlesWon}–${s.battlesLost}`, 'Battles W–L')}</div>
      ${s.ratingHistory.length > 1 ? `<div class="panel"><h3>Skill rating history</h3>${sparkline(s.ratingHistory)}<p class="muted" style="margin:6px 0 0">${s.rated} ranked matches · dashed line = 1500 start</p></div>` : ''}
      <div class="two">
        <div class="panel"><h3>Finish profile</h3><p class="muted" style="margin-top:0">Points scored and conceded by each finish.</p>
          <table class="t"><thead><tr><th>Finish</th><th class="num">Scored</th><th></th><th class="num">Conceded</th></tr></thead><tbody>
          ${fins.map(k => `<tr><td>${FIN_LABEL[k]}</td><td class="num">${s.finishFor[k]}</td><td>${bar(s.finishFor[k], maxF)}${bar(s.finishAgainst[k], maxF).replace('sbar', 'sbar neg')}</td><td class="num">${s.finishAgainst[k]}</td></tr>`).join('')}
          </tbody></table>
          <p class="muted">Avg per match: ${s.matches ? (s.pf / s.matches).toFixed(1) : '—'} scored, ${s.matches ? (s.pa / s.matches).toFixed(1) : '—'} conceded.</p></div>
        <div class="panel"><h3>Sides and discipline</h3>
          <table class="t"><tbody>
            <tr><td>B-side battles won</td><td class="num">${s.side.B.w}/${s.side.B.n} (${pct(s.side.B.n ? s.side.B.w / s.side.B.n : null)})</td></tr>
            <tr><td>X-side battles won</td><td class="num">${s.side.X.w}/${s.side.X.n} (${pct(s.side.X.n ? s.side.X.w / s.side.X.n : null)})</td></tr>
            <tr><td>Misc points gained from opponents' faults</td><td class="num">${s.miscFor}</td></tr>
            <tr><td>Points given away (faults)</td><td class="num">${faults.reduce((a, x) => a + x[1], 0)}</td></tr>
            ${faults.map(([r, n]) => `<tr><td style="padding-left:20px"><small>${esc(r)}</small></td><td class="num"><small>${n}</small></td></tr>`).join('')}
          </tbody></table></div>
      </div>
      <div class="panel"><h3>Clutch</h3><div class="kpis small">
        ${stat(s.comebacks, 'Comebacks (won from 2+ down)')}${stat(s.shutouts, 'Shutouts (won 4–0 / 7–0)')}${stat(`${s.close.w}–${s.close.n - s.close.w}`, 'Close matches (±2)')}
        ${stat(pct(s.firstPoint.n ? s.firstPoint.w / s.firstPoint.n : null), 'Won after scoring first')}${stat(s.cuts ? `${s.cutPodiums}/${s.cuts}` : '—', 'Top cuts → podium')}
        ${stat(s.upsets, 'Upset wins (vs 100+ higher)')}${stat(s.streak, 'Longest win streak')}</div></div>
      <div class="two">
        <div class="panel"><h3>Events</h3>${s.history.length ? `<table class="t"><tbody>${s.history.map(h => `<tr><td><a href="#/event/${h.event.id}/ranking">${esc(h.event.name)}</a><br><small class="muted">${esc(h.event.event_date)} · ${esc(h.division.name)} · ${esc(h.event.tier)}</small></td><td class="num">${h.finished ? `<b>#${h.place}</b> of ${h.of}` : 'In progress'}${h.cut ? '<br><small class="muted">top cut</small>' : ''}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">No events.</p>'}</div>
        <div class="panel"><h3>Head to head</h3>${s.h2hList.length ? `<table class="t"><thead><tr><th>Opponent</th><th class="num">W–L</th></tr></thead><tbody>${s.h2hList.slice(0, 12).map(h => `<tr><td>${plink(h.pid, h.name)}</td><td class="num">${h.w}–${h.l}</td></tr>`).join('')}</tbody></table>
          <p class="muted">${s.mostBeaten && s.mostBeaten.w ? `Most beaten: ${esc(s.mostBeaten.name)} (${s.mostBeaten.w}). ` : ''}${s.toughest && s.toughest.l ? `Toughest: ${esc(s.toughest.name)} (${s.toughest.l} losses). ` : ''}${s.bestWr ? `Best win rate (3+ matches): ${esc(s.bestWr.name)}. ` : ''}${s.worstWr && s.worstWr !== s.bestWr ? `Worst: ${esc(s.worstWr.name)}.` : ''}</p>` : '<p class="muted">No matches yet.</p>'}</div>
      </div>
      <div class="two">
        <div class="panel"><h3>Their Beys in battle</h3>${s.beys.length ? `<table class="t"><thead><tr><th>Combo</th><th class="num">Battles</th><th class="num">W–L</th><th class="num">Win %</th><th>Wins mostly by</th></tr></thead><tbody>${s.beys.slice(0, 10).map(b => { const top = Object.entries(b.fin).sort((x, y) => y[1] - x[1])[0]; return `<tr><td>${esc(b.name)}</td><td class="num">${b.n}</td><td class="num">${b.w}–${b.n - b.w}</td><td class="num">${pct(b.w / b.n)}</td><td>${b.w ? FIN_LABEL[top[0]] : '—'}</td></tr>`; }).join('')}</tbody></table>` : '<p class="muted">No battles with Beys recorded yet.</p>'}</div>
        <div class="panel"><h3>Most-registered combos</h3>${s.combos.length ? `<table class="t"><tbody>${s.combos.slice(0, 10).map(c => `<tr><td>${esc(c.name)}</td><td class="num">${c.n}×</td></tr>`).join('')}</tbody></table>` : '<p class="muted">No decks.</p>'}</div>
        <div class="panel"><h3>Most-registered parts</h3>${s.parts.length ? `<table class="t"><tbody>${s.parts.slice(0, 10).map(p => `<tr><td>${esc(p.name)} <small class="muted">${esc(SLOT_NAMES[p.slot] || p.slot)}</small></td><td class="num">${p.n}×</td></tr>`).join('')}</tbody></table>` : '<p class="muted">No decks.</p>'}</div>
      </div>
      <div class="panel"><h3>Recent matches</h3>${s.recent.length ? `<table class="t"><tbody>${s.recent.map(x => `<tr><td>${x.bye ? 'Bye' : `${x.won ? '<b class="wl w">W</b>' : '<b class="wl l">L</b>'} vs ${plink(x.oppPid, (C.player.get(x.oppPid) || {}).name)}`}<br><small class="muted">${esc((C.ev.get(x.m.event_id) || {}).name || '')} · ${x.m.stage === 'cut' ? 'Top cut' : 'Round ' + x.m.round_no}</small></td><td class="num">${x.bye ? '' : `${x.for}–${x.against}`}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">No matches yet.</p>'}</div>
    </section>`;
    $$('.sfilters select').forEach(sl => sl.onchange = () => { readFilters(f); draw(); });
    if (own) savedDecksPanel($('#pdecks'), pid, (S.players || []).some(p => p.id === pid) ? 'Your decks' : 'Saved decks');
  };
  draw();
};
const FIN_LABEL = { spin: 'Spin', over: 'Over', burst: 'Burst', extreme: 'Extreme' };

PAGES.meta = async (main, [tab]) => {
  main.innerHTML = '<section class="wrap"><p class="muted">Loading…</p></section>';
  const C = await loadStats();
  const f = { season: '', division: '', region: '', tier: '', event: '' };
  let view = tab || 'combos', group = 'blades', scope = 'all', sort = 'n', limit = 50;
  const draw = () => {
    const M = BF_S.meta(C, F(f), scope);
    const scopeBar = `<div class="tabs small">${[['all', 'All decks'], ['cut', 'Top cut'], ['podium', 'Podium']].map(([k, l]) => `<button class="${scope === k ? 'on' : ''}" data-scope="${k}">${l}</button>`).join('')}</div>`;
    const sortSel = `<label class="sf"><span>Sort</span><select id="m-sort">${[['n', 'Usage'], ['cut', 'Top-cut usage'], ['bn', 'Battles recorded'], ['bwr', 'Battle win rate'], ['wr', 'Deck match win rate']].map(([k, l]) => `<option value="${k}" ${sort === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>`;
    const sorter = (a, b) => sort === 'wr' ? ((b.wr ?? -1) - (a.wr ?? -1)) || b.n - a.n : sort === 'bwr' ? ((b.bwr ?? -1) - (a.bwr ?? -1)) || b.bn - a.bn : sort === 'bn' ? b.bn - a.bn : sort === 'cut' ? b.cut - a.cut || b.n - a.n : b.n - a.n;
    const bwrCell = x => x.bwr == null ? `<small class="muted">${x.bn} of ${BF_S.RULES.minBattles}</small>` : pct(x.bwr);
    let body = '';
    if (view === 'combos') {
      const rows = M.combos.slice().sort(sorter).slice(0, limit);
      body = `${scopeBar}<div class="row" style="justify-content:space-between">${sortSel}<span class="muted">${M.combos.length} unique combos · ${M.beyCount} usages · ${M.deckCount} decks</span></div>
        <div class="panel scroll"><table class="t"><thead><tr><th>#</th><th>Combo</th><th class="num">Usage</th><th class="num">In top cut</th><th class="num">Battles</th><th class="num">Battle win rate</th><th></th></tr></thead><tbody>
        ${rows.map((c, i) => `<tr class="clickrow" data-combo="${esc(c.name)}"><td>${i + 1}</td><td>${esc(c.name)}</td><td class="num"><b>${c.n}</b></td><td class="num">${c.cut}</td><td class="num">${c.bn}</td><td class="num">${bwrCell(c)}</td><td class="num">›</td></tr>`).join('') || '<tr><td colspan="7" class="muted">No decks match these filters.</td></tr>'}
        </tbody></table><p class="muted" style="margin-top:10px">Tap a combo for its finishes and matchups.</p></div>`;
    } else if (view === 'parts') {
      const rows = M.parts.filter(p => p.group === group).sort(sorter).slice(0, limit);
      const all = M.parts.filter(p => p.group === group);
      body = `${scopeBar}<div class="tabs small">${BF_S.SLOT_GROUPS.map(([k, l]) => `<button class="${group === k ? 'on' : ''}" data-group="${k}">${l}</button>`).join('')}</div>
        <div class="row" style="justify-content:space-between">${sortSel}<span class="muted">${all.length} ${esc((BF_S.SLOT_GROUPS.find(g => g[0] === group) || [])[1] || '').toLowerCase()} · ${all.reduce((a, p) => a + p.n, 0)} usages</span></div>
        <div class="panel scroll"><table class="t"><thead><tr><th>Part</th><th class="num">Usage</th><th class="num">In top cut</th><th class="num">Battles</th><th class="num">Battle win rate</th><th></th></tr></thead><tbody>
        ${rows.map(p => `<tr class="clickrow" data-pair="${esc(p.key)}"><td>${esc(p.name)}${p.abbr && p.abbr !== p.name ? ` <small class="muted">${esc(p.abbr)}</small>` : ''}</td><td class="num"><b>${p.n}</b></td><td class="num">${p.cut}</td><td class="num">${p.bn}</td><td class="num">${bwrCell(p)}</td><td class="num">›</td></tr>`).join('') || '<tr><td colspan="6" class="muted">No parts match these filters.</td></tr>'}
        </tbody></table><p class="muted" style="margin-top:10px">Tap a part for its pairings, finishes and win rates.</p></div>`;
    } else {
      const I = BF_S.insights(C, F(f));
      const fins = ['spin', 'over', 'burst', 'extreme'], maxF = Math.max(1, ...fins.map(k => I.fin[k]));
      const misc = Object.entries(I.misc).sort((a, b) => b[1] - a[1]);
      body = `<div class="kpis">
          <div class="kpi"><b>${I.matches}</b><span>Matches</span></div><div class="kpi"><b>${I.battles}</b><span>Battles</span></div>
          <div class="kpi"><b>${I.battlesPerMatch ? I.battlesPerMatch.toFixed(1) : '—'}</b><span>Battles per match</span></div>
          <div class="kpi"><b>${I.len4 ? I.len4.toFixed(1) + ' min' : '—'}</b><span>Avg match, first to 4${I.n4 ? ` (${I.n4})` : ''}</span></div>
          <div class="kpi"><b>${I.len7 ? I.len7.toFixed(1) + ' min' : '—'}</b><span>Avg match, first to 7${I.n7 ? ` (${I.n7})` : ''}</span></div>
          <div class="kpi"><b>${pct(I.bSide)}</b><span>Battles won by B-side</span></div>
          <div class="kpi"><b>${pct(I.battles ? I.withBeys / I.battles : null)}</b><span>Battles with both Beys recorded</span></div></div>
        <div class="two"><div class="panel"><h3>Finish mix</h3><table class="t"><thead><tr><th>Finish</th><th class="num">Battles</th><th></th><th class="num">Share</th></tr></thead><tbody>
          ${fins.map(k => `<tr><td>${FIN_LABEL[k]}</td><td class="num">${I.fin[k]}</td><td>${bar(I.fin[k], maxF)}</td><td class="num">${pct(I.battles ? I.fin[k] / I.battles : null)}</td></tr>`).join('')}</tbody></table></div>
        <div class="panel"><h3>Misc points by reason</h3>${misc.length ? `<table class="t"><tbody>${misc.map(([r, n]) => `<tr><td>${esc(r)}</td><td class="num">${n}</td></tr>`).join('')}</tbody></table><p class="muted">${I.miscPts} points in total. A high count shows where launch rules need explaining.</p>` : '<p class="muted">None recorded.</p>'}</div></div>
        <p class="muted">Match times count only judge-scored matches, from the first battle to the confirm tap.</p>`;
    }
    main.innerHTML = `<section class="wrap"><h1>Parts and combos</h1>
      <p class="muted">Usage counts every registered deck. Battles and battle win rates come only from battles where the judge recorded which Bey each player launched${M.recorded ? '' : ' (none yet for these filters)'}. Win rates show after ${BF_S.RULES.minBattles} battles.</p>
      <div class="tabs">${[['combos', 'Combos'], ['parts', 'Parts'], ['insights', 'Insights']].map(([k, l]) => `<button class="${view === k ? 'on' : ''}" data-view="${k}">${l}</button>`).join('')}</div>
      <details class="panel sfwrap" ${Object.values(f).some(Boolean) ? 'open' : ''}><summary><b>Filters</b>${Object.values(f).some(Boolean) ? ' <small class="muted">(on)</small>' : ''}</summary>${statFilters(C, f, { allSeasons: true, events: true })}</details>
      ${body}</section>`;
    $$('[data-view]').forEach(b => b.onclick = () => { view = b.dataset.view; draw(); });
    $$('[data-scope]').forEach(b => b.onclick = () => { scope = b.dataset.scope; draw(); });
    $$('[data-group]').forEach(b => b.onclick = () => { group = b.dataset.group; draw(); });
    if ($('#m-sort')) $('#m-sort').onchange = () => { sort = $('#m-sort').value; draw(); };
    $$('.sfilters select').forEach(s => s.onchange = () => { readFilters(f); draw(); });
    $$('[data-pair]').forEach(r => r.onclick = () => showPairing(C, M, r.dataset.pair));
    $$('[data-combo]').forEach(r => r.onclick = () => showCombo(C, M, r.dataset.combo));
  };
  draw();
};

function battleBlock(x) {
  const fins = ['spin', 'over', 'burst', 'extreme'], wins = fins.reduce((a, k) => a + x.wf[k], 0), losses = fins.reduce((a, k) => a + x.lf[k], 0);
  return `<div class="kpis small" style="margin:12px 0">
      <div class="kpi"><b>${x.bw}–${x.bn - x.bw}</b><span>Battles W–L</span></div>
      <div class="kpi"><b>${x.bwr == null ? '—' : pct(x.bwr)}</b><span>${x.bwr == null ? `Battle win rate after ${BF_S.RULES.minBattles} (${x.bn} so far)` : 'Battle win rate'}</span></div>
      <div class="kpi"><b>${x.wr == null ? '—' : pct(x.wr)}</b><span>${x.wr == null ? `Deck match win rate after ${BF_S.RULES.minMatches} (${x.m})` : 'Deck match win rate'}</span></div></div>
    ${x.bn ? `<table class="t"><thead><tr><th>Finish</th><th class="num">Wins by</th><th class="num">Losses by</th></tr></thead><tbody>${fins.map(k => `<tr><td>${FIN_LABEL[k]}</td><td class="num">${x.wf[k]} <small class="muted">${pct(wins ? x.wf[k] / wins : null)}</small></td><td class="num">${x.lf[k]} <small class="muted">${pct(losses ? x.lf[k] / losses : null)}</small></td></tr>`).join('')}</tbody></table>` : ''}`;
}
function showCombo(C, M, name) {
  const c = M.combos.find(x => x.name === name); if (!c) return;
  const vs = c.vs.filter(v => v.n >= BF_S.RULES.minMatchup);
  const md = modal(`<div class="row" style="justify-content:space-between;align-items:flex-start"><h2 style="margin:0">${esc(c.name)}</h2><button class="btn ghost small" data-x aria-label="Close">✕</button></div>
    <p class="muted" style="margin:6px 0 0">${c.n} usages in registered decks · ${c.cut} in top cut</p>
    ${battleBlock(c)}
    <h3>Matchups</h3>${vs.length ? `<table class="t"><thead><tr><th>Against</th><th class="num">Battles</th><th class="num">Won</th></tr></thead><tbody>${vs.slice(0, 15).map(v => `<tr><td>${esc(v.name)}</td><td class="num">${v.n}</td><td class="num">${pct(v.w / v.n)}</td></tr>`).join('')}</tbody></table>` : `<p class="muted">Matchups show once two combos have met in ${BF_S.RULES.minMatchup} or more battles.</p>`}`);
  Object.assign(md.el.firstElementChild.style, { width: 'min(94vw, 640px)', maxHeight: '88vh', overflowY: 'auto' });
  $('[data-x]', md.el).onclick = md.close;
}
function showPairing(C, M, key) {
  const part = M.parts.find(p => p.key === key); const P = BF_S.pairings(C, M, key);
  const md = modal(`<div class="row" style="justify-content:space-between;align-items:flex-start"><h2 style="margin:0">Pairing details</h2><button class="btn ghost small" data-x aria-label="Close">✕</button></div>
    <div class="panel" style="margin-top:12px"><h3 style="margin:0">${esc(part.name)}</h3><p class="muted" style="margin:4px 0 0">${part.n} total usages · ${part.cut} in top cut</p></div>
    ${battleBlock(part)}
    ${P.groups.map(g => `<h3>${esc(g.label)}</h3><table class="t"><thead><tr><th>Part</th><th class="num">Co-usage</th><th class="num">%</th></tr></thead><tbody>${g.rows.slice(0, 12).map(r => `<tr><td>${esc(r.name)}</td><td class="num">${r.n}</td><td class="num">${pct(r.share, 1)}</td></tr>`).join('')}</tbody></table>`).join('')}
    <h3>Combos with ${esc(part.name)}</h3><table class="t"><tbody>${P.combos.slice(0, 12).map(c => `<tr><td>${esc(c.name)}</td><td class="num">${c.n}</td></tr>`).join('')}</tbody></table>`);
  Object.assign(md.el.firstElementChild.style, { width: 'min(94vw, 640px)', maxHeight: '88vh', overflowY: 'auto' });
  $('[data-x]', md.el).onclick = md.close;
}
