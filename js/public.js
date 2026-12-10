/* Beyforce — public pages: events, event detail, station board, next match, rulings, privacy. */
'use strict';

async function loadEvent(id) {
  const [ev, divisions, stations, rounds, matches, entries] = await Promise.all([
    q(sb.from('events').select('*').eq('id', id).maybeSingle()),
    q(sb.from('divisions').select('*').eq('event_id', id).order('sort')),
    q(sb.from('stations').select('*').eq('event_id', id).order('number')),
    q(sb.from('rounds').select('*').eq('event_id', id).order('created_at')),
    q(sb.from('matches').select('*').eq('event_id', id).order('queued_at')),
    q(sb.from('entries').select('*').eq('event_id', id))
  ]);
  if (!ev) throw new Error('Event not found');
  const reg = new Map(entries.map(e => [e.id, e]));
  const roundById = new Map(rounds.map(r => [r.id, r]));
  for (const m of matches) { const r = roundById.get(m.round_id); m.stage = r ? r.stage : 'swiss'; m.round_no = r ? r.number : 0; }
  const jids = [...new Set(stations.flatMap(s => s.judges))];
  const jc = jids.length ? await q(sb.from('player_cards').select('id, name').in('id', jids)) : [];
  const judgeNames = new Map(jc.map(c => [c.id, c.name]));
  return { ev, divisions, stations, rounds, matches, entries, reg, roundById, judgeNames };
}
const judgeName = (D, id) => (D.judgeNames && D.judgeNames.get(id)) || id;
const regName = (D, id) => id ? ((D.reg.get(id) || {}).name || 'Withdrawn player') : 'Bye';

/* ---------- home ---------- */
PAGES.home = async main => {
  const evs = await q(sb.from('events').select('*').neq('status', 'draft').order('event_date', { ascending: false }).limit(60));
  const today = new Date().toISOString().slice(0, 10);
  const up = evs.filter(e => e.status !== 'finished' && e.event_date >= today).reverse();
  const live = evs.filter(e => e.status === 'running');
  const past = evs.filter(e => e.status === 'finished' || (e.event_date < today && e.status !== 'running'));
  const card = e => `<a class="panel ev" href="#/event/${e.id}"><div class="row">${tierChip(e.tier)} ${statusChip(e.status)} <small>${esc(e.region)}</small></div>
    <h3>${esc(e.name)}</h3><p class="muted" style="margin:0">${fmtDate(e.event_date)}${e.venue ? ' · ' + esc(e.venue) : ''}</p></a>`;
  main.innerHTML = `<section class="wrap">
    <h1>Events</h1>
    ${live.length ? `<h2>Happening now</h2><div class="grid">${live.map(card).join('')}</div>` : ''}
    <h2>Coming up</h2>${up.filter(e => e.status !== 'running').length ? `<div class="grid">${up.filter(e => e.status !== 'running').map(card).join('')}</div>` : '<p class="muted">No events announced yet.</p>'}
    ${past.length ? `<h2>Past events</h2><div class="grid">${past.map(card).join('')}</div>` : ''}
  </section>`;
};

