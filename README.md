# enkelwebb-demo

Webbplatsen enkelwebben.se och mallarna som Enkel Webb säljer. Ren HTML/CSS/JS, inget byggsteg.

| Fil | Innehåll |
|---|---|
| `index.html` | Företagssidan |
| `mall1.html` | Demomall 1 (Grundpaket) |
| `mall2.html` | Demomall 2 (Premiumpaket) |
| `enkel-webb-formular-public.html` | Beställningsformulär (länkat från sajten) |
| `enkel-webb-formular.html` | Samma formulär, förifyllt via länk |
| `lankgenerator.html` | Internt verktyg som skapar förifyllda länkar |
| `leveransguide.html` | Guide som följer med varje leverans |

Mer bakgrund för den som jobbar i repot finns i `CLAUDE.md`.

## Publicering och kontroll

Cloudflare Worker `enkelwebb` publicerar produktionsgrenen `main`. Ingen byggkommandorad behövs; publiceringskommandot är `npx wrangler deploy`. `wrangler.jsonc` anger vilka statiska filer som ska serveras och `.assetsignore` begränsar publiceringen till de uttryckligen tillåtna filerna.

Kör `node tests/forms.test.cjs` för formulärtester utan riktiga beställningar. Se `READINESS.md` för kontrollpunkter inför försäljning. GitHub-åtkomsten för Cloudflare återställdes 2026-12-04; kontrollera alltid att den nya versionen faktiskt är live på enkelwebben.se efter en ändring.
