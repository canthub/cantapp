// Import-sablonok (xlsx + csv) előállítása a templates/ mappába: npm run templates
import ExcelJS from 'exceljs';
import fs from 'node:fs';
import path from 'node:path';

const OUT = path.resolve('templates');
fs.mkdirSync(OUT, { recursive: true });

const templates = {
  tagok_import_sablon: {
    sheet: 'Tagok',
    headers: ['Vezetéknév', 'Keresztnév', 'E-mail', 'Telefon', 'Szólam', 'Irányítószám', 'Lakóhely (település)', 'Cantemus Vegyeskar', 'Pro Musica', 'Kisegítő művész', 'Admin'],
    widths: [18, 18, 32, 18, 14, 13, 22, 20, 14, 17, 10],
    rows: [
      ['Kovács', 'Anna', 'kovacs.anna@example.com', '+36 30 123 4567', 'Szoprán 1', '4400', 'Nyíregyháza', 'igen', 'nem', 'nem', 'nem'],
      ['Nagy', 'Péter', 'nagy.peter@example.com', '+36 20 765 4321', 'Basszus 2', '4300', 'Nyírbátor', 'igen', 'igen', 'nem', 'nem'],
      ['Szabó', 'Eszter', 'szabo.eszter@example.com', '', 'Alt 1', '', '', 'nem', 'igen', 'nem', 'nem'],
      ['Tóth', 'Gábor', 'toth.gabor@example.com', '+36 70 111 2222', 'Tenor', '4025', 'Debrecen', 'nem', 'nem', 'igen', 'nem'],
    ],
    help: [
      'Kitöltési útmutató',
      'Egy sor = egy kórustag. A fejléc sort ne módosítsd!',
      'E-mail: kötelező, ez azonosítja a tagot (újraimportáláskor ez alapján frissül).',
      'Cantemus Vegyeskar / Pro Musica: „igen” vagy „nem”. Aki mindkettőnek tagja, mindkettőhöz „igen”-t írj.',
      'Kisegítő művész: „igen”, ha külsős (nem kórustag). Ő nem kap meghívást a kórus eseményeire, csak azokra, amelyekre az eseménynél egyenként kijelölöd; az eseményeket egyenként mentheti a naptárába. Kisegítő művésznél a kórusoszlopokat hagyd „nem”-en.',
      'Szólam: szabad szöveg, pl. Szoprán 1, Alt 2, Tenor 1, Basszus 2 (kisegítőnél akár hangszer is).',
      'Irányítószám és Lakóhely (település): nem kötelező. Ebből számolja az app, ki lakik közel egy esemény helyszínéhez (pontos utcacímet nem kérünk).',
      'Admin: „igen”, ha a tag kezelheti az eseményeket és a tagokat.',
      'A példasorokat töröld ki importálás előtt!',
    ],
  },
  esemenyek_import_sablon: {
    sheet: 'Események',
    headers: ['Esemény neve', 'Dátum', 'Utolsó nap', 'Kezdés', 'Befejezés', 'Típus', 'Van főpróbája', 'Énekkar', 'Turné', 'Szálláskérés', 'Ország', 'Város', 'Cím', 'Épület', 'Visszajelzési határidő', 'Megjegyzés', 'Kották linkje', 'Nyilvános', 'Leírás a közönségnek', 'Jegyvásárlás linkje'],
    widths: [28, 12, 12, 9, 10, 10, 14, 20, 8, 13, 12, 14, 26, 24, 22, 30, 40, 11, 40, 36],
    rows: [
      ['Heti próba', '2026-11-03', '', '18:00', '21:00', 'próba', '', 'Cantemus', 'nem', '', 'Magyarország', 'Nyíregyháza', 'Példa utca 1.', 'Iskola, kórusterem', '2026-10-31', '', '', 'nem', '', ''],
      ['Adventi koncert – főpróba', '2026-12-05', '', '15:00', '18:00', 'főpróba', '', 'mindkettő', 'nem', '', 'Magyarország', 'Nyíregyháza', 'Példa tér 2.', 'Példa hangversenyterem', '2026-11-25', '', '', 'nem', '', ''],
      ['Adventi koncert', '2026-12-06', '', '19:00', '', 'koncert', '', 'mindkettő', 'nem', '', 'Magyarország', 'Nyíregyháza', 'Példa tér 2.', 'Példa hangversenyterem', '2026-11-25', 'Fellépő ruha: fekete', 'https://drive.google.com/drive/folders/pelda', 'igen', 'Adventi hangverseny a Cantemus Kórus és a Pro Musica Leánykar előadásában.', 'https://jegyek.example.hu/adventi-koncert'],
      ['Újévi koncert', '2027-01-09', '', '18:00', '', 'koncert', 'igen', 'Cantemus', 'nem', '', 'Magyarország', 'Nyíregyháza', 'Példa tér 2.', 'Példa hangversenyterem', '', '', '', 'igen', '', ''],
      ['Bécsi turné', '2027-03-12', '2027-03-15', '07:00', '20:00', 'utazás', '', 'Pro Musica', 'igen', 'igen', 'Ausztria', 'Bécs', 'Példa utca 1.', 'Példa hangversenyterem', '2027-02-20', 'Útlevél kötelező!', '', 'nem', '', ''],
    ],
    help: [
      'Kitöltési útmutató',
      'Egy sor = egy esemény. A fejléc sort ne módosítsd!',
      'Dátum és határidő: ÉÉÉÉ-HH-NN (pl. 2026-11-03). Idő: ÓÓ:PP (pl. 18:00).',
      'Típus: próba, főpróba, koncert vagy utazás.',
      'Énekkar: Cantemus, Pro Musica vagy mindkettő.',
      'Turné: „igen”, ha az esemény koncertturné része.',
      'Utolsó nap: csak több napos eseménynél kell kitölteni (ÉÉÉÉ-HH-NN).',
      'Szálláskérés: „igen” vagy „nem” – a tagok kérhetnek-e szállást. Csak Nyíregyházán kívüli, több napos eseménynél lehetséges; üresen hagyva ilyenkor automatikusan engedélyezett.',
      'Kották linkje: nem kötelező. A tanult művek kottáinak helye (pl. Google Drive vagy Dropbox mappa linkje) – a tagok az eseménynél egy gombbal megnyithatják.',
      'Nyilvános: „igen”, ha az esemény a honlapra (cantemus.org.hu) is kikerül. Üresen hagyva nem nyilvános. A honlapra csak a név, az időpont, a helyszín, a közönségnek szóló leírás és a jegyvásárlási link kerül ki – a megjegyzés, a kották és a meghívottak nem.',
      'Leírás a közönségnek, Jegyvásárlás linkje: nem kötelező, csak nyilvános eseménynél jelenik meg a honlapon. Plakátot/képet az appban, az eseménynél lehet feltölteni.',
      'Visszajelzési határidő: ha üresen hagyod, az import ablakban megadott számú nappal (alapból 14 nappal) az esemény előtt lesz.',
      'Van főpróbája (csak koncertnél): „igen” esetén az app létrehozza a főpróbát is – alapból a koncert előtti napon, a koncert kezdési idejében, 2 órásat, ugyanott és ugyanannak a kórusnak –, és hozzákapcsolja a koncerthez. „nem” esetén a koncertnek nincs főpróbája.',
      'Ha üresen hagyod, a koncert a legközelebbi (14 napon belüli) főpróbához kapcsolódik – így a főpróbát külön sorban is megadhatod. Az appban mindez módosítható.',
      'Az importált események piszkozatként jönnek létre: ellenőrzés után az appban kell közzétenni őket.',
      'A példasorokat töröld ki importálás előtt!',
    ],
  },
};

for (const [name, t] of Object.entries(templates)) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(t.sheet);
  const header = ws.addRow(t.headers);
  header.eachCell((c) => {
    c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF7A1F2B' } };
  });
  t.rows.forEach((r) => ws.addRow(r));
  t.widths.forEach((w, i) => { ws.getColumn(i + 1).width = w; ws.getColumn(i + 1).numFmt = '@'; });
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  const help = wb.addWorksheet('Útmutató');
  t.help.forEach((line, i) => { help.addRow([line]).font = i === 0 ? { bold: true, size: 14 } : {}; });
  help.getColumn(1).width = 110;
  await wb.xlsx.writeFile(path.join(OUT, `${name}.xlsx`));

  const csvCell = (v) => (/[";\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const csv = [t.headers, ...t.rows].map((r) => r.map(csvCell).join(';')).join('\r\n');
  fs.writeFileSync(path.join(OUT, `${name}.csv`), `﻿${csv}\r\n`);
  console.log(`✔ templates/${name}.xlsx, templates/${name}.csv`);
}
