# Enkel Webb — readiness review, 4 December 2026

## Confirmed on production
- The apex HTTPS site loads.
- A single clearly labelled test order was accepted by Formspree; Oliver confirmed receipt in the destination inbox.
- Both demo links load.
- The production domain serves an older release: terms v1.0, placeholder telephone href, obsolete upload option, missing SEO metadata, and the old English Formspree thank-you flow.
- www.enkelwebben.se returned ERR_NAME_NOT_RESOLVED.

## Changes prepared in this revision
- Explicit static-assets configuration for the existing Cloudflare Worker `enkelwebb`.
- Public-file allowlist, Swedish 404 page, robots.txt and sitemap.xml.
- Booking URL field in both order forms.
- Submission validation in the submit handler, timeout and honest error wording for uncertain receipt.
- Premium-only fields excluded from basic AJAX orders; typed values are retained in the page.
- Changing package or publishing option clears the order confirmation checkbox so the customer confirms the revised total.
- Accessible labels for repeated fields, telephone keyboard, form navigation home, reduced-motion and no-JavaScript content visibility.
- Fictional demos use noindex; corrected basic demo phone href.
- No changes to prices, legal terms, VAT statements, or the Formspree destination.

## Deployment
The existing project notes describe Cloudflare Workers Builds connected to this repository:
- Worker: `enkelwebb`
- Production branch: `main`
- Root directory: repository root
- Build command: empty (plain HTML/CSS/JS)
- Deploy command: `npx wrangler deploy`
- Configuration: `wrangler.jsonc`

Reconnect the existing Git integration if disconnected, then deploy the current main commit. Do not create a replacement Worker or remove the existing apex custom domain.
Add www through the existing Worker custom-domain setup or an appropriate redirect; do not guess an apex IP.
The source allowlist excludes internal notes, the link generator, test scripts and configuration. It does not make this public GitHub repository private.

After deployment verify:
1. Homepage telephone href is tel:+46722132687 and metadata is present.
2. Both order forms use v1.1 terms, no upload fields, correct total and named consent values.
3. Basic/premium + publishing totals are 3000/3500/5000/5500 kr.
4. Swedish success view, package preselection and mobile layouts work.
5. Missing paths, /CLAUDE.md, /lankgenerator.html and /.git/config return 404.
6. www resolves correctly; HTTP redirects to HTTPS.
7. Customer booking links are customised for every delivery.

## Owner decisions still open
- VAT: Oliver has not confirmed status and will check with Skatteverket. Do not invent a VAT registration/exemption claim or change the advertised prices.
- Confirm the supplier identity/contact details to publish and use on invoices.
- Review the privacy notice and terms before taking real paid orders; no legal compliance certification was performed.
- Define practical hosting/domain choices and handover steps for customers who buy publishing help.
- Google Search Console verification/indexing is not confirmed.

## Verification limits
`node tests/forms.test.cjs` passed 38 behavior checks and syntax checks for every inline script.
The test harness mocks the DOM and network; it is not a browser layout test.
The in-app browser could not reach the local preview. Cloudflare administration requires an authenticated session.
A new production order was not submitted after source changes; only the old production form's delivery was tested.
