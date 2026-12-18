/* Beyforce — start-up. */
'use strict';
function refreshNav() { const a = $('.org-only'); if (a) a.hidden = !(S.account && S.account.is_organiser); }
// a password-reset email link lands here signed in for recovery: send it to the new-password page
let RECOVERY = /type=recovery/.test(location.hash) || /[?&]reset=1/.test(location.search);
sb.auth.onAuthStateChange(ev => { if (ev === 'PASSWORD_RECOVERY') { RECOVERY = true; if (S.route && S.route[0] !== 'reset') go('#/reset'); } });
(async () => {
  try { await loadAccount(); } catch (e) { console.warn(e); }
  refreshNav();
  DECK.load().catch(() => {});
  if (RECOVERY) { history.replaceState(null, '', location.pathname + '#/reset'); }
  render();
})();
