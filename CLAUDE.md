# Enkel Webb — project context for Claude Code

Owner: Oliver Wass (enskild firma, Sweden). Works in both Swedish and English.
All customer-facing copy is in **Swedish**. Keep it that way.

## What this is

Enkel Webb sells ready-made static website templates to small Swedish hair salons (frisörer) that have no website, or only a Bokadirekt page.

- Two packages, one-time payment, no ongoing obligations after delivery:
  - **Grundpaket — 3 000 kr**: one-page site (hero, about, services, booking CTA, contact/hours), 1 change round
  - **Premiumpaket — 5 000 kr**: same plus gallery, team, reviews, Google Maps, 2 change rounds
  - **Publiceringshjälp — +500 kr** (optional): Oliver uploads the finished site to the customer's hosting
- Delivery: customer gets a .zip of plain HTML/CSS files plus `leveransguide.html`. Files are handed over only after full payment (invoice, 14 days). A preview is sent before payment.
- Customer is responsible for domain, hosting, and upload unless they buy Publiceringshjälp.
- Booking is just a link to the salon's own Bokadirekt page. No booking system is built.

## Sales flow

1. Oliver finds salons without a site and **calls them himself** (script: `samtalsmanus.md`). An AI caller bot was ruled out: Swedish marketing law requires prior consent for fully automated sales calls, and EU AI Act Art. 50 requires disclosing AI. Do not build one.
2. Oliver sends the two demo templates (mall1 / mall2).
3. Customer fills in an order form and accepts the terms.
4. Oliver customises the template, sends a preview, then an invoice, then the .zip after payment.

## Infrastructure

- **GitHub:** private repo `enkelwebb/enkelwebb-demo`, branch `main`
- **Hosting:** Cloudflare Workers (static assets), Worker name `enkelwebb`, fallback URL `enkelwebb.oliverwass0.workers.dev`
- **Domain:** `enkelwebben.se` (registered at Loopia, nameservers at Cloudflare: `jacob.ns.cloudflare.com`, `janet.ns.cloudflare.com`). It is attached as a *Custom domain* on the Worker.
  - Do **not** add manual A records for the root or www. The Worker's custom domain manages its own DNS record. Auto-imported Loopia A records previously broke routing and were deleted.
- **Form backend:** our own Worker, `POST /api/order` (`src/orders.js`), saved in D1 and shown in the admin tab Beställningar (2026-12-18, card ew-legal A; replaced Formspree, which stored in the US without a DPA). Atlas's hourly check reads `/api/stats/orders` (counts only, STATS_TOKEN) and pushes Oliver when a new one arrives.
- **Deploy:** Cloudflare builds from Git. Build command: none. Deploy command: `npx wrangler deploy`.
- **Worker code (since 2026-12-06):** `src/worker.js` runs only for `/admin*` and `/api/*` (`run_worker_first` in `wrangler.jsonc`); every other path is served as a static file. It needs the D1 database `enkelwebb-admin` (binding `DB`, auto-provisioned by `wrangler deploy`) and the secret `ADMIN_PASSWORD` (at least 12 characters, set in the Cloudflare dashboard, never in the repo). The nightly cron (`17 3 * * *`) deletes old visitor salts, hits older than 400 days, hits on demo pages that no longer exist (plan C6) and old login failures, and prunes the call list (`RETENTION_SQL` in `src/leads.js`, tested in `tests/leads.test.mjs`): after 6 months with no activity, salons with no order, no interest and no upcoming follow-up are deleted with their calls; ones marked do-not-call, not interested, has-site or wrong keep only name, phone and town so they aren't called again. The privacy page promises this.
- No build step, no framework, no dependencies. Plain HTML/CSS/JS, inline page styles and scripts. Fonts and photos are self-hosted in `fonts/` and `img/`; shared font rules live in `fonts/fonts.css`. Font licences are kept beside each family, and photo sources are listed in `img/CREDITS.md`.
- **Trade templates (2026-12-17):** `mall3.html` (electricians) `mall3-vvs.html` (plumbers) and `mall3-maleri.html` (painters), same markup with own texts and photos, are kept in step: a design change to one goes into the other too. `src/demo.js` renderTradesDemo swaps the shared sample facts on both and throws if a pattern stops matching (tests in `tests/demo.test.mjs`).

## Files

