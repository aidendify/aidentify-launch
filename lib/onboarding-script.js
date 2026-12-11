// ONB-8: the one question script Chief follows when it onboards an owner. EVERY sentence Chief says in that chat is here.
// lib/onboarding-chat.js decides what happens next (it is the step machine); this file decides what is said. Nothing here is made up
// by an AI, so the questions are the same every time and cost no credits. To change a question, a hint or a thank-you, change it here.
//
// How a question is built (one pattern for every step, so the chat reads as one voice):
//   line 1  the question, one sentence ending in "?"
//   line 2  a hint: how to answer, with examples taken from the industry pack (L) where there are any
// Wording that depends on the industry comes from the pack through `L` ({ title, who, place, services, audience, offers });
// there is no branch on the industry here (rule 6). Validation messages come from lib/onboarding-rules.js and are used as they are.

// The order of the questions. The first eight are asked; the last step is the summary the owner confirms.
export const STEPS = ['role', 'biz', 'locations', 'services', 'offers', 'audience', 'phone', 'web', 'confirm'];
export const TOTAL = 8;

const eg = (list, n) => (list || []).slice(0, n).join(', ');
const cap = (t) => (t ? t[0].toUpperCase() + t.slice(1) : t);
const example = (list, n, lead = ' For example: ') => (list && list.length ? lead + eg(list, n) + '.' : '');

// A step that can be skipped, and the words that mean "skip it".
export const OPTIONAL = new Set(['offers', 'phone', 'web']);

// ---------- the questions ----------
// Each entry: q(ob, L) the question, hint(ob, L) the helper line, ph(ob, L) the text inside the empty answer box.
const QUESTIONS = {
  role: {
    q: (ob, L) => (ob.hint && !ob.hintNo ? `You came in through our ${L.hintTitle} page. Is that the kind of business you run?` : 'What kind of business do you run?'),
    hint: (ob, L) => (ob.hint && !ob.hintNo
      ? 'Type “yes”, or tell me what you run in a few words.'
      : `For example: ${L.roleExamples}. Anything else is fine too, just tell me in a few words.`),
    ph: (ob) => (ob.hint && !ob.hintNo ? 'Type “yes”, or what you run' : 'e.g. dental clinic, salon, real estate'),
  },
  role2: {
    q: (ob, L) => (ob.ambig && ob.ambig.length === 1 ? `Just checking: do you run a ${L.ambigTitles[0]}?` : `Which fits better: ${(L.ambigTitles || []).join(' or ')}?`),
    hint: (ob) => (ob.ambig && ob.ambig.length === 1 ? 'Type “yes”, or tell me again in a few words.' : 'Type the one you mean, or tell me again in a few words.'),
    ph: () => 'Type “yes”, or what you run',
  },
  type: {
    q: () => 'What kind of business is it?',
    hint: () => 'One or two words is enough, for example bakery, pet clinic or CA firm.',
    ph: () => 'e.g. bakery, pet clinic, CA firm',
  },
  biz: {
    q: (ob, L) => `What is the name of your ${L.place}?`,
    hint: () => 'The name your customers know you by. It goes on every message and invoice.',
    ph: () => 'Your business name',
  },
  locations: {
    q: () => 'Which cities do you work in?',
    hint: () => 'Name each one, separated by commas. Short forms like Hyd or Blr are fine, I’ll check them with you.',
    ph: () => 'e.g. Hyderabad, Pune',
  },
  // asked in the middle of the cities question, when a city was not clear
  locations2: {
    q: (ob) => {
      const c = ob.cityQ && ob.cityQ.cur ? ob.cityQ.cur : {};
      if (c.kind === 'confirm') return `Did you mean ${c.options[0]}?`;
      if (c.kind === 'which') return `Which one did you mean by “${c.typed}”: ${c.options.join(', ')}?`;
      return `Which city did you mean by “${c.typed}”?`;
    },
    hint: (ob) => {
      const c = ob.cityQ && ob.cityQ.cur ? ob.cityQ.cur : {};
      if (c.kind === 'confirm') return 'Type “yes”, or tell me the city.';
      if (c.kind === 'which') return 'Type the one you mean.';
      return 'Type the city name in full. If it is right as you wrote it, type it again and I’ll keep it.';
    },
    ph: () => 'Type “yes”, or the city',
  },
  services: {
    q: () => 'What do you offer?',
    hint: (ob, L) => 'List your main services, separated by commas.' + example(L.services, 4),
    ph: () => 'e.g. your main services',
  },
  offers: {
    q: (ob, L) => `Do you run any offers for new ${L.who}?`,
    hint: (ob, L) => 'Type the offer in a few words, or “skip” if there is none.' + example(L.offers, 2, ' For example: '),
    ph: () => 'An offer, or “skip”',
  },
  audience: {
    q: (ob, L) => `Who are your best ${L.who}?`,
    hint: (ob, L) => 'List a few groups, separated by commas.' + example(L.audience, 3),
    ph: (ob, L) => `e.g. your best ${L.who}`,
  },
  phone: {
    q: (ob, L) => `What number should your ${L.who} contact you on?`,
    hint: () => 'A 10-digit mobile or WhatsApp number. Type “skip” to add it later.',
    ph: () => '10-digit mobile number',
  },
  web: {
    q: () => 'Do you have a website or an Instagram page?',
    hint: () => 'Paste the link or your @handle. Type “skip” if you don’t have one yet.',
    ph: () => 'www.example.com or @yourpage',
  },
};

