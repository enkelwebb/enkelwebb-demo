// Per-salon demo pages (Oliver chose this on 2026-12-16): Grundmall (mall1) with the salon's own name and town,
// served at /demo/<slug>, hidden from search engines and deleted after 30 days.
// Same rules as the vault's scripts/demo-lead.mjs (mall1 branch). Every rule must match: a changed template
// throws instead of leaving the sample salon's invented facts in a real company's demo.

export const DEMO_DAYS = 30;

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// URL part from the company name: å/ä/ö -> a/a/o, lower case, dashes, at most 60 characters cut at a word.
export function demoSlug(company) {
  let slug = String(company || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  if (slug.length > 60) slug = slug.slice(0, 61).replace(/-[^-]*$/, '') || slug.slice(0, 60);
  return slug;
}

export function renderDemo(template, { name: company, city }) {
  if (!company || !String(company).trim()) throw new Error('Demo needs a company name');
  let h = String(template);
  const sub = (re, to, what) => {
    if (!re.test(h)) throw new Error(`Template changed: nothing matched for "${what}" in mall1.html`);
    re.lastIndex = 0;
    h = h.replace(re, () => to);
  };
  const name = esc(String(company).trim());
  const town = esc(String(city || '').trim()) || 'er ort';

  sub(/<meta name="robots"[^>]*>/, '<meta name="robots" content="noindex, nofollow"/>', 'robots');
  sub(/<title>[^<]*<\/title>/, `<title>Förslag — ${name}</title>`, 'title');
  sub(/<meta name="description"[^>]*>/, `<meta name="description" content="Förslag på hemsida för ${name}. Inte företagets officiella sida."/>`, 'description');
  sub(/<div class="demo-banner">[\s\S]*?<\/div>/,
    '<div class="demo-banner">Förslag från <a href="https://enkelwebben.se">Enkel Webb</a> · Inte företagets officiella sida</div>', 'banner');
  sub(/<\/head>/, '<style>.nav-logo{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;max-width:calc(100% - 120px);padding:0;margin:0}@media (max-width:400px){.demo-banner{letter-spacing:0;padding:7px 6px}}</style>\n</head>', 'head');
  sub(/<!-- STATISTIK[\s\S]*?<\/script>/, '', 'statistics script');
  sub(/Salongen Strand/g, name, 'name');
  sub(/Est\. 2012 &nbsp;·&nbsp; Karlstad/, town, 'hero tag');
  sub(/Vi har tagit hand om Karlstads hår sedan 2012\./, `Välkommen till ${name} i ${town}.`, 'about text');
  sub(/Storgatan 22<br>\s*652 24 Karlstad<br>\s*Sverige/, town, 'address');
  sub(/<a href="tel:\+46544567890">[^<]*<\/a>/, 'Ert telefonnummer', 'phone');
  sub(/<a href="mailto:hej@salongenstrand\.se">[^<]*<\/a>/, 'Er e-post', 'email');
  sub(/<a href="https:\/\/www\.instagram\.com"[^>]*>[^<]*<\/a>/, '', 'instagram');
  sub(/<p class="section-body">Drop-in välkomnas\.[^<]*<\/p>/, '', 'drop-in claim');
  sub(/<footer>/, '<p style="text-align:center;padding:16px;font:14px sans-serif">Priser, öppettider och bilder på den här sidan är exempel.</p>\n  <footer>', 'footer');
  // The page lives at /demo/<slug>, so the template's relative asset paths must start at the site root.
  // Covers href="fonts/…", src="img/…", srcset and CSS url('img/…').
  const asset = /((?:href|src|srcset)="|url\(['"]?)(fonts|img)\//g;
  if (!asset.test(h)) throw new Error('Template changed: nothing matched for "asset paths" in mall1.html');
  h = h.replace(asset, (m, pre, dir) => `${pre}/${dir}/`);
  return h;
}
