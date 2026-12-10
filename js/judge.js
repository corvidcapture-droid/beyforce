/* Beyforce — judge app: stations, live scoring, deck checks, corrections. Judges sign in with their name (or player ID) + PIN. */
'use strict';

function modal(html) {
  const ov = document.createElement('div'); ov.className = 'scan'; ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true');
  ov.innerHTML = `<div class="panel" style="width:min(92vw,460px);margin:0">${html}</div>`;
  document.body.appendChild(ov);
  return { el: ov, close: () => ov.remove() };
}
function ask(title, body, okLabel) {
  return new Promise(res => {
    const m = modal(`<h2>${title}</h2>${body || ''}<div class="row" style="margin-top:14px"><button class="btn primary" data-ok>${okLabel || 'OK'}</button><button class="btn ghost" data-no>Cancel</button></div>`);
    $('[data-ok]', m.el).onclick = () => { const v = $('input,select,textarea', m.el); m.close(); res(v ? v.value : true); };
    $('[data-no]', m.el).onclick = () => { m.close(); res(null); };
    const f = $('input,select', m.el); if (f) f.focus();
  });
}

/* ---- Bey selection helpers (shared with admin) ---- */
// Which Beys a player has used in the current cycle: every Bey is used once before any repeats.
// Misc points don't count; a "not sure" pick (0) uses a slot without a known Bey.
function beyCycle(battles, side, size) {
  let used = [], n = 0;
  for (const b of battles) {
    if (b.voided || b.finish === 'misc') continue;
    const v = side === 1 ? b.bey1 : b.bey2;
    n++; if (v > 0) used.push(v);
    if (n >= size) { n = 0; used = []; }
  }
  return { used, n };
}
function beyTitle(bey) {
  const p = (bey && bey.parts) || {}, L = v => (v ? DECK.label(v).replace(/ \(.*\)$/, '') : '');
  return p.ratchet_blade ? L(p.ratchet_blade) : p.blade ? L(p.blade) : [L(p.lock_chip), L(p.main_blade)].filter(Boolean).join(' ') || 'Bey';
}
function beySub(bey) {
  const p = (bey && bey.parts) || {}, A = v => { if (!v) return ''; const x = v.id ? DECK.byId(v.id) : null; return x ? (x.abbr || x.name) : (v.custom || ''); };
  return [p.over_blade ? A(p.over_blade) : '', p.assist_blade ? A(p.assist_blade) : '', p.ratchet ? DECK.label(p.ratchet) : '', A(p.ratchet_bit || p.bit)].filter(Boolean).join(' ');
}
// Replace a broken part: pick player, Bey, slot, new part, reason. sides = [{ reg, name, deck }]
function replacePartModal(sides, onSave) {
  let si = 0, bi = 0, slot = null;
  const md = modal('<div id="rp"></div>');
  Object.assign(md.el.firstElementChild.style, { width: 'min(94vw, 520px)', maxHeight: '90vh', overflowY: 'auto' });
  const draw = () => {
    const sd = sides[si], bey = (sd.deck || [])[bi] || { parts: {} };
    const slots = Object.keys(bey.parts || {}); if (!slots.includes(slot)) slot = slots[0];
    const cur = bey.parts[slot];
    const opts = DECK.parts.filter(p => p.slot === slot && p.status === 'approved').sort((a, b) => a.name.localeCompare(b.name));
    $('#rp', md.el).innerHTML = `<h2 style="margin-top:0">Replace a part</h2>
      <p class="muted" style="margin-top:0">For a broken or swapped part. Battles already played keep the old build.</p>
      ${sides.length > 1 ? `<div class="tabs small">${sides.map((x, i) => `<button class="${i === si ? 'on' : ''}" data-rs="${i}">${esc(x.name)}</button>`).join('')}</div>` : `<p><b>${esc(sd.name)}</b></p>`}
      <div class="picks" style="margin-bottom:12px">${(sd.deck || []).map((b, i) => `<button class="pick ${i === bi ? 'on' : ''}" data-rb="${i}"><b>${esc(beyTitle(b))}</b><small>${esc(beySub(b))}</small></button>`).join('')}</div>
      ${field('rp-slot', 'Part to replace', `<select id="rp-slot">${slots.map(k => `<option value="${k}" ${k === slot ? 'selected' : ''}>${esc(SLOT_NAMES[k] || k)}: ${esc(DECK.label(bey.parts[k]))}</option>`).join('')}</select>`)}
      ${field('rp-new', 'New part', `<select id="rp-new">${opts.map(p => `<option value="${p.id}" ${cur && +cur.id === p.id ? 'selected' : ''}>${esc(p.name)}${p.abbr && slot.includes('bit') ? ' (' + esc(p.abbr) + ')' : ''}</option>`).join('')}</select>`)}
      ${field('rp-why', 'Reason', '<input id="rp-why" placeholder="Blade cracked, replaced with a spare">')}
      <div class="row"><button class="btn primary" id="rp-ok">Save replacement</button><button class="btn ghost" id="rp-no">Cancel</button></div>`;
    $$('[data-rs]', md.el).forEach(b => b.onclick = () => { si = +b.dataset.rs; bi = 0; draw(); });
    $$('[data-rb]', md.el).forEach(b => b.onclick = () => { bi = +b.dataset.rb; draw(); });
    $('#rp-slot', md.el).onchange = e => { slot = e.target.value; draw(); };
    $('#rp-no', md.el).onclick = md.close;
    $('#rp-ok', md.el).onclick = async () => {
      try { await onSave({ p_reg: sd.reg, p_bey: bi + 1, p_slot: slot, p_part: { id: +$('#rp-new', md.el).value }, p_reason: $('#rp-why', md.el).value }); md.close(); }
      catch (err) { toast(errMsg(err), 'bad'); }
    };
  };
  draw();
}

