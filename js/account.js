/* Beyforce — accounts, player profiles, QR IDs, registration with deck and waiver. */
'use strict';

function authForm(main, after) {
  let mode = 'in';
  const draw = () => {
    main.innerHTML = `<section class="wrap narrow"><h1>${mode === 'in' ? 'Sign in' : 'Create an account'}</h1>
      <p class="muted">${mode === 'in' ? 'Parents and guardians sign in here to manage their children\'s profiles. Adult players manage their own.' : 'One account can hold several player profiles, for example a parent with three children.'}</p>
      <form class="panel" id="auth">
        ${field('a-email', 'Email', '<input id="a-email" type="email" autocomplete="email" required>')}
        ${field('a-pw', 'Password', `<input id="a-pw" type="password" autocomplete="${mode === 'in' ? 'current-password' : 'new-password'}" minlength="8" required>`, mode === 'up' ? 'At least 8 characters.' : '')}
        <button class="btn primary">${mode === 'in' ? 'Sign in' : 'Create account'}</button>
      </form>
      ${mode === 'in' ? '<p><a href="#" id="forgot">Forgot password?</a></p>' : ''}
      <p>${mode === 'in' ? 'New here? <a href="#" id="sw">Create an account</a>' : 'Already have an account? <a href="#" id="sw">Sign in</a>'}</p></section>`;
    $('#sw').onclick = e => { e.preventDefault(); mode = mode === 'in' ? 'up' : 'in'; draw(); };
    if ($('#forgot')) $('#forgot').onclick = e => { e.preventDefault(); forgotForm(main, $('#a-email').value.trim(), draw); };
    $('#auth').onsubmit = async e => {
      e.preventDefault();
      const email = $('#a-email').value.trim(), password = $('#a-pw').value;
      try {
        if (mode === 'up') {
          const { data, error } = await sb.auth.signUp({ email, password });
          if (error) throw error;
          if (!data.session) { toast('Check your email to confirm the account, then sign in.'); mode = 'in'; draw(); return; }
        } else {
          const { error } = await sb.auth.signInWithPassword({ email, password });
          if (error) throw error;
        }
        await loadAccount(); refreshNav(); after ? after() : render();
      } catch (err) { toast(errMsg(err), 'bad'); }
    };
  };
  draw();
}

function forgotForm(main, email, back) {
  main.innerHTML = `<section class="wrap narrow"><h1>Reset your password</h1>
    <p class="muted">Enter the email you signed up with. We'll email you a link to choose a new password.</p>
    <form class="panel" id="fpw">${field('f-email', 'Email', `<input id="f-email" type="email" autocomplete="email" required value="${esc(email || '')}">`)}
      <button class="btn primary">Send reset link</button></form>
    <p><a href="#" id="fback">← Back to sign in</a></p></section>`;
  $('#fback').onclick = e => { e.preventDefault(); back(); };
  $('#fpw').onsubmit = async e => {
    e.preventDefault();
    const btn = $('#fpw button'); btn.disabled = true;
    const { error } = await sb.auth.resetPasswordForEmail($('#f-email').value.trim(), { redirectTo: location.origin + location.pathname + '?reset=1' });
    btn.disabled = false;
    if (error) return toast(errMsg(error), 'bad');
    $('#fpw').outerHTML = `<div class="note good"><p>If an account uses that email, a reset link is on its way. Open it on this device. Check your spam folder if it hasn't arrived in a few minutes.</p></div>`;
  };
}

PAGES.reset = async main => {
  const { data } = await sb.auth.getSession();
  if (!data.session) { main.innerHTML = `<section class="wrap narrow"><h1>Reset your password</h1><div class="note bad"><p>This reset link has expired or was already used. Request a new one from the sign-in page.</p></div><a class="btn" href="#/account">Sign in</a></section>`; return; }
  main.innerHTML = `<section class="wrap narrow"><h1>Choose a new password</h1>
    <form class="panel" id="npw">
      ${field('n-pw', 'New password', '<input id="n-pw" type="password" autocomplete="new-password" minlength="8" required>', 'At least 8 characters.')}
      ${field('n-pw2', 'Type it again', '<input id="n-pw2" type="password" autocomplete="new-password" minlength="8" required>')}
      <button class="btn primary">Save new password</button></form></section>`;
  $('#npw').onsubmit = async e => {
    e.preventDefault();
    if ($('#n-pw').value !== $('#n-pw2').value) return toast('The passwords don\'t match', 'bad');
    const { error } = await sb.auth.updateUser({ password: $('#n-pw').value });
    if (error) return toast(errMsg(error), 'bad');
    toast('Password changed', 'good'); RECOVERY = false; await loadAccount(); refreshNav(); go('#/account');
  };
};