/* ---------- event page ---------- */
PAGES.event = async (main, [id, tab]) => {
  await DECK.load();
  let D = await loadEvent(id);
  let cur = tab || (D.ev.status === 'running' ? 'matches' : D.ev.status === 'finished' ? 'ranking' : 'info');
  let div = D.divisions[0] ? D.divisions[0].id : null;
  const draw = () => {
    const { ev } = D;
    const ds = D.divisions.find(d => d.id === div) || D.divisions[0];
    const entries = D.entries.filter(e => !ds || e.division_id === ds.id).sort((a, b) => a.name.localeCompare(b.name));
    const ms = D.matches.filter(m => !ds || m.division_id === ds.id);
    const pl = r => { const e = D.entries.find(x => x.id === r.id); return e ? `<a href="#/player/${encodeURIComponent(e.player_id)}">${esc(r.name)}</a>` : esc(r.name); };
    const banned = (ev.settings.banned || []).map(Number);
    main.innerHTML = `<section class="wrap">
      <div class="row">${tierChip(ev.tier)} ${statusChip(ev.status)} <small>${esc(ev.region)}</small></div>
      <h1 style="margin-top:8px">${esc(ev.name)}</h1>
      <p class="muted">${fmtDate(ev.event_date)}${ev.venue ? ' · ' + esc(ev.venue) : ''}</p>
      <div class="row" style="margin-bottom:16px">
        ${ev.status === 'open' || ev.status === 'running' ? `<a class="btn primary" href="#/register/${ev.id}">Register a player</a>` : ''}
        ${ev.status === 'running' ? `<a class="btn" href="#/board/${ev.id}">Station board</a>` : ''}
        <a class="btn ghost" href="#/next">Find my match</a>
      </div>
      <div class="tabs" role="tablist">${[['info', 'Info'], ['players', `Players (${D.entries.length})`], ['matches', 'Matches'], ['ranking', 'Final ranking'], ['standings', 'Swiss standings']].map(([k, l]) => `<button role="tab" aria-selected="${cur === k}" class="${cur === k ? 'on' : ''}" data-tab="${k}">${l}</button>`).join('')}</div>
      ${D.divisions.length > 1 && cur !== 'info' ? `<div class="tabs">${D.divisions.map(d => `<button class="${d.id === div ? 'on' : ''}" data-div="${d.id}">${esc(d.name)}</button>`).join('')}</div>` : ''}
      <div id="ev-body"></div></section>`;
    const body = $('#ev-body');
    if (cur === 'info') {
      const s = ev.settings || {};
      body.innerHTML = `<div class="panel"><table class="t"><tbody>
        <tr><td>Tier</td><td>${tierChip(ev.tier)} ${ev.tier === 'X3' ? 'Casual: doesn\'t count for rankings' : ev.tier === 'X2' ? 'Ranked, with a twist' : 'Full competitive format'}</td></tr>
        ${ev.twist ? `<tr><td>Twist</td><td>${esc(ev.twist)}</td></tr>` : ''}
        <tr><td>Format</td><td>${esc((PRESETS[s.preset] || {}).name || s.format)}</td></tr>
        <tr><td>Points to win</td><td>${s.roundTarget || 4} per round${s.cut ? `, ${s.finalTarget || 7} in the final` : ''}</td></tr>
        <tr><td>Deck</td><td>${s.deckSize || 3} Beys, no repeating parts</td></tr>
        <tr><td>Banned parts</td><td>${banned.length ? banned.map(b => esc(DECK.label({ id: b }))).join(', ') : 'None'}</td></tr>
        <tr><td>Divisions</td><td>${D.divisions.map(d => esc(d.name)).join(', ')}</td></tr>
        <tr><td>Rulings</td><td><a href="#/rules">Beyforce rulings ${esc(RULES_VERSION)}</a></td></tr>
      </tbody></table></div>`;
    } else if (cur === 'players') {
      body.innerHTML = entries.length ? `<div class="panel scroll"><table class="t"><thead><tr><th>Player</th><th>ID</th><th>Deck</th><th>Checked in</th></tr></thead><tbody>
        ${entries.map(e => `<tr><td>${esc(e.name)}${e.dropped ? ' <span class="chip bad">Dropped</span>' : ''}</td><td>${esc(e.player_id)}</td><td>${e.deck_status === 'verified' ? '<span class="chip good">Checked</span>' : '<span class="chip">Not checked</span>'}</td><td>${e.checked_in ? 'Yes' : '—'}</td></tr>`).join('')}
        </tbody></table></div>` : '<p class="muted">Nobody has registered in this division yet.</p>';
    } else if (cur === 'matches') {
      const rounds = D.rounds.filter(r => !ds || r.division_id === ds.id).slice().reverse();
      body.innerHTML = rounds.length ? rounds.map(r => {
        const rm = ms.filter(m => m.round_id === r.id).sort((a, b) => a.slot - b.slot);
        return `<div class="panel"><h3>${r.stage === 'cut' ? cutName(r, D) : 'Round ' + r.number}</h3>${rm.map(m => matchRow(D, m)).join('')}</div>`;
      }).join('') : '<p class="muted">No rounds yet.</p>';
    } else if (cur === 'ranking') {
      const regs = entries.map(e => ({ id: e.id, name: e.name, seed: e.seed, dropped: e.dropped }));
      const rk = BF_T.finalRanking(regs, ms.map(m => ({ ...m, round: m.round_no })));
      const done = D.ev.status === 'finished' || rk.some(r => r.note === 'Champion');
      const medal = n => n === 1 ? '🥇' : n === 2 ? '🥈' : n === 3 ? '🥉' : '';
      body.innerHTML = rk.length && ms.some(m => m.status === 'done') ? `${done ? '' : '<div class="note"><p>The tournament is still running. This ranking will change.</p></div>'}
        ${rk.length >= 3 && done ? `<div class="podium">${[rk[1], rk[0], rk[2]].map(r => `<div class="pod p${r.place}"><div class="pm">${medal(r.place)}</div><b>${esc(r.name)}</b><small>${r.place === 1 ? '1st' : r.place === 2 ? '2nd' : '3rd'}${r.note ? ' · ' + esc(r.note) : ''}</small></div>`).join('')}</div>` : ''}
        <div class="panel scroll"><table class="t"><thead><tr><th>Place</th><th>Player</th><th>Result</th><th class="num">Swiss rank</th><th class="num">Swiss W–L</th></tr></thead><tbody>
        ${rk.map(r => `<tr><td><b>${r.place}</b> ${medal(r.place)}</td><td>${pl(r)}${r.dropped ? ' <small>(dropped)</small>' : ''}</td><td>${esc(r.note)}</td><td class="num">${r.rank}</td><td class="num">${r.wins}–${r.losses}</td></tr>`).join('')}
        </tbody></table><p class="muted" style="margin-top:10px">Official placings for prizes: the top cut decides the top places (champion, runner-up, then the players knocked out in each earlier bracket round, ordered by Swiss rank). Everyone else is placed by Swiss standings.</p></div>` : '<p class="muted">No results yet.</p>';
    } else {
      const regs = entries.map(e => ({ id: e.id, name: e.name, seed: e.seed, dropped: e.dropped }));
      const st = BF_T.standings(regs, ms, 'swiss');
      body.innerHTML = st.length ? `<div class="panel scroll"><table class="t"><thead><tr><th>#</th><th>Player</th><th class="num">W</th><th class="num">L</th><th class="num">Opp. wins</th><th class="num">Points +/−</th></tr></thead><tbody>
        ${st.map(r => `<tr><td>${r.rank}</td><td>${pl(r)}${r.dropped ? ' <small>(dropped)</small>' : ''}</td><td class="num">${r.wins}</td><td class="num">${r.losses}</td><td class="num">${r.buchholz}</td><td class="num">${r.pf - r.pa > 0 ? '+' : ''}${r.pf - r.pa}</td></tr>`).join('')}
        </tbody></table><p class="muted" style="margin-top:10px">Ranked by wins, then opponents' wins (Buchholz), then point difference, then head to head. Swiss rounds only.</p></div>` : '<p class="muted">No results yet.</p>';
    }
    $$('[data-tab]').forEach(b => b.onclick = () => { cur = b.dataset.tab; draw(); });
    $$('[data-div]').forEach(b => b.onclick = () => { div = b.dataset.div; draw(); });
  };
  draw();
  if (D.ev.status === 'running') Live.watch(async () => { D = await loadEvent(id); draw(); }, ['matches', 'battles', 'rounds'], 8000);
};

