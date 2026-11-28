# AIdentify front door + dashboard reskin: design brief

## What we studied (Nov 29, 2026)
| Product | Pattern we kept | Pattern we skipped |
|---|---|---|
| Emergent (emergent.sh) | One centred question ("Describe your idea"), auth right after the prompt, floating product previews, 3 short steps, FAQ | Huge testimonial carousel repeated 4x |
| Lovable (lovable.dev) | "Build something …" headline + one big prompt box, example chips under it, warm gradient glow, templates/gallery, minimal nav | Enterprise case studies wall |
| Bolt.new | Dark hero with a single glow, prompt box with attach + send, category chips (Website/App/…), "or start from" row | Neon blue everywhere |
| v0 / Grok / Claude | Calm neutral canvas, the input is the hero, chips that fill the box, keyboard first (Enter to send) | Dev-tool jargon |

Shared pattern: **the input is the page**. Headline ≤ 7 words, one sub-line, one prompt box, 4–6 chips, then a short proof row, 3 steps, a few templates, pricing link, FAQ, footer. Sign-in comes *after* the visitor has typed something, so the prompt is kept and the work starts the moment they land in the app.

## What makes ours distinct
- **"Dusk over the city" aurora.** Indigo from the AIdentify mark, violet, a sky-blue edge and one small **marigold ember** (a nod to India, used only as a highlight). Nobody in the set uses indigo + marigold.
- Business outcomes, not apps: chips say *Clinic bookings*, *Salon appointments*, *Coach discovery calls*, *Broker site visits*, *Agency leads*.
- A **"what you get" strip under the box** (Landing page · AI chat widget · Lead CRM · WhatsApp follow-ups) so a small-business owner knows it's more than a website.

## Palette (tokens live in `theme.css`, prefix `--ai-`)
| Token | Light | Dark | Use / contrast |
|---|---|---|---|
| `--ai-bg` | `#F7F7FB` | `#0B0B14` | page |
| `--ai-surface` | `#FFFFFF` | `#13131F` | cards, inputs |
| `--ai-surface-2` | `#F1F1F8` | `#1B1B2A` | hover, soft fills, nav current |
| `--ai-line` | `#E4E4EF` | `rgba(255,255,255,.10)` | borders |
| `--ai-ink` | `#14142B` | `#F4F4FA` | text (16.9:1 / 17.4:1) |
| `--ai-ink-2` | `#4A4B65` | `#B4B5C8` | secondary text (8.4:1 / 9.7:1) |
| `--ai-ink-3` | `#646580` | `#8E8FA6` | hints (5.6:1 / 6.0:1) |
| `--ai-primary` | `#4F46E5` | `#7C74FF` | buttons, links, focus (white on #4F46E5 = 6.3:1; #0B0B14 on #7C74FF = 5.5:1) |
| `--ai-primary-hover` | `#4338CA` | `#958EFF` | |
| `--ai-primary-soft` | `#EEEDFF` | `rgba(124,116,255,.16)` | selected nav, chips |
| `--ai-violet` | `#8B5CF6` | `#A78BFA` | gradient stop |
| `--ai-sky` | `#0EA5E9` | `#38BDF8` | gradient stop, info |
| `--ai-marigold` | `#F5A524` | `#FFB224` | ember highlight only (never body text on white) |
| `--ai-success` | `#0E8F62` | `#34D399` | |
| `--ai-warn` | `#B45309` | `#FBBF24` | |
| `--ai-danger` | `#C4302B` | `#F87171` | |
| `--ai-grad` | `linear-gradient(120deg,#4F46E5,#8B5CF6 55%,#0EA5E9)` | same, lighter stops | primary CTA, logo word "AI" |

## Type
- Display: **Geist** 600 (already loaded by the workplace), tight tracking −0.03em.
- UI/body: **Inter** 400/500/600 (already used by the dashboard). One request to Google Fonts, `display=swap`.
- Scale (mobile → desktop, `clamp`): Hero 36→64px / 1.05 · H2 26→40px · H3 18–20px · Body 16px / 1.55 (never below 16px in inputs, so iOS does not zoom) · Small 13.5px.

## Shape, depth, motion
- Radius: `--ai-r-sm 10px` (buttons, inputs) · `--ai-r 14px` (cards) · `--ai-r-lg 24px` (prompt box, pricing cards) · pills `999px`.
- Shadows: `--ai-shadow-sm 0 1px 2px rgba(20,20,43,.06)` · `--ai-shadow 0 10px 30px -12px rgba(20,20,43,.18)` · `--ai-glow 0 0 0 1px rgba(79,70,229,.28), 0 24px 70px -20px rgba(79,70,229,.55)` (prompt box focus).
- Motion: 150 ms ease-out for hover/press; aurora drifts over 18 s; chips fade-up 40 ms apart. Everything stops under `prefers-reduced-motion`.

## Components
- **Prompt box**: textarea (auto-grow, 3 rows on mobile), placeholder rotates through examples, footer row with "what you get" tags and a round gradient send button (44 px tap target). Enter sends, Shift+Enter new line. Empty submit shakes gently and focuses.
- **Chips**: pill buttons with an emoji-free line icon; clicking fills the box (doesn't submit) so people can edit.
- **Buttons**: primary (gradient/indigo, white text), secondary (surface + line), ghost. Min height 44 px.
- **Inputs**: 16px text, 10px radius, 1px line, focus ring `0 0 0 3px var(--ai-primary-soft)` + primary border.
- **Cards**: surface, 1px line, 14px radius, soft shadow.
- **Focus**: visible 2px primary outline offset 2px on every interactive element.

## Accessibility & mobile-first
- Designed at 390 px first; one column until 760 px. Tap targets ≥ 44 px. No horizontal scroll.
- AA contrast on all text pairs above; the marigold is decorative only.
- Skip link, landmarks, labelled prompt (`<label class="sr-only">`), `aria-live` for the "saved, taking you to sign up" status.
- No heavy images on the landing: the product previews are CSS mock cards, so it loads fast on 4G.

## Dashboard rule
Only colours, fonts, button/input styling and small spacing polish. Every page keeps its own variable names (`--primary`, `--accent`, `--acc`, `--ink` …) but they now point at the shared `--ai-*` tokens, so any new screen (e.g. the credits/recharge screens on `feat/auto-model-router-credits`) inherits the theme by using the existing variables. No markup, nav, labels or flows change.
