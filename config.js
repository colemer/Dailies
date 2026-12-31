// Dailies settings. These two values are safe to publish: the anon key only allows what the
// database rules allow (reading your own profile). Leave them empty to run Dailies in personal
// mode (no accounts, your own API key or the copy-paste flow).
window.DAILIES = {
  supabaseUrl: '',        // e.g. 'https://abcdefgh.supabase.co'
  supabaseAnonKey: '',    // Supabase > Project Settings > API > anon public key
  turnstileSiteKey: ''    // optional Cloudflare Turnstile site key, if CAPTCHA is on in Supabase Auth
};
