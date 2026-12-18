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

- *Hitta salonger*: skriv en kommun eller ett län. Hämtar från Google (om nyckeln är inlagd, se nedan) eller OpenStreetMap. Kedjor sorteras bort och varje hemsida kontrolleras.
- *Ring*: en salong i taget, bästa kandidaten först. Kontrollera, bocka i "Kontrollerad", ring, fyll i resultatet.
- *Lista*: alla salonger med filter, bockrutor och export till Excel.
- *Besökare*: besök, sidor, källor och beställningar, räknat utan cookies.

### Google (valfritt men bäst resultat)

Med Google kommer salonger, telefonnummer och hemsidor från Google Maps. Det är **gratis**: Google ger 1 000 anrop per månad för varje anropstyp, och adminpanelen stannar själv vid **32 per dag och 900 per månad** för både sökningar och salongsuppslag. Google kräver ändå ett kort på kontot.

1. Gå till https://console.cloud.google.com och skapa ett projekt (t.ex. `enkelwebb`). Koppla ett faktureringskonto (kort) när Google ber om det.
2. *APIs & Services → Library*: sök **Places API (New)** och klicka *Enable*. Aktivera inget annat.
3. *Google Maps Platform → Keys & Credentials → Create credentials → API key*. Öppna nyckeln och välj under *API restrictions* bara **Places API (New)**. Spara.
4. Extra stopp hos Google (rekommenderas): *Google Maps Platform → Quotas*, välj Places API (New) och sätt dagsgränsen för **Text Search** och **Place Details** (namn i stil med "SearchText requests per day" och "GetPlace requests per day") till **32**. Då vägrar Google själv fler anrop än så, även om något skulle gå fel i adminpanelen. Finns bara minutgränser i listan, hoppa över steget: adminpanelens egen gräns gäller ändå.
5. Valfritt: *Billing → Budgets & alerts*, budget 10 kr med e-postvarning. (En budget stoppar inget, den bara varnar.)
6. Cloudflare: *Workers & Pages → enkelwebb → Settings → Variables and Secrets → Add*. Typ **Secret**, namn `GOOGLE_MAPS_KEY`, värde = nyckeln. Lägg den där, inte under *Build → Variables and secrets* (samma sak som med lösenordet).
7. Ladda om https://enkelwebben.se/admin → *Hitta salonger*. Kortet "Hämta från Google Maps" visar hur många anrop som är använda idag och i månaden.

**Googles villkor.** Bara Googles plats-ID får sparas. Namn, nummer, adress och hemsida sparas därför aldrig i databasen. De hämtas från Google när du söker i ett område, laddar ett område igen eller öppnar en salong, och finns bara i webbläsaren tills sidan laddas om. Det som sparas är plats-ID, adminpanelens egen kontroll av hemsidan (status och poäng) och allt du själv fyller i. Exporten till Excel innehåller dina egna uppgifter och en Google Maps-länk per salong.

**Hur långt räcker det?** En sökning ger upp till 20 salonger. En kommun som Karlstad kräver ungefär 10–20 sökningar första gången. Blir sökningen inte klar på en dag fortsätter den där den slutade nästa gång du söker på samma område. Inför ett ringpass: tryck "Hämta *område*" i Ring eller Lista. Det hämtar namn och nummer för hela området med några få sökningar. Annars hämtas varje salong för sig när du öppnar den (max 32 per dag).

### SCB (företagsregistret, först i flödet)

SCB:s API för företagsregistret är gratis. Det ger bolagets namn, org.nr, juridisk form, kommun, storlek, telefon, e-post och spärrar. Kortet "Hämta från SCB" under *Hitta salonger* hämtar en bransch (frisörer 96.210 eller skönhetsvård 96.220) och en kommun i taget.

1. Skaffa en nyckel hos SCB (registreringen på scb.se, API för företagsregistret). Nyckeln är personlig och får inte delas.
2. Cloudflare: *Workers & Pages → enkelwebb → Settings → Variables and Secrets → Add*. Typ **Secret**, namn `SCB_API_KEY`, värde = nyckeln.
3. Ladda om https://enkelwebben.se/admin → *Hitta salonger* → "Hämta från SCB".

**Vad som sparas.** SCB skickar 1 000 företag per sida för hela landet. Workern filtrerar varje sida i minnet och sparar bara aktiebolag, handelsbolag och kommanditbolag som är öppna, ligger i vald kommun, har 1–9 anställda, inte är kedjor (3 arbetsställen eller fler, kända kedjor, spärrlistan) och inte har reklam-, e-post- eller telefonspärr. Enskilda firmor (personnummer) skrivs aldrig till databasen. För de som sparas: org.nr, namn, telefon, e-post och postadress. Finns salongen redan från OpenStreetMap, Google eller manuellt får den befintliga posten bara org.nr. Hämtas samma kommun igen läggs inget till två gånger, och en salong som sedan fått spärr eller lagts ned tas ur ringlistan.

**Hemsidan.** Först gratis: domänen i salongens egen e-postadress (info@salongx.se → salongx.se), sedan troliga namn. Bara för SCB-salonger där inget hittades visar kortet knappen "Leta hemsida via Google": en ID-sökning (Googles billigaste typ, bara plats-ID, gratis) och sedan ett salongsuppslag som bara hämtar hemsidan (räknas mot samma 32 per dag som övriga salongsuppslag). Bara plats-ID sparas från Google.

Lokalt test med låtsas-SCB: `--var SCB_API_KEY:test --var SCB_API_BASE:http://127.0.0.1:<port>/v1` (bas-URL:en finns bara för tester).

Tester: `node tests/leads.test.mjs`, `node tests/scb.test.mjs` och `node tests/forms.test.cjs`.