async function saveNickname(id) {
  const nick = $('#p-nick').value.trim(), show = ($('input[name=p-show]:checked') || {}).value === 'nick';
  if (show && !nick) throw new Error('Enter a nickname, or show the real name');
  await rpc('set_nickname', { p_id: id, p_nickname: nick, p_show: show });
}
function wireNickname(exceptId) {
  const inp = $('#p-nick'), msg = $('#p-nick-msg'); if (!inp) return;
  let t; inp.addEventListener('input', () => { clearTimeout(t); t = setTimeout(async () => {
    const v = inp.value.trim(); if (v.length < 2) { msg.textContent = '2 to 24 characters. Every nickname is unique.'; msg.style.color = ''; return; }
    try { const taken = await rpc('nickname_taken', { p_nickname: v, p_except: exceptId || null }); msg.textContent = taken ? 'That nickname is taken.' : 'Available.'; msg.style.color = taken ? '#fca5a5' : '#A4FE25'; } catch { }
  }, 350); });
}
function playerForm(p) {
  return `${field('p-first', 'First name', `<input id="p-first" required maxlength="60" value="${esc(p ? p.first_name : '')}" autocomplete="off">`)}
    ${field('p-last', 'Surname', `<input id="p-last" required maxlength="60" value="${esc(p ? p.last_name : '')}" autocomplete="off">`)}
    ${field('p-nick', 'Nickname (optional)', `<input id="p-nick" maxlength="24" value="${esc(p ? p.nickname || '' : '')}" autocomplete="off" placeholder="e.g. DranMaster">`, '<span id="p-nick-msg">2 to 24 characters. Every nickname is unique.</span>')}
    <fieldset class="field" style="border:0;padding:0;margin:0 0 14px"><legend class="lbl" style="padding:0">Name shown in tournaments</legend>
      <label class="check"><input type="radio" name="p-show" value="name" ${!p || (!p.hidden && !p.show_nickname) ? 'checked' : ''}><span>Real name${p && ageOn(p.dob) < 18 ? ' (first name and initial)' : ''}</span></label>
      <label class="check"><input type="radio" name="p-show" value="nick" ${p && !p.hidden && p.show_nickname ? 'checked' : ''}><span>Nickname</span></label>
      <label class="check"><input type="radio" name="p-show" value="hidden" ${p && p.hidden ? 'checked' : ''}><span>Neither: show only "Player ${p ? esc(p.id) : 'number'}"</span></label></fieldset>
    ${p ? '' : field('p-dob', 'Date of birth', '<input id="p-dob" type="date" min="1900-01-01" max="${new Date().toISOString().slice(0, 10)}" required>', 'Used to check which divisions the player can enter on each event day.')}
    ${field('p-pin', p ? 'New PIN (leave blank to keep)' : '4-digit PIN', `<input id="p-pin" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" ${p ? '' : 'required'} autocomplete="off">`, 'The player uses this with their name. Judges use theirs to score.')}
`;
}

PAGES.account = async (main, [sub, arg]) => {
  if (!S.user) return authForm(main);
  await loadAccount();
  if (sub === 'card') return idCards(main, arg);
  if (sub === 'player') return editPlayer(main, arg);
  const regs = S.players.length ? await q(sb.from('registrations').select('id, event_id, player_id, deck, deck_status, checked_in, dropped, created_at').in('player_id', S.players.map(p => p.id)).order('created_at', { ascending: false })) : [];
  const evs = regs.length ? await q(sb.from('events').select('id, name, event_date, status').in('id', [...new Set(regs.map(r => r.event_id))])) : [];
  const evById = new Map(evs.map(e => [e.id, e]));
  await DECK.load();
  main.innerHTML = `<section class="wrap">
    <div class="row spread"><h1 style="margin:0">Account</h1><button class="btn ghost small" id="out">Sign out</button></div>
    <p class="muted">${esc(S.user.email)}${S.account && S.account.is_organiser ? ' · <span class="chip warn">Organiser</span>' : ''}</p>
    <h2>Players</h2>
    ${S.players.length ? `<div class="grid">${S.players.map(p => `<div class="panel"><div class="row spread"><div><b style="font-size:18px">${esc(playerName(p))}</b>${p.nickname ? ` <span class="chip">${esc(p.nickname)}</span>` : ''}<br><small>${esc(p.id)} · age ${ageOn(p.dob)} · shown as ${esc(shownName(p))}</small></div>${p.judge_level ? `<span class="chip judge-badge">${p.judge_level === 'head' ? 'Head judge' : 'Judge'}</span>` : ''}</div>
      <div class="row" style="margin-top:12px"><a class="btn small" href="#/account/card/${p.id}">QR player ID</a><a class="btn small" href="#/next/${p.id}">Next match</a><a class="btn small" href="#/player/${p.id}">Decks and stats</a><a class="btn small ghost" href="#/account/player/${p.id}">Edit</a></div></div>`).join('')}</div>` : '<p class="muted">No player profiles yet.</p>'}
    <details class="panel" ${S.players.length ? '' : 'open'}><summary style="cursor:pointer;font-weight:700">Add a player</summary>
      <form id="addp" style="margin-top:14px">${playerForm()}<button class="btn primary">Add player</button></form></details>
    ${S.players.length > 1 ? `<p><a class="btn" href="#/account/card/all">Print all QR player IDs</a></p>` : ''}
    <h2>Registrations</h2>
    ${regs.length ? `<div class="panel scroll"><table class="t"><thead><tr><th>Event</th><th>Player</th><th>Deck</th><th></th></tr></thead><tbody>${regs.map(r => {
      const ev = evById.get(r.event_id) || {}; const p = S.players.find(x => x.id === r.player_id);
      return `<tr><td><a href="#/event/${r.event_id}">${esc(ev.name || 'Event')}</a><br><small>${fmtDate(ev.event_date)}</small></td><td>${esc(playerName(p))}</td>
        <td>${r.deck_status === 'verified' ? '<span class="chip good">Checked</span>' : '<span class="chip warn">Not checked</span>'}</td>
        <td>${r.deck_status !== 'verified' && ['draft', 'open'].includes(ev.status) ? `<a class="btn small" href="#/register/${r.event_id}/${r.player_id}">Edit deck</a>` : `<details><summary>Deck</summary>${DECK.html(r.deck)}</details>`}</td></tr>`;
    }).join('')}</tbody></table></div>` : '<p class="muted">No registrations yet. Open an event to register.</p>'}
    <h2>Your data</h2>
    <div class="panel"><p>You can download everything Beyforce holds about your players, or erase a player's personal information from their Edit page.</p>
    <button class="btn" id="dl">Download my data</button> <a href="#/privacy">How data is used</a></div>
  </section>`;
  wireNickname(null);
  $('#out').onclick = async () => { await sb.auth.signOut(); S.user = null; refreshNav(); go('#/home'); };
  $('#addp').onsubmit = async e => {
    e.preventDefault();
    try {
      if (($('input[name=p-show]:checked') || {}).value === 'nick' && !$('#p-nick').value.trim()) throw new Error('Enter a nickname, or show the real name');
      if ($('#p-nick').value.trim() && await rpc('nickname_taken', { p_nickname: $('#p-nick').value.trim(), p_except: null })) throw new Error('That nickname is taken. Try another.');
      const id = await rpc('create_player', { p_first: $('#p-first').value, p_last: $('#p-last').value, p_dob: $('#p-dob').value, p_pin: $('#p-pin').value });
      if ($('#p-nick').value.trim()) await saveNickname(id);
      if (($('input[name=p-show]:checked') || {}).value === 'hidden') await rpc('update_player', { p_id: id, p_first: $('#p-first').value, p_last: $('#p-last').value, p_pin: '', p_hidden: true });
      toast(`Player ${id} added`, 'good'); render();
    } catch (err) { toast(errMsg(err), 'bad'); }
  };
  $('#dl').onclick = async () => {
    const waivers = await q(sb.from('waivers').select('player_id, signer_name, signer_role, wording_version, media_consent, data_consent, signed_at, registration_id'));
    const blob = new Blob([JSON.stringify({ exported: new Date().toISOString(), account: S.account, players: S.players, registrations: regs, waivers }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'beyforce-my-data.json'; a.click();
  };
};

async function editPlayer(main, id) {
  const p = S.players.find(x => x.id === id);
  if (!p) return go('#/account');
  main.innerHTML = `<section class="wrap narrow"><a href="#/account">← Account</a><h1>${esc(playerName(p))}</h1><p class="muted">${esc(p.id)}</p>
    <form class="panel" id="ep">${playerForm(p)}<button class="btn primary">Save</button></form>
    <div class="panel"><h3>Erase this player</h3><p class="muted">Erases the player's name, date of birth, PIN and waiver signatures for good. Match results stay in brackets as "Player ${esc(p.id)}" so other players' records still add up.</p>
    <button class="btn danger" id="del">Erase ${esc(p.first_name)}'s profile</button></div></section>`;
  $('#ep').onsubmit = async e => {
    e.preventDefault();
    try { await saveNickname(id); await rpc('update_player', { p_id: id, p_first: $('#p-first').value, p_last: $('#p-last').value, p_pin: $('#p-pin').value, p_hidden: ($('input[name=p-show]:checked') || {}).value === 'hidden' }); toast('Saved', 'good'); go('#/account'); }
    catch (err) { toast(errMsg(err), 'bad'); }
  };
  wireNickname(id);
  let armed = false;
  $('#del').onclick = async () => {
    if (!armed) { armed = true; $('#del').textContent = 'Tap again to erase permanently'; return; }
    try { await rpc('delete_player', { p_id: id }); toast('Player erased', 'good'); go('#/account'); } catch (err) { toast(errMsg(err), 'bad'); }
  };
}

