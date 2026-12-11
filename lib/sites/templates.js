// Starter sites for the niches AIdentify serves. Used as "Start from a template", and as the fallback when AI is off.
import { clip } from './schema.js';

export const NICHES = {
  clinic: { label: 'Clinic / doctor', primary: '#0f766e', accent: '#f59e0b', font: 'modern', mode: 'light' },
  dental: { label: 'Dental clinic', primary: '#0369a1', accent: '#f59e0b', font: 'modern', mode: 'light' },
  salon: { label: 'Salon / spa', primary: '#9d174d', accent: '#d4a373', font: 'elegant', mode: 'warm' },
  coach: { label: 'Coach / consultant', primary: '#4338ca', accent: '#f59e0b', font: 'friendly', mode: 'light' },
  realestate: { label: 'Real estate broker', primary: '#1e3a5f', accent: '#c8a24a', font: 'classic', mode: 'light' },
  agency: { label: 'Agency', primary: '#7c3aed', accent: '#22d3ee', font: 'modern', mode: 'dark' },
  local: { label: 'Local business', primary: '#b45309', accent: '#0f766e', font: 'friendly', mode: 'warm' },
};

export function pickNiche(text, hint) {
  if (hint && NICHES[hint]) return hint;
  const t = String(text || '').toLowerCase();
  if (/\b(dental|dentist|teeth|tooth|orthodont)/.test(t)) return 'dental';
  if (/\b(clinic|doctor|physio|therapy|hospital|skin|derma|ayurved|pediatric|gynae|eye care|diagnostic)/.test(t)) return 'clinic';
  if (/\b(salon|spa|beauty|hair|makeup|bridal|nail|barber|unisex)/.test(t)) return 'salon';
  if (/\b(coach|consultant|mentor|trainer|course|tutor|therap(ist)?|counsel|yoga|gym|fitness|pilates|zumba|dance|crossfit|meditation|martial)/.test(t)) return 'coach';
  if (/\b(real estate|realtor|broker|property|properties|flats?|apartments?|villas?|plots?|homes?)\b/.test(t)) return 'realestate';
  if (/\b(agency|marketing|seo|ads|branding|studio|design|digital|email)\b/.test(t)) return 'agency';
  return 'local';
}

const cap = (s) => clip(s, 80).replace(/\b([a-z])/g, (m) => m.toUpperCase());
export function guessFacts(prompt) {
  const text = clip(prompt, 2000);
  const stop = /\s+(that|which|who|serving|serves|offering|with|for|and|in|from|the|a|near|at)$/i;
  let name = '';
  const m = text.match(/\b(?:called|named)\s+["']?([A-Za-z0-9][\w'&.-]*(?:\s+[A-Za-z0-9][\w'&.-]*){0,4})/i) || text.match(/["“]([^"”]{2,48})["”]/);
  if (m) { name = m[1].trim().split(/\s+(?:that|which|who|serving|serves|offering|with|for|and|in|from|near|at|located|based|providing|offers?|helping|selling|running|[-–,])\s+/i)[0]; while (stop.test(name)) name = name.replace(stop, ''); }
  if (!name) {
    const lead = text.match(/^((?:[Aa]n?\s+)?[A-Z][A-Za-z0-9'&.-]*(?:\s+[A-Z][A-Za-z0-9'&.-]*){1,5})\s+(?:in|at|near)\b/);
    if (lead) { const cand = lead[1].replace(/^[Aa]n?\s+/, '').trim(); if (cand.split(/\s+/).length >= 2 && !/^(yoga|skin|dental|hair|beauty|fitness|dance)\s/i.test(cand)) name = cand; }
  }
  const c = text.match(/\b(?:in|at|near)\s+([A-Z][a-zA-Z]+(?:\s+[A-Z][a-zA-Z]+)?)/);
  let city = c ? c[1] : '';
  if (!city) { const lc = text.match(/\b(?:in|at|near)\s+((?!(?:the|a|an|my|our|your|this|that|india|town|city|person|home|work|morning|evening|night|weekends?|days?)\b)[a-z]{3,}(?:\s[a-z]{3,})?)\s*(?:$|[.,;!?])/); if (lc) city = lc[1].replace(/\b[a-z]/g, (x) => x.toUpperCase()); }
  const phone = (text.match(/(\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}/) || [''])[0];
  return { name: cap(name), city, phone: phone.replace(/\s|-/g, '') };
}