function cutName(r, D) {
  const n = D.matches.filter(m => m.round_id === r.id).length;
  return n === 1 ? 'Final' : n === 2 ? 'Semi-finals' : n === 4 ? 'Quarter-finals' : `Top ${n * 2}`;
}
function matchRow(D, m) {
  const st = D.stations.find(s => s.id === m.station_id);
  const w1 = m.winner && m.winner === m.p1, w2 = m.winner && m.winner === m.p2;
  const status = !m.p2 ? 'Bye' : m.status === 'done' ? 'Final' : m.status === 'live' ? `Live · Stadium ${st ? st.number : '?'}` : m.status === 'queued' ? `Stadium ${st ? st.number : '?'} · next` : 'Waiting';
  return `<div class="mrow"><span class="muted">${m.slot || ''}</span><span class="p r ${w1 ? 'w' : ''}">${esc(regName(D, m.p1))}</span>
    <span class="sc">${m.p2 ? `${m.score1}–${m.score2}` : ''}</span><span class="p ${w2 ? 'w' : ''}">${m.p2 ? esc(regName(D, m.p2)) : '<span class="muted">Bye</span>'}</span><span class="st">${status}</span></div>`;
}

/* ---------- station board (venue TV) ---------- */
PAGES.board = async (main, [id]) => {
  const draw = D => {
    const waiting = D.matches.filter(m => m.status === 'waiting' && m.p2);
    main.innerHTML = `<div class="board"><div class="board-head"><h1>${esc(D.ev.name)}</h1><span class="muted">${fmtTime(new Date())} · ${esc(D.ev.region)}</span></div>
      <div class="board-grid">${D.stations.filter(s => s.active).map(s => {
        const m = D.matches.find(x => x.station_id === s.id && (x.status === 'queued' || x.status === 'live'));
        if (!m) return `<div class="stn idle"><div class="no">STADIUM ${s.number}</div><div class="vs"><span class="pl">Free</span></div><div class="meta"><span>${s.judges.length ? 'Judge ' + esc(s.judges.map(j => judgeName(D, j)).join(', ')) : 'No judge'}</span></div></div>`;
        const b1 = (m.b_side || m.p1) === m.p1;
        const L = b1 ? [m.p1, m.score1] : [m.p2, m.score2], R = b1 ? [m.p2, m.score2] : [m.p1, m.score1];
        const div = D.divisions.find(d => d.id === m.division_id);
        const mins = minsSince(m.started_at);
        return `<div class="stn"><div class="no">STADIUM ${s.number} <small>${esc(div ? div.name : '')} · ${m.stage === 'cut' ? 'Top cut' : 'Round ' + m.round_no} · to ${m.target}</small></div>
          <div class="vs"><span class="pl">${esc(regName(D, L[0]))}</span><span class="sc">${L[1]} – ${R[1]}</span><span class="pl r">${esc(regName(D, R[0]))}</span></div>
          <div class="meta"><span>B-side · ${m.status === 'live' ? `live ${mins} min` : 'come to the stadium'}</span><span class="${mins >= 15 && m.status === 'live' ? 'late' : ''}">X-side</span></div></div>`;
      }).join('')}</div>
      ${waiting.length ? `<p class="upnext">Up next: ${waiting.slice(0, 6).map(m => `${esc(regName(D, m.p1))} v ${esc(regName(D, m.p2))}`).join(' · ')}</p>` : ''}</div>`;
  };
  const D0 = await loadEvent(id); draw(D0);
  Live.watch(async () => draw(await loadEvent(id)), ['matches', 'battles', 'stations'], 3000);
};

