// Use --index or --check-index to build or verify the source-only index.
// For the standalone report, run both Atlas browser audits (ventures and
// second-atlas) plus the field-notes and wayfinder client browser tests.
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { strict as assert } from 'node:assert';
import { routes } from '../../apps/scripts/src/commands/system/_venture-routes.js';

const out = 'artifacts/atlas500';
const guide = 'docs/game-systems/';
const media = 'apps/client/public/custom/ventures/';
const text = path => readFile(path, 'utf8');
const descriptions = [
  ['ventures', 'Atlas wypraw', 'atlas', 'ventures', 'Wpisz [ventures tactics i wybierz Change filters. Ustaw limit czasu i liczebność drużyny, a potem zdaj się na Surprise me.'],
  ['below', 'Dzwon pod wodą', 'bell', 'below', 'Zacznij jako Diver. Uratuj płaszczkę, napraw kuźnię lub przesłuchaj świadków. Dwie pieczęcie otwierają wieżę. Trzecia pozwala zejść głębiej.'],
  ['wildsong', 'Tropy i zwierzęta', 'wildsong', 'wildsong', 'W Routes wybierz miasto na Trammel. Z trzech stanowisk zbierz ślady. Wróć do pierwszego z rozpoznanym zwierzęciem i zdecyduj, czy pomóc schronisku, czy warsztatowi.'],
  ['crew', 'Drużyny i wyścigi', 'crew', 'crew', 'Rozstawcie dwie latarnie co najmniej osiem pól od siebie. Obejmijcie warty i zapalcie je w odstępie najwyżej 15 sekund. Solo zagraj w Pearl divers.'],
  ['hearth', 'Kuchnie i handel', 'hearth', 'hearth', 'Na miejskim placu wybierz Quay flatbread. Użyj pięciu snopków pszenicy. Odczekaj kolejno 3, 3 i 4 sekundy. Podziel się chlebem z głodnym rzemieślnikiem.'],
  ['oaths', 'Przysięgi bojowe', 'oaths', 'oaths', 'W Footwork wybierz The anchor. Zadaj obrażenia trzy razy z jednego pola i pokonaj dzikiego wroga. Na kolejną wyprawę możesz wybrać inną z 20 prób.'],
  ['heirlooms', 'Pamiątki i domy', 'heirlooms', 'heirlooms', 'W My case przypnij jeden przedmiot. Porównaj go z drugim. Dwa różne wzory z tym samym podpisem prowadzą do przydomka Collector of Signatures.'],
  ['field-notes', 'Notatnik terenowy', 'port', 'fieldnotes', 'Naciśnij Alt+Shift+N. Ustaw obóz w Compass, przypnij HUD i użyj Retrace, żeby wrócić po swoich śladach. Notatnik zostaje w profilu przeglądarki.'],
  ['sky-harbour','Podniebny port','skyship','ventures harbour','Wybierz Passport. Każdy z trzech rozdziałów łączy trzy przygody. Po dziewięciu zwycięstwach wróć na czwartą stronę po tytuł.'],
  ['prospect','Kopalnia kryształów','prospect','prospect','Na placu w Britain otwórz Open survey. Zanim ruszysz po skamielinę, sprawdź, skąd dochodzi syk gazu.'],
  ['orchard','Latarniany sad','orchard','orchard','W mieście wybierz Plant a tree i posadź gruszę Moon pear. Zadbaj o wodę i sprawdź, co zmienia pyłek innego drzewa.'],
  ['convoy','Szlak solny','convoy','convoy','Na tablicy Market board znajdź odbiorcę towaru. Wybierz trasę, przygotuj ładunek i dostarcz go na miejsce.'],
  ['masque','Dziewiąta maska','masque','masque','Wpisz [masque solo i wybierz First case. Złóż zeznanie, porównaj wskazówki i wskaż złodzieja.'],
  ['lifeline','Ostatni prom','lifeline','lifeline','We Flood tide przed przejściem na drugi brzeg sprawdź kierunek nurtu. Zaplanuj, kogo zabierzesz na pokład.'],
  ['fair','Święto latarni','fair','fair','Wybierz Open a fair, potem Wind archery. Zwróć uwagę na wiatr, zanim wypuścisz strzałę.'],
  ['orrery','Sterowiec','orrery','orrery','Wybierz Free captain. Leć na północ, dwa razy na południe i z powrotem na północ. Zacumuj w B2. W następnym rejsie zabierz pocztę i pasażerkę.'],
  ['deepways','Podziemia','deepways','deepways','Wybierz Lantern bearer. Odsłoń położenie klucza, zachowaj olej na powrót i uciekaj przez D4. Na łowcę działa łapówka.'],
  ['vigil','Nocna straż','vigil','vigil','Wybierz First watch. Strzeż trzech przejść. Kolejne ciosy na tym samym froncie zadają więcej obrażeń. Trzema uderzeniami naładujesz dzwon.'],
  ['wayfinder','Pulpit wyprawy','wayfinder','wayfinder','Naciśnij Alt+Shift+Y. Zbuduj siatkę punktów Survey i zoptymalizuj kolejność. Echo to terenowe poszukiwanie sygnału na podstawie twojego ruchu.'],
];
const chapters = [];
let count = 0;
const uri = (mime, bytes) => 'data:' + mime + ';base64,' + bytes.toString('base64');
const list = ['# NodeUO · Atlas wypraw', '', '##COUNT## wdrożonych zmian w 19 działach. Pierwsze 214 pochodzi z pierwszej części Atlasu, a pozycje 215–500 to 286 nowych zmian. Osobno ujęto 34 opowieści łączące 100 istniejących aktywności. Liczba zmian obejmuje mechaniki, warianty prób oraz ulepszenia interfejsu.', '',
  'Na serwerze NodeUO zacznij od `[ventures`. Na innych serwerach przygody wymagają odpowiednich skryptów. `[fieldnotes` i `[wayfinder` działają lokalnie w kliencie NodeUO. Testy obejmują środowisko lokalne i protokoły. Zgodność z każdym zewnętrznym programem pozostaje niepotwierdzona.', ''];
