/* Beyforce — organiser admin: events, tickets, check-in, stations, rounds, parts, judges. */
'use strict';

function needOrganiser(main) {
  if (!S.user) { authForm(main); return false; }
  if (!S.account || !S.account.is_organiser) { main.innerHTML = '<section class="wrap narrow"><h1>Admin</h1><div class="note"><p>This account isn\'t an organiser.</p></div></section>'; return false; }
  return true;
}

PAGES.admin = async (main, [sub, id, tab]) => {
  await loadAccount();
  if (!needOrganiser(main)) return;
  await DECK.load(true);
  if (sub === 'event') return adminEvent(main, id, tab);
  if (sub === 'new') return eventForm(main, null);
  if (sub === 'edit') return eventForm(main, id);
  if (sub === 'parts') return adminParts(main);
  if (sub === 'judges') return adminJudges(main);
  const evs = await q(sb.from('events').select('*').order('event_date', { ascending: false }));
  main.innerHTML = `<section class="wrap"><div class="row spread"><h1 style="margin:0">Admin</h1>
    <div class="row"><a class="btn" href="#/admin/parts">Parts</a><a class="btn" href="#/admin/judges">Judges</a><a class="btn primary" href="#/admin/new">New event</a></div></div>
    <div class="grid" style="margin-top:16px">${evs.map(e => `<a class="panel ev" href="#/admin/event/${e.id}"><div class="row">${tierChip(e.tier)} ${statusChip(e.status)} <small>${esc(e.region)}</small></div><h3>${esc(e.name)}</h3><p class="muted" style="margin:0">${fmtDate(e.event_date)}</p></a>`).join('') || '<p class="muted">No events yet.</p>'}</div></section>`;
};

