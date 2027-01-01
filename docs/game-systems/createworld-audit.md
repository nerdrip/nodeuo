# Create World 8 · audyt świata i zadań

## Jak uruchomić

- **Nowy świat**. W panelu World → World setup zostaw wszystkie sześć map i jedenaście etapów. Wybierz `Review plan`, potwierdź i sprawdź zapis. W grze odpowiednikiem jest `[createworld` z konta administratora.
- **Istniejący świat**. Zrób kopię zapisu, wybierz pełne `Review repair` albo użyj `[createworld force`. To uzupełnia braki, aktualizuje rozpoznane starsze obiekty i po powodzeniu zapisuje wersję 8. Przy zwykłym restarcie starszego świata dodatkowa obsada czeka na migrację.
- **Naprawa wybranych miejsc**. Preset `Quests & secrets` obejmuje Doors, QuestNPCs i RuntimeLandmarks. Dla podróży, regionalnej obsady lub grup XML włącz również ich osobne etapy. Przy pierwszym uruchomieniu częściowy import pozostawia normalne odradzanie wyłączone. Wyliczenie numerów map w komendzie jest filtrem, nawet jeśli lista zawiera wszystkie sześć numerów.
- **Usuwanie**. `[deleteworld` i `[recreateworld` są poleceniami destrukcyjnymi. Po usunięciu choćby jednej mapy globalny znacznik kompletności zostaje wyzerowany, aby restart nie odbudował usuniętej zawartości. Odradzanie przywraca pełny udany przebieg. Nieudana odbudowa również zamyka tę bramkę.
- **Rozbudowa**. W sekcji Quests & secrets są odnośniki do Puzzle Studio oraz katalogów aktorów, kamieni i znalezisk. Publikuj własne wpisy jako warstwy o trwałych identyfikatorach. Nowa definicja zadania może wymagać osobnej obsługi warunku lub nagrody. Po publikacji odśwież plan i uruchom odpowiednie etapy. Sama zmiana współrzędnych w katalogu nie przenosi istniejącego obiektu.

Pełny przebieg najpierw sprawdza dostępność obsady, łańcuchów i wymaganych modułów świata. Błąd w trakcie etapu może pozostawić część zmian. Po usunięciu przyczyny sprawdź raport i powtórz naprawę. Profil laboratoryjny ma okrojoną zawartość, poniższe pomiary dotyczą zwykłego świata.

## Wynik pełnego przebiegu

Wersja 8 dodała **89 978 rekordów** na pustym serwerze z osobnym katalogiem zapisu. Poprzedni pomiar w wersji 7 dał 89 808. W etapie RuntimeLandmarks przybyły 174 rekordy, a osiem dekoracji przeszło pod opiekę własnego mechanizmu. Bilans wynosi 170 dodatkowych rekordów.

| Etap | Źródła w planie | Dodano przy pierwszym przebiegu |
|---|---:|---:|
| Decorations | 105 624 | 79 170 |
| Signs | 834 | 832 |
| Doors | 2 094 | 1 849 |
| Teleporters | 1 374 | 1 368 |
| Moongates | 25 | 25 |
| Shrines | 8 | 8 |
| XmlSpawners | 6 788 | 6 145 |
| RegionalNPCs | 141 | 141 |
| Sigils | 5 | 5 |
| QuestNPCs | 107 | 107 |
| RuntimeLandmarks | 21 modułów | 328 |

Licznik etapów łączy obiekty i rejestracje grup. Źródła mogą się powtarzać, generować kilka obiektów albo przekazywać obsługę innemu etapowi. W surowej tabeli dekoracji są 107 951 wierszy. Spośród 24 917 odwołań XML 19 956 bezpośrednio pasuje do identyfikatorów potworów po normalizacji. Pozostałe obejmują także przedmioty, kupców i wpisy rejestrowane przez skrypty. Pierwsze obsadzenie XML dodało 2 244 NPC, bez oczekujących grup.

| Pomiar | Przedmioty | Postacie | Grupy | Nowe rekordy etapów |
|---|---:|---:|---:|---:|
| Pusty zapis | 0 | 0 | 54 | — |
| Pierwszy przebieg | 93 955 | 2 509 | 6 279 | 89 978 |
| Powtórzenie | 93 955 | 2 509 | 6 279 | 0 |
| Zimny start z SQLite | 93 955 | 2 509 | 6 279 | — |
| Naprawa po restarcie | 93 955 | 2 512 | 6 279 | 0 |

