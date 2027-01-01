# Szlaki zagadek w NodeUO

## Statek, o którym zapomniał przypływ

Na południe od schodów przy punkcie startowym w Britain tyka lampa. W środku pływa statek wielkości kciuka. Jego załoga próbuje nadać sygnał ratunkowy.

1. Na Trammel podejdź do **The Daylight Lamp** w Britain, **1498, 1629, Z 10**. Dwukrotnie kliknij lampę. Możesz też wybrać **Puzzle trails** w `[ventures` lub wpisać `[puzzles tide-forgot`.
2. **Track** pokazuje strzałkę do celu na bieżącej mapie. **Refresh** przelicza odległość. Strzałkę schowasz w dzienniku lub przez `[questoff`. Po dotarciu stań w zasięgu dwóch pól, w linii wzroku, i kliknij **Play**.
3. Po rozwiązaniu pierwszej planszy dziennik wskaże drugi przystanek. Ukończ trzy próby, przeczytaj list załogi i wybierz zdobyty tytuł przez `[titles`. Ostatnia wskazówka ma znaczenie także na mapie.

Własny dziennik szlaków otwiera `[puzzles`. Tajny szlak trafia tam dopiero po osobistym odkryciu pierwszego mechanizmu. Możesz trafić na niego przypadkiem. Dalsze przystanki nie zdradzą początku.

## Trzy rodzaje plansz

| Plansza | Jak działa |
| --- | --- |
| **Lights** | Przełączasz wybraną lampę oraz sąsiadów w pionie i poziomie. Odtwórz wzór z prawej strony. W rogu zmienią się trzy pola, na krawędzi cztery, a na środku pięć. |
| **Slide** | Przesuwasz numerowany kafel na puste miejsce obok. Ułóż kolejno liczby od 1 do 8, zostawiając wolny prawy dolny róg. |
| **Order** | Odczytaj wskazówki i naciśnij kolejne symbole. Po prawej widać dotychczasowe wybory. Powtórzenia są dozwolone. Pomyłka czyści sekwencję. |

**Undo** cofa ruch na bieżącej planszy. Historia obejmuje ostatnich 16 ruchów. **Reset** po potwierdzeniu przywraca tylko bieżący układ. **Help** otwiera pełny opis. **Clue** pokazuje wskazówkę autora, a **Show move** podpowiada ruch odpowiedni dla aktualnego stanu. Liczniki zachowują także próby sprzed cofnięć i resetów. Podpowiedź nie odbiera nagrody.

Postęp należy do postaci. Zapis świata zachowuje planszę, etap i statystyki. Ten sam przedmiot obsługuje równocześnie wielu graczy rozgrywających własne partie. Po zakończeniu możesz wrócić do pierwszego mechanizmu i wybrać **Play again**. Zdobyty tytuł pozostaje w kolekcji.

## Dodawanie własnej przygody

Administrator otwiera **Puzzle Studio** pod adresem `/puzzle-studio`.

1. Wybierz **New trail** albo **Duplicate**. Przy kopii podaj nowy identyfikator, własny tytuł nagrody i wolne miejsca dla etapów. Wbudowane opowieści są chronione przed nadpisaniem.
2. Ustaw fabułę i widoczność w **Story & reward**. Dla sekretu przygotuj trop w innej przygodzie lub na mapie. Pierwsze odkrycie odbywa się w świecie.
3. Ułóż od 1 do 8 etapów. Dla każdego podaj nazwę, współrzędne wraz z mapą i wysokością Z, treść zadania i wskazówkę. Selektor terenu pomaga znaleźć punkt. Na mostach i w budynkach sprawdź wysokość podłogi w grze.
4. W **Layout** zaprojektuj układ. Przejdź go w **Playtest**. Dla **Order** sprawdź z drugą osobą, czy sam tekst jednoznacznie wskazuje kolejność. Walidator sprawdza poprawność danych i rozwiązywalność plansz. Nie interpretuje fabuły.
5. **Save draft** przechowuje niedokończoną wersję poza grą. **Publish** udostępnia gotową przygodę. Po zmianie opublikowanej definicji gracz rozpocznie nową wersję od pierwszego przystanku. Już zdobyte tytuły pozostają.
6. W świecie po pełnym **Create World** publikacja uzgadnia ustawienie mechanizmów na mapie. Przy nieudanej aktualizacji sprawdź komunikat i użyj **Sync world** po usunięciu przyczyny. Na pustym serwerze publikacja zapisuje treść do następnego tworzenia świata.

