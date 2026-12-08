/* Beyforce — deck builder with live checks for repeated and banned parts. */
'use strict';

const DECK = {
  parts: null,
  async load(force) {
    if (this.parts && !force) return this.parts;
    this.parts = (await q(sb.from('parts').select('id, name, alt_name, abbr, slot, status').neq('status', 'retired'))).sort(byName);
    return this.parts;
  },
  byId(id) { return (this.parts || []).find(p => p.id === Number(id)); },
  label(v) { if (!v) return ''; if (v.id) { const p = this.byId(v.id); return p ? p.name + (p.abbr && p.slot.includes('bit') ? ` (${p.abbr})` : '') : '#' + v.id; } return v.custom || ''; },
  key(slot, v) { if (!v) return null; if (v.id) return 'p' + v.id; if (v.custom && v.custom.trim()) return 'c' + slot + ':' + v.custom.trim().toLowerCase(); return null; },
  blank(size) { return Array.from({ length: size || 3 }, () => ({ line: 'BX', rib: false, parts: {} })); },
  slotsFor(bey) {
    const s = LINES[bey.line] ? LINES[bey.line].slots.slice() : LINES.BX.slots.slice();
    const ri = s.indexOf('ratchet'); if (bey.rib && ri >= 0) s.splice(ri, 2, 'ratchet_bit');
    return s;
  },
  // [{bey, slot, kind:'dup'|'ban'|'custom', msg}]
  check(deck, banned) {
    const out = [], seen = {};
    banned = (banned || []).map(Number);
    deck.forEach((bey, i) => {
      for (const slot of this.slotsFor(bey)) {
        const v = bey.parts[slot]; const k = this.key(slot, v); if (!k) continue;
        if (v.id && banned.includes(Number(v.id))) out.push({ bey: i, slot, kind: 'ban', msg: `${this.label(v)} is banned at this event` });
        if (!v.id) out.push({ bey: i, slot, kind: 'custom', msg: 'Not in the parts list: a judge will check it' });
        if (seen[k]) {
          out.push({ bey: i, slot, kind: 'dup', msg: `Also on Bey ${seen[k].bey + 1}` });
          out.push({ bey: seen[k].bey, slot: seen[k].slot, kind: 'dup', msg: `Also on Bey ${i + 1}` });
        } else seen[k] = { bey: i, slot };
      }
    });
    return out;
  },
  incomplete(deck) { return deck.some(b => this.slotsFor(b).filter(s => this.key(s, b.parts[s])).length < 2); },
  // Strip slots that don't belong to the Bey's line before saving.
  clean(deck) { return deck.map(b => { const parts = {}; for (const s of this.slotsFor(b)) if (this.key(s, b.parts[s])) parts[s] = b.parts[s]; return { line: b.line, rib: !!b.rib, parts }; }); },
  summary(deck) {
    return (deck || []).map((b, i) => `Bey ${i + 1}: ` + this.slotsFor(b).map(s => this.label(b.parts[s])).filter(Boolean).join(' · ')).join('\n');
  },
  html(deck) {
    return (deck || []).map((b, i) => `<div><b>Bey ${i + 1}</b> <small>${esc((LINES[b.line] || {}).name || '')}</small><br>${this.slotsFor(b).map(s => `<span class="chip" title="${esc(SLOT_NAMES[s])}">${esc(this.label(b.parts[s]) || '—')}</span>`).join(' ')}</div>`).join('');
  },

  // Renders an editable deck into `root`. Returns {get(), problems()}.
  editor(root, deck, opts) {
    opts = opts || {};
    const banned = (opts.banned || []).map(Number);
    deck = (deck && deck.length ? JSON.parse(JSON.stringify(deck)) : this.blank(opts.size)).map(b => ({ line: b.line || 'BX', rib: !!b.rib, parts: b.parts || {} }));
    const lists = {};
    const listId = slot => { if (!lists[slot]) lists[slot] = 'dl-' + slot + '-' + uid(); return lists[slot]; };
    const draw = () => {
      const probs = this.check(deck, banned);
      root.innerHTML = deck.map((b, i) => `
        <div class="bey" data-i="${i}">
          <div class="row spread"><h3>Bey ${i + 1}</h3>
            <div class="row"><select aria-label="Bey ${i + 1} line" data-line="${i}" style="width:auto">${Object.entries(LINES).map(([k, l]) => `<option value="${k}" ${b.line === k ? 'selected' : ''}>${l.name}</option>`).join('')}</select>
            ${(LINES[b.line] || LINES.BX).slots.includes('ratchet') ? `<label class="row" style="gap:6px;font-size:14px"><input type="checkbox" data-rib="${i}" ${b.rib ? 'checked' : ''}> Ratchet-integrated bit</label>` : ''}</div></div>
          <div class="slots">${this.slotsFor(b).map(s => {
            const p = probs.filter(x => x.bey === i && x.slot === s);
            const cls = p.some(x => x.kind === 'dup') ? 'dup' : p.some(x => x.kind === 'ban') ? 'ban' : p.some(x => x.kind === 'custom') ? 'custom' : '';
            const msg = (p.find(x => x.kind === 'dup') || p.find(x => x.kind === 'ban') || p.find(x => x.kind === 'custom') || {}).msg;
            const id = `f-${i}-${s}`;
            return `<div class="slot ${cls}"><label for="${id}" class="lbl">${SLOT_NAMES[s]}</label><input id="${id}" data-bey="${i}" data-slot="${s}" list="${listId(s)}" autocomplete="off" value="${esc(this.label(b.parts[s]))}" placeholder="Type to search">${msg ? `<small class="msg">${esc(msg)}</small>` : ''}</div>`;
          }).join('')}</div>
        </div>`).join('') + Object.entries(lists).map(([slot, id]) => `<datalist id="${id}">${(this.parts || []).filter(p => p.slot === slot && p.status === 'approved').map(p => `<option value="${esc(p.name + (p.abbr && p.slot.includes('bit') ? ` (${p.abbr})` : ''))}">` + (p.alt_name ? `<option value="${esc(p.alt_name)}" label="${esc(p.name)}">` : '')).join('')}</datalist>`).join('');
      const dups = probs.filter(p => p.kind === 'dup').length / 2, bans = probs.filter(p => p.kind === 'ban').length;
      if (opts.onStatus) opts.onStatus({ dups, bans, customs: probs.filter(p => p.kind === 'custom').length, incomplete: this.incomplete(deck) });
    };
    root.addEventListener('change', e => {
      const t = e.target;
      if (t.dataset.line !== undefined) { deck[+t.dataset.line].line = t.value; draw(); }
      else if (t.dataset.rib !== undefined) { deck[+t.dataset.rib].rib = t.checked; draw(); }
      else if (t.dataset.slot) {
        const txt = t.value.trim(), slot = t.dataset.slot;
        const match = (this.parts || []).find(p => p.slot === slot && p.status === 'approved' &&
          [p.name.toLowerCase(), (p.name + ' (' + p.abbr + ')').toLowerCase(), (p.abbr || '').toLowerCase(), (p.alt_name || '').toLowerCase()].filter(Boolean).includes(txt.toLowerCase()));
        deck[+t.dataset.bey].parts[slot] = !txt ? null : match ? { id: match.id } : { custom: txt };
        const focusId = document.activeElement && document.activeElement.id;
        draw();
        if (focusId) { const el = document.getElementById(focusId); if (el) el.focus(); }
      }
    });
    draw();
    return { get: () => this.clean(deck), problems: () => this.check(deck, banned), incomplete: () => this.incomplete(deck) };
  }
};