| File | Purpose |
|---|---|
| `index.html` | Company landing page (was `enkel-webb.html`). Hero, how it works, template gallery (CSS-drawn previews), pricing, contact + button to the public order form |
| `mall1.html` | Demo template 1 (Grundpaket). Fictional "Salongen Strand", dark/gold theme |
| `mall2.html` | Demo template 2 (Premiumpaket). Fictional "Atelier Hår", light sand/terracotta theme, with team, gallery, reviews, Maps |
| `enkel-webb-formular-public.html` | Order form linked from the website. Blank, customer fills in everything |
| `enkel-webb-formular.html` | Same form, but prefilled from URL params (`namn, telefon, adress, epost, instagram, facebook`). Oliver sends these links privately |
| `lankgenerator.html` | Internal tool that builds the prefilled link for the private form. Not deployed (`.assetsignore`); open locally |
| `leveransguide.html` | Upload guide included in every customer .zip |
| `samtalsmanus.md` | Cold-call script (not code) |
| `src/worker.js` | Worker: admin login (HMAC-signed `__Host-` cookie, 8 failed logins per 15 min per IP), JSON API under `/api/admin/`, cookie-free visitor counter at `/api/hit`, nightly cleanup |
| `src/leads.js` | Lead logic shared by the Worker and tests: phone normalisation, chain detection, website check (dead / parked / Bokadirekt-only / social-only / old / not mobile-friendly), domain guessing, score 0–100 |
| `src/admin.html` | The admin app at `enkelwebben.se/admin`: Översikt, Ring (one salon at a time), Lista, Hitta salonger (Google or OpenStreetMap), Besökare. Inline JS runs under a nonce CSP, so no inline event handlers |
| `src/login.html` | Login page |
| `tests/leads.test.mjs` | `node tests/leads.test.mjs` — offline checks of `src/leads.js` |
| `src/scb.js` | SCB business register import: one page of 1000 companies per call, filtered in memory (`scbKeep`), only AB/HB/KB salons without opt-out blocks are stored |
| `tests/demo-views.test.mjs` | `node tests/demo-views.test.mjs` — demo pages keep the cookie-free counter (path `/demo/<slug>`): views per lead in the admin, left out of the site's own visitor numbers, deleted with the demo |
| `tests/scb.test.mjs` | `node tests/scb.test.mjs` — the real Worker router on in-memory SQLite with a fake SCB/Google server: `scb/page` filters, duplicates, opt-outs after import, `google/findsite` (ID-only mask, caps) |
| `tests/security.test.mjs` | `node tests/security.test.mjs` — security review EW-SEC (2026-12-23): login and order limits count IPv6 per /64, public request bodies are read only up to their cap, the visitor counter takes at most 30 a minute per connection, logout only from the site, demo pages can't be framed, CSV formulas after a tab are defused |
| `src/mailhost.js` | Mail-host check before a first mail (EW-MXGATE, 2026-12-23): DNS over HTTPS (`cloudflare-dns.com`, `DNS_API_BASE` overrides it in local tests) holds a company whose address's domain does not exist, has a null MX or has no MX and no A/AAAA; only an A record passes (implicit MX). Cached on the lead rows (`mail_host`, `mail_host_at`: 30 days found, 7 days held). The DNS service failing = fail open, logged, pick marked `mail_host: 'okänd ...'` |
| `tests/mailhost.test.mjs` | `node tests/mailhost.test.mjs` — the DNS answers that hold or pass, fail open, the cache's age and the send gate's reason (fake DNS; hand-send and send-job paths in `handsend.test.mjs` section 10 and `send-queue.test.mjs` section 11) |

## Order form behaviour (both versions share the code)

