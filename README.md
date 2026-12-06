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
| `src/` | Adminpanelen på enkelwebben.se/admin (säljlista, ring-läge, besöksstatistik) |

Mer bakgrund för den som jobbar i repot finns i `CLAUDE.md`.

## Publicering och kontroll

Cloudflare Worker `enkelwebb` publicerar produktionsgrenen `main`. Ingen byggkommandorad behövs; publiceringskommandot är `npx wrangler deploy`. `wrangler.jsonc` anger vilka statiska filer som ska serveras och `.assetsignore` begränsar publiceringen till de uttryckligen tillåtna filerna.

Kör `node tests/forms.test.cjs` för formulärtester utan riktiga beställningar. Se `READINESS.md` för kontrollpunkter inför försäljning. GitHub-åtkomsten för Cloudflare återställdes 2026-12-04; kontrollera alltid att den nya versionen faktiskt är live på enkelwebben.se efter en ändring.

## Adminpanelen (enkelwebben.se/admin)

Säljlista för att hitta och ringa salonger, plus besöksstatistik för sajten. Allt är gratis inom Cloudflares gratisnivå.

**Engångsinställning i Cloudflare**

1. Lägg in lösenordet: *Workers & Pages → enkelwebb → Settings → Variables and Secrets → Add*. Typ **Secret**, namn `ADMIN_PASSWORD`, värde minst 12 tecken. Spara.
2. Publicera (merga till `main`). Databasen `enkelwebb-admin` skapas automatiskt vid första publiceringen.
   Om bygget stoppar med ett behörighetsfel om D1: skapa en D1-databas med namnet `enkelwebb-admin` under *Storage & Databases → D1* och kör bygget igen.
3. Öppna https://enkelwebben.se/admin och logga in.

**Så används den**

- *Hitta salonger*: skriv en kommun eller ett län. Kedjor sorteras bort och varje hemsida kontrolleras.
- *Ring*: en salong i taget, bästa kandidaten först. Kontrollera, bocka i "Kontrollerad", ring, fyll i resultatet.
- *Lista*: alla salonger med filter, bockrutor och export till Excel.
- *Besökare*: besök, sidor, källor och beställningar, räknat utan cookies.

Tester: `node tests/leads.test.mjs` och `node tests/forms.test.cjs`.
