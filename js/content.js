/* Beyforce — fixed content: deck lines, presets, waiver wording, rulings, privacy notice. */
'use strict';

// Bey lines and their part slots, top to bottom.
const LINES = {
  BX: { name: 'Basic Line', slots: ['blade', 'ratchet', 'bit'] },
  UX: { name: 'Unique Line', slots: ['blade', 'ratchet', 'bit'] },
  UXR: { name: 'Ratchet-integrated blade', slots: ['ratchet_blade', 'bit'] },
  CX: { name: 'Custom Line', slots: ['lock_chip', 'main_blade', 'assist_blade', 'ratchet', 'bit'] },
  CXI: { name: 'CX Infinity / Expand', slots: ['lock_chip', 'over_blade', 'main_blade', 'assist_blade', 'ratchet', 'bit'] }
};
const SLOT_NAMES = { lock_chip: 'Lock chip', over_blade: 'Over blade', main_blade: 'Main or metal blade', assist_blade: 'Assist blade', blade: 'Blade', ratchet_blade: 'Ratchet-integrated blade', ratchet: 'Ratchet', bit: 'Bit', ratchet_bit: 'Ratchet-integrated bit' };

const PRESETS = {
  standard: { name: 'Standard: Swiss + top cut', format: 'swiss', cut: 8, note: 'Swiss rounds, then a top 8 single-elimination cut.' },
  swiss: { name: 'Swiss only', format: 'swiss', cut: 0, note: 'Swiss rounds; the winner is first in the standings.' },
  single: { name: 'Single elimination', format: 'single', cut: 0, note: 'Knockout bracket from the first round, seeded at random.' },
  roundrobin: { name: 'Round robin', format: 'roundrobin', cut: 0, note: 'Everyone plays everyone. Best for small groups.' },
  casual: { name: 'Casual (X3)', format: 'swiss', cut: 0, note: 'Swiss, no deck check required, quick to start.' }
};
const defaultSettings = preset => ({
  preset, format: PRESETS[preset].format, cut: PRESETS[preset].cut, swissRounds: null,
  roundTarget: 4, cutTarget: 4, finalTarget: 7, deckSize: 3, banned: [], blockDeckProblems: false, waiverVersion: WAIVER.version
});

const WAIVER = {
  version: 'draft-1 (2026-12)',
  title: 'Indemnity, media and data consent',
  body: `
<p><b>Draft wording, to be reviewed by a lawyer before use.</b></p>
<p><b>1. Taking part.</b> Beyblade tournaments involve spinning tops launched at speed. Parts can break or fly out of the stadium. I understand these risks and that players must follow the judges' instructions at all times.</p>
<p><b>2. Indemnity.</b> To the extent the law allows, I release the organisers, judges, volunteers and venue from liability for injury, loss or damage arising from taking part, except where caused by their gross negligence or wilful misconduct. Where I sign for a child, I do so as their parent or legal guardian.</p>
<p><b>3. Photos and video (optional).</b> If I tick the media box, I allow photos and video taken at the event, showing the player, to be used on the organisers' channels to report on and promote Beyblade events. I can withdraw this at any time for future use.</p>
<p><b>4. Personal information (POPIA).</b> Beyforce keeps the player's name, date of birth, guardian contact details, decks and results to run tournaments, publish results and rankings, and keep records. Results show under-18s by first name and surname initial only. Data is stored with a cloud database provider in Frankfurt, Germany. I can view, download or delete this information from the account page, or ask the organisers to do so.</p>
<p><b>5. Conduct.</b> I agree that judges may warn, penalise or disqualify players for unsafe or unsporting behaviour, as set out in the Beyforce rulings.</p>`
};

const PRIVACY = `
<h1>Privacy</h1>
<p>Beyforce runs Beyblade tournaments and keeps their records. This page explains what it stores and why, in line with South Africa's Protection of Personal Information Act (POPIA).</p>
<h2>What is stored</h2>
<ul><li>Account holder: email address, name and phone number (optional).</li>
<li>Player profiles: name, date of birth, a 4-digit PIN (stored scrambled, never readable), and judge status.</li>
<li>Per event: the deck registered, the ticket or door code used, the signed waiver, consents, check-in and results.</li></ul>
<h2>Who can see it</h2>
<ul><li>Public: event results, pairings and standings, with players shown by name (under-18s by first name and surname initial). Account holders can hide a player from public pages entirely.</li>
<li>Account holders: their own players' details, decks and waivers.</li>
<li>Judges: decks, to check them at events.</li>
<li>Organisers: everything needed to run events.</li></ul>
<h2>Children</h2>
<p>A parent or guardian creates and manages profiles for players under 18, and consents on their behalf. They can view, download or delete a child's data at any time from the account page.</p>
<h2>Where it is stored</h2>
<p>In a cloud database (Supabase) hosted in Frankfurt, Germany.</p>
<h2>Contact</h2>
<p>Questions or requests: speak to an organiser at any event, or use the contact details on the ticket page.</p>`;