- Live preview panel on the right, themed by style / colour / font choices.
- Premium-only sections (extended text, team, reviews) are greyed and locked until Premiumpaket is chosen. Typed input must survive switching package.
- `updateTotalPrice()` computes base price + 500 kr if publiceringshjälp is chosen, and shows/hides `#pub-row` in the order summary.
- `validateForm()` blocks submit unless required fields are filled, at least one of phone/e-mail is given, and checkboxes `cb1`, `cb2`, `cb3` are checked.
- `applyPackage()` handles the package switch (locks/unlocks premium sections with `inert`). `?paket=premium` or `?paket=grund` in the URL preselects a package (used by the "Beställ" buttons on `index.html` and by `lankgenerator.html`).
- All user input shown in the preview goes through `esc()`. Keep it that way: the private form takes values from URL params, so unescaped `innerHTML` would be an XSS hole.
- **Submission is AJAX** (`submitOrder()`): `fetch` to the Formspree `action` with `Accept: application/json`, urlencoded body. Success hides the form and shows `#form-success` ("Tack för din beställning! Vi har mottagit dina uppgifter och återkommer via e-post."). Failure shows a Swedish message in `#form-status` and keeps the input. If Formspree answers with a captcha error, the form falls back to a normal POST so the order still arrives.
- `_replyto` is set from `epost` at submit (left out when empty) so Oliver can reply to the customer straight from the inbox.
- Spam protection: honeypot field `_gotcha` (free on Formspree) plus Formspree's own filtering. No paid Formspree features are used.
- **No file uploads.** Images and logo are sent separately by e-mail after the order; the form has an optional `bildlank` field (Drive/Dropbox) and a `bilder` choice. Do not reintroduce `<input type="file">`: Formspree's free plan does not accept files.
- Wording: the form addresses the customer as "du"; the formal terms in `#sec-legal` use "beställaren". The terms and GDPR text are identical in both forms.
- Price inputs get " kr" appended on blur. Services repeater has a duration dropdown (5-minute steps).
- Fields sent with every submission besides the visible ones: `datum`, `villkorsversion`, `_subject`, `paket`, `pris` (base price), `totalpris` (incl. publiceringshjälp), and the consent checkboxes `villkor_godkanda`, `bestallning_bekraftad`, `gdpr_godkand`, `kontakt_godkand` (value `ja`).
- Opening hours are sent as `oppnar_<dag>`, `stanger_<dag>`, `stangt_<dag>` with `mandag` … `sondag`.
- **`villkorsversion` is currently `v1.4 — 2026-12-22`** (v1.4: changes after delivery cost 300 kr per occasion, our own mistakes stay free, included change rounds unchanged; Oliver chose A on card ew-mail-vs-site, 2026-12-22. v1.3: the included change rounds belong to the preview, before the files are delivered, and our own mistakes are fixed free; Oliver chose A on card ew-terms-change-round, 2026-12-22. v1.2: GDPR text names contract + bookkeeping as the legal basis instead of consent). If the terms text in `#sec-legal` changes, bump this in *both* forms.

## Known issues / TODO (in priority order)

Status checked against the repo on 2026-12-02.

1. ~~Formspree ID~~ — done. Both forms post to `https://formspree.io/f/mkokoolj`. Oliver should send one test order and confirm it reaches `enkelwebb@outlook.com`. Do not change the `action` without asking.
2. ~~File uploads~~ — removed 2026-12-02 at Oliver's request (no paid Formspree). Images/logo by e-mail, optional link field.
3. **Phone number:** `index.html` and `leveransguide.html` now use +46 72 213 26 87 (the number that was already displayed on `index.html`; the `tel:` link was a placeholder). Oliver to confirm. No Instagram link anywhere; add one only if Oliver wants it.
4. ~~`lankgenerator.html` `BASE_URL`~~ — done, now `https://enkelwebben.se/enkel-webb-formular.html`.
5. ~~Privacy of internal pages~~ — `lankgenerator.html` stays in the repo but is excluded from deploy via `.assetsignore`; Oliver opens it locally. `enkel-webb-formular.html` must stay public (customers open it) and has `noindex, nofollow`.
6. **Cloudflare shows "This project is disconnected from your Git account".** Check that pushes to `main` actually trigger a deploy; reconnect in Cloudflare if not. The repo has no `wrangler.toml`/`wrangler.jsonc`, so Cloudflare's own build settings decide what is served. `.assetsignore` lists files that must not be public (`.git`, all `*.md`, `lankgenerator.html`); verify after deploy that `https://enkelwebben.se/CLAUDE.md` and `/.git/config` return 404.
7. **`www.enkelwebben.se`** probably does not resolve. Add `www` as a second custom domain or a redirect to the apex.
8. **Demo template details:** verified in repo: Marcus Holm has a photo, no "Skrolla" text, and the Maps iframe is a generic embed for Kungsgatan 38, Stockholm (fine for a demo; replace per customer). Demo e-mail is now `hej@atelierhar.se` (ASCII).
9. ~~Verify repo is current~~ — done 2026-12-02. Present in both forms: `updateTotalPrice()`, `#pub-row`, `validateForm()` (wired via `onclick="return validateForm()"`), `villkorsversion` (then `v1.0 — 2026-04-15`), hidden fields `datum`, `_subject`, and `paket`/`pris`. `samtalsmanus.md` is **not** in the repo (it is internal; it does not need to be).
10. ~~Missing polish~~ — done: favicon (inline SVG), meta description, Open Graph tags on `index.html`; meta description in both templates.
11. ~~Wording difference in the legal text~~ — done in v1.1: "du" in the form, "beställaren" in the terms, same text in both forms.
12. **VAT wording.** The incorrect sentence was removed in v1.1. Oliver's instruction: do **not** add any statement about VAT registration or VAT exemption until he has confirmed his status with Skatteverket. Possible future wording if he qualifies for the exemption (turnover under the threshold): "Samtliga priser anges i svenska kronor. Ingen moms tillkommer eftersom verksamheten är undantagen från momsplikt." Only add it on his say-so, and bump `villkorsversion`.
13. ~~Formspree's English thank-you page~~ — replaced by AJAX + Swedish confirmation. **After deploy, send one real test order** from `enkelwebben.se` and check that it reaches `enkelwebb@outlook.com` and that the Swedish confirmation shows (not Formspree's page). If Formspree's captcha is on, the fallback sends the customer to Formspree's page; turn the captcha off in the Formspree form settings to keep the Swedish confirmation.

