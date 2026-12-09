# Cantemus Kórus app

Telefonon használható alkalmazás a **Cantemus Vegyeskar** és a **Pro Musica** énekkar aktív tagjainak: események (próba, főpróba, koncert, utazás) közzététele, értesítések és visszajelzések gyűjtése, automatikus emlékeztetők és riportok.

Az app egy **telepíthető webalkalmazás (PWA)**: a telefon böngészőjében megnyitva a kezdőképernyőre tehető, onnan appként indul, és push értesítéseket is kap. Nem kell App Store-ba vagy Google Play-be feltölteni.

## Mit tud?

**Tagoknak**
- Bejelentkezés e-mail-címmel és egy 6 jegyű kóddal (jelszó nélkül).
- Csak a saját énekkaruk eseményeit látják. Akik mindkét kórusnak tagjai, mindkettőét látják.
- Esemény adatai: dátum, időpont, név, helyszín (ország, város, cím, épület), **„Megnyitás Google Térképen”** gomb, típus, énekkar, koncertturné jelölés.
- Visszajelzés: *Részt veszek / Talán / Nem tudok részt venni*. A válasz a határidőig módosítható.
- Visszajelzési határidő: ha nincs külön megadva, alapból **14 nappal** az esemény előtt (a `DEFAULT_DEADLINE_DAYS` környezeti változóval módosítható). Lejárt határidejű esemény nem tehető közzé – különben azonnal lezárulna.
- **Koncertre csak az jelölhet részvételt, aki a hozzá tartozó főpróbára is jelölt.** Ha valaki később a főpróbát „nem”-re állítja, a koncertre adott „igen”/„talán” válasza törlődik, és erről üzenetet kap.
- Visszajelzéskor üzenet: *„Köszönjük, hogy visszajeleztél nekünk! 🙂”*.
- A határidő után az esemény lezárul: látható marad, de már nem jelölhető.
- **Szálláskérés:** a Nyíregyházán kívüli, több napos eseményeknél (amelyeknél ki van töltve az *Utolsó nap*) az admin engedélyezheti, hogy a tagok szállást kérjenek. Ilyenkor ez alapból be is van kapcsolva. A tag a „Részt veszek” vagy a „Talán” válasz mellé **kötelezően** választ: *„Igen, kérek szállást”* vagy *„Nem kérek szállást”* (rádiógombok) – a válasz csak ezzel együtt menthető. Az admin követő nézetében, a riportban és az exportban látszik, ki kér szállást, ki nem, és ki nem jelölte még (pl. ha az admin rögzítette a választ). Akinél hiányzik a választás, annál az esemény a „Visszajelzésre vár” fülön marad.
- **Saját naptár-feliratkozás** (*Profil → Események a saját naptáradban*): személyes, titkos naptárlink iPhone/Mac, Google és Outlook naptárhoz. Minden esemény megjelenik benne, amelyre a tag meg van hívva, a válasz jelével a címben: ✅ részt veszek, ❓ talán, ❌ nem, ⏳ még nem jelzett vissza. A módosítások és a lemondások is frissülnek, a naptár saját frissítési ütemében (óránként–naponta). A link a Profil oldalon újragenerálható, ekkor a régi megszűnik.

- **Kották linkje:** az eseményhez megadható egy link a tanult művek kottáihoz (pl. Google Drive vagy Dropbox mappa). A tagok az esemény oldalán a *„🎼 Kották megnyitása”* gombbal érik el; a link az értesítő e-mailekben és a naptárbejegyzés leírásában is szerepel. A táblázatos importban a *Kották linkje* oszlop tartozik hozzá. Ha egy már közzétett, még meg nem tartott eseménynél a linket utólag adják meg vagy lecserélik, a meghívottak értesítést kapnak (appban, push-ként és e-mailben, „Kották: …” címmel); ez mentéskor kikapcsolható.
- **Nyilvános esemény (honlap):** az eseménynél bejelölhető, hogy *„Nyilvános – a honlapon is megjelenik”*. Ilyenkor megadható egy leírás a közönségnek, a jegyvásárlás linkje és egy plakát vagy kép (JPG, PNG vagy WebP, legfeljebb 5 MB; a nagy fotókat az app feltöltés előtt lekicsinyíti, a fájl típusát a szerver a tartalmából ellenőrzi). A honlapra csak a név, az időpont, a helyszín és ezek az adatok kerülhetnek ki – a megjegyzés, a kották, a meghívottak és a visszajelzések nem. A táblázatos importban a *Nyilvános*, *Leírás a közönségnek* és *Jegyvásárlás linkje* oszlop tartozik hozzá.
- **Honlapra küldés:** a nyilvánosnak jelölt, közzétett események automatikusan felkerülnek a honlap (cantemus.org.hu, The Events Calendar) eseménylistájára, és minden módosításkor frissülnek. Lemondáskor „ELMARAD:” előtaggal maradnak kint; ha az eseményt visszaállítják piszkozatra vagy kiveszik a nyilvánosak közül, a honlapon rejtett (piszkozat) lesz; az appból törölt esemény a honlapon a lomtárba kerül. A helyszínt név alapján a honlap meglévő helyszínei közül választja (ha nincs, létrehozza), kategóriát a meglévők közül ad (pl. „Koncert”, illetve a kórus nevével egyező). Múltbeli eseményt utólag nem tesz fel.
  - Az app **csak a saját maga által feltett eseményeket** kezeli: a honlapon kézzel felvitt események (pl. a többi kórusé) érintetlenek maradnak. Az appból feltett eseményeket az appban kell módosítani – a honlapon végzett módosítást a következő mentés felülírja.
  - Ha a honlapon ugyanarra az időpontra már van kézzel felvitt esemény, az eseménynél figyelmeztetés jelenik meg (duplikáció).
  - Az esemény részleteinél látszik, kint van-e a honlapon (linkkel), illetve ha a küldés nem sikerült, a hiba oka és egy „Újrapróbálás” gomb; a hibás küldéseket az app 5 percenként magától is újrapróbálja. A *Beállítások → Honlap-kapcsolat ellenőrzése* gombbal a kapcsolat kipróbálható.

