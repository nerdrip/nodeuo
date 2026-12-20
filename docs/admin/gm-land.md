# GM Land · pierwsza sesja

GM Land jest dodatkowym serwerem NodeUO uruchamianym na żądanie z panelu administratora. Działa na standardowej trawie Trammelu w Green Acres, z centrum w `5760, 1152, 0`. Obszar startowy nie wymaga podmiany plików mapy. Zwykła Ultima i webowy klient używają tych samych współrzędnych. Osobny proces, konta i zapis pozwalają stawiać domy i testować mechaniki bez zmiany głównego świata.

## Jak wejść

Na Windows, po przygotowaniu zasobów, `tools\bats\run-all.bat` uruchamia klienta i serwer z panelem. Domyślna zakładka to [GM Land](http://127.0.0.1:2596/#gmland). Jeśli główny serwer już działa, otwórz panel tego procesu.

1. Uruchom serwer z panelem i webowego klienta zgodnie z [szybkim startem](../../QUICKSTART.md). Zaloguj się do głównego panelu jako **GM**, **GameMaster** lub **Admin** i otwórz **GM Land** (`/#gmland`).
2. Wybierz **Start town** albo **Resume world** i poczekaj na stan **online**. Administrator może też wybrać **Open empty field**.
3. **Play in browser** uruchamia klienta na `http://localhost:5173` i loguje Cię do gry oraz panelu poligonu. Utwórz pierwszą postać i wpisz `[gmland`. Przy kolejnych wejściach klient automatycznie wybiera jedyną postać. Jeżeli masz ich kilka, zobaczysz listę. Sam panel testowy otworzysz przez **GM Land panel**.
4. W klasycznym kliencie użyj **ClassicUO login**, adresu `127.0.0.1`, wskazanego portu TCP i połączenia bez szyfrowania. Wprowadź wyświetlony login i jednorazowe hasło w ciągu 90 sekund. Przy kolejnym połączeniu wygeneruj nowy kod. Oba klienty używają tych samych postaci testowych.
5. Jako Admin wybierz **Refresh world**, swoją postać i rangę **Player**, aby sprawdzić koszty czarów, zmęczenie i ograniczenia dostępu. Po zmianie rangi połącz się ponownie, żeby odświeżyć katalog poleceń klienta. Zmiana roli w grze pozostawia uprawnienia panelu bez zmian.

## Konto dla testera

1. Jako **Admin** otwórz **GM Land → Invite a tester** w głównym panelu lub w panelu poligonu. Wpisz np. `Lara` albo zostaw pole puste, aby wygenerować nazwę.
2. Wybierz **Create tester**. Skopiuj login (np. `lab_lara`) i hasło wyświetlane przez 30 sekund. Przekaż testerowi link **Web** lub adres **ClassicUO**. Hasło przekaż osobno. Po restarcie sprawdź nowe porty.
3. Tester wpisuje swoje dane w ekranie logowania do GM Land. Konto zaczyna jako **Player** i działa wyłącznie w tym świecie. Nawet przyznanie mu rangi GM w grze nie daje dostępu do paneli. Serwer testowy nasłuchuje lokalnie. Zdalny tester potrzebuje prywatnego tunelu.

## Dostęp personelu

Konto personelu ma własne postacie i ekwipunek w każdym świecie testowym. W bazie poligonu ma techniczny login `staff_…`. Główne hasło pozostaje w głównym panelu. Bilety wejścia są jednorazowe i wygasają po 90 sekundach. Wylogowanie z głównego panelu lub utrata uprawnień kończy powiązane sesje gry i panelu. **Show fallback login · Architect** udostępnia administratorowi awaryjne konto operatora z hasłem zmienianym przy każdym starcie.

Do wrażliwych zmian po pięciu minutach użyj **Confirm access** w zakładce **GM Land** głównego panelu. Potwierdzenie obejmuje także już otwarty panel testowy. Zarządzanie światem, zaproszenia i dostęp do danych operatora wymagają rangi Admin.

## Okno testów w grze

Wpisz `[gmland` na czacie bez końcowego nawiasu. Polecenie działa tylko w GM Land. Dawne makra z `[lab` nadal działają. Klient webowy pozwala kliknąć cały wiersz i pokazuje miniatury, jeśli ma odpowiednie grafiki. W wyszukiwarce naciśnij **Enter** lub kliknij **Search**. W klasycznym kliencie klikaj przyciski przy podpisach.

| Zakładka i skrót | Co możesz zrobić |
| --- | --- |
| Travel · `[gmland travel` | Wybierz jedną z 13 stacji. Przycisk **Moonwell** zawsze prowadzi na plac. |
| Field guide · `[gmland guide` | Otwórz trzy wskazówki dla najbliższej stacji. **Previous** i **Next** przewijają karty, **Visit district** przenosi postać. |
| Creatures · `[gmland creatures` | Wyszukaj np. `ogre` i wybierz **Point · 3**. Wskaż ziemię w promieniu 16 pól. **Arena** wysyła grupę i postać na arenę. |
| Housing · `[gmland houses` | Wybierz budynek i wskaż wolny teren lub skorzystaj z zarezerwowanej działki. **Undo last** po potwierdzeniu usuwa ostatni tak postawiony dom danej postaci w bieżącej sesji. |
| Character · `[gmland character` | Zmień imię. GM może ustawić statystyki, wyszukać umiejętność przez **Find a skill by name**, wpisać jej wartość 0–120, sprawdzić śmierć i wskrzesić postać. ID 0 obejmuje wszystkie umiejętności. Puste pole **Value** zachowuje ich wartości. |
| Equipment · `[gmland items` | Znajdź szablon i dodaj przedmiot do plecaka. |
| Magic · `[gmland magic` | Wyszukaj czar po nazwie, szkole lub numerze. Obowiązują zasady rzucania dla aktualnej rangi. |
| Weather · `[gmland weather` | Ustaw porę dnia, opady i latarnie dla całego świata testowego. |
| Challenges · `[gmland trials` | Wybierz próbę lub wystaw falę na arenie. **Clear summoned waves** po potwierdzeniu usuwa przywołane grupy wszystkich testerów. |
| Systems · `[gmland systems` | Przenieś się do odpowiedniej dzielnicy i otwórz wybraną aktywność. |
| Commands · `[gmland commands` | Wyszukaj dowolną dostępną komendę, przeczytaj opis i wpisz argumenty. |

Przywoływanie grup, budowanie z katalogu, tworzenie przedmiotów i zmiany klimatu wymagają rangi GM lub wyższej. Serwer sprawdza uprawnienia również po otwarciu okna.

Po aktualizacji zatrzymaj GM Land, zrestartuj główny serwer, wybierz **Resume world** i odśwież klienta. Jeśli miasto zapisało się z pustą listą budynków, przy wznowieniu serwer poszuka wolnych działek na brakującą zabudowę. Zachowa istniejące domy, przedmioty i postacie. Wariant **Open empty field** zachowuje pusty teren. Nie trzeba resetować zapisu ani odświeżać kopii skryptów.

Katalog domów i statków pochodzi z `apps/client/public/assets/multi.json`. Jeśli serwer nie widzi tego pliku, przywróć go na komputerze serwera i ponownie uruchom GM Land. Opcjonalny pakiet `nodeuo-originals` nie jest wymagany.

## Pierwszy spacer

1. Na placu **Moonwell** kliknij dwukrotnie **Mira the Guide**. Tak samo działają drogowskazy, portal przy studni, kamienni strażnicy Akademii i latarnie. Wpisz `[gmland guide arena`, żeby przeczytać o arenie bez przenoszenia postaci.
2. Wpisz `[gmland lamps`, potem `[gmland weather`. Wybierz **Clear → Noon → Midnight** i przełącz **Lamps off → Lamps on**. Obserwuj rozświetlony bruk i postać latarnika **Finn**. Kliknij go dwukrotnie, aby otworzyć wskazówki. **Sunrise** ustawia godzinę 05, **Sunset** godzinę 23. Zegar dalej biegnie. Jeśli obraz pozostaje jasny, w **Options → Graphics → Lighting & advanced** wyłącz **Custom light override**.
3. Wpisz `[gmland harbor`. Na pokładzie sprawdź `[boat status`, wpisz `[boat anchor raise` i `[boat forward 3`. Skręć przez `[boat right`. Po próbie użyj `[boat stop` i `[boat anchor drop`. Wróć przez `[gmland gate`.
4. Wpisz `[gmland houses` i wyszukaj `0x64`. Wybierz dom, potem **Build on the reserved plot**. Aby usunąć tę próbę, ponownie otwórz **Housing** i potwierdź **Undo last**.

## Stacje

Zacznij od `[gmland kit`. Do plecaka trafi torba z materiałami, a obok niej czyste zwoje, lutnia i księgi z lokalnych szablonów, jeśli ich brakuje. Polecenie gracza ma minutę odnowienia. Wpisz `[gmland tour`, aby wybrać zajęcie. Serwer przeniesie Cię do dzielnicy i wywoła zwykłą komendę z uprawnieniami postaci. Lista zależy od załadowanych skryptów. Wybierz **Dreamwalking** i otwórz **Chronicle** albo **Silverglass** i nagraj sześć sekund ruchu.

| Polecenie | Próba |
| --- | --- |
| `[gmland gate` | Plac i powrót z dowolnej stacji |
| `[gmland academy` | Zaklęcia, cele, przemiany i fala dwóch kamiennych strażników |
| `[gmland market` | Sprzedawcy, zaopatrzenie i [życie miast](../game-systems/living-towns.md) |
| `[gmland arena` | Manekiny, fale wybranych stworzeń i dziennik walki |
| `[gmland build` | Miejsce na budynek przypisany do wybranej postaci |
| `[gmland crypt` | Śmierć, duch, wskrzeszenie i zjawy |
| `[gmland lamps` | Domy, latarnie, pora dnia i pogoda |
| `[gmland stables` | Zwierzęta i oswajanie |
| `[gmland run` | Biegnij na wschód przez 60 pól między znacznikami. Czas od pierwszego do ostatniego kroku, liczba kroków biegiem i zmiana staminy trafiają do panelu. |
| `[gmland thieves` | Skrzynie z trzema poziomami trudności zamków |
| `[gmland plains` | Wolny plac na własne próby |
| `[gmland harbor` | Łódź na prawdziwym morzu, w osobnej lokalizacji Trammelu |
| `[gmland vault` | [Ember Vault](green-acres-vault.md), współdzielone podziemia z sześcioma komnatami i nagrodami |

Pusty układ zachowuje punkty podróży i nie stawia dekoracji. Łódź i podziemia powstają na żądanie. Polecenie `[gmland rebuild 314` wymaga co najmniej GM i przebudowuje wspólne podziemia z podanego ziarna. Postacie z wnętrza wracają na plac.

## Próby i odtwarzanie

- **Copy build** kopiuje w jedną stronę podstawowe atrybuty, punkty umiejętności, dziesięcinę i wygląd noszonych przedmiotów. Repliki w torbie korzystają z miejscowych szablonów, jeśli zgadza się identyfikator, grafika i warstwa. Przy braku szablonu dostajesz samą grafikę i kolor. Bank, złoto, modyfikatory unikatów, skrypty, zadania, własność i uprawnienia pozostają w źródłowym świecie. **Outfitter → Load gear → Give gear** dodaje wybrany element do plecaka. Załóż go normalnie w grze, żeby sprawdzić wymagania i konflikty warstw.
- **NPC inspector** pokazuje bieżące zachowanie AI i przewidywaną trasę do celu lub miejsca pracy. Podaj godzinę i zapas, aby zasymulować reakcję kupca. Panel głównego świata udostępnia osobny podgląd na podstawie numeru postaci.
- **Repeatable melee trial** wykonuje od 1 do 100 starć dwóch grup w wydzielonym wątku. Używa statystyk szablonów i wzorów walki wręcz. Pomija czary, teren, przeszkody i decyzje pełnego AI. **Export test** pobiera test do uruchomienia z katalogu głównego projektu. Do mierzenia przepustowości służy [Performance](../architecture/performance-lab.md).
- **Save checkpoint** zatrzymuje poligon, czeka na zapis, kopiuje świat z kontami i ponownie uruchamia serwer. **Restore** pracuje na kopii punktu. **Archive** usuwa wpis z listy dwunastu punktów i zachowuje pliki na dysku. **New town** i **Empty meadow** zakładają nowy świat. Przed zmianą zachowaj punkt, do którego chcesz wracać.
- **GM Land panel** otwiera edytor ISO i Script Studio dla poligonu. Skrypty mają odrębną kopię, zachowaną przy zmianach świata. **Copy current scripts** tworzy świeżą kopię z głównego serwera i ponownie uruchamia poligon. Przywracanie punktu nie cofa zmian w skryptach. Nie ma automatycznej publikacji do głównego świata.
- **Content Studio** na poligonie korzysta z osobnej kopii katalogów. Pierwsze uruchomienie i **Copy current scripts** kopiują też zmiany z `data/local/overrides` oraz nowe wpisy z `data/local/custom`. Po zmianie dekoracji lub postaci regionalnych opublikuj katalog z przeładowaniem skryptów i odśwież [World setup](world-setup.md), aby sprawdzić liczby dla wybranych map. Punkt kontrolny świata zachowuje bieżącą wersję skryptów i katalogów przy odtwarzaniu. Aby cofnąć lokalną zmianę katalogu, przywróć wpis w edytorze.

## Próba porównawcza AI

1. W **Encounter Studio** wybierz **Example** i **Run scripts**. Dwa zespoły przechodzą przez przesmyk. Klikając środkowe kolumny planszy, zmienisz położenie przeszkód. **Play** odtwarza starcie, suwak pozwala zbadać konkretną półsekundę. **Behaviour trace** pokazuje ostatnie zdarzenia do wskazanego czasu.
2. **Save locally** zapisuje ustawienia i wynik odniesienia w tej przeglądarce. Otwórz **GM Land panel → Script Studio**. Po zapisaniu modyfikacji kopii zachowania uruchom w głównym panelu tę samą próbę. Każdy przebieg czyta pliki od nowa. **Identical replay** oznacza taki sam skrót stanów, ruchów i zdarzeń. Czas procesora jest porównywany osobno.
3. **Export regression** pobiera plik `nodeuo-encounter.mjs`. Umieść go obok głównego `package.json` i uruchom `node nodeuo-encounter.mjs` dla kodu repozytorium lub `node nodeuo-encounter.mjs "ścieżka/do/kopii/src"` dla lokalnego wariantu. Test kończy się błędem przy zmianie wyniku. Nie przechowuje kodu AI.

Plansza 17 × 17 używa rzeczywistych skryptów zachowań bojowych z lokalnej kopii, ograniczonego zestawu usług walki, uproszczonego wyboru przeciwnika i kolizji. Limit to 6 grup, 24 aktorów, 120 kroków i pierwsze 512 zdarzeń. Tryb obsługuje dziesięć rodzin zachowań. Własne zachowania, czary zależne od całego świata i sieć sprawdzaj w fizycznej **Arena** na kopii punktu kontrolnego.

## Podgląd i narzędzia

- **World Editor → Inspect** pozwala kliknąć znacznik NPC. Włącz warstwę postaci. Turkusowa linia pokazuje przewidywaną trasę przy dostępnym celu. **Copy to GM Land** tworzy nowego NPC z lokalnego szablonu, statystyk i zachowania. Kupiec trafia na rynek, stworzenie na arenę. Graf dostaje własny identyfikator `replay-…`, a przeciwnik i właściciel są ustalani od nowa. Użyj **AI Graphs → Follow NPC** w odpowiednim panelu, aby oglądać decyzje.
- **Spell Studio → Inspect selected player** odczytuje reguły domu wybranej postaci testowej. Stań w domu, zmień warunki lub wywołaj sygnał i ponów inspekcję.
- **Economy Studio → Load live markets** odczytuje zapasy głównego świata. Ustaw popyt, produkcję, cenę, koszt i wielkość dostawy. **Simulate trade** pokazuje 24 okresy z dostawą w dwunastym. Stan magazynu i taryfa wpływają na sprzedaż. Projekcja pomija rabaty indywidualne i ruch NPC. Nie dokonuje transakcji.

## Pliki i granice izolacji

Dane poligonu znajdują się w ignorowanym przez Git `apps/scripts/.gm-land/<identyfikator>/`. Identyfikator zależy od bezwzględnej ścieżki głównego zapisu. Plik `index.json` wskazuje bieżący świat, wersję skryptów i aktywne punkty. Poprzednie wersje zajmują miejsce na dysku. Przed konserwacją zatrzymaj poligon i zrób kopię katalogu.

Proces potomny dostaje własne dane operatora oraz ograniczenia zapisu Node do bieżącego zapisu i kopii skryptów. Współdzielone zasoby klienta i kod silnika pozostają do odczytu. Skrypty działają w Node z dostępem do odczytu plików, sieci, wątków i dodatków. Stosuj wyłącznie zaufany kod. Uruchamianie nieznanych skryptów wymaga zewnętrznej izolacji systemowej.

## Kontrola

`node tools/audit/gm-land-catalogues-browser.mjs` uruchamia tymczasowy poligon. Test sprawdza publikację zmienionych i nowych rekordów, podgląd liczby dekoracji, drzwi i postaci regionalnych w **World setup**, ponowne uruchomienie serwera i odtworzenie punktu kontrolnego. Porównuje także plik bazowy dekoracji przed próbą i po niej.

Zobacz [porównywanie zrzutów ekranu](gm-land-images.md) oraz [kamerę i efekty otoczenia](../../apps/client/ATMOSPHERE.md).

Limit inicjalizacji jednego skryptu na poligonie wynosi 1500 ms ze względu na odczyt świeżych kopii katalogów. Główny serwer zachowuje dotychczasowe ustawienia. Po nagłym zatrzymaniu procesu najpierw użyj **Resume world**. Zapisany stan wróci z ostatniej zatwierdzonej wersji. Niezapisane ruchy mogą przepaść. Zobacz [odzyskiwanie świata](../architecture/world-boot-recovery.md).

`pnpm audit:gm-land` uruchamia osobny serwer, weryfikuje odpowiedzi TCP, logowanie WS, klasyczne gumpy, podstawowe działania administratora, zapis i odtworzenie oraz panel w przeglądarce. `node tools/audit/gm-land.mjs --render` dodatkowo loguje prawdziwego klienta webowego w Edge i zapisuje obrazy do `artifacts/gm-land`. Można wskazać inny kanał przeglądarki przez `BROWSER_CHANNEL`.