/* ---------- my next match ---------- */
PAGES.next = async (main, [pid]) => {
  pid = pickPlayerId(pid || localStorage.getItem('beyforce-me') || '');
  const own = (S.players || []).map(p => p.id);
  const show = async () => {
    if (!pid) return;
    localStorage.setItem('beyforce-me', pid);
    const out = $('#nm-out');
    const card = (await q(sb.from('player_cards').select('*').eq('id', pid).maybeSingle()));
    if (!card) { out.innerHTML = '<div class="note bad"><p>No player with that ID.</p></div>'; return; }
    const regs = await q(sb.from('entries').select('*').eq('player_id', pid));
    const evIds = regs.map(r => r.event_id);
    const evs = evIds.length ? await q(sb.from('events').select('*').in('id', evIds).in('status', ['open', 'running'])) : [];
    if (!evs.length) { out.innerHTML = `<div class="panel"><h2>${esc(card.name)}</h2><p class="muted">Not registered for any upcoming event.</p></div>`; return; }
    let html = '';
    for (const ev of evs) {
      const D = await loadEvent(ev.id);
      const reg = regs.find(r => r.event_id === ev.id);
      const mine = D.matches.filter(m => m.p1 === reg.id || m.p2 === reg.id);
      const now = mine.find(m => m.status === 'live' || m.status === 'queued');
      const wait = mine.find(m => m.status === 'waiting');
      const last = mine.filter(m => m.status === 'done').pop();
      const st = BF_T.standings(D.entries.filter(e => e.division_id === reg.division_id).map(e => ({ id: e.id, name: e.name, seed: e.seed, dropped: e.dropped })), D.matches.filter(m => m.division_id === reg.division_id), 'swiss');
      const me = st.find(r => r.id === reg.id);
      const opp = m => regName(D, m.p1 === reg.id ? m.p2 : m.p1);
      const stn = m => (D.stations.find(s => s.id === m.station_id) || {}).number;
      html += `<div class="panel"><div class="row spread"><h2 style="margin:0">${esc(ev.name)}</h2>${statusChip(ev.status)}</div>
        ${now ? `<div class="note good"><p style="font-size:20px"><b>Go to stadium ${stn(now)}</b> now: ${now.stage === 'cut' ? 'top cut' : 'round ' + now.round_no} against <b>${esc(opp(now))}</b>${now.status === 'live' ? ` (${now.p1 === reg.id ? now.score1 : now.score2}–${now.p1 === reg.id ? now.score2 : now.score1})` : ''}.</p></div>`
          : wait ? `<div class="note"><p>Next: ${wait.stage === 'cut' ? 'top cut' : 'round ' + wait.round_no} against <b>${esc(opp(wait))}</b>. Waiting for a free stadium.</p></div>`
          : ev.status === 'open' ? `<p>Registered. Deck: ${reg.deck_status === 'verified' ? '<span class="chip good">Checked by a judge</span>' : '<span class="chip warn">Not checked yet: bring it to the desk</span>'}</p>`
          : `<p class="muted">No match waiting. Check back when the next round is drawn.</p>`}
        ${last ? `<p class="muted">Last match: ${last.winner === reg.id ? 'won' : 'lost'} ${last.p1 === reg.id ? last.score1 : last.score2}–${last.p1 === reg.id ? last.score2 : last.score1} against ${esc(opp(last)).replace(/\.$/, '')}.</p>` : ''}
        ${me && ev.status === 'running' ? `<p>Record ${me.wins}–${me.losses} · ${me.rank}${['th', 'st', 'nd', 'rd'][(me.rank % 100 - 20) % 10] || ['th', 'st', 'nd', 'rd'][me.rank % 100] || 'th'} in ${esc((D.divisions.find(d => d.id === reg.division_id) || {}).name || '')}</p>` : ''}
        <a href="#/event/${ev.id}/matches">All matches</a></div>`;
    }
    out.innerHTML = `<h2>${esc(card.name)}</h2>` + html;
  };
  main.innerHTML = `<section class="wrap narrow"><h1>My next match</h1>
    <p class="muted">Search for your name or nickname, or scan your QR code. The page updates by itself.</p>
    <div class="row"><input id="nm-id" aria-label="Your name or nickname" placeholder="Start typing your name"><button class="btn" type="button" id="nm-scan">Scan QR</button></div>
    ${own.length ? `<div class="row" style="margin-top:10px">${S.players.map(p => `<button class="btn small" data-me="${p.id}">${esc(shownName(p))}</button>`).join('')}</div>` : ''}
    <div id="nm-out" style="margin-top:16px"></div></section>`;
  playerSearch($('#nm-id'), searchCards(), it => { pid = it.id; show(); });
  $('#nm-scan').onclick = async () => { const t = await scanQR(); if (t) { pid = pickPlayerId(t); show(); } };
  $$('[data-me]').forEach(b => b.onclick = () => { pid = b.dataset.me; show(); });
  if (pid) { await show(); Live.watch(show, ['matches'], 6000); }
};