async function eventForm(main, id) {
  const ev = id ? await q(sb.from('events').select('*').eq('id', id).maybeSingle()) : null;
  const divs = id ? await q(sb.from('divisions').select('*').eq('event_id', id).order('sort')) : [];
  const s = ev ? ev.settings : defaultSettings('standard');
  const mn = (DECK.parts || []).find(p => p.abbr === 'MN' && p.slot === 'bit');
  const banned = ev ? (s.banned || []) : (mn ? [mn.id] : []);
  const regionOther = ev && !REGIONS.includes(ev.region);
  const venueOther = ev && ev.venue && !VENUES.includes(ev.venue);
  const tl = s.timeLimit || {};
  const tlPlayers = id ? (await q(sb.from('registrations').select('id').eq('event_id', id).eq('dropped', false))).length || 16 : 16;
  const tlStations = id ? (await q(sb.from('stations').select('id').eq('event_id', id).eq('active', true))).length || 3 : 3;
  main.innerHTML = `<section class="wrap narrow"><a href="#/admin">← Admin</a><h1>${ev ? 'Edit event' : 'New event'}</h1><form id="ef">
    <div class="panel">
      ${field('e-name', 'Event name', `<input id="e-name" required value="${esc(ev ? ev.name : '')}">`)}
      <div class="two">${field('e-date', 'Date', `<input id="e-date" type="date" min="2024-01-01" max="2099-12-31" required value="${esc(ev ? ev.event_date : '')}">`)}
      ${field('e-region', 'Region', `<select id="e-region">${REGIONS.map(r => `<option ${(ev ? ev.region === r : r === 'Johannesburg') ? 'selected' : ''}>${r}</option>`).join('')}<option value="__other" ${regionOther ? 'selected' : ''}>Other…</option></select><input id="e-region-o" placeholder="Region name" value="${regionOther ? esc(ev.region) : ''}" ${regionOther ? '' : 'hidden'}>`)}</div>
      ${field('e-venue', 'Venue', `<select id="e-venue">${VENUES.map(v => `<option ${!ev || ev.venue === v ? 'selected' : ''}>${esc(v)}</option>`).join('')}<option value="__other" ${venueOther ? 'selected' : ''}>Other…</option></select><input id="e-venue-o" placeholder="Venue name" value="${venueOther ? esc(ev.venue) : ''}" ${venueOther ? '' : 'hidden'}>`)}
      <div class="two">${field('e-tier', 'Tier', `<select id="e-tier">${['X1', 'X2', 'X3'].map(t => `<option ${ev ? (ev.tier === t ? 'selected' : '') : (t === 'X2' ? 'selected' : '')}>${t}</option>`).join('')}</select>`, 'X1 competitive · X2 ranked with a twist · X3 casual')}
      ${field('e-status', 'Status', `<select id="e-status">${[['draft', 'Draft (hidden)'], ['open', 'Registration open'], ['running', 'Running'], ['finished', 'Finished']].map(([k, l]) => `<option value="${k}" ${(ev ? ev.status : 'draft') === k ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}</div>
      ${field('e-twist', 'X2 twist (shown on the event page)', `<input id="e-twist" value="${esc(ev ? ev.twist : '')}" placeholder="e.g. single-Bey format, extra banned parts">`)}
    </div>
    <div class="panel"><h2>Format</h2>
      ${field('e-preset', 'Preset', `<select id="e-preset">${Object.entries(PRESETS).map(([k, p]) => `<option value="${k}" ${s.preset === k ? 'selected' : ''}>${p.name}</option>`).join('')}</select>`, '<span id="e-pnote"></span>')}
      <div class="two">${field('e-rounds', 'Swiss rounds', `<input id="e-rounds" type="number" min="1" max="12" placeholder="Automatic" value="${s.swissRounds || ''}">`, 'Blank = worked out from the number of players')}
      ${field('e-cut', 'Top cut size', `<select id="e-cut">${[0, 4, 8, 16].map(n => `<option value="${n}" ${+s.cut === n ? 'selected' : ''}>${n ? 'Top ' + n : 'No top cut'}</option>`).join('')}</select>`)}</div>
      <div class="two">${field('e-rt', 'Points to win: rounds', `<select id="e-rt">${[4, 7].map(n => `<option ${+s.roundTarget === n ? 'selected' : ''}>${n}</option>`).join('')}</select>`)}
      ${field('e-ft', 'Points to win: final', `<select id="e-ft">${[4, 7].map(n => `<option ${+s.finalTarget === n ? 'selected' : ''}>${n}</option>`).join('')}</select>`)}</div>
      ${field('e-ban', 'Banned parts', `<select id="e-ban" multiple size="6">${(DECK.parts || []).filter(p => p.status === 'approved').map(p => `<option value="${p.id}" ${banned.includes(p.id) ? 'selected' : ''}>${esc(SLOT_NAMES[p.slot])}: ${esc(p.name)}${p.abbr ? ' (' + esc(p.abbr) + ')' : ''}</option>`).join('')}</select>`, 'Hold Ctrl (or Cmd) to pick several. Metal Needle (MN) is banned by default.')}
      <label class="check"><input type="checkbox" id="e-block" ${s.blockDeckProblems ? 'checked' : ''}><span>Block deck problems in X3 too (X1 and X2 always block them)</span></label>
    </div>
    <div class="panel"><h2>Time limit</h2>
      <label class="check"><input type="checkbox" id="e-tl" ${tl.on ? 'checked' : ''}><span>The venue has a fixed end time: work out the number of Swiss rounds from the time left</span></label>
      <div id="e-tlbox" ${tl.on ? '' : 'hidden'}>
        <div class="two">${field('e-tls', 'Play starts', `<input id="e-tls" type="time" value="${esc(tl.start || '10:00')}">`)}${field('e-tle', 'Everything must end by', `<input id="e-tle" type="time" value="${esc(tl.end || '14:00')}">`)}</div>
        <div class="two">${field('e-tlm', 'Minutes per match', `<input id="e-tlm" type="number" min="2" max="30" value="${tl.matchMins || 6}">`, 'First to 4, including launch prep')}${field('e-tlf', 'Minutes for the final', `<input id="e-tlf" type="number" min="2" max="45" value="${tl.finalMins || 12}">`)}</div>
        <div class="two">${field('e-tlb', 'Break between rounds (min)', `<input id="e-tlb" type="number" min="0" max="30" value="${tl.breakMins ?? 5}">`)}${field('e-tlp', 'Expected players (for this preview)', `<input id="e-tlp" type="number" min="2" max="256" value="${tlPlayers}">`)}</div>
        ${field('e-tlst', 'Stadiums (for this preview)', `<input id="e-tlst" type="number" min="1" max="20" value="${tlStations}">`)}
        <div class="note good" id="e-tlplan"></div>
        <p class="muted" style="margin:0">On the day, the Rounds tab recalculates before every round using the real time left and how long matches are actually taking. If time runs short it plays fewer Swiss rounds, and as a last step shrinks the top cut.</p>
      </div>
    </div>
    <div class="panel"><h2>Divisions</h2><p class="muted">Players are placed by their age on the event day.</p>
      <div id="divs">${(divs.length ? divs : [{ name: 'Under 16', max_age: 15 }, { name: 'Open' }]).map((d, i) => `<div class="two" data-div="${d.id || ''}">${field('dn' + i, 'Name', `<input class="dv-n" value="${esc(d.name)}">`)}<div class="two">${field('dmin' + i, 'Min age', `<input class="dv-min" type="number" value="${d.min_age ?? ''}">`)}${field('dmax' + i, 'Max age', `<input class="dv-max" type="number" value="${d.max_age ?? ''}">`)}</div></div>`).join('')}</div>
    </div>
    <button class="btn primary">${ev ? 'Save event' : 'Create event'}</button></form></section>`;
  const pnote = () => { $('#e-pnote').textContent = PRESETS[$('#e-preset').value].note; };
  $('#e-preset').onchange = () => { const p = PRESETS[$('#e-preset').value]; $('#e-cut').value = p.cut; if ($('#e-preset').value === 'casual') $('#e-tier').value = 'X3'; pnote(); }; pnote();
  $('#e-region').onchange = () => { $('#e-region-o').hidden = $('#e-region').value !== '__other'; };
  $('#e-venue').onchange = () => { $('#e-venue-o').hidden = $('#e-venue').value !== '__other'; };
  const tlRead = () => ({ on: $('#e-tl').checked, start: $('#e-tls').value, end: $('#e-tle').value, matchMins: +$('#e-tlm').value || 6, finalMins: +$('#e-tlf').value || 12, breakMins: +$('#e-tlb').value || 0 });
  const tlPreview = () => {
    const t = tlRead(); $('#e-tlbox').hidden = !t.on; if (!t.on) return;
    const mins = minsBetween(t.start, t.end), players = +$('#e-tlp').value || 0;
    if (mins <= 0) { $('#e-tlplan').innerHTML = '<p>The end time must be after the start time.</p>'; return; }
    if (players < 2) { $('#e-tlplan').innerHTML = '<p>Enter how many players you expect to see a plan.</p>'; return; }
    const plan = BF_T.timePlan([{ players, swissDone: 0 }], { minsLeft: mins, stations: +$('#e-tlst').value || 1, matchMins: t.matchMins, finalMins: t.finalMins, breakMins: t.breakMins, cut: +$('#e-cut').value, maxSwiss: +$('#e-rounds').value || 0 });
    $('#e-tlplan').innerHTML = `<p><b>${plan.swiss} Swiss round${plan.swiss === 1 ? '' : 's'}${plan.cut ? ` + top ${BF_T.cutSizeFor(plan.cut, players)}` : ', no top cut'}</b> fit in ${fmtMins(mins)}. About ${plan.swissMins} min per Swiss round; finishing around ${addMins(t.start, plan.needMins)}.${plan.cut !== +$('#e-cut').value ? ` The top cut is reduced from top ${$('#e-cut').value} to fit.` : ''}${plan.fits ? '' : ' <b>This still runs over:</b> add stadiums or more time.'}</p>`;
  };
  ['#e-tl', '#e-tls', '#e-tle', '#e-tlm', '#e-tlf', '#e-tlb', '#e-tlp', '#e-tlst', '#e-cut', '#e-rounds'].forEach(sel => $(sel).addEventListener('input', tlPreview));
  $('#e-cut').addEventListener('change', tlPreview); tlPreview();
  $('#ef').onsubmit = async e => {
    e.preventDefault();
    const preset = $('#e-preset').value;
    const settings = { ...s, preset, format: PRESETS[preset].format, cut: +$('#e-cut').value, swissRounds: +$('#e-rounds').value || null,
      roundTarget: +$('#e-rt').value, cutTarget: +$('#e-rt').value, finalTarget: +$('#e-ft').value, banned: $$('#e-ban option').filter(o => o.selected).map(o => +o.value),
      blockDeckProblems: $('#e-block').checked, deckSize: s.deckSize || 3, timeLimit: tlRead() };
    const region = $('#e-region').value === '__other' ? $('#e-region-o').value.trim() : $('#e-region').value;
    const row = { name: $('#e-name').value.trim(), event_date: $('#e-date').value, venue: $('#e-venue').value === '__other' ? $('#e-venue-o').value.trim() : $('#e-venue').value, region: region || 'Johannesburg', tier: $('#e-tier').value, status: $('#e-status').value, twist: $('#e-twist').value.trim(), settings };
    try {
      let eid = id;
      if (id) await q(sb.from('events').update(row).eq('id', id));
      else { const r = await q(sb.from('events').insert({ ...row, created_by: S.user.id }).select('id').single()); eid = r.id; }
      const rows = $$('#divs > div').map((d, i) => ({ id: d.dataset.div || undefined, event_id: eid, name: $('.dv-n', d).value.trim(), min_age: $('.dv-min', d).value === '' ? null : +$('.dv-min', d).value, max_age: $('.dv-max', d).value === '' ? null : +$('.dv-max', d).value, sort: i }));
      for (const r of rows) { if (r.id) await q(sb.from('divisions').update(r).eq('id', r.id)); else { delete r.id; await q(sb.from('divisions').insert(r)); } }
      toast('Saved', 'good'); go('#/admin/event/' + eid);
    } catch (err) { toast(errMsg(err), 'bad'); }
  };
}

async function adminEvent(main, id, tab) {
  let view = tab || 'overview', div = null, D;
  const load = async () => {
    D = await loadEvent(id);
    D.regs = await q(sb.from('registrations').select('*').eq('event_id', id));
    D.tickets = await q(sb.from('tickets').select('*').eq('event_id', id).order('created_at'));
    const pids = D.regs.map(r => r.player_id);
    const vids = [...new Set(D.regs.map(r => r.deck_verified_by).filter(v => /^BF-/.test(v || '')))].filter(v => !D.judgeNames.has(v));
    if (vids.length) (await q(sb.from('player_cards').select('id, name').in('id', vids))).forEach(c => D.judgeNames.set(c.id, c.name));
    D.people = new Map((pids.length ? await q(sb.from('players').select('id, first_name, last_name, nickname').in('id', pids)) : []).map(p => [p.id, p]));
    if (!div && D.divisions[0]) div = D.divisions[0].id;
  };
  await load();
  const draw = () => {
    main.innerHTML = `<section class="wrap"><a href="#/admin">← Admin</a>
      <div class="row spread"><h1 style="margin:4px 0">${esc(D.ev.name)}</h1><div class="row">${tierChip(D.ev.tier)} ${statusChip(D.ev.status)}<a class="btn small" href="#/admin/edit/${id}">Edit</a><a class="btn small" href="#/board/${id}" target="_blank">Station board</a></div></div>
      <div class="tabs">${[['overview', 'Live'], ['players', `Players (${D.regs.length})`], ['tickets', 'Tickets'], ['stations', 'Stations'], ['rounds', 'Rounds'], ['log', 'Log']].map(([k, l]) => `<button class="${view === k ? 'on' : ''}" data-v="${k}">${l}</button>`).join('')}</div>
      <div id="abody"></div></section>`;
    $$('[data-v]').forEach(b => b.onclick = () => { view = b.dataset.v; draw(); });
    ({ overview, players, tickets, stations, rounds, log })[view]($('#abody'));
  };
  const reload = async () => { await load(); draw(); };

  const pidOf = reg => (D.entries.find(e => e.id === reg) || {}).player_id;
  // A waiting match is stuck when no in-use stadium has a judge who isn't one of its two players
  const stuck = m => {
    const mine = [pidOf(m.p1), pidOf(m.p2)];
    return !D.stations.some(st => st.active && (!st.judges.length || st.judges.some(j => !mine.includes(j))));
  };
  async function enterResult(m) {
    const t = m.target || 4;
    const md = modal(`<h2>Enter result</h2><p class="muted">Use this when no judge can score the match. It's recorded in the Log with your reason.</p>
      <div class="row" style="align-items:flex-end">${field('er1', esc(regName(D, m.p1)), `<input id="er1" type="number" min="0" max="${t + 2}" value="${m.score1}" style="width:90px">`)}${field('er2', esc(regName(D, m.p2)), `<input id="er2" type="number" min="0" max="${t + 2}" value="${m.score2}" style="width:90px">`)}</div>
      ${field('err', 'Reason', '<input id="err" placeholder="e.g. both judges were playing">')}
      <p class="muted" style="margin-top:0">First to ${t}. Battle-by-battle stats aren't recorded for results entered here.</p>
      <div class="row"><button class="btn primary" id="er-ok">Save result</button><button class="btn ghost" id="er-no">Cancel</button></div>`);
    $('#er-no', md.el).onclick = md.close;
    $('#er-ok', md.el).onclick = async () => {
      try { await rpc('admin_set_result', { p_match: m.id, p_score1: +$('#er1', md.el).value, p_score2: +$('#er2', md.el).value, p_reason: $('#err', md.el).value }); md.close(); toast('Result saved', 'good'); reload(); }
      catch (err) { toast(errMsg(err), 'bad'); }
    };
  }

  // Time-limited events: recalculate Swiss rounds / top cut from the real time left and real match lengths
  function timePlanNow() {
    const s = D.ev.settings, t = s.timeLimit;
    if (!t || !t.on || !['swiss'].includes(s.format) || !t.end) return null;
    if (D.rounds.some(r => r.stage === 'cut')) return null;
    const now = new Date(), today = now.toISOString().slice(0, 10) === D.ev.event_date;
    const nowHM = now.toTimeString().slice(0, 5);
    const startHM = today && nowHM > (t.start || '00:00') ? nowHM : (t.start || nowHM);
    const minsLeft = minsBetween(startHM, t.end);
    const took = target => D.matches.filter(m => m.p2 && m.status === 'done' && m.started_at && m.confirmed_at && m.target === target && m.confirmed_by !== 'organiser')
      .map(m => (new Date(m.confirmed_at) - new Date(m.started_at)) / 60000).filter(x => x > 0.5 && x < 60);
    const avg = a => a.reduce((x, y) => x + y, 0) / a.length;
    const m4 = took(4), m7 = took(7);
    const matchMins = m4.length >= 3 ? Math.round(Math.max(avg(m4) + 1, 2)) : t.matchMins; // +1 min for changeover
    const finalMins = m7.length ? Math.round(avg(m7) + 1) : (m4.length >= 3 ? Math.round(matchMins * 1.8) : t.finalMins);
    const stations = D.stations.filter(st => st.active).length || 1;
    const divs = D.divisions.map(d => ({ players: D.entries.filter(e => e.division_id === d.id && e.checked_in && !e.dropped).length, swissDone: D.rounds.filter(r => r.division_id === d.id && r.stage === 'swiss').length })).filter(d => d.players >= 2);
    if (!divs.length) return null;
    const roundOpen = D.matches.some(m => m.status !== 'done' && m.p2);
    const plan = BF_T.timePlan(divs, { minsLeft, stations, matchMins, finalMins, breakMins: t.breakMins ?? 5, cut: s.cut, maxSwiss: s.swissRounds || 0, roundOpen });
    return { ...plan, minsLeft, matchMins, measured: m4.length >= 3, stations, end: t.end, startHM };
  }
  function planNote(p, s) {
    return `<div class="note ${p.fits ? 'good' : ''}"><p><b>Time plan:</b> ${p.swiss} Swiss round${p.swiss === 1 ? '' : 's'}${p.cut ? ` then top ${p.cut}` : ', no top cut'}. ${p.minsLeft > 0 ? `${fmtMins(p.minsLeft)} left until ${esc(p.end)}` : `<b>Past the end time (${esc(p.end)})</b>`}, about ${p.swissMins} min per round
      (${p.matchMins} min a match${p.measured ? ', measured from today\'s matches' : ''}, ${p.stations} stadium${p.stations === 1 ? '' : 's'}). Expected finish ${addMins(p.startHM, p.needMins)}.
      ${p.cut !== s.cut ? `<br>The top cut is reduced from top ${s.cut || 0} to ${p.cut ? 'top ' + p.cut : 'none'} to fit the time.` : ''}${p.fits ? '' : '<br><b>Running over:</b> add stadiums, or change the end time under Edit.'}</p></div>`;
  }

  function overview(el) {
    const live = D.matches.filter(m => m.status === 'live' || m.status === 'queued');
    const waiting = D.matches.filter(m => m.status === 'waiting' && m.p2);
    el.innerHTML = `<div class="row" style="margin-bottom:12px">
        ${D.ev.status === 'draft' ? '<button class="btn primary" data-st="open">Open registration</button>' : ''}
        ${D.ev.status === 'open' ? '<button class="btn primary" data-st="running">Start the event</button>' : ''}
        ${D.ev.status === 'running' ? '<button class="btn" data-st="finished">Finish the event</button>' : ''}
        <button class="btn" id="fill">Send waiting matches to free stadiums</button></div>
      <div class="grid">${D.stations.filter(s => s.active).map(s => {
        const m = live.find(x => x.station_id === s.id); const mins = m ? minsSince(m.started_at || m.updated_at) : 0;
        return `<div class="panel"><div class="row spread"><b>Stadium ${s.number}</b><small>${s.judges.length ? esc(s.judges.map(j => judgeName(D, j)).join(', ')) : '<span style="color:#fca5a5">No judge</span>'}</small></div>
          ${m ? `<p style="margin:8px 0 0">${esc(regName(D, m.p1))} <b>${m.score1}–${m.score2}</b> ${esc(regName(D, m.p2))}</p><small class="${mins >= 15 ? 'late' : ''}" style="${mins >= 15 ? 'color:#fca5a5' : ''}">${m.status === 'live' ? `Live · ${mins} min` : 'Called, not started'}${mins >= 15 ? ' · running long' : ''}</small>` : '<p class="muted" style="margin:8px 0 0">Free</p>'}</div>`;
      }).join('') || '<p class="muted">No stadiums set up yet. Add them under Stations.</p>'}</div>
      ${waiting.filter(stuck).map(m => `<div class="note"><p><b>${esc(regName(D, m.p1))} vs ${esc(regName(D, m.p2))}</b> can't start: every judge on the stadiums is playing in it.
        Add another judge to a stadium (any player can be made a judge there), or enter the result yourself.</p>
        <div class="row"><button class="btn small primary" data-go-st>Add a judge</button><button class="btn small" data-er="${m.id}">Enter result</button></div></div>`).join('')}
      <p class="muted">${waiting.length} match${waiting.length === 1 ? '' : 'es'} waiting for a stadium · ${D.matches.filter(m => m.status === 'done' && m.p2).length} confirmed</p>`;
    $$('[data-st]').forEach(b => b.onclick = async () => { await q(sb.from('events').update({ status: b.dataset.st }).eq('id', id)); toast('Event updated', 'good'); reload(); });
    $$('[data-go-st]').forEach(b => b.onclick = () => { view = 'stations'; draw(); });
    $$('[data-er]').forEach(b => b.onclick = () => enterResult(D.matches.find(x => x.id === b.dataset.er)));
    $('#fill').onclick = async () => { const n = await rpc('assign_stations', { p_event: id }); toast(n ? `${n} match${n > 1 ? 'es' : ''} sent` : 'Nothing to send'); reload(); };
  }

  function players(el) {
    const rows = D.regs.map(r => ({ r, e: D.entries.find(x => x.id === r.id) || {} })).sort((a, b) => String(a.e.name).localeCompare(String(b.e.name)));
    el.innerHTML = `<div class="panel"><div class="row" id="ci"><input id="ci-id" placeholder="Check in: type a name, nickname or player ID" aria-label="Find a player to check in"><button type="button" class="btn" id="ci-scan">Scan QR</button></div>
      <p class="muted" style="margin:10px 0 0">${D.regs.filter(r => r.checked_in).length} of ${D.regs.length} checked in · ${D.regs.filter(r => r.deck_status === 'verified').length} decks checked</p></div>
      <div class="panel scroll"><table class="t"><thead><tr><th>Player</th><th>Division</th><th>Deck</th><th>Here</th><th>Dropped</th><th></th></tr></thead><tbody>
      ${rows.map(({ r, e }) => `<tr><td>${esc(e.name || r.player_id)}<br><small>${esc(r.player_id)}</small></td><td>${esc((D.divisions.find(d => d.id === r.division_id) || {}).name || '')}</td>
        <td>${r.deck_status === 'verified' ? `<span class="chip good">Checked · ${esc(judgeName(D, r.deck_verified_by || ''))}</span>` : `<span class="chip warn">Not checked</span> <button class="btn small" data-ck="${r.id}">Check deck</button>`}<details><summary><small>View</small></summary>${DECK.html(r.deck)}${r.deck_note ? `<small>Note: ${esc(r.deck_note)}</small>` : ''}<button class="btn small ghost" data-rp="${r.id}" style="margin-top:6px">Replace part</button></details></td>
        <td><input type="checkbox" data-ci="${r.id}" ${r.checked_in ? 'checked' : ''} aria-label="Checked in"></td>
        <td><input type="checkbox" data-drop="${r.id}" ${r.dropped ? 'checked' : ''} aria-label="Dropped"></td>
        <td><button class="btn small ghost" data-wv="${r.id}">Waiver</button></td></tr>`).join('')}</tbody></table></div>`;
    const checkIn = async pid => {
      const r = D.regs.find(x => x.player_id === pid);
      if (!r) return toast(`${pid || 'That ID'} isn't registered for this event`, 'bad');
      await q(sb.from('registrations').update({ checked_in: true }).eq('id', r.id));
      toast(`${(D.entries.find(x => x.id === r.id) || {}).name || pid} checked in${r.deck_status === 'verified' ? '' : '. Deck not checked yet.'}`, 'good'); reload();
    };
    const ciList = D.regs.map(r => { const e = D.entries.find(x => x.id === r.id) || {}, p = (D.people || new Map()).get(r.player_id) || {};
      return { id: r.player_id, name: e.name || r.player_id, alt: [p.first_name, p.last_name, p.nickname].filter(Boolean).join(' '), sub: (r.checked_in ? 'checked in · ' : '') + ([p.first_name, p.last_name].filter(Boolean).join(' ') !== e.name ? [p.first_name, p.last_name].filter(Boolean).join(' ') : '') }; });
    playerSearch($('#ci-id'), searchList(ciList), it => checkIn(it.id));
    $('#ci-id').focus();
    $('#ci-scan').onclick = async () => { const t = await scanQR(); if (t) checkIn(pickPlayerId(t)); };
    $$('[data-ci]').forEach(c => c.onchange = async () => { await q(sb.from('registrations').update({ checked_in: c.checked }).eq('id', c.dataset.ci)); reload(); });
    $$('[data-drop]').forEach(c => c.onchange = async () => { await q(sb.from('registrations').update({ dropped: c.checked }).eq('id', c.dataset.drop)); toast(c.checked ? 'Dropped: won\'t be paired again' : 'Back in', 'good'); reload(); });
    $$('[data-rp]').forEach(b => b.onclick = () => { const r = D.regs.find(x => x.id === b.dataset.rp), e = D.entries.find(x => x.id === r.id) || {};
      replacePartModal([{ reg: r.id, name: e.name || r.player_id, deck: r.deck }], async args => { await rpc('admin_replace_part', args); toast('Part replaced', 'good'); reload(); }); });
    $$('[data-ck]').forEach(b => b.onclick = () => {
      const r = D.regs.find(x => x.id === b.dataset.ck), e = D.entries.find(x => x.id === r.id) || {};
      const m = modal(`<h2>Check deck</h2><p><b>${esc(e.name || r.player_id)}</b> · ${esc(r.player_id)}</p>
        <p class="muted">Compare each Bey with what the player shows you, top and bottom. Fix any part that's wrong and say why.</p>
        <div id="ak-deck"></div>${field('ak-note', 'Note (needed if you change a part)', '<input id="ak-note">')}
        <div class="row" style="gap:8px;margin-top:12px"><button class="btn primary" data-ok>Deck checked</button><button class="btn ghost" data-x>Cancel</button></div>`);
      const ed = DECK.editor($('#ak-deck', m.el), r.deck, { banned: D.ev.settings.banned || [], size: D.ev.settings.deckSize || 3 });
      $('[data-x]', m.el).onclick = m.close;
      $('[data-ok]', m.el).onclick = async () => {
        try { await rpc('admin_verify_deck', { p_reg: r.id, p_deck: ed.get(), p_note: $('#ak-note', m.el).value }); m.close(); toast('Deck checked and locked', 'good'); reload(); }
        catch (err) { toast(errMsg(err), 'bad'); }
      };
    });
    $$('[data-wv]').forEach(b => b.onclick = async () => {
      const w = await q(sb.from('waivers').select('*').eq('registration_id', b.dataset.wv).maybeSingle());
      const m = modal(w ? `<h2>Waiver</h2><p>Signed by <b>${esc(w.signer_name)}</b> (${w.signer_role === 'guardian' ? 'parent or guardian' : 'the player'}) on ${new Date(w.signed_at).toLocaleString('en-ZA')}</p>
        <p>Media consent: <b>${w.media_consent ? 'Yes' : 'No'}</b> · Data consent: <b>${w.data_consent ? 'Yes' : 'No'}</b> · Wording ${esc(w.wording_version)}</p><img src="${esc(w.signature)}" alt="Signature" style="width:100%;background:#fff;border-radius:8px"><button class="btn" style="margin-top:12px" data-x>Close</button>` : '<p>No waiver found.</p><button class="btn" data-x>Close</button>');
      $('[data-x]', m.el).onclick = m.close;
    });
  }

  function tickets(el) {
    const door = D.tickets.filter(t => t.source === 'door');
    el.innerHTML = `<div class="panel"><h2>Shopify orders</h2><p class="muted">In Shopify admin, go to Orders, filter to this event's ticket product, and use Export → CSV. Upload the file here. Orders already loaded are updated, not duplicated.</p>
        ${field('t-filter', 'Only count line items whose product name contains (optional)', '<input id="t-filter" placeholder="e.g. Beyforce Johannesburg">')}
        <input type="file" id="t-csv" accept=".csv,text/csv" aria-label="Shopify orders CSV"></div>
      <div class="panel"><h2>Door codes</h2><p class="muted">Single-use codes for tickets sold at the door. Print the slips and hand one out with each ticket.</p>
        <div class="row"><input id="t-n" type="number" min="1" max="200" value="10" style="width:100px" aria-label="How many codes"><button class="btn" id="t-gen">Create codes</button>${door.length ? '<button class="btn ghost" id="t-print">Print unused slips</button>' : ''}</div></div>
      <div class="panel"><h2>Add one by hand</h2><form class="row" id="t-man"><input id="tm-code" placeholder="Order number" required style="flex:1;min-width:140px"><input id="tm-email" type="email" placeholder="Email" style="flex:1;min-width:180px"><input id="tm-q" type="number" min="1" value="1" style="width:80px" aria-label="Tickets"><button class="btn">Add</button></form></div>
      <div class="panel scroll"><table class="t"><thead><tr><th>Code</th><th>Email</th><th>Source</th><th class="num">Used</th></tr></thead><tbody>
      ${D.tickets.map(t => `<tr><td>${esc(t.code)}</td><td>${esc(t.email || '')}</td><td>${t.source}</td><td class="num">${t.used} / ${t.quantity}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">No tickets loaded.</td></tr>'}</tbody></table></div>`;
    $('#t-csv').onchange = async e => {
      const f = e.target.files[0]; if (!f) return;
      try {
        const rows = parseShopifyOrders(await f.text(), $('#t-filter').value.trim());
        if (!rows.length) return toast('No paid ticket orders found in that file', 'bad');
        const existing = new Map(D.tickets.map(t => [t.code.toUpperCase(), t]));
        for (const r of rows) {
          const ex = existing.get(r.code.toUpperCase());
          if (ex) await q(sb.from('tickets').update({ email: r.email, quantity: Math.max(r.quantity, ex.used) }).eq('id', ex.id));
          else await q(sb.from('tickets').insert({ event_id: id, code: r.code, email: r.email, quantity: r.quantity, source: 'shopify' }));
        }
        toast(`${rows.length} orders loaded`, 'good'); reload();
      } catch (err) { toast(errMsg(err), 'bad'); }
    };
    $('#t-gen').onclick = async () => {
      const n = Math.min(200, Math.max(1, +$('#t-n').value || 1)), A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
      const codes = Array.from({ length: n }, () => 'DOOR-' + Array.from(crypto.getRandomValues(new Uint8Array(5)), b => A[b % A.length]).join(''));
      await q(sb.from('tickets').insert(codes.map(c => ({ event_id: id, code: c, quantity: 1, source: 'door' }))));
      toast(`${n} door codes created`, 'good'); reload();
    };
    if ($('#t-print')) $('#t-print').onclick = () => {
      const unused = door.filter(t => t.used < t.quantity);
      main.innerHTML = `<section class="wrap"><div class="row noprint" style="margin-bottom:12px"><button class="btn" id="back">Back</button><button class="btn primary" onclick="print()">Print</button></div>
        <div class="row" style="gap:12px;align-items:flex-start">${unused.map(t => `<div class="idcard" style="width:230px"><div style="font-weight:800">${esc(D.ev.name)}</div><div style="margin:6px auto">${qrSvg(siteUrl(`register/${id}/code/${t.code}`), 150)}</div><div class="id">${esc(t.code)}</div><div style="font-size:12px">Scan to register a player</div></div>`).join('')}</div></section>`;
      $('#back').onclick = draw;
    };
    $('#t-man').onsubmit = async e => {
      e.preventDefault();
      try { await q(sb.from('tickets').insert({ event_id: id, code: $('#tm-code').value.trim(), email: $('#tm-email').value.trim().toLowerCase() || null, quantity: +$('#tm-q').value || 1, source: $('#tm-email').value.trim() ? 'shopify' : 'manual' })); toast('Added', 'good'); reload(); }
      catch (err) { toast(errMsg(err), 'bad'); }
    };
  }

  function stations(el) {
    el.innerHTML = `<div class="panel"><div class="row"><input id="s-n" type="number" min="1" max="30" value="${Math.max(D.stations.length, 7)}" style="width:100px" aria-label="Number of stadiums"><button class="btn" id="s-set">Set number of stadiums</button></div></div>
      <div class="panel scroll"><table class="t"><thead><tr><th>Stadium</th><th>Judges</th><th>In use</th></tr></thead><tbody>
      ${D.stations.map(s => `<tr><td><b>${s.number}</b></td><td>${s.judges.map(j => `<span class="chip jchip">${esc(judgeName(D, j))}<button data-jrm="${s.id}" data-jid="${esc(j)}" aria-label="Remove ${esc(judgeName(D, j))}">×</button></span>`).join('')}<input data-j="${s.id}" placeholder="Add a judge by name" aria-label="Add a judge to stadium ${s.number}" style="margin-top:6px"></td><td><input type="checkbox" data-act="${s.id}" ${s.active ? 'checked' : ''} aria-label="Stadium ${s.number} in use"></td></tr>`).join('')}</tbody></table>
      <p class="muted">A judge can cover several stadiums. Judges can also take, leave and hand over stadiums themselves from the Judge page.</p></div>`;
    $('#s-set').onclick = async () => {
      const n = Math.min(30, Math.max(1, +$('#s-n').value)); const have = D.stations.map(s => s.number);
      const add = []; for (let i = 1; i <= n; i++) if (!have.includes(i)) add.push({ event_id: id, number: i });
      if (add.length) await q(sb.from('stations').insert(add));
      for (const s of D.stations) await q(sb.from('stations').update({ active: s.number <= n }).eq('id', s.id));
      toast('Stadiums updated', 'good'); reload();
    };
    const setJudges = async (sid, ids) => { await q(sb.from('stations').update({ judges: ids }).eq('id', sid)); toast('Judges saved', 'good'); await rpc('assign_stations', { p_event: id }); reload(); };
    $$('[data-j]').forEach(i => playerSearch(i, async t => (await searchCards()(t, true)).map(c => ({ ...c, sub: c.judge ? 'judge' : 'not a judge yet' })), async it => {
      const st = D.stations.find(x => x.id === i.dataset.j); if (st.judges.includes(it.id)) return;
      if (!it.judge) {
        if (!await ask('Make them a judge?', `<p><b>${esc(it.name)}</b> isn't a judge yet. Make them a judge and put them on stadium ${st.number}? They sign in on the Judge page with their name and player PIN.</p>`, 'Make judge')) return;
        const r = await q(sb.from('players').update({ judge_level: 'judge' }).eq('id', it.id).select('id')); if (!r.length) return toast('Could not update that player', 'bad');
      }
      setJudges(st.id, [...st.judges, it.id]);
    }, { min: 0 }));
    $$('[data-jrm]').forEach(b => b.onclick = () => { const st = D.stations.find(x => x.id === b.dataset.jrm); setJudges(st.id, st.judges.filter(j => j !== b.dataset.jid)); });
    $$('[data-act]').forEach(c => c.onchange = async () => { await q(sb.from('stations').update({ active: c.checked }).eq('id', c.dataset.act)); reload(); });
  }

  function rounds(el) {
    const ds = D.divisions.find(d => d.id === div) || D.divisions[0];
    if (!ds) { el.innerHTML = '<p class="muted">Add divisions first.</p>'; return; }
    const s = D.ev.settings;
    const regs = D.entries.filter(e => e.division_id === ds.id).map(e => ({ id: e.id, name: e.name, seed: e.seed, dropped: e.dropped || !e.checked_in }));
    const ms = D.matches.filter(m => m.division_id === ds.id);
    const rs = D.rounds.filter(r => r.division_id === ds.id);
    const open = ms.some(m => m.status !== 'done');
    const swissDone = rs.filter(r => r.stage === 'swiss').length;
    const players = regs.filter(r => !r.dropped).length;
    const plan = timePlanNow();
    const totalSwiss = s.format === 'roundrobin' ? (players % 2 ? players : players - 1) : plan ? plan.swiss : (s.swissRounds || BF_T.swissRoundsFor(players));
    const cutWanted = plan ? plan.cut : s.cut;
    const cutRounds = rs.filter(r => r.stage === 'cut');
    const lastCut = cutRounds[cutRounds.length - 1];
    const lastCutMs = lastCut ? ms.filter(m => m.round_id === lastCut.id) : [];
    const champion = lastCut && lastCutMs.length === 1 && lastCutMs[0].status === 'done' ? lastCutMs[0].winner : null;
    let next = null;
    if (!open && !champion) {
      if (s.format === 'single') next = cutRounds.length ? 'cut-next' : 'cut-start';
      else if (swissDone < totalSwiss) next = 'swiss';
      else if ((cutRounds.length || cutWanted) && players >= 2) next = cutRounds.length ? 'cut-next' : 'cut-start';
    }
    const label = { swiss: `Pair ${s.format === 'roundrobin' ? 'round' : 'Swiss round'} ${swissDone + 1} of ${totalSwiss}`, 'cut-start': s.format === 'single' ? 'Draw the bracket' : `Start the top ${BF_T.cutSizeFor(cutWanted, players)}`, 'cut-next': 'Pair the next bracket round' }[next];
    el.innerHTML = `${D.divisions.length > 1 ? `<div class="tabs">${D.divisions.map(d => `<button class="${d.id === ds.id ? 'on' : ''}" data-dv="${d.id}">${esc(d.name)}</button>`).join('')}</div>` : ''}
      <div class="panel"><p>${players} checked-in player${players === 1 ? '' : 's'} · ${(PRESETS[s.preset] || {}).name || s.format}</p>
      ${champion ? `<div class="note good"><p><b>${esc(regName(D, champion))}</b> wins the ${esc(ds.name)} division. <a href="#/event/${id}/ranking">Final ranking for prize-giving →</a></p></div>` : ''}
      ${plan && !cutRounds.length ? planNote(plan, s) : ''}
      ${open ? '<p class="muted">Finish every match in the current round before pairing the next.</p>' : ''}
      ${next ? `<button class="btn primary" id="pair">${label}</button>` : ''}</div>
      ${rs.slice().reverse().map(r => `<div class="panel"><h3>${r.stage === 'cut' ? cutName(r, D) : (s.format === 'roundrobin' ? 'Round ' : 'Swiss round ') + r.number}</h3>${ms.filter(m => m.round_id === r.id).sort((a, b) => a.slot - b.slot).map(m => matchRow(D, m) + (m.status === 'done' && m.p2 ? `<div style="text-align:right"><button class="btn small ghost" data-reopen="${m.id}">Reopen</button></div>` : '') + (m.status !== 'done' && m.p2 ? `<div style="text-align:right">${m.status === 'waiting' && stuck(m) ? '<small style="color:#fca5a5">Needs a judge who isn\'t playing · </small>' : ''}<button class="btn small ghost" data-er="${m.id}">Enter result</button></div>` : '')).join('')}</div>`).join('')}`;
    $$('[data-dv]').forEach(b => b.onclick = () => { div = b.dataset.dv; draw(); });
    $$('[data-er]').forEach(b => b.onclick = () => enterResult(D.matches.find(x => x.id === b.dataset.er)));
    $$('[data-reopen]').forEach(b => b.onclick = async () => {
      const why = await ask('Reopen result', field('ro', 'Reason', '<input id="ro">'), 'Reopen'); if (!why) return;
      await q(sb.from('matches').update({ status: 'live', confirmed_by: null, confirmed_at: null }).eq('id', b.dataset.reopen)); toast('Reopened: the station judge can correct it', 'good'); reload();
    });
    if ($('#pair')) $('#pair').onclick = async () => {
      const judges = new Set(D.stations.filter(st => st.active).flatMap(st => st.judges));
      if (judges.size < 3 && !await ask('Fewer than 3 judges', `<p>Only ${judges.size} judge${judges.size === 1 ? ' is' : 's are'} on the stadiums. When judges play each other, nobody is free to score that match.</p><p>Add at least 3 judges under Stations, or pair anyway. You can still add a judge or enter a result later.</p>`, 'Pair anyway')) return;
      $('#pair').disabled = true;
      try { await pairRound(ds, next, regs, ms, rs, totalSwiss, cutWanted); toast('Round paired', 'good'); await rpc('assign_stations', { p_event: id }); reload(); }
      catch (err) { toast(errMsg(err), 'bad'); $('#pair').disabled = false; }
    };
  }

  async function pairRound(ds, kind, regs, ms, rs, totalSwiss, cutWanted) {
    const s = D.ev.settings; let pairs = [], stage = 'swiss', number, target = s.roundTarget || 4;
    const active = regs.filter(r => !r.dropped);
    if (kind === 'swiss') {
      number = rs.filter(r => r.stage === 'swiss').length + 1;
      if (s.format === 'roundrobin') pairs = BF_T.roundRobinPairs(active.map(r => r.id).sort(), number - 1);
      else { const p = BF_T.swissPairs(regs, ms); pairs = p.pairs.slice(); if (p.bye) pairs.push([p.bye, null]); }
    } else {
      stage = 'cut'; const cut = rs.filter(r => r.stage === 'cut'); number = cut.length + 1;
      if (kind === 'cut-start') {
        const seeded = s.format === 'single' ? active.map(r => r.id).sort(() => Math.random() - .5) : BF_T.standings(active, ms, 'swiss').slice(0, BF_T.cutSizeFor(cutWanted ?? s.cut, active.length)).map(r => r.id);
        pairs = BF_T.firstBracketRound(seeded).map(([a, b]) => (a ? [a, b] : [b, a]));
      } else {
        const last = ms.filter(m => m.round_id === cut[cut.length - 1].id).sort((a, b) => a.slot - b.slot);
        const w = last.map(m => m.winner);
        for (let i = 0; i < w.length; i += 2) pairs.push([w[i], w[i + 1] || null]);
      }
      target = pairs.filter(p => p[1]).length === 1 && pairs.length === 1 ? (s.finalTarget || 7) : (s.cutTarget || s.roundTarget || 4);
    }
    const round = await q(sb.from('rounds').insert({ division_id: ds.id, event_id: id, number, stage }).select('id').single());
    const rows = pairs.map(([a, b], i) => b
      ? { event_id: id, division_id: ds.id, round_id: round.id, slot: i + 1, p1: a, p2: b, b_side: Math.random() < .5 ? a : b, target, status: 'waiting' }
      : { event_id: id, division_id: ds.id, round_id: round.id, slot: i + 1, p1: a, p2: null, b_side: a, target, status: 'done', winner: a, confirmed_by: 'bye' });
    await q(sb.from('matches').insert(rows));
  }

  async function log(el) {
    const rows = await q(sb.from('audit_log').select('*').eq('event_id', id).order('at', { ascending: false }).limit(200));
    const ids = [...new Set(rows.flatMap(r => [r.actor, (r.detail || {}).to, (r.detail || {}).player, ...String((r.detail || {}).players || '').split(', ')]).filter(v => /^BF-\d+$/.test(v || '')))];
    const nm = new Map((ids.length ? await q(sb.from('player_cards').select('id, name').in('id', ids)) : []).map(c => [c.id, c.name]));
    const who = v => nm.get(v) || v;
    const only = el.dataset.decks === '1', shown = only ? rows.filter(r => r.action === 'deck_viewed') : rows;
    el.innerHTML = `<div class="panel"><label class="check"><input type="checkbox" id="lg-decks" ${only ? 'checked' : ''}><span>Only show deck views</span></label><p class="muted" style="margin:4px 0 0">Every time a judge opens a player's deck (deck check or the match they're judging) it's listed here.</p></div>
      <div class="panel scroll"><table class="t"><thead><tr><th>Time</th><th>Who</th><th>What</th></tr></thead><tbody>${shown.map(r => `<tr><td>${fmtTime(r.at)}</td><td>${esc(who(r.actor))}</td><td>${esc(r.action.replace(/_/g, ' '))} <small>${esc(Object.entries(r.detail || {}).filter(([k]) => ['reason', 'note', 'to', 'station', 'player', 'players', 'via'].includes(k)).map(([k, v]) => k + ': ' + (k === 'to' || k === 'player' ? who(v) : k === 'players' ? String(v).split(', ').map(who).join(' vs ') : v)).join(' · '))}</small></td></tr>`).join('') || '<tr><td colspan="3" class="muted">Nothing logged yet.</td></tr>'}</tbody></table></div>`;
    $('#lg-decks', el).onchange = e => { el.dataset.decks = e.target.checked ? '1' : ''; log(el); };
  }

  draw();
  Live.watch(async () => { if (['overview', 'rounds'].includes(view) && !document.querySelector('.scan')) { await load(); draw(); } }, ['matches', 'registrations', 'stations'], 5000);
}

// Shopify orders export: one row per line item; order-level fields only on the first row of each order.
function parseShopifyOrders(text, filter) {
  const rows = parseCSV(text); if (rows.length < 2) return [];
  const head = rows[0].map(h => h.trim().toLowerCase());
  const col = n => head.indexOf(n);
  const iName = col('name'), iEmail = col('email'), iFin = col('financial status'), iQty = col('lineitem quantity'), iItem = col('lineitem name');
  if (iName < 0 || iEmail < 0 || iQty < 0) throw new Error('This doesn\'t look like a Shopify orders export (needs Name, Email and Lineitem quantity columns)');
  const out = new Map(); const lastFin = {};
  for (const r of rows.slice(1)) {
    const code = (r[iName] || '').trim(); if (!code) continue;
    if (iFin >= 0 && r[iFin]) lastFin[code] = r[iFin].trim().toLowerCase();
    const o = out.get(code) || { code, email: '', quantity: 0 };
    if (r[iEmail]) o.email = r[iEmail].trim().toLowerCase();
    if (!filter || (iItem >= 0 && (r[iItem] || '').toLowerCase().includes(filter.toLowerCase()))) o.quantity += parseInt(r[iQty], 10) || 0;
    out.set(code, o);
  }
  return [...out.values()].filter(o => o.quantity > 0 && o.email && (!lastFin[o.code] || ['paid', 'partially_refunded'].includes(lastFin[o.code])));
}
function parseCSV(text) {
  const rows = []; let row = [], cur = '', inQ = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else inQ = false; } else cur += c; }
    else if (c === '"') inQ = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
    else cur += c;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows.filter(r => r.some(x => x.trim()));
}

