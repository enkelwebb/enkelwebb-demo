# Enkel Webb - readiness review, 4 December 2026

## Deployment confirmed
- Cloudflare's existing GitHub app access to enkelwebb/enkelwebb-demo was restored with Oliver's explicit approval. Other selected repositories were preserved.
- Commit 371854fd8fd5da7c58913c3c5f33ff198c9c50ef deployed successfully to the existing Worker enkelwebb.
- Cloudflare showed version 8bb7b978 Ready, serving 100% of production traffic at 13:53 Stockholm time.
- The previous live release was from May 12; the current source fixes are now visible on https://enkelwebben.se/.
- Production branch: main. Root: /. Build command: empty. Deploy command: npx wrangler deploy.
- wrangler.jsonc defines static assets. .assetsignore allows only public website files. This does not make the public GitHub repository private.

## Verified on the live site
- Homepage correct telephone href: tel:+46722132687; contact email unchanged.
- Basic and premium demos load on the same domain, labelled fictional demos, with noindex metadata. Basic demo phone href matches its display text. The premium demo map rendered its map region and directions controls.
- The public order form preselects the premium package from its link.
- Live totals change correctly: 3000 / 3500 / 5000 / 5500 kr, including the optional 500 kr publishing help.
- Required-field validation blocks the incomplete form and focuses the missing company name.
- Booking URL field is present. File upload controls are absent; image delivery instructions use email or a link.
- Premium text survives switching to basic and back. The deployed form has named consent fields and uses the existing Formspree endpoint.
- No form console errors were captured during these checks.
- robots.txt and sitemap.xml load; Cloudflare prepends its managed robots policy.
- /CLAUDE.md and /lankgenerator.html show the branded Swedish 404 page.
- Always Use HTTPS was enabled; navigating to http://enkelwebben.se/ ended at HTTPS.
- A single explicitly labelled non-order test was accepted by Formspree before deployment; Oliver confirmed receipt in Outlook. No additional completed order was submitted.

## Domain configuration
- Added www.enkelwebben.se to the existing Worker. Both apex and www appear in Worker Domains and proxied DNS records.
- Cloudflare shows an active certificate covering www.
- Enabled a permanent 301 redirect from https://www.enkelwebben.se/* to https://enkelwebben.se/${1}, preserving query strings.
- After the initial DNS delay, www resolved successfully. Verified https://www.enkelwebben.se/ redirects to the apex; http://www.enkelwebben.se/enkel-webb-formular-public?paket=grund redirects to the HTTPS apex form with the query intact and Grundpaket selected.

## Implemented code fixes
- Public asset allowlist, Swedish 404, sitemap and robots.
- Booking URL in both forms; submit-handler validation; timeout and honest uncertain-delivery wording.
- Premium-only fields excluded from basic AJAX orders while retaining typed UI values.
- Package/publishing changes clear the confirmation checkbox so customers reconfirm the changed total.
- Accessible repeat-field labels, telephone keyboard, link home, reduced motion and no-JavaScript content visibility.
- Existing source corrections to contact links, pricing promises, images-by-email, metadata and v1.1 terms are now deployed.
- Prices, VAT claims, legal terms and Formspree destination were not changed during this audit.

## Owner decisions still open
- VAT: Oliver has not confirmed status and will check with Skatteverket. Do not invent registration/exemption claims or change prices.
- Confirm the supplier identity/contact details to publish and use on invoices.
- Complete/review the privacy notice and terms before real paid orders; no legal compliance certification was performed.
- Define practical hosting/domain choices and handover steps for customers buying publishing help.
- A Google verification TXT record exists; Search Console account access and sitemap submission/indexing were not verified.

## Verification limits
- node tests/forms.test.cjs passed 38 behavior checks and syntax checks for every inline script. It mocks DOM/network and is not a browser layout test.
- Desktop live rendering was inspected. The browser viewport override did not reliably apply, so a true phone-width browser pass is still outstanding.
- The new Swedish success flow and network/CAPTCHA fallbacks were checked in the local harness, not by a second real submission.
- One generic animation-related console error appeared in a reused demo tab; its source was not identified. Form checks had no captured errors.
- Client-specific booking links, images, content rights and hosting must be verified for each delivered customer site.