Każdy z trzech przebiegów potwierdził zapis, jedenaście wykonanych etapów i zero zgłoszonych błędów. Porównanie sześciu odczytów SQLite, w tym po obu wyłączeniach serwera, wykazało ten sam zbiór numerów seryjnych przedmiotów. W wolniejszej próbie wersji 7 licznik przedmiotów zmalał o dwa. Osobny przebieg z opcją `--observe-expiry` odtworzył tę różnicę. Porównanie numerów seryjnych w SQLite wykazało wyłącznie wygaśnięcie dwóch `CrystalFieldTele`, po jednym na Felucce i Trammel. Moduł XML nadaje im 60 sekund życia, a skrypt `crystal-field-tele` usuwa je po upływie tego czasu. Liczebność aktywnego świata zależy od chwili pomiaru. W ostatniej próbie przybyły trzy postacie pomiędzy odczytem bazy i końcem naprawy. Liczniki wszystkich etapów naprawy wynosiły zero. W obu kierunkach potwierdzono obecność niewidocznych wyzwalaczy wejścia do Underworld.

Przed poprawką przy wyładowaniu skryptów znikało pięć obiektów mechanizmu Doom i siedem obiektów SA. Po wczytaniu pełnego zapisu znikało przy wyłączeniu również 25 publicznych bram. Ich zachowania rejestrują się ponownie przy starcie z zachowaniem numerów seryjnych. Jawne usunięcie zawartości nadal usuwa te obiekty.

## Pokrycie treści

- **Zadania wieloetapowe**. 85 łańcuchów, 231 etapów i 246 celów. Test emituje rzeczywiste zdarzenie `mobile:doubleclick` dla każdego zleceniodawcy i 34 celów rozmowy. 77 różnych zleceniodawców i pozostałe cele wymagają łącznie 91 identyfikatorów. Daimyo Tao i cesarza zapewnia moduł Haochi. Królowa Solen wiąże ścieżkę z wybranym ulem. Katalog nagród pokrywa 95 oznaczeń. Sprawdzono 29 grup starć oraz przeciwnika w pojedynku Haochi.
- **Podróże**. Wszystkie 28 celów odwiedzin ma fizyczny kamień działający także przy braku odpowiedniej nazwy w dostawcy regionów. Pozycje podają `[chain list` i `[chain status <id>`. Dla dostępnych map sprawdzono wysokość terenu i możliwość wejścia oraz powrotu na sąsiednie pole.
- **Poszukiwania**. 36 specjalnych materiałów otrzymało miejsca przeszukania. Poszukiwanie zalicza pakiet wymagany w aktualnym etapie wyłącznie zainteresowanej postaci. Nie wytwarza przedmiotów na handel. Pozostałe cele zbiórki nadal korzystają z ekwipunku, walki lub rzemiosła. Dopasowanie uwzględnia m.in. `blank-scroll`, `ChainChest` i `StuddedChest`. Wymagania szczególnego materiału nie opierają się na kolorze.
- **Dwa podziemia**. W `khaldun-nightmare` po wizycie w dole szukaj skrzyni na Felucce przy 5495, 1370. W `underworld-puzzle-room` cztery osobne dźwignie pływów otaczają kamień na Ter Mur przy 1096, 1178. Skrzynia stoi przy 1098, 1182. Zagadka otwiera standardowe okno UO. Każda postać otrzymuje własny postęp. Powtórzenie dźwigni, odpowiedź po odejściu i rozwiązanie w innym podziemiu nie zaliczają celu.
- **Sekrety**. 90 źródłowych wierszy tajnych drzwi daje 88 progów. Dwie pary powtarzają to samo pole na Felucce i Trammel. Generator ustawia flagę odkrycia i naprawia brakujące flagi na rozpoznanych starszych drzwiach bez nadpisywania edycji i poprzedniego odkrycia. Sześć płyt na Malas oraz dwie ściany na Ter Mur tworzą [Dom o ośmiu drzwiach](eight-secrets.md). Każda ma osobną zagadkę, przejście i pieczęć. Starsze dekoracje o dokładnie zgodnych właściwościach zachowują numery seryjne przy naprawie.
- **Moduły świata**. Oprócz pięciu obiektów `puzzle-trails`, 42 znalezisk, 28 kamieni i 29 grup przeciwników zainstalowano narratora, 13 ołtarzy czempionów, dwa filary Despise, ołtarz i pięć elementów mechanizmu Doom, ołtarz Exodus, trzy postacie Haochi, siedem obiektów lochów SA, mistrza Sky Garden, dwa obiekty Twisted Weald i dziesięć punktów lochów XML.
- **Dzienniki**. [Kroniki Britain](quest-registry-audit.md) obejmują 154 identyfikatory. Po wczytaniu skryptów każdy ma trasę i nagrodę. Punkt startowy to tablica w Britain na Trammel (1495, 1628, 10). Na badanym serwerze działało 245 definicji ML i 117 klasycznych, w tym 100 wspólnych importów. Żaden wpis ML nie pozostał w archiwum.