const csv = [['Numer', 'Dział', 'Komenda', 'Wdrożona zmiana']];
for (const [file, name, art, command, intro] of descriptions) {
  const section = (await text(guide + file + '.md')).split('## Wdrożone pomysły')[1]?.split(/^## /m)[0];
  const items = [...section.matchAll(/^- (.+)$/gm)].map(m => m[1].replaceAll('`', '').trim());
  assert(items.length, file);
  const start = count + 1;
  list.push('## ' + name + ' · `[' + command + '`', '', intro, '');
  for (const item of items) {
    list.push(++count + '. ' + item);
    csv.push([count, name, '[' + command, item]);
  }
  list.push('');
  chapters.push({ name, art, command, intro, start, items });
}
assert.equal(chapters[8].start, 215);
assert.equal(count, 500);
assert.equal(new Set(csv.slice(1).map(row => row[3])).size, count);
const activities = JSON.parse(await text('apps/scripts/src/data/config/game-systems.json'));
const systems = new Map(activities.map(d => [d.id, d]));
const stories = routes.map(r => ({
  ...r, stops: r.ids.map(id => {
    const d = systems.get(id);
    return { name: d.name, enhanced: d.clientMode === 'enhanced' };
  }),
}));
assert.equal(systems.size, new Set(routes.flatMap(r => r.ids)).size);
assert(stories.every(r => r.stops.filter(s => !s.enhanced).length >= 2));
list.push('## Opowieści', '', 'Dwie pieczęcie odsłaniają finał. Trzy wystarczą do odebrania tytułu. Gwiazdka oznacza aktywność wymagającą rozszerzenia NodeUO.', '');
for (const r of stories) list.push('- **' + r.title + '** · ' + r.stops.map(s => s.name + (s.enhanced ? ' ★' : '')).join(' → ') + ' · ' + r.honour);
if (process.argv.includes('--index') || process.argv.includes('--check-index')) {
  const target = guide + 'sky-harbour-index.md';
  const content = list.join('\n').replace('##COUNT##', count) + '\n';
  if (process.argv.includes('--check-index')) {
    assert.equal((await text(target)).replaceAll('\r\n', '\n'), content, 'Refresh the index with --index');
  } else {
    await writeFile(target, content);
  }
  console.log(count + ' changes in ' + chapters.length + ' chapters');
  process.exit(0);
}
const { default: sharp } = await import('sharp');
const catalogue = activities.map(({ name, id, skill, category, durationMinutes, party, difficulty, clientMode }) =>
  ({ name, id, skill, category, durationMinutes, party, difficulty, clientMode }));
const audit = JSON.parse(await text('artifacts/audit/ventures/report.json'));
assert(audit.negotiated && audit.folio.commands.includes('[ventures'));
assert.deepEqual(audit.errors, []);
assert(audit.report.every(row => !row.clipped?.length));
const extra = JSON.parse(await text('artifacts/audit/second-atlas/report.json'));
assert(extra.negotiated);
assert.deepEqual(extra.errors, []);
assert(extra.report.every(row => !row.clipped?.length));
const art = {};
const cues = {};
for (const name of ['atlas','bell','city','crew','dawn','forge','hearth','heirlooms','oaths','port','stories','wildsong']) {
  assert.equal(audit.assets[name + '.webp'].status, 200);
  art[name] = uri('image/webp', await readFile(media + name + '.webp'));
}
for (const name of ['prospect','orchard','convoy','masque','lifeline','fair','orrery','deepways','vigil','ledger','skyship','wayfinder']) {
  if (name !== 'wayfinder') assert.equal(extra.assets[name + '.webp'].status, 200);
  art[name] = uri('image/webp', await readFile(media + name + '.webp'));
}
for (const name of ['bell','winch','spark']) {
  assert.equal(audit.assets[name + '.mp3'].status, 200);
  cues[name] = uri('audio/mpeg', await readFile(media + name + '.mp3'));
}
const captures = [];
for (const [file, label] of Object.entries({
  'second-atlas/harbour': 'Podniebny port', 'second-atlas/orrery-step': 'Lot między wyspami',
  'second-atlas/vigil-step': 'Obrona przejść', 'second-atlas/prospect-step': 'Pierwszy odwiert',
  'second-atlas/masque-step': 'Zeznania', 'wayfinder/routes': 'Pulpit wyprawy · plan trasy',
  'second-atlas/passport': 'Paszport wypraw', 'second-atlas/deepways-step': 'Podziemia',
  'second-atlas/orchard-step': 'Grusza Moon pear', 'second-atlas/convoy-step': 'Szlak solny',
  'second-atlas/fair-step': 'Łucznictwo na wietrze', 'second-atlas/lifeline-step': 'Ratunek na promie',
  'second-atlas/standard-passport': 'Paszport · klasyczny układ', 'wayfinder/workshop': 'Warsztat',
  'wayfinder/echo': 'Echo · terenowa gra', 'wayfinder/training': 'Plan treningowy',
  'wayfinder/cargo': 'Wycena ładunku', 'wayfinder/small': 'Pulpit · wąski ekran',
  folio: 'Folio · wybór przygody', ventures: 'Atlas wypraw', below: 'Przystań nurków',
  'standard-below': 'Dzwon · zwykłe okno UO w NodeUO', reef: 'Uwięziona płaszczka', forge: 'Kuźnia pod wodą',
  'wildsong-traces': 'Rozpoznawanie tropów', 'wildsong-folio': 'Atlas gatunków', 'muster-ready': 'Odprawa drużyny',
  pearls: 'Poławiacze pereł', meal: 'Wspólny posiłek', sworn: 'Aktywna przysięga',
  comparison: 'Porównanie pamiątek', story: 'Karta opowieści', 'field-notes/journey': 'Pomiary wyprawy',
  'field-notes/trial': 'Próba czasowa', 'field-notes/stock': 'Zapas w plecaku', 'field-notes/small': 'Wąski ekran',
})) {
  const src = file.includes('/') ? file : 'ventures/' + file;
  const image = await sharp('artifacts/audit/' + src + '.png').webp({ quality: 87 }).toBuffer();
  captures.push({ label, src: uri('image/webp', image) });
}
const tests = [];
const checks = [];
const log = file => text(out + '/' + file + '.log').catch(() => '');
for (const [key, file] of [['Serwer','server-final'], ['Klient','client-final']]) {
  const result = await log(file);
  const match = result.match(/Tests\s+(?:(\d+) failed \| )?(\d+) passed \((\d+)\)/);
  if (!match) continue;
  const [, failed, passed, total] = match;
  tests.push(key + ' · ' + passed + '/' + total + (failed ? ' w pierwszym przebiegu' : ''));
  if (!failed || file !== 'server-final') continue;
  const retry = (await log('rerun')).match(/Tests\s+(\d+) passed \(\1\)/);
  if (result.includes('ECONNRESET') && result.includes('vendor.js') && /250\s*ms/.test(result)) {
    checks.push('W pierwszej próbie serwera rozłączyła się sesja HTTP w NPC Studio, a inicjalizacja testowego vendor.js przekroczyła limit 250 ms.');
  }
  if (retry) checks.push('Po osobnym uruchomieniu plików z błędami przeszło ' + retry[1] + ' z ' + retry[1] + ' testów.');
}
const screens = audit.report.length + 1 + extra.report.length;
checks.push('W obu częściach Atlasu sprawdziliśmy łącznie ' + screens + ' widoków, w tym ' + extra.report.length + ' w porcie i jego przygodach. Osobno sprawdziliśmy Wayfindera oraz lot sterowca przez klasyczne TCP.');
if ((await log('smoke-final')).includes('[smoke:dist] ok')) checks.push('Gotowa paczka klienta przeszła test uruchomieniowy.');
if ((await log('admin-smoke')).includes('all 18 switches off')) checks.push('Na odizolowanym serwerze zapisaliśmy i odczytaliśmy 18 przełączników.');
const focused = [...(await log('feature-tests')).matchAll(/Tests\s+(\d+) passed \(\1\)/g)];
if (focused.length === 2) {
  const total = focused.reduce((n,m) => n + Number(m[1]), 0);
  checks.push('W osobnym zestawie obejmującym obie części Atlasu przeszły wszystkie testy (' + total + '). Zestawy częściowo się pokrywają.');
}
if (tests.length) list.push('', '## Sprawdzenie', '', tests.join(' · ') + ' · ' + screens + ' widoków w przeglądarce', '', checks.join(' '));
const data = { chapters, count, art, cues, captures, stories, catalogue, tests, checks, screens };
const html = (await text('tools/audit/ventures-report.html')).replace('/*REPORT*/null', () => JSON.stringify(data).replaceAll('<', '\\u003c'));
await mkdir(out, { recursive: true });
await writeFile(out + '/NodeUO.html', html);
await writeFile(out + '/Lista.md', list.join('\n').replace('##COUNT##', count) + '\n');
const newer = list.slice(list.findIndex(line => line.startsWith('## Podniebny port')), list.indexOf('## Opowieści'));
await writeFile(out + '/Nowe-286.md', '# NodeUO · 286 nowych zmian\n\n' + newer.join('\n'));
await writeFile(out + '/Lista.csv', '\ufeff' + csv.map(row => row.map(v => '"' + String(v).replaceAll('"','""') + '"').join(';')).join('\r\n') + '\r\n');
console.log({ count, stories: stories.length, activities: systems.size, tests, bytes: Buffer.byteLength(html) });