// Rulings: built on the WBO Beyblade X rulebook, with local Beyforce rulings marked.
const RULES_VERSION = '2026.12-draft';
const RULES = [
  { n: '1', t: 'Scoring and finishes', items: [
    ['1.1', 'A battle ends with one finish. Spin finish: the opposing Bey stops spinning first. 1 point.'],
    ['1.2', 'Over finish: the opposing Bey is knocked into an Over Zone. 2 points.'],
    ['1.3', 'Burst finish: the opposing Bey bursts apart. 2 points.'],
    ['1.4', 'Xtreme finish: the opposing Bey is knocked into the Xtreme Zone. 3 points.'],
    ['1.5', 'If the judge decides two finishes happened at the same moment, the battle is a draw and is relaunched.'],
    ['1.6', 'Penalty point: a player receives 1 point when their opponent commits a second launch error in the same battle (see 4.3).', 'Beyforce records this with the +1 misc button.']
  ]},
  { n: '2', t: 'Match formats', items: [
    ['2.1', 'Every match is a 3on3 deck match: players battle with the Beys in their deck in order (Bey 1 against Bey 1, then 2 against 2, then 3 against 3) and repeat until one player reaches the target.'],
    ['2.2', 'Target points: 4 points in Swiss rounds and early top-cut rounds, 7 points in finals, following the WBO standard for Beyblade X.'],
    ['2.3', 'The judge may set a single match to 4 or 7 points when the event schedule requires it, before the first battle.', true],
    ['2.4', 'Players launch from the B-side or the X-side of the stadium. The judge records the sides at the start of the match.', true]
  ]},
  { n: '3', t: 'Deck rules', items: [
    ['3.1', 'A deck is 3 Beys with no repeating parts: no part may appear on more than one Bey in the deck.'],
    ['3.2', 'Decks are registered in Beyforce before the event and checked by a judge before round 1. A checked deck is locked for the event; changes need a head judge.', true],
    ['3.3', 'Broken or modified parts are illegal.'],
    ['3.4', 'Banned parts: the Metal Needle (MN) bit. Event organisers may ban further parts for a specific event; these are listed on the event page.', true]
  ]},
  { n: '4', t: 'Launching', items: [
    ['4.1', 'Both players launch together when the countdown reaches the word "shoot" (3, 2, 1, Go Shoot!).'],
    ['4.2', 'Launch errors include: launching before or after "shoot", launching from outside launch range, missing the stadium or the launch area, a flipped launch, and touching the stadium while launching.'],
    ['4.3', 'A first launch error gives the player a pending penalty and the battle is restarted. A second launch error in the same battle gives the opponent 1 point. Launch errors by both players at once never award points.'],
    ['4.4', 'A failed launch (a part comes off before landing, the Bey isn\'t spinning when it lands, or it doesn\'t release) means the battle is restarted.'],
    ['4.5', 'Never obstruct or interfere with the opponent\'s launch. Deliberate interference can lead to disqualification.']
  ]},
  { n: '5', t: 'Conduct', items: [
    ['5.1', 'Players must be at their station when called. A player who doesn\'t arrive within 5 minutes of being called may lose the match.', true],
    ['5.2', 'Unsporting behaviour, arguing with judges or tampering with equipment can be penalised with a warning, a penalty point, loss of the match or disqualification.', true],
    ['5.3', 'Players under 16 play in the Under 16 division; players 16 and over play in the 16 and over division, based on age on the event day.', true]
  ]},
  { n: '6', t: 'Judging', items: [
    ['6.1', 'The judge at a station scores each battle in Beyforce as it happens, and confirms the result when a player reaches the target.', true],
    ['6.2', 'A judge never judges a match they are playing in.', true],
    ['6.3', 'Judges and organisers can reopen a confirmed result to correct it. Every correction is logged with a reason.', true],
    ['6.4', 'The head judge has the final say on rulings at an event.']
  ]},
  { n: '7', t: 'Disputes', items: [
    ['7.1', 'A player who disagrees with a ruling tells the station judge before the next battle starts. The station judge can call the head judge.'],
    ['7.2', 'The head judge\'s decision is final for that event, and is recorded with the ruling number applied.', true]
  ]}
];