## Conventions

- Swedish for all visible text. Short, plain sentences. No exaggerated sales language.
- Keep page-specific CSS + JS inline in each HTML file; shared fonts and photos live in `fonts/` and `img/`. No build tooling unless Oliver asks.
- Design language for the company site: warm beige background, near-black ink, dark green accent (`#3D5A45`), fonts Syne + Epilogue. Templates keep their own palettes.
- When customising a template for a customer: replace shop name, texts, services/prices, address, hours, phone, email, Instagram, images, Bokadirekt link, Maps embed; **delete the `.demo-banner` element** (the nav moves to the top by itself); set `<title>` without "DEMO"; update `<meta name="description">`; remove unused sections for Grundpaket. The footer year is set by JS (`.js-year`). **Delete the `<!-- STATISTIK … -->` script tag** at the end of the template (it only sends from enkelwebben.se, so a forgotten one does nothing, but customers should not ship it).
- Customer assets: use relative `fonts/fonts.css` and `img/` paths in templates and `leveransguide.html`. Every customer .zip must include `fonts/` and `img/` alongside the HTML, with only the files used by that template and the delivery guide. Keep the matching `@font-face` rules in the packaged `fonts/fonts.css`, include each used family's `OFL.txt`, and retain the relevant photo credits. Mall 1 uses Playfair Display, Barlow and Barlow Condensed; Mall 2 uses Tenor Sans and Jost; the delivery guide uses Syne and Epilogue. Put replacement customer photos in `img/` and update their local paths.
- Do not weaken or reword the legal text (what is included / not included, change rounds, payment terms, GDPR note) without asking Oliver, and bump `villkorsversion` if it changes. This text is not legal advice and has not been reviewed by a lawyer or accountant. Invoices must meet Skatteverket requirements (this is handled outside the repo).
- Ask before pushing anything that changes pricing, terms, or the form's `action`.


## Readiness review — 2026-12-04

See `READINESS.md` for current deployment blockers and verification. Production was still serving v1.0 despite main containing v1.1; Formspree delivery was tested and Oliver confirmed receipt. VAT remains undecided at Oliver's request. `wrangler.jsonc` now declares the existing static Worker and `.assetsignore` is a public-file allowlist. Forms now collect an optional booking URL, validate inside the submit handler, clear order confirmation after price-option changes, and use an honest network-failure message. Run `node tests/forms.test.cjs` for offline regression checks. Demo noindex tags must be removed when creating a real customer's production site.


## Admin and lead tool — 2026-12-06