/* ---------- rulings ---------- */
PAGES.rules = async main => {
  main.innerHTML = `<section class="wrap narrow rules"><h1>Rulings</h1>
    <p class="muted">Version ${esc(RULES_VERSION)}. Built on the <a href="https://worldbeyblade.org/Thread-Beyblade-X-Rulebook" target="_blank" rel="noopener">WBO Beyblade X Rulebook</a>; where this page and the WBO rulebook differ, this page applies at Beyforce events. Rulings marked <span class="chip warn">Local</span> are Beyforce's own.</p>
    <p class="toc">${RULES.map(c => `<a href="#/rules" data-jump="r${c.n}">${c.n}. ${esc(c.t)}</a>`).join('')}</p>
    ${RULES.map(c => `<h2 id="r${c.n}">${c.n}. ${esc(c.t)}</h2><ul style="list-style:none;padding:0">${c.items.map(it => {
      const local = it[2] === true, note = typeof it[2] === 'string' ? it[2] : it[3];
      return `<li class="${local ? 'local' : ''}"><span class="rn">${it[0]}</span>${esc(it[1])}${local ? ' <span class="chip warn">Local</span>' : ''}${note ? `<br><small>${esc(note)}</small>` : ''}</li>`;
    }).join('')}</ul>`).join('')}
    <hr><p class="muted noprint"><button class="btn small" onclick="print()">Print judge quick reference</button></p></section>`;
  $$('[data-jump]').forEach(a => a.onclick = e => { e.preventDefault(); document.getElementById(a.dataset.jump).scrollIntoView(); });
};

PAGES.privacy = async main => { main.innerHTML = `<section class="wrap narrow">${PRIVACY}</section>`; };