async function adminParts(main) {
  const parts = await q(sb.from('parts').select('*').order('slot').order('name'));
  let slot = 'blade';
  const draw = () => {
    parts.sort(byName);
    main.innerHTML = `<section class="wrap"><a href="#/admin">← Admin</a><h1>Parts catalogue</h1>
      <p class="muted">The dropdowns players use when entering decks. Pending parts are hidden from players until approved. Name is the Takara Tomy name; players can also type the Hasbro name. Metal blades sit with main blades.</p>
      <div class="tabs">${Object.entries(SLOT_NAMES).map(([k, l]) => `<button class="${slot === k ? 'on' : ''}" data-sl="${k}">${l} (${parts.filter(p => p.slot === k).length})</button>`).join('')}</div>
      <div class="panel"><form class="row" id="pa"><input id="pa-n" placeholder="Part name" required style="flex:2;min-width:160px"><input id="pa-h" placeholder="Hasbro name (if different)" style="flex:2;min-width:160px"><input id="pa-a" placeholder="Short code (optional)" style="flex:1;min-width:120px"><button class="btn primary">Add ${esc(SLOT_NAMES[slot].toLowerCase())}</button></form></div>
      <div class="panel scroll"><table class="t"><thead><tr><th>Name</th><th>Hasbro name</th><th>Code</th><th>Status</th></tr></thead><tbody>
      ${parts.filter(p => p.slot === slot).map(p => `<tr><td><input data-pn="${p.id}" value="${esc(p.name)}" aria-label="Name"></td><td><input data-ph="${p.id}" value="${esc(p.alt_name || '')}" aria-label="Hasbro name"></td><td><input data-pc="${p.id}" value="${esc(p.abbr)}" style="width:90px" aria-label="Code"></td>
        <td><select data-ps="${p.id}" aria-label="Status">${['approved', 'pending', 'retired'].map(s => `<option ${p.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select></td></tr>`).join('')}</tbody></table></div></section>`;
    $$('[data-sl]').forEach(b => b.onclick = () => { slot = b.dataset.sl; draw(); });
    const upd = async (pid, patch) => { try { await q(sb.from('parts').update(patch).eq('id', pid)); Object.assign(parts.find(p => p.id === +pid), patch); toast('Saved', 'good'); } catch (err) { toast(errMsg(err), 'bad'); } };
    $$('[data-pn]').forEach(i => i.onchange = async () => { await upd(i.dataset.pn, { name: i.value.trim() }); draw(); });
    $$('[data-ph]').forEach(i => i.onchange = () => upd(i.dataset.ph, { alt_name: i.value.trim() || null }));
    $$('[data-pc]').forEach(i => i.onchange = () => upd(i.dataset.pc, { abbr: i.value.trim() }));
    $$('[data-ps]').forEach(i => i.onchange = () => upd(i.dataset.ps, { status: i.value }));
    $('#pa').onsubmit = async e => {
      e.preventDefault();
      try { const r = await q(sb.from('parts').insert({ name: $('#pa-n').value.trim(), alt_name: $('#pa-h').value.trim() || null, abbr: $('#pa-a').value.trim(), slot }).select('*').single()); parts.push(r); DECK.load(true); toast('Part added', 'good'); draw(); }
      catch (err) { toast(errMsg(err), 'bad'); }
    };
  };
  draw();
}

async function adminJudges(main) {
  const list = await q(sb.from('players').select('id, first_name, last_name, nickname, judge_level').neq('judge_level', '').order('first_name'));
  main.innerHTML = `<section class="wrap narrow"><a href="#/admin">← Admin</a><h1>Judges</h1>
    <div class="panel"><p class="muted" style="margin-top:0">Find the player by name, nickname or player ID, pick a level, then save.</p><form class="row" id="jf"><input id="jf-id" placeholder="Type a name" required aria-label="Player"><select id="jf-l" style="width:auto" aria-label="Level"><option value="judge">Judge</option><option value="head">Head judge</option><option value="">Not a judge</option></select><button class="btn primary">Save</button></form></div>
    <div class="panel">${list.map(p => `<div class="row spread" style="padding:8px 0;border-bottom:1px solid var(--line)"><span>${esc(p.first_name)} ${esc(p.last_name)}${p.nickname ? ` <span class="chip">${esc(p.nickname)}</span>` : ''}</span><span class="chip judge-badge">${p.judge_level === 'head' ? 'Head judge' : 'Judge'}</span></div>`).join('') || '<p class="muted">No judges yet.</p>'}</div></section>`;
  let chosen = '';
  playerSearch($('#jf-id'), async t => {
    const id = pickPlayerId(t), w = String(t).replace(/[%,()*]/g, ' ').trim();
    const r = await q((id ? sb.from('players').select('id, first_name, last_name, nickname').eq('id', id) : sb.from('players').select('id, first_name, last_name, nickname').or(['first_name', 'last_name', 'nickname', 'id'].map(c => `${c}.ilike.%${w}%`).join(','))).limit(8));
    const words = norm(t).split(/\s+/);
    return r.filter(p => words.every(x => matchesText(x, p.first_name, p.last_name, p.nickname, p.id))).map(p => ({ id: p.id, name: `${p.first_name} ${p.last_name}`, sub: [p.nickname, p.id].filter(Boolean).join(' · ') }));
  }, it => { chosen = it.id; }, { keep: true });
  $('#jf-id').addEventListener('input', () => { chosen = ''; });
  $('#jf').onsubmit = async e => {
    e.preventDefault();
    const pid = chosen || pickPlayerId($('#jf-id').value);
    if (!pid) return toast('Pick a player from the list', 'bad');
    try { const r = await q(sb.from('players').update({ judge_level: $('#jf-l').value }).eq('id', pid).select('id')); if (!r.length) throw new Error('No player with that ID'); toast('Saved', 'good'); render(); }
    catch (err) { toast(errMsg(err), 'bad'); }
  };
}