async function idCards(main, which) {
  const list = which === 'all' ? S.players : S.players.filter(p => p.id === which);
  main.innerHTML = `<section class="wrap"><div class="row noprint" style="margin-bottom:16px"><a class="btn ghost" href="#/account">← Account</a><button class="btn primary" onclick="print()">Print</button></div>
    <div class="row" style="align-items:flex-start;gap:20px">${list.map(p => `<div class="idcard"><div class="nm">${esc(shownName(p))}</div>
      <div style="margin:10px auto">${qrSvg(siteUrl('next/' + p.id), 200)}</div><div class="id">${esc(p.id)}</div>
      ${p.judge_level ? `<div class="jb">${p.judge_level === 'head' ? 'Head judge' : 'Judge'}</div>` : ''}<div style="font-size:12px;margin-top:8px">BEYFORCE PLAYER ID</div></div>`).join('')}</div>
    <p class="muted noprint" style="margin-top:16px">Show this at check-in and to judges. Scanning it opens the player's next match.</p></section>`;
}

/* ---------- registration ---------- */
PAGES.register = async (main, [eventId, playerId, codeArg]) => {
  const doorCode = playerId === 'code' ? codeArg : ''; if (playerId === 'code') playerId = null;
  if (!S.user) return authForm(main, () => render());
  await loadAccount();
  const ev = await q(sb.from('events').select('*').eq('id', eventId).maybeSingle());
  if (!ev) throw new Error('Event not found');
  await DECK.load();
  const banned = (ev.settings.banned || []).map(Number), size = ev.settings.deckSize || 3;
  const regs = S.players.length ? await q(sb.from('registrations').select('id, player_id, deck, deck_status').eq('event_id', eventId).in('player_id', S.players.map(p => p.id))) : [];
  const existing = playerId ? regs.find(r => r.player_id === playerId) : null;
  const blocking = ev.tier !== 'X3' || ev.settings.blockDeckProblems;

  if (existing && (existing.deck_status === 'verified' || !['draft', 'open'].includes(ev.status))) {
    main.innerHTML = `<section class="wrap narrow"><a href="#/account">← Account</a><h1>Deck</h1><p class="muted">${esc(ev.name)} · ${esc(playerId)}</p>
      <div class="note"><p>${existing.deck_status === 'verified' ? 'A judge has checked this deck, so it\'s locked for the event.' : 'Decks locked when the event started.'} If a part breaks, a judge can record a replacement.</p></div>${DECK.html(existing.deck)}</section>`;
    return;
  }
  if (existing) {
    main.innerHTML = `<section class="wrap narrow"><a href="#/account">← Account</a><h1>Edit deck</h1><p class="muted">${esc(ev.name)} · ${esc(playerId)}</p>
      <p class="muted">You can change your deck until the event starts or a judge checks it at check-in, whichever comes first. Nobody else can see it before then.</p>
      <div id="pickdeck"></div><div id="deck"></div><div id="dstat"></div><button class="btn primary" id="save">Save deck</button></section>`;
    let ed = DECK.editor($('#deck'), existing.deck, { banned, size, onStatus: s => deckStatus(s, blocking) });
    const saved = await loadSavedDecks([playerId]);
    if (saved.length && existing.deck_status !== 'verified') {
      $('#pickdeck').innerHTML = field('r-saved', 'Load one of your saved decks', `<select id="r-saved"><option value="">Keep the deck below</option>${saved.map(d => `<option value="${d.id}">${esc(d.name)}${d.equipped ? ' (equipped)' : ''}</option>`).join('')}</select>`);
      $('#r-saved').onchange = e => { const d = saved.find(x => x.id === e.target.value); ed = DECK.editor($('#deck'), d ? d.deck : existing.deck, { banned, size, onStatus: s => deckStatus(s, blocking) }); };
    }
    $('#save').onclick = async () => { try { await rpc('update_deck', { p_reg: existing.id, p_deck: ed.get() }); toast('Deck saved', 'good'); go('#/account'); } catch (err) { toast(errMsg(err), 'bad'); } };
    return;
  }
  if (!['open', 'running'].includes(ev.status)) { main.innerHTML = `<section class="wrap narrow"><h1>${esc(ev.name)}</h1><div class="note"><p>Registration for this event is closed.</p></div></section>`; return; }
  const free = S.players.filter(p => !regs.some(r => r.player_id === p.id));
  if (!S.players.length) { main.innerHTML = `<section class="wrap narrow"><h1>Register</h1><div class="note"><p>Add a player profile first.</p></div><a class="btn primary" href="#/account">Add a player</a></section>`; return; }
  if (!free.length) { main.innerHTML = `<section class="wrap narrow"><h1>Register</h1><div class="note good"><p>All your players are registered for ${esc(ev.name)}.</p></div><a class="btn" href="#/account">Account</a></section>`; return; }

  const evDivs = await q(sb.from('divisions').select('id, name, min_age, max_age, sort').eq('event_id', ev.id).order('sort'));
  main.innerHTML = `<section class="wrap narrow"><a href="#/event/${ev.id}">← ${esc(ev.name)}</a><h1>Register</h1>
    <p class="muted">${esc(ev.name)} · ${fmtDate(ev.event_date)} · ${tierChip(ev.tier)}</p>
    <form id="reg">
    <div class="panel"><h2>1. Player</h2>
      ${field('r-player', 'Player', `<select id="r-player">${free.map(p => `<option value="${p.id}">${esc(playerName(p))} (${p.id}, age ${ageOn(p.dob, ev.event_date)} on the day)</option>`).join('')}</select>`)}
      <div id="r-divbox"></div>
    </div>
    <div class="panel"><h2>2. Ticket</h2>
      <p class="muted">Use the order number from your ticket confirmation and the email you checked out with. If you bought your ticket at the door, enter the door code on your slip.</p>
      ${field('r-code', 'Order number or door code', `<input id="r-code" required autocomplete="off" placeholder="#1042 or DOOR-XXXX" value="${esc(doorCode || '')}">`)}
      ${field('r-email', 'Checkout email (not needed for door codes)', `<input id="r-email" type="email" value="${esc(S.user.email)}">`)}
    </div>
    <div class="panel"><h2>3. Deck</h2><p class="muted">${size} Beys, no repeating parts.${banned.length ? ' Banned here: ' + banned.map(b => esc(DECK.label({ id: b }))).join(', ') + '.' : ''} A judge checks it at the event.</p>
      <div id="pickdeck"></div><div id="deck"></div><div id="dstat"></div>
      <label class="check"><input type="checkbox" id="r-savedeck"><span>Save this deck to the player's decks</span></label></div>
    <div class="panel"><h2>4. Waiver and consent</h2>
      <div class="waiver-text">${WAIVER.body}</div>
      <p><small>Wording version ${esc(WAIVER.version)}</small></p>
      <div id="who"></div>
      ${field('w-name', 'Full name of the person signing', `<input id="w-name" required value="${esc((S.account && S.account.full_name) || '')}">`)}
      <label class="lbl">Signature</label><canvas class="sig" id="sig" width="600" height="150" aria-label="Signature pad: draw your signature"></canvas>
      <div class="row" style="margin:8px 0 14px"><button type="button" class="btn small ghost" id="sig-clear">Clear signature</button></div>
      <label class="check"><input type="checkbox" id="w-agree"><span>I have read and accept the indemnity (sections 1, 2 and 5).</span></label>
      <label class="check"><input type="checkbox" id="w-data"><span>I consent to Beyforce keeping the player's details and results as described in section 4.</span></label>
      <label class="check"><input type="checkbox" id="w-media"><span>Optional: I allow photos and video of the player as described in section 3.</span></label>
    </div>
    <button class="btn primary" id="go" style="width:100%">Register</button></form></section>`;

  let ed = DECK.editor($('#deck'), null, { banned, size, onStatus: s => deckStatus(s, blocking) });
  const allSaved = await loadSavedDecks(free.map(p => p.id));
  const deckPicker = () => {
    const pid = $('#r-player').value, mine = allSaved.filter(d => d.player_id === pid), eq = mine.find(d => d.equipped);
    $('#pickdeck').innerHTML = mine.length ? field('r-saved', 'Start from a saved deck', `<select id="r-saved"><option value="">Empty deck</option>${mine.map(d => `<option value="${d.id}" ${eq && d.id === eq.id ? 'selected' : ''}>${esc(d.name)}${d.equipped ? ' (equipped)' : ''}</option>`).join('')}</select>`) : '';
    const load = () => { const d = mine.find(x => x.id === ($('#r-saved') || {}).value); ed = DECK.editor($('#deck'), d ? d.deck : null, { banned, size, onStatus: s => deckStatus(s, blocking) }); };
    if ($('#r-saved')) $('#r-saved').onchange = load;
    load();
  };
  const whoNote = () => {
    const p = free.find(x => x.id === $('#r-player').value);
    const minor = p && ageOn(p.dob) < 18;
    $('#who').innerHTML = minor ? `<div class="note"><p>${esc(p.first_name)} is under 18, so a parent or legal guardian signs below.</p></div>` : '';
    return minor;
  };
  // divisions this player's age allows on the event day; under-16s may choose Under 16 or Open
  const divPicker = () => {
    const p = free.find(x => x.id === $('#r-player').value), age = p ? ageOn(p.dob, ev.event_date) : 0;
    const fits = evDivs.filter(d => (d.min_age == null || age >= d.min_age) && (d.max_age == null || age <= d.max_age));
    $('#r-divbox').innerHTML = !fits.length ? '<div class="note"><p>No division at this event fits this player\'s age.</p></div>'
      : fits.length === 1 ? `<p class="muted" style="margin:0">Division: <b>${esc(fits[0].name)}</b></p>`
      : `<fieldset class="field" style="border:0;padding:0;margin:0"><legend class="lbl" style="padding:0">Division</legend>${fits.map((d, i) => `<label class="check"><input type="radio" name="r-div" value="${d.id}" ${i === 0 ? 'checked' : ''}><span>${esc(d.name)}${d.max_age != null ? ` <small class="muted">(ages ${d.min_age ?? 0}–${d.max_age})</small>` : d.min_age == null ? ' <small class="muted">(any age)</small>' : ''}</span></label>`).join('')}</fieldset>`;
  };
  $('#r-player').onchange = () => { whoNote(); deckPicker(); divPicker(); }; whoNote(); deckPicker(); divPicker();
  const pad = sigPad($('#sig')); $('#sig-clear').onclick = () => pad.clear();
  $('#reg').onsubmit = async e => {
    e.preventDefault();
    const deck = ed.get(), probs = ed.problems().filter(p => p.kind !== 'custom');
    if (ed.incomplete()) return toast('Fill in every Bey in the deck', 'bad');
    if (blocking && probs.length) return toast('Fix the highlighted parts first', 'bad');
    if (pad.empty()) return toast('Sign in the signature box', 'bad');
    if (!$('#w-agree').checked || !$('#w-data').checked) return toast('Tick the indemnity and data boxes to register', 'bad');
    const minor = whoNote();
    $('#go').disabled = true;
    try {
      await rpc('register_player', { p_event: ev.id, p_player: $('#r-player').value, p_code: $('#r-code').value, p_email: $('#r-email').value, p_deck: deck, p_division: ($('input[name=r-div]:checked') || {}).value || null,
        p_waiver: { signer_name: $('#w-name').value, signer_role: minor ? 'guardian' : 'self', signature: pad.data(), agree: true, data_consent: true, media_consent: $('#w-media').checked, version: WAIVER.version } });
      if ($('#r-savedeck').checked) {
        try { await rpc('save_deck', { p_player: $('#r-player').value, p_id: null, p_name: `${ev.name} deck`.slice(0, 40), p_deck: deck, p_equip: null }); }
        catch (err) { toast('Registered, but the deck could not be saved: ' + errMsg(err), 'bad'); }
      }
      toast('Registered', 'good'); go('#/account');
    } catch (err) { toast(errMsg(err), 'bad'); $('#go').disabled = false; }
  };
};