[Ilustracja latarni i opis jej powstania](puzzle-trails-art.md)

## Tworzenie świata i zgodność

[Audyt kreatora świata](createworld-audit.md) zawiera pomiary wszystkich etapów i wyniki po restarcie. [Audyt zadań](quest-registry-audit.md) opisuje dostępne przygody, źródła celów i nagrody.

- Dane bazowe są w [puzzle-trails.json](../../apps/scripts/src/data/world/puzzle-trails.json). Plik o tej samej nazwie w katalogu zapisów przechowuje lokalne szkice i publikacje. Kopia bazy SQLite nie zawiera tej biblioteki. Zapisz bieżący szkic i wybierz **Export JSON**, żeby pobrać plik z lokalnymi szkicami i publikacjami. Przechowuj go z kopią bazy. Aby odzyskać bibliotekę, zatrzymaj serwer, zabezpiecz bieżący plik i umieść kopię w katalogu zapisów jako `puzzle-trails.json`. Po starcie sprawdź wersję i użyj **Sync world**.
- **RuntimeLandmarks** uruchamia rejestrację `puzzle-trails`. Pełny przebieg stawia pięć wbudowanych mechanizmów i wszystkie opublikowane przystanki. Na istniejącym serwerze można uzupełnić brakujące obiekty przez `[createworld force` lub użyć **Sync world** dla samych zagadek w ukończonym świecie.
- Powtórzenie zachowuje poprawne obiekty. Przebieg dla wybranych map działa w ich granicach. Przeładowanie skryptów odnawia obsługę istniejących mechanizmów, nie odtwarza usuniętego świata. W razie uszkodzenia lokalnego katalogu pełny przebieg zgłasza błąd i zachowuje dotychczasowe lokalne mechanizmy do odzyskania pliku.
- Wyłączenie `adventure.puzzles` zamyka wejście i obsługę ruchów. Standardowe pakiety UO wystarczają do gry. Klient NodeUO może dodać ilustrację po negocjacji rozszerzeń. Serwer sprawdza postać, pozycję, tożsamość obiektu i aktualność planszy przy odpowiedzi.
- `node tools/audit/puzzle-trail-sites.mjs` sprawdza trasę na wyodrębnionej mapie Trammel. Próba uwzględnia statyczną geometrię, omija pola dekoracji, znaków i teleporterów oraz sprawdza dokładne kroki z finałowej wskazówki. Pomija lokalne budowle i bieżące zmiany terenu. Test wypisuje współrzędne sekretu.
- `pnpm --filter @uo/server exec vitest run test/puzzle-trails.test.js` odtwarza między innymi podwójne kliknięcie, obsługę okien, zapis i odczyt świata oraz zmianę wersji w trakcie gry.

## Odtworzenie raportu z trzema grywalnymi planszami

Uruchom polecenia z katalogu głównego projektu z wyodrębnionymi zasobami klienta i zainstalowaną przeglądarką Edge. Próby serwera używają odrębnych zapisów testowych. Kolejność ma znaczenie, ponieważ raport korzysta ze zrzutów ekranu oraz pomiarów generowania świata.

```sh
node tools/audit/quest-import-sources.mjs --check
node tools/audit/createworld-cycle.mjs
node tools/audit/puzzle-trail-sites.mjs
node tools/audit/puzzle-studio-browser.mjs
node tools/audit/puzzle-trails-browser.mjs
node tools/audit/chronicles-browser.mjs
node tools/audit/puzzle-report.mjs
node tools/audit/puzzle-report-browser.mjs
```

Otwórz lokalnie `artifacts/puzzle-trails/Szlaki.html`. Plik zawiera plansze z pierwszej historii, wspólne reguły gry, obrazy, wyniki audytu i wyszukiwarkę importów. Działa bez sieci. Nie zapisuje postępów postaci ani nie ujawnia odpowiedzi do ukrytej przygody.