/** The lines Chief says to ask a step: [question, hint]. `ob` is the saved draft, `L` the industry wording. */
export function ask(step, ob, L) {
  const s = QUESTIONS[step];
  if (!s) return [];
  const o = ob || {}, l = withDefaults(L);
  return [s.q(o, l), s.hint(o, l)].filter(Boolean);
}
/** What the empty answer box shows for a step. */
export function placeholder(step, ob, L) {
  const s = QUESTIONS[step];
  return s ? s.ph(ob || {}, withDefaults(L)) : 'Type “yes” or what to change';
}
function withDefaults(L) {
  const l = L || {};
  return { place: 'business', who: 'customers', title: 'business', services: [], audience: [], offers: [], roleExamples: 'dental clinic, salon, real estate, coaching, digital marketing', ...l, hintTitle: l.hintTitle || l.title || 'business', ambigTitles: l.ambigTitles || [] };
}

// ---------- everything else Chief says ----------
export const SAY = {
  intro: () => ['Hi, I’m Chief, your AI manager.', `I’ll set up your team with ${TOTAL} short questions, about two minutes. Just type your answers. Say “back” to fix the last one, or “skip” when a question is optional.`],
  restart: () => 'No problem, we start again.',
  back: () => 'Sure, going back.',
  help: () => 'I ask a few questions and you type the answers. You can say “back” to change the last one or “start over” to begin again.',
  retry: (reason) => `${String(reason || 'That did not look right.').replace(/\s+$/, '')} Let’s try that again.`,
  welcomeBack: () => 'Welcome back. Let’s pick up where we left off.',

  // thank-yous, one per answer
  roleYes: (title) => `Great, a ${title}.`,
  roleGot: (title) => `Got it, a ${title}.`,
  roleOther: (title) => `OK, a ${title}. I will set you up as a general business.`,
  roleOtherShort: (title) => `OK, a ${title}.`,
  roleNone: () => 'OK. Tell me what kind of business you run, in a few words.',
  roleUnclear: () => 'I could not tell what kind of business that is.',
  roleNotSure: () => 'I could not tell which one you mean.',
  biz: (name) => `Great, ${name}.`,
  cities: (list, notes) => `Got it: ${list.join(', ')}.` + (notes && notes.length ? ' ' + notes.join(' ') : ''),
  cityRead: (typed, city) => `I read “${typed}” as ${city}.`,
  cityRetype: (typed) => `OK, not “${typed}”.`,
  services: (n) => `${n} service${n === 1 ? '' : 's'} noted.`,
  offersNone: () => 'No offers for now. You can add some later.',
  offersSome: (list) => `Noted: ${list.join(', ')}.`,
  offerNeeded: () => 'Tell me the offer in a few words (for example “10% off the first visit”), or type “skip”.',
  audience: () => 'Good to know.',
  phone: (p) => `Saved ${p}.`,
  phoneSkip: () => 'No problem, you can add your number in Settings later.',
  web: (url) => `Saved ${url}.`,
  webSkip: () => 'No problem, you can add it in Settings later.',
  redo: () => 'Some of your services do not fit that kind of business, so let’s redo them.',

  // the summary the owner confirms
  summary: (d, L, cityLine) => [
    'Here is your team brief:\n' + [
      `• Business: ${d.biz} (${d.role === 'other' ? d.businessType : L.title})`,
      `• Where: ${cityLine}`,
      `• Services: ${(d.services || []).join(', ')}`,
      `• Offers: ${(d.offers || []).join(', ') || 'none yet'}`,
      `• ${cap(L.who)}: ${(d.audience || []).join(', ')}`,
      `• Phone: ${d.phone ? '+91 ' + d.phone : 'not added'}`,
      `• Website: ${d.web || 'not added'}`,
    ].join('\n'),
    'Does that look right? Type “yes” to create your team, or tell me what to change (for example “change cities”).',
  ],
  confirmAgain: () => 'I did not catch that. Type “yes” to create your team, or “change services” (or name, cities, offers, customers, phone, website) to fix something.',
  done: (title, biz) => `All set. Your ${title} team is ready, ${biz}. Nothing is sent anywhere until you approve it.`,
};