## Nowa zawartość wersji 8

| Moduł RuntimeLandmarks | Pierwsze uruchomienie | Zastosowanie |
|---|---:|---|
| `quest-ledger` | 1 | Tablica i wyszukiwarka zleceń w Britain |
| `import-sources` | 88 | [Stanowiska zbierackie](import-sources.md) |
| `import-hunts` | 49 | Łowiska przy siedmiu bramach Trammel |
| `restored-stories` | 28 | 26 placówek [Nocnej Poczty](restored-stories.md) i dwie grupy żywiołaków |
| `eight-secrets` | 8 | Osobiste zagadki i przejścia |
| `expedition-passages` | 4 | Kompasy w Britain, Lunie, Dolinie Eodon i na Wyspie Ognia |

Każdy stały dodatek do podstawowego świata powinien mieć etap w Create World. W przypadku oddzielnego modułu zarejestruj podgląd liczby obiektów na mapach, tworzenie i usuwanie przez `registerWorldContentSeed`. Dodaj go do wymaganych modułów w `commands/admin/createworld.js`. Sprawdź najpierw pustą bazę, potem ponowienie, naprawę i odczyt po restarcie. Dla nowych miejsc zweryfikuj drogę w obie strony i dostęp zwykłego gracza. Narzędzie `tools/audit/createworld-cycle.mjs` porównuje także stan trwałych obiektów z zapisem SQLite.

**Naprawione przejścia SA**. Siedem dawnych znaczników miało współrzędne Y powyżej 3400 na mapie 4. Tokuno ma wysokość 1448. Nowe wejścia i wyjścia leżą na Ter Mur, na mapie 5. Pełna naprawa przenosi rozpoznane starsze obiekty z zachowaniem numeru seryjnego. Zwykły restart ani naprawa jednej mapy nie przenoszą między mapami dawnych znaczników. Test sprawdza każde z siedmiu pól wejściowych i siedmiu docelowych, w tym przynajmniej dwa odwracalne podejścia oraz brak kolejnego wyzwalacza na polu docelowym.

| Przejście | Pole wejściowe (X, Y, Z) | Cel (X, Y, Z) |
|---|---|---|
| Wejście przy Apollo, aktywne Sacred Quest lub dostęp administracyjny | 795, 3438, −10 | 41, 150, −5 |
| Most w grobowcu | 45, 150, −5 | 41, 166, −5 |
| Sekretne drzwi z kluczem `0x1010` w plecaku | 29, 166, −5 | 41, 108, −5 |
| Pierwszy szyb Underworld | 1106, 1159, −12 | 1145, 998, −42 |
| Drugi szyb Underworld | 1149, 999, −43 | 1173, 863, 0 |
| Wyjście z Underworld | 1169, 864, 0 | 787, 3438, −10 |
| Wyjście z grobowca | 29, 150, −5 | 791, 3435, −10 |

Audyt sprawdza integrację źródeł, obsługę etapów i wybrane zdarzenia. Nie rozgrywa od początku do końca wszystkich zadań, nie dowodzi istnienia ciągłej drogi od punktu startu na każdą mapę i nie sprawdza każdego łańcucha wytwarzania materiałów.

## Powtarzanie pomiaru

Z katalogu głównego repozytorium uruchom poniższe polecenia. Skrypt cyklu używa własnych tymczasowych zapisów i lokalnych portów testowych. Zapisuje wyniki w `artifacts/audit/createworld/cycle.json` i usuwa własny tymczasowy zapis po zakończeniu.

```sh
node tools/audit/createworld-integrity.mjs
node tools/audit/quest-chain-integrity.mjs
node tools/audit/quest-import-sources.mjs --check
node tools/audit/restored-story-sites.mjs
node tools/audit/createworld-cycle.mjs
node tools/audit/createworld-cycle.mjs --observe-expiry
node tools/audit/world-setup-browser.mjs
pnpm --filter @uo/server exec vitest run --maxWorkers=2 --testTimeout=25000 test/admin-world-setup.test.js test/createworld-spawners.test.js test/createworld-quests.test.js test/ml-fieldwork.test.js test/quest-encounters.test.js test/quest-reward-lifecycle.test.js test/quest-chains-completion.test.js test/door-placements.test.js test/layered-catalog-runtime.test.js test/world-population-audit.test.js
```