**Meghívottak eseményenként**
- Alapértelmezésben a kiválasztott kórus(ok) minden tagja meg van hívva. Az eseménynél választható a *„Csak a kijelölt tagok”* lehetőség is: ilyenkor a tagok **szólamonként csoportosítva** jelennek meg (Szoprán → Alt → Tenor → Basszus, egész szólam egy kattintással kijelölhető), és a meghívotti lista másik eseményről (pl. a főpróbáról) át is másolható.
- Az eseményt a kórus minden tagja látja, de értesítést, emlékeztetőt csak a meghívottak kapnak, és csak ők jelezhetnek vissza. A riportban is csak ők szerepelnek.
- Aki közzététel után kikerül a meghívottak közül, ezt az üzenetet kapja (appban, push-ként és e-mailben): *„Kedves Kórustag!, A megbeszéltek szerint most erre az eseményre mégsem kell jönnöd!”*. A visszajelzése törlődik. Akit közzététel után vesznek fel a listára, megkapja az eseményről szóló értesítést.
- A koncert–főpróba szabály csak azokra vonatkozik, akik a főpróbára is meg vannak hívva.
- **Közel lakók előre:** ha a tagoknál meg van adva az irányítószám és a lakóhely (település), a meghívottak kijelölésekor a szólamokon belül azok kerülnek előre, akik az esemény helyszínéhez (cím + város) légvonalban a legközelebb laknak. A nevük mellett a távolság is látszik (pl. „~5 km”). Akinél nincs lakóhely megadva, az a szólam végére kerül.
  - A koordinátákat az app az **OpenStreetMap** ingyenes szolgáltatásával keresi meg a háttérben. Ehhez csak az irányítószám és a település kerül át, pontos utcacímet nem kérünk és nem küldünk. A találatokat eltárolja, így minden településre csak egyszer kérdez rá. A szolgáltatás szabályai szerint másodpercenként legfeljebb egy keresést indít, ezért egy nagy tagimport után a koordináták néhány perc alatt töltődnek fel.
  - Kikapcsolható a `GEOCODING=off` beállítással.

**Kisegítő művészek (külsősök)**
- Harmadik tagi kategória a két kórus mellett: a tagnál a *„Kisegítő művész (külsős)”* jelöléssel (vagy a tagimportban a *Kisegítő művész* oszloppal). Kisegítő művész nem lehet egyben kórustag.
- A kórus eseményeire nem kapnak automatikusan meghívást: az eseménynél a *Kisegítő művészek* listában kell őket **egyenként** kijelölni (szólam/hangszer szerint csoportosítva, a közel lakók elöl). Csak ezeket az eseményeket látják, csak ezekről kapnak értesítést és emlékeztetőt, és a riportban „Kisegítő művész”-ként szerepelnek. Ha közzététel után kikerülnek a listáról, ugyanazt az üzenetet kapják, mint a kórustagok.
- Meghívni a **Tagok** oldalról is lehet: a kisegítő neve alatti *„🎟️ Meghívás eseményekre”* gombbal a közelgő események (piszkozatok is) közül jelölhetők ki azok, amelyekre meg van hívva. Ez ugyanaz, mint az eseménynél kijelölni. Közzétett eseményre csak ő kap „Új esemény” értesítést, piszkozatnál a közzétételkor; a levétel értesítéssel jár, és törli a válaszát. A lezajlott eseményekhez itt nem nyúlunk. A főpróbára sem automatikusan kap meghívást: ha a koncertje be van jelölve, a főpróbája nem, az ablak figyelmeztet.
- Az eseményeket **egyenként menthetik a naptárukba**: az esemény oldalán a *„Mentés a naptárba”* részben egy .ics fájllal (iPhone, Outlook, egyéb naptárak) vagy Google Naptár linkkel. A link a tag titkos naptárkulcsát használja, így bejelentkezés nélkül is megnyílik.
- Ha a tagimport táblázatában nincs *Kisegítő művész* oszlop (pl. csak a kórustagok listája), a meglévő kisegítők besorolása megmarad, és a „nem szereplők inaktiválása” sem érinti őket.

