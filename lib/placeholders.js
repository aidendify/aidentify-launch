// ENV-1: a value in .env that is still a placeholder (".env.example" ships keyyyy for every key you must fill in) is NOT a value.
// No dependencies, so server.js can use it right after it has read .env, before anything else is loaded.
//
// Only an explicit list of obvious placeholders is refused (short test keys such as "or" are fine).
export const PLACEHOLDER_KEY = /^(keyy+|change[-_ ]?me|replace[-_ ]?me|your[-_ ]?(api[-_ ]?)?key([-_ ]?here)?|x{3,}|placeholder|todo)$/i;
export const realKey = (v) => { const s = String(v ?? '').trim(); return !!s && !PLACEHOLDER_KEY.test(s); };

// Variables whose value is a credential, an address or an id the operator must supply. A placeholder in one of these is removed from the
// environment, so every module (today's and tomorrow's) sees it as "not set": no broken Google button, no Composio or Tavily calls with a bogus
// key, no Slack connection attempt, no signing secret of "keyyyy". Names only; a value is never read out or logged.
export const SECRET_LIKE = /(KEY|TOKEN|SECRET|PASSWORD|_ID|_URL|EMAIL)$/;

// → the names that held a placeholder (and are now unset)
export function clearPlaceholders(env = process.env) {
  const cleared = [];
  for (const [name, value] of Object.entries(env)) {
    if (!SECRET_LIKE.test(name) || value == null || String(value).trim() === '' || realKey(value)) continue;
    delete env[name]; cleared.push(name);
  }
  return cleared.sort();
}