const nav = (brand, cta) => ({ type: 'nav', props: { brand, links: [{ label: 'Services', href: '#services' }, { label: 'About', href: '#about' }, { label: 'Reviews', href: '#reviews' }, { label: 'Contact', href: '#contact' }], cta: { label: cta, href: '#contact' } } });
const footer = (brand, city) => ({ type: 'footer', props: { text: `© ${new Date().getFullYear()} ${brand}${city ? ' · ' + city : ''}`, links: [{ label: 'Privacy', href: '#' }, { label: 'Contact', href: '#contact' }] } });

const COPY = {
  clinic: (n, c) => ({
    cta: 'Book an appointment',
    hero: { eyebrow: c ? `Trusted family care in ${c}` : 'Trusted family care', title: 'Gentle, expert care for your whole family', subtitle: `${n} brings experienced doctors, short waiting times and clear advice under one roof. Book online in under a minute.`, badges: ['Same-day slots', 'Experienced doctors', 'Clean & safe'] },
    stats: [{ value: '12+', label: 'Years of practice' }, { value: '8,000+', label: 'Patients treated' }, { value: '4.9★', label: 'Google rating' }, { value: '15 min', label: 'Average wait' }],
    services: [['stethoscope', 'General consultation', 'Fever, infections, BP, diabetes and everyday health concerns.', '₹500'], ['heart', 'Preventive health check', 'Full-body check-ups with reports explained in plain words.', '₹1,499'], ['user', 'Child care', 'Vaccinations, growth checks and caring paediatric advice.', '₹600'], ['calendar', 'Follow-up visits', 'Easy repeat appointments and medicine reviews.', '₹300'], ['shield', 'Minor procedures', 'Dressings, stitches and small procedures done safely.', ''], ['phone', 'Teleconsultation', 'Talk to a doctor on video from home.', '₹400']],
    about: 'We started with one idea: every patient deserves time, clarity and kindness. Our doctors explain every diagnosis, never rush you, and only suggest tests you truly need.',
    points: ['Qualified MBBS / MD doctors', 'In-house pharmacy & lab tie-ups', 'Wheelchair accessible', 'Digital prescriptions on WhatsApp'],
    steps: [['Pick a time', 'Choose a slot online or chat with us.'], ['Visit or video call', 'Meet the doctor in clinic or online.'], ['Get your plan', 'Clear prescription and follow-up on WhatsApp.']],
    reviews: [['The doctor actually listened and explained everything. No unnecessary tests.', 'Priya S.', 'Patient'], ['Booked at 9, seen by 9:20. Clean clinic and very polite staff.', 'Rahul M.', 'Patient'], ['Our family clinic for 5 years. My kids love the doctor!', 'Anitha R.', 'Parent']],
    faq: [['Do I need an appointment?', 'Walk-ins are welcome, but booking online means you are seen first.'], ['Do you accept insurance?', 'Yes, we work with most major insurers for eligible services. Ask us for your policy.'], ['Are you open on Sundays?', 'We are open Sunday mornings for urgent visits.']],
    hours: 'Mon–Sat 9:00 am – 8:00 pm · Sun 9:00 am – 1:00 pm',
  }),
  dental: (n, c) => ({
    cta: 'Book a check-up',
    hero: { eyebrow: c ? `Modern dental care in ${c}` : 'Modern dental care', title: 'Healthy smiles, painless treatment', subtitle: `${n} offers gentle dentistry with the latest equipment, from routine cleaning to implants and aligners.`, badges: ['Painless treatment', 'Digital X-ray', 'EMI available'] },
    stats: [{ value: '10+', label: 'Years experience' }, { value: '5,000+', label: 'Smiles' }, { value: '4.9★', label: 'Rating' }, { value: '0%', label: 'EMI options' }],
    services: [['tooth', 'Cleaning & polishing', 'Remove stains and tartar in one comfortable visit.', '₹999'], ['shield', 'Root canal', 'Single-sitting, pain-free RCT with rotary tools.', '₹4,500'], ['smile', 'Clear aligners', 'Straighten teeth invisibly with custom aligners.', ''], ['sparkle', 'Teeth whitening', 'Brighter smile in under an hour.', '₹6,000'], ['star', 'Dental implants', 'Permanent, natural-looking replacement teeth.', ''], ['user', 'Kids dentistry', 'Friendly care that children are not scared of.', '']],
    about: 'We believe a dental visit should feel calm. Every treatment is explained with photos before we start, prices are shared upfront, and sterilisation follows hospital-grade protocols.',
    points: ['Hospital-grade sterilisation', 'Upfront transparent pricing', 'Digital X-ray, low radiation', 'Weekend appointments'],
    steps: [['Book a check-up', 'Pick a time online.'], ['Get a clear plan', 'See photos and a written cost estimate.'], ['Smile again', 'Comfortable treatment and follow-up.']],
    reviews: [['My root canal was literally painless. Highly recommend!', 'Karthik V.', 'Patient'], ['They showed me photos of every step. Super transparent.', 'Meera J.', 'Patient'], ['Took my 6-year-old, and she wants to go back!', 'Sunil P.', 'Parent']],
    faq: [['Is root canal painful?', 'With modern anaesthesia and rotary tools, most patients feel no pain.'], ['Do you offer EMI?', 'Yes, 0% EMI is available on treatments above ₹10,000.'], ['How often should I get a cleaning?', 'Every 6 months for most people.']],
    hours: 'Mon–Sat 10:00 am – 8:30 pm · Sun by appointment',
  }),
  salon: (n, c) => ({
    cta: 'Book a slot',
    hero: { eyebrow: c ? `Unisex salon & spa in ${c}` : 'Unisex salon & spa', title: 'Look good. Feel even better.', subtitle: `${n} is where expert stylists, premium products and a relaxing space come together. Walk in tired, walk out glowing.`, badges: ['Premium products', 'Hygienic tools', 'Bridal specialists'] },
    stats: [{ value: '6+', label: 'Expert stylists' }, { value: '20k+', label: 'Happy clients' }, { value: '4.8★', label: 'Rating' }, { value: '100%', label: 'Sanitised kits' }],
    services: [['scissors', 'Haircut & styling', 'Cuts, blow-dry and styling for every look.', 'from ₹399'], ['sparkle', 'Hair colour & spa', 'Global colour, highlights and keratin treatments.', 'from ₹1,499'], ['smile', 'Facials & skin', 'Glow facials, clean-ups and D-tan.', 'from ₹899'], ['heart', 'Bridal makeup', 'Trial, engagement and wedding-day looks.', 'from ₹14,999'], ['leaf', 'Spa & massage', 'Relaxing body massage and aromatherapy.', 'from ₹1,999'], ['star', 'Nails', 'Manicure, pedicure and nail art.', 'from ₹499']],
    about: 'Our stylists train every quarter on new trends, and we only use brands we would use on ourselves. Every client gets a fresh, sealed kit.',
    points: ['L’Oréal & Kérastase products', 'Fresh sealed kits for every client', 'Separate bridal suite', 'Free consultation'],
    steps: [['Choose a service', 'Browse and pick what you need.'], ['Book a time', 'Get a confirmed slot on WhatsApp.'], ['Relax', 'We take care of the rest.']],
    reviews: [['Best haircut I’ve had in years. They understood exactly what I wanted.', 'Sneha K.', 'Client'], ['My bridal makeup lasted the whole day and looked natural in photos.', 'Divya R.', 'Bride'], ['Super clean and relaxing. The head massage is a must.', 'Arjun T.', 'Client']],
    faq: [['Do I need to book in advance?', 'Weekends fill up fast, so booking is recommended.'], ['Do you do home bridal services?', 'Yes, for bridal and party makeup.'], ['Which products do you use?', 'Professional brands only, and you can always ask.']],
    hours: 'Every day 10:00 am – 9:00 pm',
    pricing: [['Essential', '₹999', 'Haircut + wash + blow-dry'], ['Glow', '₹2,499', 'Haircut + facial + head massage'], ['Bridal', '₹14,999', 'Trial + wedding-day makeup + hair']],
  }),
  coach: (n, c) => ({
    cta: 'Book a free call',
    hero: { eyebrow: 'Clarity. Confidence. Results.', title: 'Get unstuck and grow faster, with a plan that fits you', subtitle: `${n} helps professionals and founders turn big goals into weekly actions, with honest feedback and steady accountability.`, badges: ['Free 20-min call', '1:1 sessions', 'Online worldwide'] },
    stats: [{ value: '300+', label: 'Clients coached' }, { value: '92%', label: 'Hit their goal' }, { value: '8 yrs', label: 'Experience' }, { value: '4.9★', label: 'Rating' }],
    services: [['target', '1:1 coaching', 'Weekly sessions focused on your biggest goal.', ''], ['briefcase', 'Career transitions', 'Plan, prepare and land your next role.', ''], ['users', 'Team workshops', 'Leadership and communication for teams.', ''], ['book', 'Online program', 'A self-paced course with live Q&A.', '']],
    about: 'I spent a decade in corporate leadership before becoming a certified coach. I work with a small number of clients so each one gets real attention.',
    points: ['ICF-certified coach', 'Ex-corporate leader', 'Sessions in English & Hindi', 'WhatsApp support between sessions'],
    steps: [['Free discovery call', 'We talk about where you are and where you want to be.'], ['Your 90-day plan', 'Clear goals and weekly actions.'], ['Weekly sessions', 'Accountability, feedback and progress.']],
    reviews: [['I got promoted within 4 months of starting. The weekly structure changed everything.', 'Nikhil A.', 'Product manager'], ['Practical, kind and very honest. Worth every rupee.', 'Fatima Z.', 'Founder'], ['The team workshop was the best we have done.', 'Rohan G.', 'Engineering lead']],
    faq: [['Is the first call really free?', 'Yes, 20 minutes, no obligation.'], ['Are sessions online?', 'Yes, on Zoom or Google Meet.'], ['How long is a program?', 'Most clients start with 12 weeks.']],
    hours: 'Mon–Sat, by appointment',
    pricing: [['Starter', '₹4,999', '2 sessions / month'], ['Growth', '₹11,999', '4 sessions + WhatsApp support'], ['Team', 'Custom', 'Workshops for teams']],
  }),
  realestate: (n, c) => ({
    cta: 'Book a site visit',
    hero: { eyebrow: c ? `Homes & investments in ${c}` : 'Homes & investments', title: 'Find the right home, without the runaround', subtitle: `${n} shows you verified properties that match your budget, handles paperwork and negotiates for you.`, badges: ['RERA verified', 'Free site visits', 'Loan assistance'] },
    stats: [{ value: '1,200+', label: 'Families moved' }, { value: '₹500 Cr+', label: 'Deals closed' }, { value: '60+', label: 'Projects' }, { value: '15 yrs', label: 'Local expertise' }],
    services: [['home', 'Buy a home', 'Flats, villas and plots matched to your budget.', ''], ['key', 'Rent / lease', 'Verified rentals with clear agreements.', ''], ['chart', 'Investment advice', 'Locations with the best rental yield and growth.', ''], ['briefcase', 'Home loans & legal', 'Loan tie-ups and document checks.', '']],
    about: 'We are a local team that knows every street. We only list RERA-registered projects and verified resale homes, and we stay with you until registration.',
    points: ['RERA registered agent', 'Only verified listings', 'Bank loan tie-ups', 'No hidden charges'],
    steps: [['Tell us what you need', 'Budget, area and must-haves.'], ['Visit shortlisted homes', 'Free guided site visits.'], ['Close with confidence', 'Negotiation, loan and paperwork handled.']],
    reviews: [['They found us a 3BHK within our budget in two weeks.', 'Venkat & Lakshmi', 'Home buyers'], ['Honest advice, even when it meant a smaller commission.', 'Arvind K.', 'Investor'], ['Paperwork was smooth and fast.', 'Shabnam H.', 'NRI buyer']],
    faq: [['Do you charge buyers?', 'For new projects, our service is free for buyers.'], ['Can NRIs buy through you?', 'Yes, we handle virtual tours and power of attorney.'], ['Do you help with loans?', 'Yes, with all major banks.']],
    hours: 'Every day 9:30 am – 7:30 pm',
  }),
  agency: (n, c) => ({
    cta: 'Get a free audit',
    hero: { eyebrow: 'Growth marketing for ambitious brands', title: 'More leads. Less guesswork.', subtitle: `${n} runs ads, SEO, websites and email that actually bring customers, with weekly reports you can understand.`, badges: ['Google Partner', 'Meta ads experts', 'Monthly contracts'] },
    stats: [{ value: '120+', label: 'Brands grown' }, { value: '3.4x', label: 'Average ROAS' }, { value: '₹20 Cr+', label: 'Ad spend managed' }, { value: '48 hr', label: 'Launch time' }],
    services: [['megaphone', 'Performance ads', 'Google, Meta and LinkedIn campaigns tuned for leads.', ''], ['chart', 'SEO', 'Rank for the searches your customers make.', ''], ['bolt', 'Websites & landing pages', 'Fast pages built to convert.', ''], ['mail', 'Email & WhatsApp', 'Automated follow-ups that close deals.', ''], ['camera', 'Content & social', 'Reels, posts and creatives every week.', ''], ['target', 'Strategy', 'Positioning and funnels that make sense.', '']],
    about: 'We are a small senior team. No juniors learning on your budget, no lock-in contracts, and a report every Monday showing exactly what your money did.',
    points: ['Senior team only', 'No lock-in', 'Weekly plain-English reports', 'Transparent ad spend'],
    steps: [['Free audit', 'We review your ads, site and funnel.'], ['90-day plan', 'Clear targets and budget.'], ['Launch & grow', 'Weekly tests and reports.']],
    reviews: [['Leads went from 40 to 210 a month in one quarter.', 'Deepak S.', 'Founder, EdTech'], ['Finally an agency that explains numbers simply.', 'Aisha M.', 'Marketing head'], ['Our new landing page doubled conversions.', 'Vivek R.', 'D2C brand']],
    faq: [['Is there a minimum contract?', 'No, we work month to month.'], ['What budget do I need?', 'Most clients start at ₹30,000/month ad spend.'], ['How soon will I see results?', 'Ads usually show results in 2–4 weeks; SEO in 3–6 months.']],
    hours: 'Mon–Fri 10:00 am – 7:00 pm',
    pricing: [['Starter', '₹24,999/mo', 'One channel + reports'], ['Growth', '₹49,999/mo', 'Ads + SEO + landing pages'], ['Scale', 'Custom', 'Full-funnel team']],
  }),
  local: (n, c) => ({
    cta: 'Contact us',
    hero: { eyebrow: c ? `Proudly serving ${c}` : 'Proudly local', title: `Welcome to ${n}`, subtitle: 'Quality service, fair prices and people who care. Tell us what you need and we will get back within the hour.', badges: ['Fast response', 'Fair prices', 'Trusted locally'] },
    stats: [{ value: '10+', label: 'Years' }, { value: '2,000+', label: 'Customers' }, { value: '4.8★', label: 'Rating' }, { value: '1 hr', label: 'Reply time' }],
    services: [['star', 'Our main service', 'What we do best, done right the first time.', ''], ['clock', 'Quick jobs', 'Small requests handled the same day.', ''], ['shield', 'Guaranteed work', 'If something is not right, we fix it.', '']],
    about: 'We are a family-run business that has grown by word of mouth. Most of our customers come back, and bring their friends.',
    points: ['Family run', 'Honest pricing', 'Same-day service', 'Cash, UPI & cards'],
    steps: [['Tell us what you need', 'Call, WhatsApp or use the form.'], ['Get a quote', 'Clear price before we start.'], ['Job done', 'Fast and tidy.']],
    reviews: [['Quick, polite and fairly priced.', 'Ramesh B.', 'Customer'], ['They came the same day. Will call again.', 'Kavya N.', 'Customer'], ['Very trustworthy people.', 'Imran S.', 'Customer']],
    faq: [['Which areas do you serve?', 'We serve the city and nearby areas.'], ['How do I pay?', 'Cash, UPI and cards.']],
    hours: 'Mon–Sat 9:00 am – 7:00 pm',
  }),
};