**Automatikus értesítések** (az appban, push értesítésként a telefonon és e-mailben):

**Szám az app ikonján:** a kezdőképernyőre tett app ikonján megjelenik az olvasatlan értesítések száma (minden push értesítéssel frissül, az Értesítések megnyitásakor eltűnik). iPhone/iPad (iOS 16.4+, bekapcsolt értesítésekkel), Windows, macOS és ChromeOS alatt működik; Androidon a telefon saját jelzése látszik (pötty vagy szám, a rendszertől függően), az app ezt nem tudja befolyásolni.

| Mikor | Kinek | Mit |
|---|---|---|
| Közzétételkor | az érintett kórus(ok) tagjainak | „Új esemény: …” |
| Hetente egyszer (reggel 9-től) | aki még nem jelzett vissza | emlékeztető |
| A határidő előtti utolsó 7 napban naponta | aki még nem jelzett vissza | emlékeztető |
| A határidő lejártakor | aki nem jelzett vissza | „Sajnáljuk, hogy nem tudsz részt venni az (esemény neve) eseményen, reméljük a következőn találkozunk! 🙂 Ne felejts el visszajelezni a határidőig!” |
| A határidőt követő napon 8:00-kor | korusasszisztens@, foldesi.ildiko@, szabo.soma@, support@cantemus.hu | táblázatos riport (Excel + CSV csatolmány) |

**Admin felület**
- Események létrehozása, szerkesztése, közzététele, lemondása és törlése. Változáskor értesítés küldhető.
- **Import táblázatból** (Excel/CSV sablon) és **Google Naptárból** (iCal cím vagy .ics fájl, ismétlődő próbákkal együtt). Az importált események piszkozatként jönnek létre, és egyszerre is közzétehetők.
- **Tagok importja táblázatból** (sablonnal), kézi felvétel és szerkesztés, inaktiválás.
- Eseményenként élő követés: összesítő, szólamonkénti bontás, taglista a válaszokkal. Az admin rögzítheti vagy módosíthatja a tagok válaszát (pl. ha valaki szóban szólt).
- **Gombnyomásra emlékeztető** a vissza nem jelzőknek vagy mindenkinek, saját szöveggel is.
- **Export**: Excel, CSV, nyomtatható nézet (PDF-be is menthető), illetve küldés e-mailben tetszőleges címekre.
- Beállítások: a riport címzettjei, teszt e-mail, teszt push.

## Import sablonok

A `templates/` mappában (és az admin felületen letölthetően):
- `tagok_import_sablon.xlsx` / `.csv`. Oszlopok: Vezetéknév, Keresztnév, E-mail, Telefon, Szólam, Irányítószám, Lakóhely (település), Cantemus Vegyeskar (igen/nem), Pro Musica (igen/nem), Kisegítő művész (igen/nem), Admin (igen/nem).
- `esemenyek_import_sablon.xlsx` / `.csv`. Oszlopok: Esemény neve, Dátum, Utolsó nap, Kezdés, Befejezés, Típus, Van főpróbája, Énekkar, Turné, Szálláskérés, Ország, Város, Cím, Épület, Visszajelzési határidő, Megjegyzés, Kották linkje.

Az Excel-sablonok második munkalapján kitöltési útmutató található.

