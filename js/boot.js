/* Beyforce — start-up. */
'use strict';
function refreshNav() { const a = $('.org-only'); if (a) a.hidden = !(S.account && S.account.is_organiser); }
(async () => {
  try { await loadAccount(); } catch (e) { console.warn(e); }
  refreshNav();
  DECK.load().catch(() => {});
  render();
})();