PAGES.judge = async (main, [eventId, tab]) => {
  const J = judgeCreds();
  if (!J) {
    main.innerHTML = `<section class="wrap narrow"><h1>Judge</h1><p class="muted">Find your name, then enter your PIN. Only profiles marked as judges can score.</p>
      <form class="panel" id="jl">${field('j-id', 'Your name', '<input id="j-id" placeholder="Start typing your name or nickname" required>')}
      ${field('j-pin', 'PIN', '<input id="j-pin" type="password" inputmode="numeric" maxlength="4" required>')}
      <div class="row"><button class="btn primary">Sign in</button><button type="button" class="btn" id="j-scan">Scan my QR</button></div></form></section>`;
    let chosen = '';
    playerSearch($('#j-id'), searchCards('judges'), it => { chosen = it.id; $('#j-pin').focus(); }, { keep: true });
    $('#j-id').addEventListener('input', () => { chosen = ''; });
    $('#j-scan').onclick = async () => { const t = await scanQR(); if (t) { chosen = pickPlayerId(t); $('#j-id').value = chosen; $('#j-pin').focus(); } };
    $('#jl').onsubmit = async e => {
      e.preventDefault();
      try { const id = chosen || pickPlayerId($('#j-id').value); if (!id) throw new Error('Pick your name from the list'); const r = await rpc('judge_login', { p_judge: id, p_pin: $('#j-pin').value }); setJudge({ id: r.id, pin: $('#j-pin').value, name: r.name, level: r.level }); render(); }
      catch (err) { toast(errMsg(err), 'bad'); }
    };
    return;
  }
  if (!eventId) {
    const evs = await q(sb.from('events').select('*').in('status', ['open', 'running']).order('event_date'));
    main.innerHTML = `<section class="wrap narrow"><div class="row spread"><h1 style="margin:0">Judge</h1><button class="btn ghost small" id="jo">Sign out</button></div>
      <p class="muted">${esc(J.name)} · ${esc(J.id)} · <span class="chip judge-badge">${J.level === 'head' ? 'Head judge' : 'Judge'}</span></p>
      <h2>Pick the event</h2>${evs.length ? evs.map(e => `<a class="panel ev" href="#/judge/${e.id}"><div class="row">${tierChip(e.tier)} ${statusChip(e.status)}</div><h3>${esc(e.name)}</h3><p class="muted" style="margin:0">${fmtDate(e.event_date)}</p></a>`).join('') : '<p class="muted">No open or running events.</p>'}</section>`;
    $('#jo').onclick = () => { setJudge(null); render(); };
    return;
  }
  const creds = { p_judge: J.id, p_pin: J.pin };
  let D, view = tab || 'stations', selStation = sessionStorage.getItem('bf-stn') || null, busy = false;
  const SEL = JSON.parse(sessionStorage.getItem('bf-sel') || '{}'), DECKS = {};
  const saveSel = () => sessionStorage.setItem('bf-sel', JSON.stringify(SEL));
  await DECK.load();
  const refresh = async () => { D = await loadEvent(eventId); D.battles = await loadBattles(D); };
  const loadBattles = async D => {
    const ids = D.matches.filter(m => m.status === 'live' || m.status === 'queued').map(m => m.id);
    return ids.length ? await q(sb.from('battles').select('*').in('match_id', ids).eq('voided', false).order('seq')) : [];
  };
  const act = async (name, args, msg) => {
    if (busy) return; busy = true;
    try { await rpc(name, { ...creds, ...args }); if (msg) toast(msg, 'good'); await refresh(); draw(); return true; }
    catch (err) { toast(errMsg(err), 'bad'); if (/Wrong PIN|Too many/.test(errMsg(err))) { setJudge(null); render(); } }
    finally { busy = false; }
  };

  const myReg = () => D.entries.find(e => e.player_id === J.id);
  const draw = () => {
    const mine = D.stations.filter(s => s.judges.includes(J.id));
    if (!selStation || !mine.some(s => s.id === selStation)) selStation = mine[0] ? mine[0].id : null;
    const me = myReg();
    const myMatch = me && D.matches.find(m => (m.p1 === me.id || m.p2 === me.id) && m.status !== 'done' && m.p2);
    main.innerHTML = `<section class="wrap">
      <div class="row spread"><div><a href="#/judge">← Events</a><h1 style="margin:4px 0 0">${esc(D.ev.name)}</h1></div><span class="muted">${esc(J.name)}</span></div>
      ${myMatch ? `<div class="note ${myMatch.status === 'waiting' ? '' : 'bad'}"><p><b>Your own match ${myMatch.status === 'waiting' ? 'is coming up' : 'is called'}.</b> ${mine.length ? 'Hand your stations to another judge before you play.' : ''}</p></div>` : ''}
      <div class="tabs">${[['stations', 'My stations'], ['all', 'All stations'], ['decks', 'Deck checks'], ['results', 'Results']].map(([k, l]) => `<button class="${view === k ? 'on' : ''}" data-v="${k}">${l}</button>`).join('')}</div>
      <div id="jbody"></div></section>`;
    $$('[data-v]').forEach(b => b.onclick = () => { view = b.dataset.v; draw(); });
    const body = $('#jbody');
    if (view === 'stations') {
      if (!mine.length) { body.innerHTML = '<p class="muted">You aren\'t covering any station. Open "All stations" to take one.</p>'; return; }
      body.innerHTML = `<div class="tabs">${mine.map(s => { const busyM = D.matches.find(m => m.station_id === s.id && (m.status === 'queued' || m.status === 'live')); return `<button class="${s.id === selStation ? 'on' : ''}" data-s="${s.id}">Stadium ${s.number}${busyM ? ' •' : ''}</button>`; }).join('')}</div><div id="score"></div>`;
      $$('[data-s]').forEach(b => b.onclick = () => { selStation = b.dataset.s; sessionStorage.setItem('bf-stn', selStation); draw(); });
      scoring($('#score'), D.stations.find(s => s.id === selStation));
    } else if (view === 'all') {
      body.innerHTML = `<div class="panel scroll"><table class="t"><thead><tr><th>Stadium</th><th>Judges</th><th>Now</th><th></th></tr></thead><tbody>${D.stations.filter(s => s.active).map(s => {
        const m = D.matches.find(x => x.station_id === s.id && (x.status === 'queued' || x.status === 'live'));
        const mineS = s.judges.includes(J.id);
        return `<tr><td><b>${s.number}</b></td><td>${s.judges.map(j => esc(judgeName(D, j))).join(', ') || '<span class="muted">None</span>'}</td><td>${m ? `${esc(regName(D, m.p1))} v ${esc(regName(D, m.p2))}` : '<span class="muted">Free</span>'}</td>
          <td class="row">${mineS ? `<button class="btn small" data-hand="${s.id}">Hand over</button><button class="btn small ghost" data-leave="${s.id}">Leave</button>` : `<button class="btn small" data-take="${s.id}">Take</button>`}</td></tr>`;
      }).join('')}</tbody></table></div>`;
      $$('[data-take]').forEach(b => b.onclick = () => act('judge_station', { p_station: b.dataset.take, p_action: 'take' }, 'Station added'));
      $$('[data-leave]').forEach(b => b.onclick = () => act('judge_station', { p_station: b.dataset.leave, p_action: 'leave' }, 'Left station'));
      $$('[data-hand]').forEach(b => b.onclick = async () => {
        const m = modal(`<h2>Hand over stadium ${(D.stations.find(x => x.id === b.dataset.hand) || {}).number}</h2>${field('h-to', 'Judge taking over', '<input id="h-to" placeholder="Type their name">')}<button class="btn ghost" data-no>Cancel</button>`);
        $('[data-no]', m.el).onclick = m.close;
        playerSearch($('#h-to', m.el), async t => (await searchCards('judges')(t)).filter(x => x.id !== J.id), it => { m.close(); act('judge_station', { p_station: b.dataset.hand, p_action: 'handover', p_to: it.id }, `Stadium handed to ${it.name}`); }, { min: 0 });
        $('#h-to', m.el).focus();
      });
    } else if (view === 'decks') deckChecks(body);
    else results(body);
  };

  function fixBeys(m, bs, lastB, decks) {
    const pick = {}; pick[m.p1] = lastB.bey1; pick[m.p2] = lastB.bey2;
    const before = bs.filter(b => b.id !== lastB.id);
    const md = modal('<div id="fx"></div>');
    Object.assign(md.el.firstElementChild.style, { width: 'min(94vw, 520px)' });
    const d = () => {
      $('#fx', md.el).innerHTML = `<h2 style="margin-top:0">Fix the last battle's Beys</h2>
        ${[m.p1, m.p2].map((r, k) => { const dk = decks[r] || [], cy = beyCycle(before, k + 1, dk.length || 3); return `<p class="sd"><b>${esc(regName(D, r))}</b></p><div class="picks">${dk.map((b, i) => `<button class="pick ${pick[r] === i + 1 ? 'on' : ''}" data-fp="${i + 1}" data-fr="${r}" ${cy.used.includes(i + 1) ? 'disabled' : ''}><b>${esc(beyTitle(b))}</b><small>${esc(beySub(b))}</small></button>`).join('')}<button class="pick unsure ${pick[r] === 0 ? 'on' : ''}" data-fp="0" data-fr="${r}">Not sure</button></div>`; }).join('')}
        <div class="row" style="margin-top:12px"><button class="btn primary" id="fx-ok">Save</button><button class="btn ghost" id="fx-no">Cancel</button></div>`;
      $$('[data-fp]', md.el).forEach(b => b.onclick = () => { pick[b.dataset.fr] = +b.dataset.fp; d(); });
      $('#fx-no', md.el).onclick = md.close;
      $('#fx-ok', md.el).onclick = async () => { md.close(); await act('judge_fix_beys', { p_match: m.id, p_bey1: pick[m.p1], p_bey2: pick[m.p2] }, 'Beys corrected'); };
    };
    d();
  }

  function scoring(el, s) {
    const ms = D.matches.filter(m => m.station_id === s.id && (m.status === 'queued' || m.status === 'live'));
    if (!ms.length) { el.innerHTML = `<div class="panel"><h2>Stadium ${s.number} is free</h2><p class="muted">The next match will appear here automatically.</p></div>`; return; }
    const m = ms[0];
    if (!DECKS[m.id]) {
      el.innerHTML = '<div class="panel"><p class="muted">Loading decks…</p></div>';
      rpc('judge_match_decks', { ...creds, p_match: m.id }).then(d => { DECKS[m.id] = d; draw(); }).catch(err => toast(errMsg(err), 'bad'));
      return;
    }
    const decks = DECKS[m.id];
    const bs = D.battles.filter(b => b.match_id === m.id);
    const bReg = m.b_side || m.p1, xReg = bReg === m.p1 ? m.p2 : m.p1;
    const sc = reg => reg === m.p1 ? m.score1 : m.score2;
    const won = m.winner;
    const isMine = [m.p1, m.p2].some(r => (D.reg.get(r) || {}).player_id === J.id);
    const sel = SEL[m.id] = SEL[m.id] || {};
    const sideNo = reg => (reg === m.p1 ? 1 : 2);
    const deckOf = reg => decks[reg] || [];
    // auto-fill the last unused Bey of a cycle
    for (const reg of [m.p1, m.p2]) {
      const dk = deckOf(reg), cy = beyCycle(bs, sideNo(reg), dk.length || 3);
      const free = dk.map((_, i) => i + 1).filter(i => !cy.used.includes(i));
      if (sel[reg] == null && cy.n === dk.length - 1 && cy.used.length === cy.n && free.length === 1) sel[reg] = free[0];
      if (sel[reg] > 0 && cy.used.includes(sel[reg])) delete sel[reg];
    }
    saveSel();
    const ready = !won && !isMine && sel[m.p1] != null && sel[m.p2] != null;
    const picks = reg => {
      const dk = deckOf(reg), cy = beyCycle(bs, sideNo(reg), dk.length || 3);
      return `<div class="picks">${dk.map((b, i) => { const used = cy.used.includes(i + 1); return `<button class="pick ${sel[reg] === i + 1 ? 'on' : ''}" data-pick="${i + 1}" data-pr="${reg}" ${used || won || isMine ? 'disabled' : ''} aria-pressed="${sel[reg] === i + 1}"><b>${esc(beyTitle(b))}</b><small>${used ? 'Used this cycle' : esc(beySub(b))}</small></button>`; }).join('')}
        <button class="pick unsure ${sel[reg] === 0 ? 'on' : ''}" data-pick="0" data-pr="${reg}" ${won || isMine ? 'disabled' : ''}>Not sure</button></div>`;
    };
    const side = (reg, cls, lbl) => `<div class="side ${cls} ${won === reg ? 'won' : ''}"><div class="sl">${lbl}</div><div class="row spread" style="align-items:flex-end"><div class="nm">${esc(regName(D, reg))}</div><div class="score">${sc(reg)}</div></div>
      <div class="nextbey">${won === reg ? 'Winner' : ''}</div>
      ${picks(reg)}
      <div class="fins">${['spin', 'over', 'burst', 'extreme'].map(f => `<button data-f="${f}" data-r="${reg}" ${!ready ? 'disabled' : ''}>${FIN[f].label}<b>+${FIN[f].pts}</b></button>`).join('')}
      <button class="misc" data-f="misc" data-r="${reg}" ${won || isMine ? 'disabled' : ''}>+1 Misc</button></div></div>`;
    const beyName = (b, side) => { const build = side === 1 ? b.bey1_build : b.bey2_build, v = side === 1 ? b.bey1 : b.bey2; return v === 0 ? '?' : build ? beyTitle(build) : '–'; };
    const lastB = bs.filter(b => b.finish !== 'misc').slice(-1)[0];
    el.innerHTML = `<div class="panel">
      <div class="judge-bar"><div><b>${m.stage === 'cut' ? 'Top cut' : 'Round ' + m.round_no}</b> <small>${esc((D.divisions.find(d => d.id === m.division_id) || {}).name || '')}</small></div>
        <div class="row"><span class="muted">First to</span><div class="seg" role="group" aria-label="Points to win">${[4, 7].map(t => `<button data-t="${t}" class="${m.target === t ? 'on' : ''}" aria-pressed="${m.target === t}">${t}</button>`).join('')}</div>
        <button class="btn" data-swap>Swap sides</button></div></div>
      ${isMine ? '<div class="note bad"><p>You are playing in this match, so you can\'t score it. Hand the station over.</p></div>' : ''}
      ${!won && !isMine && !ready ? '<p class="pickhint">When the players show their Beys, tap each one. Then tap the finish.</p>' : ''}
      <div class="sides">${side(bReg, 'b', 'B-SIDE (LEFT)')}${side(xReg, 'x', 'X-SIDE (RIGHT)')}</div>
      ${lastB ? `<p class="muted lastb">Last battle: B ${esc(beyName(lastB, sideNo(bReg)))} v X ${esc(beyName(lastB, sideNo(xReg)))} <button class="btn small ghost" data-fixb ${isMine ? 'disabled' : ''}>Fix</button></p>` : ''}
      <div class="row spread" style="margin-top:14px"><div class="row"><button class="btn" data-undo ${bs.length ? '' : 'disabled'}>Undo</button><button class="btn ghost" data-relaunch>Draw / relaunch</button><button class="btn ghost" data-rpart ${isMine ? 'disabled' : ''}>Replace part</button></div>
        <button class="btn primary" data-confirm ${won ? '' : 'disabled'}>Confirm result</button></div>
      <div class="log">${bs.map(b => `<span class="${b.b_side === b.scorer ? 'b' : 'x'}">${b.seq}. ${esc(regName(D, b.scorer).split(' ')[0])} ${FIN[b.finish].label}${b.reason ? ' (' + esc(b.reason) + ')' : ''} +${b.points}${b.finish !== 'misc' ? ` <small>${esc(beyName(b, sideNo(bReg)))} v ${esc(beyName(b, sideNo(xReg)))}</small>` : ''}</span>`).join('') || 'No battles yet.'}</div>
      ${ms.length > 1 ? `<p class="muted">${ms.length - 1} more match${ms.length > 2 ? 'es' : ''} waiting at this stadium.</p>` : ''}</div>`;
    $$('[data-pick]', el).forEach(b => b.onclick = () => { const r = b.dataset.pr, v = +b.dataset.pick; sel[r] = sel[r] === v ? undefined : v; if (sel[r] === undefined) delete sel[r]; saveSel(); draw(); });
    if ($('[data-fixb]', el)) $('[data-fixb]', el).onclick = () => fixBeys(m, bs, lastB, decks);
    $('[data-rpart]', el).onclick = () => replacePartModal([m.p1, m.p2].map(r => ({ reg: r, name: regName(D, r), deck: deckOf(r) })), async args => {
      const r = await rpc('judge_replace_part', { ...creds, ...args }); toast('Part replaced', 'good');
      DECKS[m.id] = await rpc('judge_match_decks', { ...creds, p_match: m.id }); draw(); return r;
    });
    $$('[data-f]', el).forEach(b => b.onclick = async () => {
      let reason = '';
      if (b.dataset.f === 'misc') {
        reason = await ask('Misc point', field('mr', 'Reason', `<select id="mr">${MISC_REASONS.map(r => `<option>${r}</option>`).join('')}</select>`), 'Add point');
        if (!reason) return;
      }
      const misc = b.dataset.f === 'misc';
      const ok = await act('judge_score', { p_match: m.id, p_scorer: b.dataset.r, p_finish: b.dataset.f, p_reason: reason, p_bey1: misc ? null : sel[m.p1], p_bey2: misc ? null : sel[m.p2] });
      if (ok && !misc) { delete SEL[m.id]; saveSel(); draw(); }
    });
    $$('[data-t]', el).forEach(b => b.onclick = () => act('judge_set', { p_match: m.id, p_target: +b.dataset.t, p_swap: false }));
    $('[data-swap]', el).onclick = () => act('judge_set', { p_match: m.id, p_target: null, p_swap: true });
    $('[data-undo]', el).onclick = () => act('judge_undo', { p_match: m.id });
    $('[data-relaunch]', el).onclick = () => toast('Draw: nothing recorded. Relaunch with the same Beys, they stay selected.');
    $('[data-confirm]', el).onclick = async () => {
      const ok = await ask('Confirm result', `<p style="font-size:20px"><b>${esc(regName(D, m.winner))}</b> wins ${Math.max(m.score1, m.score2)}–${Math.min(m.score1, m.score2)}</p><p class="muted">You can correct it later from Results if needed.</p>`, 'Confirm');
      if (ok) act('judge_confirm', { p_match: m.id }, 'Result confirmed');
    };
  }

  function deckChecks(body) {
    body.innerHTML = `<div class="panel"><div class="row" id="dk"><input id="dk-id" placeholder="Find a player: name, nickname or ID" aria-label="Find a player's deck"><button type="button" class="btn" id="dk-scan">Scan QR</button></div></div>
      <div class="panel scroll"><h3>Not checked yet</h3>${D.entries.filter(e => e.deck_status !== 'verified' && !e.dropped).map(e => `<button class="btn small" style="margin:3px" data-open="${e.player_id}">${esc(e.name)}</button>`).join('') || '<p class="muted">Every deck has been checked.</p>'}</div><div id="dk-out"></div>`;
    const open = async pid => {
      const e = D.entries.find(x => x.player_id === pid);
      if (!e) return toast('That player isn\'t registered for this event', 'bad');
      try {
        const r = await rpc('judge_deck', { ...creds, p_reg: e.id });
        await DECK.load();
        if (r.verified_by && !D.judgeNames.has(r.verified_by)) { const c = await q(sb.from('player_cards').select('id, name').eq('id', r.verified_by).maybeSingle()); if (c) D.judgeNames.set(c.id, c.name); }
        const out = $('#dk-out');
        out.innerHTML = `<div class="panel"><div class="row spread"><h2 style="margin:0">${esc(e.name)}</h2>${r.deck_status === 'verified' ? `<span class="chip good">Checked by ${esc(judgeName(D, r.verified_by))}</span>` : '<span class="chip warn">Not checked</span>'}</div>
          <p class="muted">Compare each Bey with the parts below. Correct anything that's wrong and give a reason.</p><div id="dk-deck"></div>
          ${field('dk-note', 'Reason for changes (only if you changed something)', `<input id="dk-note" value="">`)}
          <button class="btn primary" id="dk-ok">Mark deck as checked</button></div>`;
        const ed = DECK.editor($('#dk-deck'), r.deck, { banned: D.ev.settings.banned, size: D.ev.settings.deckSize || 3 });
        $('#dk-ok').onclick = async () => {
          const deck = ed.get(); const changed = JSON.stringify(deck) !== JSON.stringify(DECK.clean(r.deck));
          if (ed.problems().some(p => p.kind === 'dup')) return toast('The deck has repeated parts', 'bad');
          try { await rpc('judge_verify_deck', { ...creds, p_reg: e.id, p_deck: changed ? deck : null, p_note: $('#dk-note').value }); toast('Deck checked and locked', 'good'); await refresh(); draw(); }
          catch (err) { toast(errMsg(err), 'bad'); }
        };
      } catch (err) { toast(errMsg(err), 'bad'); }
    };
    playerSearch($('#dk-id'), searchList(D.entries.filter(e => !e.dropped).map(e => ({ id: e.player_id, name: e.name, sub: e.deck_status === 'verified' ? 'checked' : '' }))), it => open(it.id));
    $('#dk-scan').onclick = async () => { const t = await scanQR(); if (t) open(pickPlayerId(t)); };
    $$('[data-open]').forEach(b => b.onclick = () => open(b.dataset.open));
  }

  function results(body) {
    const done = D.matches.filter(m => m.status === 'done' && m.p2).slice().reverse();
    body.innerHTML = `<div class="panel">${done.map(m => `<div class="mrow"><span class="muted">${m.stage === 'cut' ? 'Cut' : 'R' + m.round_no}</span><span class="p r ${m.winner === m.p1 ? 'w' : ''}">${esc(regName(D, m.p1))}</span><span class="sc">${m.score1}–${m.score2}</span><span class="p ${m.winner === m.p2 ? 'w' : ''}">${esc(regName(D, m.p2))}</span><span class="st"><button class="btn small ghost" data-reopen="${m.id}">Reopen</button></span></div>`).join('') || '<p class="muted">No confirmed results yet.</p>'}</div>`;
    $$('[data-reopen]').forEach(b => b.onclick = async () => {
      const why = await ask('Reopen result', field('ro', 'Reason', '<input id="ro" placeholder="e.g. wrong finish recorded">'), 'Reopen');
      if (why) { await act('judge_reopen', { p_match: b.dataset.reopen, p_reason: why }, 'Reopened: correct it at its stadium'); view = 'stations'; draw(); }
    });
  }

  await refresh(); draw();
  Live.watch(async () => { if (busy || document.querySelector('.scan') || view === 'decks') return; await refresh(); draw(); }, ['matches', 'battles', 'stations'], 3000);
};