**Duplikáció elleni védelem:**
- **Tagok:** a tagot az e-mail-címe azonosítja. Újraimportáláskor a meglévő tagok adatai frissülnek, nem jönnek létre újra. Ha egy cím a táblázaton belül kétszer szerepel, a második sor kimarad, és erről hibaüzenet jelenik meg (ilyenkor az „inaktiválás” opció sem fut le).
- **Események táblázatból:** ha már létezik azonos nevű esemény (kis- és nagybetű, szóközök nem számítanak) ugyanazon a napon, ugyanabban a kezdési időpontban, közös kórussal, a sor kimarad. Ugyanez vonatkozik a táblázaton belüli ismétlődésekre is.
- **Google Naptár:** minden naptárbejegyzés (ismétlődőnél minden alkalom) azonosítóval kerül be, így az import nyugodtan többször is futtatható. A naptárban azóta áthelyezett vagy átnevezett eseményeket frissíti, és a közzétett eseményeknél a tagok „Módosult” értesítést kapnak. A határidő ugyanannyi nappal tolódik, mint az esemény. Az appban kézzel módosított mezőket (pl. épület, típus) csak akkor írja felül, ha a naptárban is változtak. Ha egy esemény kézzel vagy táblázatból már fel volt véve, nem duplikálja, hanem összekapcsolja a naptárral.
- **Naptárból törölt események:** újraimportáláskor az app felismeri azokat az eseményeket, amelyek ugyanabból a naptárból (a naptár neve alapján) és az import időszakából származnak, de a naptárból azóta törölték vagy ott lemondták őket. Ezekkel magától nem tesz semmit, hanem felajánlja őket: a kijelölt piszkozatokat törli, a kijelölt közzétett eseményeket lemondja (a tagok értesítést kapnak), a többit megtartja és leválasztja a naptárról. Egy ismétlődő próba egyetlen lemondott alkalmát már az első importnál sem hozza létre.

## Üzembe helyezés

> **Renderre telepítés lépésről lépésre: [RENDER.md](RENDER.md)**

Más tárhelyen: egy állandóan futó szerver kell Node.js 22.13+ verzióval (vagy Dockerrel), egy domain HTTPS-sel (a push értesítésekhez kötelező), valamint e-mail-küldés (SMTP, vagy Brevo/Resend API).

1. **Beállítások:** másold a `.env.example` fájlt `.env` néven, és töltsd ki:
   - `APP_URL`: az app címe, pl. `https://korus.cantemus.hu`
   - `ADMIN_EMAILS`: kik legyenek adminok (ezekkel a címekkel lehet először belépni)
   - e-mail: vagy `SMTP_*` (a levelezőszerver adatai), vagy `EMAIL_PROVIDER=brevo|resend` + `EMAIL_API_KEY` (ajánlott; ott is működik, ahol az SMTP tiltva van)
   - `VAPID_*` (nem kötelező): ha nincs megadva, az app első induláskor generál egy kulcspárt, és az adatbázisban tárolja
   - honlap (nem kötelező): `WEBSITE_URL` (pl. `https://cantemus.org.hu`), `WEBSITE_USER` (egy „Szerző” szerepkörű WordPress-felhasználó) és `WEBSITE_APP_PASSWORD` (az ahhoz tartozó alkalmazásjelszó: WordPress → Felhasználók → a felhasználó szerkesztése → Alkalmazásjelszavak). `WEBSITE_EVENT_STATUS=draft` esetén próbaüzem: az események piszkozatként kerülnek fel.
2. **Indítás Dockerrel:**
   ```bash
   docker build -t cantapp .
   docker run -d --name cantapp --env-file .env -p 3000:3000 -v cantapp-data:/data --restart unless-stopped cantapp
   ```
   **vagy Docker nélkül:**
   ```bash
   npm ci
   npm run build
   npm start
   ```
3. Tegyél elé egy HTTPS-t adó reverse proxyt (pl. Caddy vagy Nginx), vagy használj olyan tárhelyet, amely ezt megoldja (pl. Render tartós lemezzel).
4. Lépj be adminként, importáld a tagokat, majd hozd létre vagy importáld az eseményeket.

Az adatok egyetlen SQLite-fájlban vannak (`DB_PATH`, Dockerben `/data/cantapp.db`). **Ezt a fájlt rendszeresen menteni kell.**

### Tagok telepítési útmutatója (küldd ki nekik)
- **iPhone:** Safariban nyisd meg az app címét → *Megosztás* (⬆️) → *Főképernyőhöz adás*. Utána a kezdőképernyőről indítsd, és a *Profil* oldalon kapcsold be az értesítéseket. iOS 16.4 vagy újabb szükséges.
- **Android:** Chrome-ban nyisd meg → ⋮ menü → *Telepítés* / *Hozzáadás a kezdőképernyőhöz* → *Profil* → értesítések bekapcsolása.

E-mailt mindenki kap a push értesítésektől függetlenül.

## Fejlesztés

```bash
npm install
npm run seed       # demóadatok (admin@example.com, tag1…tag10@example.com)
npm run dev        # szerver: http://localhost:3000 (API)
npm run dev:client # felület: http://localhost:5173
npm test           # automatikus tesztek
npm run templates  # import sablonok újragenerálása
```

SMTP nélkül az e-mailek nem mennek ki, csak a szerver konzoljára kerülnek. Ilyenkor a belépési kód a belépési képernyőn is megjelenik (csak fejlesztői módban, `NODE_ENV=production` mellett soha).

**Felépítés:** `server/` (Express + beépített SQLite, ütemező, e-mail, push, import/export), `client/` (React felület, service worker), `shared/` (közös szövegek és konstansok), `templates/` (import sablonok), `test/` (tesztek).