- Salons come from OpenStreetMap (`shop=hairdresser`, optional `shop=barber`) via Overpass, queried **from the browser** in the admin (keeps Worker CPU low; Overpass allows CORS). Since 2026-12-07 Google Places is the main source (see the section below); OSM stays as a free fallback. Bokadirekt is not scraped; it is detected when a salon's own site links to it or its listed website is a Bokadirekt page, otherwise Oliver checks with the Bokadirekt button before calling.
- Chain signals: built-in list in `src/leads.js`, `brand:wikidata` in OSM, the `blocklist` table (filled when Oliver marks a salon as Kedja), the same website host in two towns (shared builder hosts excluded via `isSharedHost`), and the same name in 3+ towns (only flagged as unsure).
- "Fel i listan" reasons (`wrong_reason`) and the Listans kvalitet table on Översikt are the feedback loop for improving the tool. Export CSV gives all labelled rows.
- Visitor stats: `sendBeacon('/api/hit')` from `index.html`, both forms (event `order` on success) and the demo templates; `tel:`/`mailto:` clicks are events. No cookies. Visitor id = SHA-256 of a random per-day salt + IP + user agent, truncated; the salt is deleted after a day. Logged-in admin visits and bots are not counted. The privacy notice should mention this before it is finalised (Oliver's decision; legal text untouched).
- Local test: `npx wrangler dev --local --var ADMIN_PASSWORD:<12+ chars>` then open `http://127.0.0.1:8787/admin`.

## Google Places as lead source — 2026-12-07

Oliver wanted Google data and **only for free**. He accepted a card on the Google account on the condition that the tool is hard-capped.
- Places API (New), key in the Worker runtime secret `GOOGLE_MAPS_KEY` (never in the repo). The Worker proxies `/api/admin/google/{status,areas,search,details,import,verify,area}`, so the key never reaches the browser.
- **Free-only caps** (`G_LIMITS` in `src/worker.js`): 32 per day and 900 per month for each of `search` (Text Search Enterprise) and `details` (Place Details Enterprise). Google's free cap is 1,000 per month per Enterprise SKU. Counters live in D1 `google_usage`, keyed by US Pacific day/month (Google's billing clock). A request is refused *before* calling Google when a cap is reached; failed Google calls are given back. Do not raise these limits or add fields that change the SKU (reviews, photos, ratings, etc. in `GOOGLE_FIELDS`) without asking Oliver. README tells him to set the same per-day quota (32) in Google Cloud as a second stop.
- **Google terms: only the place ID may be stored.** Google rows (`source='google'`) keep `name=''`, no phone/website/address/coords; `norm_name` and `web_host` are salted hashes (`g:…`) so chain detection still works; `has_phone` replaces the stored number for scoring. Name, phone, address and website live only in the browser (`S.live`, filled by search, area reload or a details call) and are sent back only transiently for the site check (`google/verify`) and chain blocklisting (`live_name`, `live_website`). Don't add code that persists them. URLs the site check finds on its own (guessed domains, Bokadirekt links on the salon's site) may be stored; Google's `websiteUri` is not. Show "Google Maps" attribution where Google data is shown.
- Area search: the browser gets the kommun/län bounding box from Nominatim (OSM), then Text Search with `includedType` `hair_salon` (optionally `barber_shop`) and `locationRestriction` rectangles. A full first page in a large tile splits it in four at the median of the found salons. Leaf tiles and unfinished tiles are saved in `google_areas` so a search can resume and an area can be reloaded cheaply.
- Import replaces an *untouched* OSM/manual row for the same salon (same phone, or same name in the same town); a row Oliver has already worked on is kept and the Google one is skipped. Google `primaryType` other than hair/barber sets `unsure`.
- Local test with a fake Google: `--var GOOGLE_MAPS_KEY:test-key --var GOOGLE_API_BASE:http://127.0.0.1:<port>` (the base URL override exists only for tests).

## Call results and the e-mail queue — 2026-12-09

- After "Svarade", Oliver picks **one result** (`outcome` column): `not_interested`, `email_info` (not interested now, OK to e-mail), `interested`, `callback`, `ordered`, `has_site`, `no_contact`. `outcomePatch()` in `src/admin.html` maps it onto the older fields (`interested`, `email_ok`, `ordered`, `do_not_call`, `follow_up`, `wrong_reason='has_site'`) so stats and the queue keep working.
- Oliver's rule: **a salon that answered is never called again** unless the result is `callback` (they asked for a new call; sets `follow_up`). "Ring igen" is only shown for that choice.
- E-mail outcomes require an address. Those salons appear under **Att mejla** on Översikt (and the Lista filter "Att mejla") with a ready-made Swedish e-mail (`mailFor()`: demo links, prices, one-time payment, domain/hosting not included, +500 kr upload help, prefilled order form link). "Skickat" sets `emailed` (date). The e-mail text must stay consistent with the site's prices and terms; no VAT statements.
