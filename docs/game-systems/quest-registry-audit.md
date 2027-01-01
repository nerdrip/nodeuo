# Kroniki Britain · 154 przygody po Create World

Po pełnym **Create World 8** gracz może rozpocząć wszystkie 154 przygody z `quests-extracted.json`. Każda ma nagrodę i wskazany punkt startu lub położenie celów. Pierwsze 100 zleceń działa w dwóch dziennikach. Pozostałe 54 mają własne scenariusze w Mondain’s Legacy (ML). Liczymy identyfikatory przygód, więc każde zadanie występuje w zestawieniu raz.

## Pierwsze kroki

W Britain na Trammel znajdź tablicę **Chronicles** przy 1495, 1628, Z 10. Użyj jej dwukrotnie albo wpisz `[chronicles`. Polecenie `[quests-catalog` prowadzi do tego samego katalogu. Możesz wyszukać fragment nazwy, identyfikator lub rodzaj celu.

1. Wpisz `[chronicles token-of-love`. Wybierz zwykłe przyjęcie lub dziennik Mondain. Wybierz cel, żeby włączyć strzałkę na swojej mapie.
2. Podejdź do **Cutpurse's cache** na Trammel przy 1367, 1996, Z 0. Zbadaj skrytkę, dobierz metodę i wróć do aktywnego zlecenia przez `[chronicles active`.
3. Wybierz **Collect reward**. Przy oddaniu serwer jeszcze raz przelicza zawartość plecaka. Jeżeli nie da się wypłacić nagrody, zachowasz aktywne zadanie.

| Co chcesz zrobić? | Gdzie zacząć? |
|---|---|
| Zdobyć materiały lub upolować wskazanego stwora | `[chronicles gather` lub `[chronicles hunt`. [Stanowiska, bramy i łowiska](import-sources.md) |
| Dostarczyć paczkę, podjąć eskortę lub rozwiązać próbę | `[stories`. W Britain kryształowa kula stoi przy 1491, 1626, Z 12. [Nocna Poczta](restored-stories.md) |
| Odnaleźć zaginione tygrysy | `[chronicles pride-of-the-ambush`. Wybierz drzwi wolnej zagrody, uwolnij pięć młodych i doprowadź je do Kuraka |
| Otworzyć tajne przejście | `[secrets`. [Dom o ośmiu drzwiach](eight-secrets.md) |
| Uratować statek uwięziony w lampie | `[puzzles` lub lampa przy 1498, 1629, Z 10. [Szlaki zagadek i Puzzle Studio](puzzle-trails.md) |

Przy tablicy, na polu **1493, 1628, Z 10**, stoi kompas wypraw. Wybierz Lunę, aby dotrzeć do sześciu płyt na Malas. Dolina Eodon prowadzi do tygrysów Kuraka. Na Wyspie Ognia idź dwa pola na północ do Underworld. To droga do Dugana i dwóch ścian na Ter Mur. Kompas w miejscu lądowania umożliwia powrót. Ograniczenia podróży i aktywna eskorta mogą zablokować wyprawę.

## Pokrycie importu

| Mechanika | Liczba | Realizacja |
|---|---:|---|
| Zbiórka | 60 | 108 celów, 88 stanowisk i obsługa materiałów z plecaka |
| Polowanie | 40 | 50 celów, 49 rodzajów przeciwników z własnymi łowiskami |
| Nowe przesyłki | 27 | Zapieczętowany ładunek przypisany do postaci, punkt doręczenia i podpis |
| Nowe eskorty | 12 | Konkretny podróżny z własną trasą i kontrolą przybycia |
| Nowe kolekcje | 3 | Eksponat, zagadka kustosza i potwierdzenie daru |
| Nowe próby | 8 | Trzy kroki dla każdej przygody |
| Nowe łowy żywiołaków | 2 | Po 12 przeciwników i raport po walce |
| Istniejące historie | 2 | Dugan ma fizyczną eskortę w Underworld. Ratunek tygrysów korzysta z zagród XML |

W 52 wcześniej nieaktywnych wpisach brakujące trasy, odbiorcy i reguły są autorską interpretacją NodeUO. Surowe dane pozostają bez zmian. Spośród 60 pustych wykazów nagród **38** uzupełnia tabela stawek od 100 do 1500 sztuk złota w `quests/_extracted.js`. Kolejne **22** otrzymały złoto i sławę według rodzaju zlecenia Nocnej Poczty. Pozostałych 94 przygód dotyczą istniejące nagrody. Wartość identyfikatora lokalizacji w polu ilości przedmiotu oznacza jedną sztukę.

Zwykłe i ML zlecenia mają oddzielne zapisy postępu. Tablica pozwala wybrać jeden dziennik dla danego podejścia. Znaleziska ze stanowisk i paczki nie są przedmiotami handlowymi. Możesz uzupełnić brakującą ilość materiałami z plecaka. Dostępne są też komendy `[questprogress`, `[questturn <id>`, `[mlquest status` i `[mlquest turn <id>`. Historie z własną obsługą wymagają wizyty na miejscu. Niezależne wątki z takim samym identyfikatorem w `[chain` mają osobny przebieg.

## Jak sprawdzić wynik

- [Audyt Create World](createworld-audit.md) obejmuje sześć map, naprawę bez duplikatów, zapis i ponowne wczytanie SQLite. Przed pełnym przebiegiem serwer sprawdza obecność wymaganych modułów i zgłasza brakujące definicje, wypłaty i źródła obsługiwanych zadań.
- [Wykaz źródeł](quest-import-sources.json) wskazuje pozycje i dodatkowe powiązania z recepturami, łupami i kupcami. Wymaga konkretnego stanowiska lub łowiska dla każdego celu. Sam wpis w tabeli przedmiotów nie wystarcza do zaliczenia.
- Testy sprawdzają oba dzienniki, obsługę stanowisk, pojawianie się przeciwników, śmierć, wypłaty oraz ponowną próbę odbioru. Osobno sprawdzają wszystkie 53 zlecenia Nocnej Poczty przez odpowiedzi klasycznych okien UO i pięć powrotów tygrysów. Symulują część podróży i zdarzeń walki. Geometrię mierzą na lokalnym eksporcie map. Nie obejmują zmian wprowadzonych przez operatora ani ręcznego przejścia całej gry każdym klientem.

Z katalogu głównego repozytorium uruchom poniższe polecenia.

```sh
node tools/audit/quest-import-sources.mjs --check
node tools/audit/restored-story-sites.mjs
node tools/audit/createworld-cycle.mjs
pnpm --filter @uo/server exec vitest run --pool=threads --maxWorkers=2 --testTimeout=45000 test/chronicles.test.js test/quest-registry-audit.test.js test/quest-reward-lifecycle.test.js test/import-sources.test.js test/restored-stories.test.js test/kurak-enclosure.test.js test/expedition-passages.test.js test/eight-secrets.test.js
```
