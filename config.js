// Supabase project for Beyforce. The publishable key is meant to be public: access is controlled by the database's security rules.
// On localhost the site talks to the local test stack in dev/ instead.
window.BF_CONFIG = /^(127\.0\.0\.1|localhost)$/.test(location.hostname)
  ? { url: location.origin, key: 'local' }
  : { url: 'https://rgjjhcpdsuteftgsamnb.supabase.co', key: 'sb_publishable_MgMZktERvonxGzB35rBYcg_myRFs0bP' };
