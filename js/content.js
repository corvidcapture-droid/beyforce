/* Beyforce — fixed content: deck lines, presets, waiver wording, rulings, privacy notice. */
'use strict';

// Bey lines and their part slots, top to bottom.
const LINES = {
  BX: { name: 'BX', slots: ['blade', 'ratchet', 'bit'] },
  UX: { name: 'UX', slots: ['blade', 'ratchet', 'bit'] },
  UXR: { name: 'UX ratchet-integrated blade', slots: ['ratchet_blade', 'bit'] },
  CX: { name: 'CX', slots: ['lock_chip', 'main_blade', 'assist_blade', 'ratchet', 'bit'] },
  CXI: { name: 'CX with over blade', slots: ['lock_chip', 'over_blade', 'main_blade', 'assist_blade', 'ratchet', 'bit'] }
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
const RULES_VERSION = '2026.12-draft-3';
const RULES = [
  { n: '1', t: 'Scoring and finishes', items: [
    ['1.1', 'A battle ends with one finish. Spin finish: the opposing Bey stops spinning first. 1 point.'],
    ['1.2', 'Over finish: the opposing Bey is knocked into an Over Zone. 2 points.'],
    ['1.3', 'Burst finish: the opposing Bey bursts apart. 2 points.'],
    ['1.4', 'Xtreme finish: the opposing Bey is knocked into the Xtreme Zone. 3 points.'],
    ['1.5', 'If the judge decides two finishes happened at the same moment, the battle is a draw and is relaunched with the same Beys.'],
    ['1.6', 'Penalty point: a player receives 1 point when their opponent commits a second launch error in the same battle (see 4.3).', 'Beyforce records this with the +1 misc button.']
  ]},
  { n: '2', t: 'Match setup and deck order', items: [
    ['2.1', 'Every match is a 3on3 deck match. Players launch their 3 Beys in the order they set, one per battle, until all 3 have played. That is one cycle. Players then set a new order (a reshuffle) and the next cycle begins, until one player reaches the target.'],
    ['2.2', 'Target points: 4 points in Swiss rounds and early top-cut rounds, 7 points in finals, following the WBO standard for Beyblade X.'],
    ['2.3', 'The judge may set a single match to 4 or 7 points when the event schedule requires it, before the first battle.', true],
    ['2.4', 'Stadium sides: at the start of each match the judge chooses a random method (rock-paper-scissors, a coin toss or a dice roll). The winner chooses the B-side or the X-side. Players stay on those sides for the whole match.', true, 'The judge records the sides in Beyforce, and can swap them on screen if the players set up the other way round.'],
    ['2.5', 'Before the first battle and at every reshuffle, each player privately sets their deck order and presents their deck to the judge. The judge confirms the deck is legal and matches the registered parts, then records both orders in Beyforce. The opponent doesn\'t see the order in advance; each Bey is only shown when it is about to launch (see 2.8).', true],
    ['2.6', 'Players have 1 minute to set their order before the first battle and at each reshuffle. A player who takes longer may receive a warning; repeated delays can be penalised under 6.2.', true],
    ['2.7', 'Points move the match on to the next Bey in each player\'s order. Misc points, draws and battle resets don\'t: the same Beys are launched again.', true],
    ['2.8', 'Before each battle, both players show each other the Bey they are about to launch, top and bottom, without handing it over. The judge checks it is the next Bey in that player\'s recorded order.', true]
  ]},
  { n: '3', t: 'Deck rules', items: [
    ['3.1', 'A deck is 3 Beys with no repeating parts: no part may appear on more than one Bey in the deck.'],
    ['3.2', 'Decks are registered in Beyforce before the event. A player may change their deck until the event starts or until a judge checks it at check-in, whichever comes first. A checked deck is locked for the event, and every deck locks when the event starts. Decks are private: no player can see another player\'s deck before or during the event.', true],
    ['3.3', 'Broken or modified parts are illegal. A broken part may be replaced with the same part, or with another legal part a judge approves. The judge records the replacement in Beyforce with a reason; battles already played keep the old build.', true],
    ['3.4', 'Banned parts: the Metal Needle (MN) bit. Event organisers may ban further parts for a specific event; these are listed on the event page.', true]
  ]},
  { n: '4', t: 'Launching', items: [
    ['4.1', 'Both players launch together when the countdown reaches the word "shoot" (3, 2, 1, Go Shoot!).'],
    ['4.2', 'Launch errors include: launching before or after "shoot", launching from outside launch range, missing the stadium or the launch area, a flipped launch, touching the stadium while launching, and a launch self-KO (see 5.3).'],
    ['4.3', 'A first launch error gives the player a pending penalty and the battle is restarted. A second launch error in the same battle gives the opponent 1 point. Launch errors by both players at once never award points.'],
    ['4.4', 'A failed launch (a part comes off before landing, the Bey isn\'t spinning when it lands, or it doesn\'t release) means the battle is restarted.'],
    ['4.5', 'Never obstruct or interfere with the opponent\'s launch. Deliberate interference can lead to disqualification.']
  ]},
  { n: '5', t: 'Battle resets', items: [
    ['5.1', 'A battle reset means the battle is relaunched with the same Beys and no points are awarded.'],
    ['5.2', 'Mid-air contact: if the Beys touch in the air during the launch, before both have touched the stadium, the battle is reset.'],
    ['5.3', 'Launch self-KO: if a Bey goes into an Over Zone or the Xtreme Zone straight off the launch, before it touches the other Bey and before it completes one full lap of the stadium, it counts as a launch error for that player (see 4.3) and the battle is reset.', true],
    ['5.4', 'Once the Beys have touched, or a Bey has completed a full lap, a self-KO is a normal finish and the opponent scores it.'],
    ['5.5', 'If a Bey leaves the stadium completely during a battle (not into an Over Zone or the Xtreme Zone), by any means, the battle is reset.', true]
  ]},
  { n: '6', t: 'Conduct', items: [
    ['6.1', 'Players must be at their station when called. A player who doesn\'t arrive within 5 minutes of being called may lose the match.', true],
    ['6.2', 'Unsporting behaviour, arguing with judges, deliberate delays or tampering with equipment can be penalised with a warning, a penalty point, loss of the match or disqualification.', true],
    ['6.3', 'Divisions: the Under 16 division is for players aged 15 or younger on the event day. The Open division is open to everyone, of any age. Players under 16 choose one division when they register; players 16 and over play in Open. Each division is a separate tournament with its own results.', true]
  ]},
  { n: '7', t: 'Judging', items: [
    ['7.1', 'The judge at a station records both deck orders, scores each battle in Beyforce as it happens, and confirms the result when a player reaches the target.', true],
    ['7.2', 'A judge never judges a match they are playing in.', true],
    ['7.3', 'Judges and organisers can reopen a confirmed result to correct it. Every correction is logged with a reason.', true],
    ['7.4', 'The head judge has the final say on rulings at an event.']
    ['7.5', 'Judges may open a player\'s deck only to do their judging duties: a deck check, or the match they are judging. A judge never checks decks in a division they are playing in. Every time a judge opens a deck, Beyforce records it for the organisers. Looking up a deck for any other reason, or passing deck information to a player, is unsporting conduct and can lead to disqualification from the event.', true],
  ]},
  { n: '8', t: 'Disputes', items: [
    ['8.1', 'A player who disagrees with a ruling tells the station judge before the next battle starts. The station judge can call the head judge.'],
    ['8.2', 'The head judge\'s decision is final for that event, and is recorded with the ruling number applied.', true]
  ]}
];