function deckStatus(s, blocking) {
  const el = $('#dstat'); if (!el) return;
  const msgs = [];
  if (s.dups) msgs.push(`<div class="note bad"><p>${s.dups} repeated part${s.dups > 1 ? 's' : ''}: each part can only be used once in the deck.</p></div>`);
  if (s.bans) msgs.push(`<div class="note ${blocking ? 'bad' : ''}"><p>${s.bans} banned part${s.bans > 1 ? 's' : ''}.</p></div>`);
  if (s.customs) msgs.push(`<div class="note"><p>${s.customs} part${s.customs > 1 ? 's aren\'t' : ' isn\'t'} in the parts list. A judge will check ${s.customs > 1 ? 'them' : 'it'}.</p></div>`);
  if (!s.dups && !s.bans && !s.incomplete) msgs.push('<div class="note good"><p>Deck looks legal.</p></div>');
  el.innerHTML = msgs.join('');
}

function sigPad(canvas) {
  const ctx = canvas.getContext('2d'); let drawing = false, dirty = false, last = null;
  ctx.lineWidth = 2.5; ctx.lineCap = 'round'; ctx.strokeStyle = '#000';
  const pos = e => { const r = canvas.getBoundingClientRect(); return { x: (e.clientX - r.left) * canvas.width / r.width, y: (e.clientY - r.top) * canvas.height / r.height }; };
  canvas.addEventListener('pointerdown', e => { drawing = true; last = pos(e); canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointermove', e => { if (!drawing) return; const p = pos(e); ctx.beginPath(); ctx.moveTo(last.x, last.y); ctx.lineTo(p.x, p.y); ctx.stroke(); last = p; dirty = true; });
  const end = () => { drawing = false; };
  canvas.addEventListener('pointerup', end); canvas.addEventListener('pointercancel', end);
  return { clear() { ctx.clearRect(0, 0, canvas.width, canvas.height); dirty = false; }, empty: () => !dirty, data: () => canvas.toDataURL('image/png') };
}


/* ---- Saved decks: named decks a player keeps, one equipped, reused when registering ---- */
async function loadSavedDecks(pids) {
  if (!pids.length) return [];
  return await q(sb.from('saved_decks').select('id, player_id, name, deck, equipped, updated_at').in('player_id', pids).eq('archived', false).order('equipped', { ascending: false }).order('updated_at', { ascending: false }));
}
const deckLine = bey => `${beyTitle(bey)} ${beySub(bey)}`.trim();
function deckModal(playerId, row, onSaved) {
  const md = modal(`<h2 style="margin-top:0">${row ? 'Edit deck' : 'New deck'}</h2>
    ${field('dk-name', 'Deck name', `<input id="dk-name" maxlength="40" placeholder="Attack deck" value="${esc(row ? row.name : '')}">`)}
    <div id="dk-ed"></div><div id="dk-st"></div>
    <label class="check"><input type="checkbox" id="dk-eq" ${!row || row.equipped ? 'checked' : ''}><span>Equip this deck (used by default when registering)</span></label>
    <div class="row"><button class="btn primary" id="dk-save">Save deck</button><button class="btn ghost" id="dk-no">Cancel</button></div>`);
  Object.assign(md.el.firstElementChild.style, { width: 'min(96vw, 720px)', maxHeight: '92vh', overflowY: 'auto' });
  const ed = DECK.editor($('#dk-ed', md.el), row ? row.deck : null, { banned: [], size: 3, onStatus: st => { const el = $('#dk-st', md.el); if (!el) return; const msgs = [st.dups ? 'A part is used more than once (highlighted). Each part can only appear once.' : '', st.incomplete ? 'Some Beys are missing parts. You can still save it as a draft.' : ''].filter(Boolean); el.innerHTML = msgs.length ? `<div class="note"><p>${msgs.join('<br>')}</p></div>` : ''; } });
  $('#dk-no', md.el).onclick = md.close;
  $('#dk-save', md.el).onclick = async () => {
    try {
      await rpc('save_deck', { p_player: playerId, p_id: row ? row.id : null, p_name: $('#dk-name', md.el).value, p_deck: ed.get(), p_equip: $('#dk-eq', md.el).checked });
      md.close(); toast('Deck saved', 'good'); onSaved && onSaved();
    } catch (err) { toast(errMsg(err), 'bad'); }
  };
}
// Panel listing a player's decks with view / edit / equip / remove
async function savedDecksPanel(el, playerId, title = 'Your decks') {
  await DECK.load();
  const rows = await loadSavedDecks([playerId]);
  el.innerHTML = `<div class="panel"><div class="row spread"><h3 style="margin:0">${esc(title)}</h3><button class="btn small primary" data-dnew>New deck</button></div>
    <p class="muted" style="margin:6px 0 12px">Only you and organisers can see these. The equipped deck fills in automatically when you register.</p>
    ${rows.length ? rows.map(r => `<div class="sdeck ${r.equipped ? 'eq' : ''}"><div class="row spread"><div><b>${esc(r.name)}</b>${r.equipped ? ' <span class="chip good">Equipped</span>' : ''}</div>
      <div class="row">${r.equipped ? '' : `<button class="btn small" data-deq="${r.id}">Equip</button>`}<button class="btn small ghost" data-ded="${r.id}">Edit</button><button class="btn small ghost" data-drm="${r.id}">Remove</button></div></div>
      <ol class="sdeck-beys">${(r.deck || []).map(b => `<li>${esc(deckLine(b))}</li>`).join('')}</ol></div>`).join('') : '<p class="muted">No saved decks yet.</p>'}</div>`;
  const again = () => savedDecksPanel(el, playerId, title);
  $('[data-dnew]', el).onclick = () => deckModal(playerId, null, again);
  $$('[data-ded]', el).forEach(b => b.onclick = () => deckModal(playerId, rows.find(r => r.id === b.dataset.ded), again));
  $$('[data-deq]', el).forEach(b => b.onclick = async () => { try { await rpc('equip_deck', { p_id: b.dataset.deq }); toast('Deck equipped', 'good'); again(); } catch (err) { toast(errMsg(err), 'bad'); } });
  $$('[data-drm]', el).forEach(b => b.onclick = async () => {
    const r = rows.find(x => x.id === b.dataset.drm);
    if (!await ask('Remove deck', `<p>Remove <b>${esc(r.name)}</b> from your decks? Event registrations that used it keep their own copy.</p>`, 'Remove')) return;
    try { await rpc('archive_deck', { p_id: r.id }); toast('Deck removed', 'good'); again(); } catch (err) { toast(errMsg(err), 'bad'); }
  });
}