export function templateSite(niche, facts = {}) {
  const id = NICHES[niche] ? niche : 'local';
  const n = facts.name || { clinic: 'CareFirst Clinic', dental: 'BrightSmile Dental', salon: 'Glow Studio', coach: 'Momentum Coaching', realestate: 'Keystone Realty', agency: 'Sample Agency', local: 'Your Business' }[id];
  const c = facts.city || '';
  const k = COPY[id](n, c);
  const sections = [
    nav(n, k.cta),
    { type: 'hero', props: { variant: 'split', ...k.hero, cta: { label: k.cta, href: '#contact' }, cta2: { label: 'See services', href: '#services' } } },
    { type: 'stats', props: { items: k.stats } },
    { type: 'features', props: { title: id === 'agency' ? 'What we do' : 'Our services', subtitle: 'Clear prices, no surprises.', items: k.services.map(([icon, title, text, price]) => ({ icon, title, text, price })) } },
    { type: 'about', props: { title: `Why people choose ${n}`, text: k.about, points: k.points } },
    { type: 'steps', props: { title: 'How it works', items: k.steps.map(([title, text]) => ({ title, text })) } },
    { type: 'testimonials', props: { title: 'What people say', items: k.reviews.map(([quote, name, role]) => ({ quote, name, role })) } },
  ];
  if (k.pricing) sections.push({ type: 'pricing', props: { title: 'Simple pricing', subtitle: 'Pick what suits you.', plans: k.pricing.map(([name, price, f], i) => ({ name, price, period: '', features: f.split(' + '), cta: k.cta, featured: i === 1 })) } });
  sections.push(
    { type: 'faq', props: { title: 'Questions, answered', items: k.faq.map(([q, a]) => ({ q, a })) } },
    { type: 'cta', props: { title: `Ready when you are`, subtitle: 'It takes less than a minute to get started.', button: { label: k.cta, href: '#contact' } } },
    { type: 'contact', props: { title: 'Get in touch', subtitle: 'Leave your details and we will call you back.', phone: facts.phone || '', whatsapp: facts.phone || '', email: '', address: c, hours: k.hours, form: true, button: k.cta } },
    footer(n, c),
  );
  return {
    name: n,
    niche: id,
    theme: { primary: NICHES[id].primary, accent: NICHES[id].accent, font: NICHES[id].font, mode: NICHES[id].mode, radius: 'soft' },
    pages: [{ title: 'Home', slug: '', seo: { title: `${n}${c ? ' | ' + NICHES[id].label + ' in ' + c : ''}`, description: k.hero.subtitle.slice(0, 160) }, sections }],
  };
}
