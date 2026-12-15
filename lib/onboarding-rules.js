// Onboarding field rules: the ONE place they live.
// The browser loads this file as a plain script (GET /onboarding-rules.js) and the server imports it for its
// side effect, so both sides run exactly the same checks. The server re-validates everything the page sends.
// No dependencies, no build step. Everything hangs off globalThis.OBRules.
(function (g) {
  const LIMITS = {
    biz: { min: 2, max: 60 },
    businessType: { min: 2, max: 40 },
    service: { min: 2, max: 40, count: 20 },
    audience: { min: 2, max: 60, count: 10 },
    offer: { min: 2, max: 80, count: 6 },
    locations: { count: 25 },
    branches: { count: 500, name: 60, area: 60 },
  };
  const MSG = {
    role: 'Please select a business category to continue.',
    biz: 'Enter your business name: 2–60 characters, with letters. Numbers and & . - \' are fine (for example “24/7 Fitness” or “R&R Dental”).',
    businessType: 'Type what kind of business it is (letters only, 2–40 characters).',
    location: 'Pick a city from the list, or choose “Other” and type a real place name (letters only).',
    nonsense: 'That doesn’t read as real words. Type it the way a customer would say it.',
    locationNone: 'Select at least one location from the list.',
    locationMax: 'You can add up to ' + LIMITS.locations.count + ' locations here. Add more branches later in Settings.',
    service: 'Enter a valid service name.',
    serviceNone: 'Add at least one service.',
    serviceMax: 'You can add up to ' + LIMITS.service.count + ' services.',
    audience: 'Describe a valid target audience.',
    audienceNone: 'Add at least one group of customers.',
    audienceMax: 'You can add up to ' + LIMITS.audience.count + ' customer groups.',
    offer: 'Enter a valid offer (2–80 characters, must include letters).',
    offerMax: 'You can pick up to ' + LIMITS.offer.count + ' offers.',
    dupe: 'Already added.',
    phone: 'Mobile number must be exactly 10 digits, numbers only.',
    email: 'Enter a valid email.',
    website: 'Enter a website or Instagram link, like www.example.com or @yourpage.',
    hasSite: 'Answer yes or no: do you already have a website?',
  };
  // Supported cities. Location answers must come from this list (the page shows it as a searchable picker).
  const CITIES = ('Hyderabad,Bengaluru,Mumbai,Delhi,Chennai,Pune,Kolkata,Ahmedabad,Secunderabad,Warangal,Nizamabad,Karimnagar,Khammam,'
    + 'Visakhapatnam,Vijayawada,Guntur,Nellore,Tirupati,Kurnool,Rajahmundry,Kakinada,Anantapur,Mysuru,Mangaluru,Hubballi,Belagavi,Davanagere,'
    + 'Coimbatore,Madurai,Tiruchirappalli,Salem,Tirunelveli,Erode,Vellore,Kochi,Thiruvananthapuram,Kozhikode,Thrissur,Kollam,Kannur,'
    + 'Navi Mumbai,Thane,Nagpur,Nashik,Aurangabad,Solapur,Kolhapur,Surat,Vadodara,Rajkot,Gandhinagar,Bhavnagar,Jamnagar,'
    + 'New Delhi,Gurugram,Noida,Greater Noida,Ghaziabad,Faridabad,Jaipur,Jodhpur,Udaipur,Kota,Ajmer,Bikaner,Lucknow,Kanpur,Varanasi,Agra,'
    + 'Prayagraj,Meerut,Bareilly,Aligarh,Gorakhpur,Dehradun,Haridwar,Chandigarh,Mohali,Ludhiana,Amritsar,Jalandhar,Patiala,Shimla,Jammu,Srinagar,'
    + 'Indore,Bhopal,Jabalpur,Gwalior,Ujjain,Raipur,Bhilai,Bilaspur,Patna,Gaya,Muzaffarpur,Ranchi,Jamshedpur,Dhanbad,Bhubaneswar,Cuttack,Rourkela,'
    + 'Howrah,Durgapur,Siliguri,Asansol,Guwahati,Shillong,Imphal,Agartala,Aizawl,Gangtok,Panaji,Margao,Puducherry,Port Blair').split(',');
  const CITY_KEY = new Map(CITIES.map((c) => [c.toLowerCase(), c]));
  const POPULAR = CITIES.slice(0, 8);

  // name@domain.tld: one "@", no spaces, a dot in the domain with 2+ characters after the last one (linear check, no regex)
  const EMAIL = { test(v) {
    const s = String(v == null ? '' : v); if (!s || s.length > 320 || /\s/.test(s)) return false;
    const at = s.indexOf('@'); if (at <= 0 || at !== s.lastIndexOf('@')) return false;
    const dom = s.slice(at + 1), dot = dom.indexOf('.', 1);
    return dot > 0 && dom.length - dot - 1 >= 2;
  } };
  const LETTER = /\p{L}/gu;
  const clean = (v) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
  const letters = (v) => (String(v).match(LETTER) || []).length;
  const ok = (value) => ({ ok: true, value, message: '' });
  const bad = (message) => ({ ok: false, value: '', message });
  const sameAs = (list, v) => (list || []).some((x) => String(x).toLowerCase() === String(v).toLowerCase());

  // Typed text that is not real words: "asdfgh", "xxxx", "bcdfg". Short ALL-CAPS abbreviations (RCT, PRP, BHK) pass.
  const ABBR = new Set(['rct', 'prp', 'bhk', 'gst', 'crm', 'ppc', 'sms', 'cctv', 'pvc', 'upvc', 'bds', 'mbbs', 'ssc', 'bsc', 'msc', 'ppt', 'dth', 'lpg', 'cng', 'hr', 'tv', 'ac', 'km', 'dj', 'pg', 'mr', 'mrs', 'dr', 'st', 'nd', 'rd', 'th', 'vs', 'ltd', 'pvt', 'nri', 'jee', 'd2c']);
  function nonsense(raw) {
    const text = clean(raw), words = text.match(/\p{L}+/gu) || [];
    if (!words.length) return true;
    for (const word of words) {
      const w = word.toLowerCase();
      if (/(.)\1\1/.test(w)) return true; // the same letter three times in a row
      if (!/^[a-z]+$/.test(w)) continue; // other scripts: only the repeat check applies
      if (ABBR.has(w) || (word === word.toUpperCase() && w.length <= 4)) continue;
      if (/(asdf|sdfg|dfgh|qwer|zxcv|xcvb|hjkl|qaz|wsx|abcd|xyz)/.test(w)) return true; // keyboard runs
      if (w.length >= 3 && !/[aeiouy]/.test(w)) return true; // no vowel at all
      if (/[^aeiouy]{5,}/.test(w)) return true; // five consonants in a row
    }
    return false;
  }
  // Words that belong to each industry. An entry made only of another industry's words is refused
  // ("Facial" in a coaching institute). "Other" businesses are not checked.
  const INDUSTRY_WORDS = {
    marketing: 'seo market ads advert brand content social media website web design campaign email video influenc google meta lead digital logo copywrit analytic ecommerce audit retainer graphic photo reel funnel',
    dental: 'check dent tooth teeth root canal brace aligner implant filling scaling clean crown bridge extract gum oral whiten denture smile xray x-ray polish cavity',
    aesthetic: 'skin hair acne laser peel facial face botox filler prp transplant derma glow ageing aging pigment hydrafacial scar bridal treatment clean tan mole wart lip',
    coach: 'coach mentor workshop leadership career discovery retainer course training programme program sales',
    realestate: 'flat bhk villa plot property rent resale apartment commercial land loan site house lease brokerage buyer',
    studio: 'haircut hair colour color facial face makeup bridal gym training yoga zumba spa massage wax manicure pedicure membership fitness salon nail beard shave pilates dance class clean cardio weight trainer',
    home: 'interior kitchen wardrobe paint ceiling renovat furniture modular design decor floor tile plumb electric carpent clean pest site living room bedroom 3d sofa curtain',
    institute: 'class tuition coaching coach course batch exam jee neet iit english coding math science school test crash online spoken training tutor physics chemistry computer music drawing abacus trial admission fee sibling student study mock doubt',
  };
  const WORDS = {}; for (const k in INDUSTRY_WORDS) WORDS[k] = INDUSTRY_WORDS[k].split(' ');
  const hits = (role, tokens) => tokens.filter((t) => WORDS[role].some((w) => t.startsWith(w) || (w.length >= 4 && w.startsWith(t) && t.length >= 4)));
  // '' when the entry fits (or cannot be judged); otherwise the industry it seems to belong to.
  function foreignTo(role, raw) {
    if (!role || !WORDS[role]) return '';
    const tokens = (clean(raw).toLowerCase().match(/[a-z0-9-]{3,}/g) || []);
    if (!tokens.length || hits(role, tokens).length) return '';
    for (const other in WORDS) if (other !== role && hits(other, tokens).length) return other;
    return '';
  }
  const TITLES = { marketing: 'digital marketing agency', dental: 'dental clinic', aesthetic: 'skin and hair clinic', coach: 'coach or consultant', realestate: 'real estate business', studio: 'salon, gym or studio', home: 'interior or home-services business', institute: 'coaching institute' };
  const misfit = (role, v) => '“' + v + '” doesn’t fit a ' + (TITLES[role] || 'business like yours') + '. Add something your own business offers.';
  // Business name: 2–60 chars with at least 2 letters; letters, digits, spaces and & . ' ’ - / ( ) + , allowed. Never an email.
  // (QA 8 Dec 2026, item 13: real names have digits and symbols, e.g. "24/7 Fitness", "R&R Dental", "Studio 9".)
  function bizName(raw) {
    const v = clean(raw);
    if (v.length < LIMITS.biz.min || v.length > LIMITS.biz.max) return bad(MSG.biz);
    if (EMAIL.test(v) || letters(v) < 2) return bad(MSG.biz);
    if (!/^[\p{L}\p{M}\p{N} &.'’\-/()+,]+$/u.test(v)) return bad(MSG.biz);
    return ok(v);
  }
  // "Other" business: what kind it is. Letters, spaces, & and - only.
  function businessType(raw) {
    const v = clean(raw);
    if (v.length < LIMITS.businessType.min || v.length > LIMITS.businessType.max) return bad(MSG.businessType);
    if (letters(v) < 2 || !/^[\p{L}\p{M} &'-]+$/u.test(v)) return bad(MSG.businessType);
    return ok(v);
  }
  // One location: must be a city from the supported list. Typed numbers, emails and free text are refused.
  function location(raw) {
    const r = resolveCity(raw, true);
    return r.kind === 'sure' ? ok(r.value) : place(raw);
  }
  function editDistance(a, b) {
    const m = a.length, n = b.length; const d = [];
    for (let i = 0; i <= m; i++) { d[i] = [i]; }
    for (let j = 1; j <= n; j++) d[0][j] = j;
    for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) {
      const c = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + c);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
    return d[m][n];
  }
  function resolveCity(raw, sureOnly) {
    const v = clean(raw), key = v.toLowerCase();
    const exact = CITY_KEY.get(key); if (exact) return { kind: 'sure', value: exact, via: 'exact' };
    const nick = CITY_ALIAS[key]; if (nick && CITY_KEY.has(nick.toLowerCase())) return { kind: 'sure', value: nick, via: 'nick' };
    if (/^[\p{L}\p{M} .'’-]+$/u.test(v) && v.length >= 2 && v.length <= 40) {
      const pre = CITIES.filter((c) => c.toLowerCase().startsWith(key));
      if (pre.length === 1 && key.length >= 3) return { kind: 'sure', value: pre[0], via: 'prefix' };
      if (!sureOnly) {
        if (pre.length === 1) return { kind: 'confirm', value: pre[0], options: [pre[0]] };
        if (pre.length > 1) return { kind: 'which', options: pre.slice(0, 5) };
        if (key.length >= 4) {
          const limit = key.length >= 8 ? 2 : 1; let best = limit + 1, found = [];
          const test = (name, city) => { const dist = editDistance(key, name.toLowerCase()); if (dist < best) { best = dist; found = [city]; } else if (dist === best && !found.includes(city)) found.push(city); };
          for (const c of CITIES) test(c, c);
          for (const k of Object.keys(CITY_ALIAS)) if (k.length >= 4) test(k, CITY_ALIAS[k]);
          if (found.length === 1) return { kind: 'confirm', value: found[0], options: [found[0]] };
          if (found.length > 1) return { kind: 'which', options: found.slice(0, 5) };
        }
      }
    }
    if (sureOnly) return { kind: 'unknown', value: '' };
    const p = place(v);
    return p.ok ? { kind: 'unknown', value: p.value } : { kind: 'bad', message: p.message };
  }
  function website(raw) {
    const v = clean(raw);
    if (!v || v.length > 120 || /\s/.test(v)) return bad(MSG.website);
    const h = /^@([A-Za-z0-9._]{2,30})$/.exec(v);
    if (h) return ok('https://instagram.com/' + h[1].toLowerCase());
    if (v.indexOf('@') >= 0) return bad(MSG.website);
    const m = /^(?:(https?):\/\/)?((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24})(:\d{2,5})?([/?#]\S*)?$/i.exec(v);
    if (!m) return bad(MSG.website);
    const out = (m[1] ? m[1].toLowerCase() : 'https') + '://' + m[2].toLowerCase() + (m[3] || '') + (m[4] || '');
    return out.length > 120 ? bad(MSG.website) : ok(out);
  }
  // Onboarding asks "Do you already have a website?". A yes means no Funnel is built for them (it costs credits).
  // hasSite reads the answer: 'yes', 'no', or '' when it was not answered. A social profile (Instagram, Facebook…) is not a website.
  function hasSite(raw) {
    const v = clean(raw).toLowerCase();
    if (!v) return ok('');
    if (/^(yes|y|true|1|i do|yes i do|yeah|yep|haan|ha)$/.test(v)) return ok('yes');
    if (/^(no|n|false|0|nope|not yet|no website|i don['’]?t|i do not)$/.test(v)) return ok('no');
    return bad(MSG.hasSite);
  }
  function ownSite(url) {
    const v = clean(url).toLowerCase();
    if (!v) return false;
    return !/^(?:https?:\/\/)?(?:www\.|m\.)?(?:instagram\.com|instagr\.am|facebook\.com|fb\.com|fb\.me|wa\.me|whatsapp\.com|linkedin\.com|x\.com|twitter\.com|youtube\.com|youtu\.be|linktr\.ee|t\.me)(?:[/?#]|$)/.test(v);
  }
  // "Other": a place that is not in the list. Letters only, real words, stored in Title Case.
  function place(raw) {
    const v = clean(raw);
    if (v.length < 3 || v.length > 40 || letters(v) < 3) return bad(MSG.location);
    if (!/^[\p{L}\p{M} .'’-]+$/u.test(v) || nonsense(v)) return bad(MSG.location);
    return ok(v.replace(/\p{L}+/gu, (w) => w[0].toUpperCase() + w.slice(1).toLowerCase()));
  }
  const inList = (raw) => CITY_KEY.has(clean(raw).toLowerCase());
  // The city named in free text such as the home-page idea ("a dental clinic in Indiranagar, Bengaluru"). Old and
  // short names map to the list name. The earliest mention wins; longer names beat shorter ones at the same spot
  // ("Navi Mumbai" over "Mumbai"). Returns '' when no known city is named.
  const CITY_ALIAS = { bangalore: 'Bengaluru', bengaluru: 'Bengaluru', bombay: 'Mumbai', gurgaon: 'Gurugram', mysore: 'Mysuru', mangalore: 'Mangaluru', vizag: 'Visakhapatnam', calcutta: 'Kolkata', madras: 'Chennai', trivandrum: 'Thiruvananthapuram', cochin: 'Kochi', pondicherry: 'Puducherry', baroda: 'Vadodara', hubli: 'Hubballi', allahabad: 'Prayagraj', belgaum: 'Belagavi', calicut: 'Kozhikode', hyd: 'Hyderabad', blr: 'Bengaluru' };
  const CITY_NAMES = [...CITIES.map((c) => [c.toLowerCase(), c]), ...Object.entries(CITY_ALIAS)].sort((a, b) => b[0].length - a[0].length);
  function guessCity(text) {
    const t = ' ' + String(text == null ? '' : text).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ') + ' ';
    let best = null;
    for (const [k, name] of CITY_NAMES) {
      const i = t.indexOf(' ' + k + ' ');
      if (i >= 0 && (!best || i < best.i)) best = { i, name };
    }
    return best ? best.name : '';
  }
  // Tag-style answers (a service, a customer group): meaningful text, never numbers or symbols alone.
  function tag(raw, lim, msg, extra) {
    const v = clean(raw);
    if (v.length < lim.min || v.length > lim.max) return bad(msg);
    if (EMAIL.test(v) || letters(v) < 2) return bad(msg);
    if (!new RegExp("^[\\p{L}\\p{M}\\p{N} &.'’()/+" + (extra || '') + '-]+$', 'u').test(v)) return bad(msg);
    if (nonsense(v)) return bad(MSG.nonsense);
    return ok(v);
  }
  // `role` (the industry id) is optional. With it, an entry that belongs to a different industry is refused.
  const fitted = (r, role) => { if (!r.ok) return r; const f = foreignTo(role, r.value); return f ? bad(misfit(role, r.value)) : r; };
  // QA 8 Dec 2026 (item 12): in onboarding and the business profile, an entry that looks like another industry is a soft
  // warning, never a block (the owner knows their business). Bookings still check the service strictly.
  const softFit = (fn) => (raw, role) => { const r = fn(raw, role); if (r.ok || !role) return r; const plain = fn(raw); return plain.ok ? { ...plain, warn: misfit(role, plain.value).replace(' Add something your own business offers.', ' Keep it if you really offer it.') } : r; };
  const service = (raw, role) => fitted(tag(raw, LIMITS.service, MSG.service), role);
  const audience = (raw) => tag(raw, LIMITS.audience, MSG.audience);
  const offer = (raw, role) => fitted(tag(raw, LIMITS.offer, MSG.offer, '%₹:!'), role);
  const KIND = {
    location: { one: location, none: MSG.locationNone, max: MSG.locationMax, count: LIMITS.locations.count },
    services: { one: softFit(service), none: MSG.serviceNone, max: MSG.serviceMax, count: LIMITS.service.count },
    audience: { one: audience, none: MSG.audienceNone, max: MSG.audienceMax, count: LIMITS.audience.count },
    offers: { one: softFit(offer), none: '', max: MSG.offerMax, count: LIMITS.offer.count },
  };
  const split = (v) => (Array.isArray(v) ? v : String(v == null ? '' : v).split(',')).map(clean).filter(Boolean);
  // A comma between digits is a thousands separator ("₹3,000"), not a list break. Also split on ; or newlines.
  function splitServices(raw) {
    const parts = Array.isArray(raw) ? raw : String(raw == null ? '' : raw).split(/,(?!\d)|;|\n/);
    const out = [];
    for (const item of parts.map(clean).filter(Boolean)) {
      if (/^\d{1,3}$/.test(item) && out.length && /(?:₹|Rs\.?\s*)\d{1,3}$/i.test(out[out.length - 1])) {
        out[out.length - 1] += ',' + item; // rejoin a previously split "₹3" + "000"
      } else if (/^\d{1,3}$/.test(item) && out.length && /(?:₹|Rs\.?\s*)[\d,]+\d$/.test(out[out.length - 1])) {
        continue; // leftover "000" after a price that already has its thousands comma
      } else out.push(item);
    }
    return out;
  }
  // Adding one more entry to a list: valid, not a duplicate (case-insensitive), and under the cap.
  function canAdd(kind, list, raw, role) {
    const k = KIND[kind];
    if (!k) return bad('Unknown field.');
    const r = k.one(raw, role);
    if (!r.ok) return r;
    if (sameAs(list, r.value)) return bad(MSG.dupe);
    if ((list || []).length >= k.count) return bad(k.max);
    return r;
  }
  // A whole list (array or comma-separated text). Every entry is checked on its own; duplicates are dropped.
  function list(kind, raw, opts) {
    const k = KIND[kind];
    const out = [], warns = [];
    const items = kind === 'services' ? splitServices(raw) : split(raw);
    for (const item of items) {
      const r = k.one(item, opts && opts.role);
      if (r.warn) warns.push(r.warn);
      if (!r.ok) return { ok: false, value: out, message: r.message.includes(item) ? r.message : r.message + ' (“' + item.slice(0, 40) + '”)' };
      if (!sameAs(out, r.value)) out.push(r.value);
    }
    if (out.length > k.count) return { ok: false, value: out, message: k.max };
    if (!out.length && opts && opts.required && k.none) return { ok: false, value: out, message: k.none };
    return { ok: true, value: out, message: '', ...(warns.length ? { warn: warns[0] } : {}) };
  }
  // "10% off first visit" -> { label, type: 'percent', value: 10 }. Feeds the invoice coupon.
  function offerOf(label) {
    const v = clean(label);
    const pct = v.match(/(\d{1,2}(?:\.\d+)?)\s*%/);
    if (pct) return { label: v, type: 'percent', value: Number(pct[1]) };
    const flat = v.match(/₹\s*([\d,]+)/);
    if (flat) return { label: v, type: 'flat', value: Number(flat[1].replace(/,/g, '')) };
    return { label: v, type: 'other', value: 0 };
  }
  // Phone: digits with an optional +. Indian numbers are normalised to +91XXXXXXXXXX; others must already be E.164.
  // A mobile number anywhere in the app: exactly 10 digits (an Indian mobile starts with 6, 7, 8 or 9).
  // A leading +91, 91 or 0 is accepted and dropped. Returned as +91XXXXXXXXXX.
  function phone(raw) {
    const s = clean(raw).replace(/[\s().-]/g, '');
    const m = /^(?:\+91|91(?=\d{10}$)|0(?=\d{10}$))?(\d{10})$/.exec(s);
    if (!m) return bad(MSG.phone);
    if (!/^[6-9]/.test(m[1])) return bad('A mobile number starts with 6, 7, 8 or 9.');
    return ok('+91' + m[1]);
  }
  // Settings › Business phone and Toll-free: exactly 10 digits. A leading +91, 91 or 0 is allowed and dropped.
  function phone10(raw, label) {
    const s = clean(raw).replace(/[\s().-]/g, '');
    const m = /^(?:\+91|91(?=\d{10}$)|0(?=\d{10}$))?(\d{10})$/.exec(s);
    if (!m) return bad((label || 'Phone number') + ' must be exactly 10 digits, numbers only.');
    return ok(m[1]);
  }
  function intlPhone(raw) {
    const s = clean(raw).replace(/[\s().-]/g, '');
    if (/^(?:\+|00)\d{8,15}$/.test(s)) return s.replace(/^\+|^00/, '');
    const m = /^(?:91(?=\d{10}$)|0(?=\d{10}$))?(\d{10})$/.exec(s);
    if (m && /^[6-9]/.test(m[1])) return '91' + m[1];
    return '';
  }
  // "Other business": what the owner typed (pet clinic, bakery, CA firm…) picks services, customers, offers and
  // dashboard words that fit. Order matters: the first match wins. Anything unknown gets a sensible general kit.
  const KITS = [
    [/\bpets?\b|\bvet|animal|\bdogs?\b|\bcats?\b/i, { label: 'pet clinic', who: 'pet parents', services: ['Vaccination', 'General check-up', 'Deworming', 'Pet grooming', 'Surgery', 'Dental cleaning for pets', 'Pet boarding', 'Microchipping'], audience: ['Dog owners', 'Cat owners', 'New pet parents', 'Pet breeders'], offers: ['Free first check-up', '10% off vaccination packages', 'Refer a friend: ₹300 off'], focus: ['Vaccinations due', 'Check-ups this week'] }],
    [/baker|cake|pastr|dessert|sweet/i, { label: 'bakery', who: 'customers', services: ['Birthday cakes', 'Custom cakes', 'Cupcakes', 'Cookies', 'Bread and buns', 'Party orders', 'Eggless cakes', 'Festival sweets'], audience: ['Families', 'Party planners', 'Offices', 'Students'], offers: ['10% off first order', 'Free delivery above ₹999', 'Festival offer: 15% off'], focus: ['Orders due today', 'Custom cake orders'] }],
    [/restaurant|cafe|café|hotel|food|tiffin|cater|kitchen|biryani|dhaba/i, { label: 'restaurant', who: 'guests', services: ['Dine-in', 'Takeaway', 'Home delivery', 'Party catering', 'Table booking', 'Corporate lunch boxes', 'Weekend buffet'], audience: ['Families', 'Office teams', 'Students', 'Party hosts'], offers: ['10% off first order', 'Free dessert on weekdays', 'Corporate plan: 15% off'], focus: ['Table bookings', 'Catering orders'] }],
    [/physio|rehab/i, { label: 'physiotherapy clinic', who: 'patients', services: ['Physiotherapy session', 'Back pain treatment', 'Sports injury rehab', 'Post-surgery rehab', 'Home physiotherapy', 'Posture correction'], audience: ['Office workers', 'Athletes', 'Senior citizens', 'Post-surgery patients'], offers: ['Free first assessment', 'Pack of 10 sessions: 15% off'], focus: ['Sessions this week', 'Rehab plans'] }],
    [/lab|diagnos|pathol|scan|x-?ray/i, { label: 'diagnostic lab', who: 'patients', services: ['Blood test', 'Full body check-up', 'Thyroid profile', 'Diabetes test', 'Home sample collection', 'X-ray', 'Ultrasound'], audience: ['Families', 'Senior citizens', 'Corporate employees', 'Diabetic patients'], offers: ['Free home collection', '20% off full body check-up'], focus: ['Sample pick-ups', 'Reports due'] }],
    [/eye|optic|optician|spectacle/i, { label: 'eye clinic', who: 'patients', services: ['Eye check-up', 'Spectacles', 'Contact lenses', 'Cataract consultation', 'Kids eye test', 'Sunglasses'], audience: ['Students', 'Office workers', 'Senior citizens'], offers: ['Free eye test with frames', '10% off lenses'], focus: ['Eye tests this week', 'Orders ready'] }],
    [/ayurved|homeo|siddha|unani|naturo/i, { label: 'ayurveda clinic', who: 'patients', services: ['Consultation', 'Panchakarma', 'Herbal treatment plan', 'Massage therapy', 'Diet plan', 'Follow-up consultation'], audience: ['Working professionals', 'Senior citizens', 'People with chronic pain'], offers: ['Free first consultation', 'Therapy pack: 10% off'], focus: ['Consultations this week', 'Therapy packs'] }],
    [/hospital|nursing|clinic|doctor|medical|health/i, { label: 'clinic', who: 'patients', services: ['Doctor consultation', 'Health check-up', 'Vaccination', 'Lab tests', 'Follow-up visit', 'Home visit'], audience: ['Families', 'Senior citizens', 'Working professionals'], offers: ['Free follow-up within 7 days', 'Health check-up: 20% off'], focus: ['Appointments this week', 'Follow-ups due'] }],
    [/pharma|chemist|medical store|drug/i, { label: 'pharmacy', who: 'customers', services: ['Prescription medicines', 'Home delivery', 'Monthly medicine refill', 'Health devices', 'Wellness products'], audience: ['Families', 'Senior citizens', 'Diabetic patients'], offers: ['10% off monthly refills', 'Free home delivery above ₹500'], focus: ['Refills due', 'Delivery orders'] }],
    [/\bca\b|chartered|account|tax|audit|gst|bookkeep/i, { label: 'accounting firm', who: 'clients', services: ['Income tax filing', 'GST registration', 'GST returns', 'Bookkeeping', 'Company registration', 'Audit', 'Payroll'], audience: ['Small businesses', 'Salaried professionals', 'Startups', 'Shop owners'], offers: ['Free first consultation', 'ITR filing from ₹999'], focus: ['Filing deadlines', 'Client calls'] }],
    [/lawyer|advocate|legal|law firm|notary/i, { label: 'law practice', who: 'clients', services: ['Legal consultation', 'Property documentation', 'Agreement drafting', 'Family law', 'Court representation', 'Notary services'], audience: ['Property buyers', 'Small businesses', 'Families'], offers: ['First consultation at ₹500'], focus: ['Consultations this week', 'Hearings'] }],
    [/travel|tour|holiday|trip|ticket/i, { label: 'travel agency', who: 'travellers', services: ['Holiday packages', 'Flight tickets', 'Visa assistance', 'Hotel booking', 'Pilgrimage tours', 'Corporate travel'], audience: ['Families', 'Honeymoon couples', 'Corporate teams', 'Senior citizens'], offers: ['Early-bird: 10% off', 'Group of 6+: 15% off'], focus: ['Trips this month', 'Visa files'] }],
    [/event|wedding|decor|party|photograph|video/i, { label: 'events business', who: 'clients', services: ['Wedding planning', 'Birthday parties', 'Corporate events', 'Decoration', 'Photography', 'Videography', 'Catering coordination'], audience: ['Engaged couples', 'Parents', 'Corporate HR teams'], offers: ['Free consultation', 'Book 3 months early: 10% off'], focus: ['Events this month', 'Site visits'] }],
    [/\bcars?\b|bike|\bauto\b|automobile|vehicle|garage|service cent|mechanic/i, { label: 'vehicle service centre', who: 'customers', services: ['General service', 'Oil change', 'Car wash', 'Wheel alignment', 'AC repair', 'Denting and painting', 'Pick-up and drop'], audience: ['Car owners', 'Bike owners', 'Fleet owners'], offers: ['Free pick-up and drop', '15% off first service'], focus: ['Vehicles in today', 'Services due'] }],
    [/\bit\b|software|web|app develop|digital|tech|computer|laptop/i, { label: 'IT services business', who: 'clients', services: ['Website development', 'App development', 'IT support', 'Cloud setup', 'Annual maintenance', 'Laptop repair'], audience: ['Small businesses', 'Startups', 'Schools', 'Clinics'], offers: ['Free first consultation', 'Annual support: 15% off'], focus: ['Projects due', 'Support tickets'] }],
    [/repair|plumb|electric|carpent|pest|clean|appliance|ac service/i, { label: 'home services business', who: 'customers', services: ['Home visit', 'AC service', 'Plumbing', 'Electrical repair', 'Deep cleaning', 'Pest control', 'Annual maintenance'], audience: ['Home owners', 'Tenants', 'Housing societies', 'Offices'], offers: ['Free inspection', 'Annual plan: 20% off'], focus: ['Visits today', 'Annual plans due'] }],
    [/jewel|gold|silver/i, { label: 'jewellery store', who: 'customers', services: ['Gold jewellery', 'Silver jewellery', 'Diamond jewellery', 'Custom designs', 'Gold savings scheme', 'Repairs and polishing'], audience: ['Brides and families', 'Gift buyers', 'Investors'], offers: ['Making charges 20% off', 'Festival offer'], focus: ['Custom orders', 'Scheme payments due'] }],
    [/boutique|tailor|stitch|garment|cloth|fashion|textile|saree/i, { label: 'boutique', who: 'customers', services: ['Custom stitching', 'Bridal wear', 'Alterations', 'Ready-made wear', 'Blouse designs', 'Kids wear'], audience: ['Brides', 'Working women', 'College students'], offers: ['10% off first order', 'Free alterations'], focus: ['Orders due', 'Fittings this week'] }],
    [/florist|flower|gift/i, { label: 'florist', who: 'customers', services: ['Bouquets', 'Wedding decoration', 'Gift hampers', 'Same-day delivery', 'Corporate gifting'], audience: ['Couples', 'Offices', 'Event planners'], offers: ['Free delivery in the city', 'Corporate orders: 10% off'], focus: ['Deliveries today', 'Event orders'] }],
    [/school|tuition|class|academy|music|dance|\barts?\b|language|coaching/i, { label: 'classes', who: 'students', services: ['Trial class', 'Monthly classes', 'Weekend batch', 'Online classes', 'Workshop', 'Exam preparation'], audience: ['School students', 'College students', 'Working professionals', 'Parents'], offers: ['Free trial class', 'Sibling discount 10%'], focus: ['Trial classes', 'Fees due'] }],
    [/yoga|fitness|zumba|pilates|martial/i, { label: 'fitness studio', who: 'members', services: ['Trial session', 'Monthly membership', 'Personal training', 'Group classes', 'Online sessions'], audience: ['Working professionals', 'Women', 'Senior citizens'], offers: ['Free trial session', 'Quarterly plan: 15% off'], focus: ['Trials this week', 'Renewals due'] }],
    [/spa|massage|wellness|nail|tattoo|barber|parlour|parlor|beauty/i, { label: 'beauty and wellness studio', who: 'clients', services: ['Haircut', 'Facial', 'Massage', 'Manicure and pedicure', 'Bridal makeup', 'Hair colour', 'Waxing'], audience: ['Working women', 'Brides', 'College students', 'Men'], offers: ['20% off first visit', 'Bridal package offer'], focus: ['Appointments today', 'Packages due'] }],
    [/real|property|builder|construct|architect/i, { label: 'property business', who: 'clients', services: ['Site visit', 'Property consultation', 'Construction', 'Renovation', 'Plan approval'], audience: ['Home buyers', 'Plot owners', 'Investors'], offers: ['Free site visit'], focus: ['Site visits', 'Quotes pending'] }],
    [/shop|store|\bmart\b|kirana|grocer|supermarket|electronic|mobile|furniture|hardware|stationer|book/i, { label: 'shop', who: 'customers', services: ['In-store purchase', 'Home delivery', 'Bulk orders', 'Phone orders', 'Repairs', 'Gift wrapping'], audience: ['Families', 'Offices', 'Students'], offers: ['Free delivery above ₹999', '10% off first order'], focus: ['Orders today', 'Deliveries'] }],
    [/farm|dairy|organic|nursery|plant/i, { label: 'farm business', who: 'customers', services: ['Fresh milk subscription', 'Organic vegetables', 'Home delivery', 'Bulk orders', 'Plants and saplings'], audience: ['Families', 'Restaurants', 'Housing societies'], offers: ['First week free delivery', 'Monthly subscription: 10% off'], focus: ['Subscriptions', 'Deliveries today'] }],
  ];
  const KIT_DEFAULT = { label: 'business', who: 'customers', services: ['Consultation', 'Standard service', 'Premium service', 'Home visit', 'Follow-up', 'Annual plan'], audience: ['Families', 'Working professionals', 'Small businesses', 'Local residents'], offers: ['10% off first visit', 'Refer a friend: ₹500 off'], focus: ['Bookings this week', 'Follow-ups due'] };
  function kitFor(businessType) { const t = clean(businessType); if (!t) return KIT_DEFAULT; for (const [re, k] of KITS) if (re.test(t)) return k; return KIT_DEFAULT; }
  const email = (raw) => { const v = clean(raw).toLowerCase(); return EMAIL.test(v) && v.length <= 254 ? ok(v) : bad(MSG.email); };
  // Bulk branches, one per line: "City, Branch name, Area, Phone". City must be in the list; phone is optional.
  function branches(text) {
    const rows = [], errors = [];
    const lines = String(text == null ? '' : text).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    lines.slice(0, LIMITS.branches.count + 50).forEach((line, i) => {
      const [c, n, a, p] = line.split(',').map(clean);
      if (i === 0 && /^city$/i.test(c)) return; // header row
      const city = location(c);
      if (!city.ok) { errors.push('Line ' + (i + 1) + ': “' + String(c).slice(0, 30) + '” is not a supported city.'); return; }
      const name = n ? tag(n, { min: 2, max: LIMITS.branches.name }, 'bad') : ok('');
      if (!name.ok) { errors.push('Line ' + (i + 1) + ': enter a valid branch name.'); return; }
      const area = a ? tag(a, { min: 2, max: LIMITS.branches.area }, 'bad') : ok('');
      if (!area.ok) { errors.push('Line ' + (i + 1) + ': enter a valid area.'); return; }
      const ph = p ? phone(p) : ok('');
      if (!ph.ok) { errors.push('Line ' + (i + 1) + ': ' + MSG.phone); return; }
      rows.push({ city: city.value, name: name.value || city.value, area: area.value, phone: ph.value });
    });
    if (rows.length > LIMITS.branches.count) errors.push('Up to ' + LIMITS.branches.count + ' branches can be saved.');
    return { ok: !errors.length, value: rows.slice(0, LIMITS.branches.count), errors, message: errors[0] || '' };
  }
  // Short text for posts and messages: as many cities as fit in 80 characters, then "+N more".
  function cityLine(locs) {
    const l = split(locs);
    let out = '';
    let used = 0;
    for (const c of l) { const next = out ? out + ', ' + c : c; if (next.length > 66) break; out = next; used++; }
    return used < l.length ? out + ' +' + (l.length - used) + ' more' : out;
  }
  // "Hyderabad +2" for the live preview and the sidebar.
  const cityShort = (locs) => { const l = split(locs); return l.length ? l[0] + (l.length > 1 ? ' +' + (l.length - 1) : '') : ''; };
  // Services typed with a price ("Laser hair removal ₹2,500", "HydraFacial - 3000", "Facial (Rs. 1500)", "Peel 800/-"):
  // names for the list, prices for the catalogue.
  function pricedOne(it) {
    const t = clean(String(it || '').replace(/(\d),(?=\d{2,3}\b)/g, '$1').replace(/(\d),(?=\d{2,3}\b)/g, '$1'));
    const pats = [
      /^(.*?)[\s:\-–—@(\[]*(?:from\s+)?(?:₹|rs\.?|inr)\s*(\d+(?:\.\d+)?)\s*(?:\/-|only)?(?:\s*(?:per|\/)\s*[a-z]+)?\s*[)\]]?\s*$/i,
      /^(.*?)[\s:\-–—@(\[]+(?:from\s+)?(\d{2,7})\s*(?:\/-|rs\.?|rupees|inr)?(?:\s*(?:per|\/)\s*[a-z]+)?\s*[)\]]?\s*$/i,
    ];
    for (const re of pats) {
      const m = t.match(re);
      if (!m) continue;
      const name = clean(m[1].replace(/[\s:\-–—@(\[]+$/, ''));
      if (name.length >= 2 && /\p{L}{2,}/u.test(name) && Number(m[2]) > 0) return { name, price: Number(m[2]) };
    }
    return { name: t, price: 0 };
  }
  function pricedServices(raw) {
    const items = splitServices(raw);
    const names = [], priced = [];
    for (const it of items) { const r = pricedOne(it); names.push(r.name); if (r.price) priced.push({ name: r.name, price: r.price }); }
    return { names, priced };
  }
  // "Facial - ₹1,500, Chemical peel - ₹800, Botox consult" — prices stay visible in Settings after save.
  function fmtServices(names, priced) {
    const p = new Map((priced || []).map((x) => [String(x.name).toLowerCase(), x.price]));
    return (names || []).map((n) => { const pr = p.get(String(n).toLowerCase()); return pr ? n + ' - ₹' + Number(pr).toLocaleString('en-IN') : n; }).join(', ');
  }
  // The whole onboarding answer, as the server stores it. Only fields that are present are checked, so a partial
  // save (one step) and the final save run the same code. `need` lists the fields that must not be empty.
  function profile(body, need, role) {
    const b = body || {}, must = new Set(need || []), errors = {}, value = {};
    const has = (k) => b[k] !== undefined && b[k] !== null;
    const run = (k, r) => { if (r.ok) value[k] = r.value; else errors[k] = r.message; };
    if (has('biz') || must.has('biz')) run('biz', bizName(b.biz));
    if ((has('businessType') && clean(b.businessType)) || must.has('businessType')) run('businessType', businessType(b.businessType));
    const locRaw = has('locations') ? b.locations : has('city') ? b.city : undefined;
    if (locRaw !== undefined || must.has('locations')) run('locations', list('location', locRaw, { required: true }));
    if (has('services') || must.has('services')) { const ps = pricedServices(b.services); run('services', list('services', ps.names, { required: must.has('services'), role })); if (ps.priced.length) value.servicePrices = ps.priced; }
    if (has('audience') || must.has('audience')) run('audience', list('audience', b.audience, { required: must.has('audience') }));
    const offRaw = has('offers') ? b.offers : has('offer') ? b.offer : undefined;
    if (offRaw !== undefined) run('offers', list('offers', offRaw, { role }));
    return { ok: !Object.keys(errors).length, errors, value, message: Object.values(errors)[0] || '' };
  }

  g.OBRules = { LIMITS, MSG, CITIES, POPULAR, clean, split, splitServices, nonsense, foreignTo, INDUSTRY_WORDS, place, inList, resolveCity, website, hasSite, ownSite, bizName, businessType, location, service, audience, offer, intlPhone, canAdd, list, offerOf, pricedServices, pricedOne, fmtServices, phone, phone10, email, branches, cityLine, cityShort, profile, kitFor, guessCity};
})(typeof globalThis !== 'undefined' ? globalThis : window);
