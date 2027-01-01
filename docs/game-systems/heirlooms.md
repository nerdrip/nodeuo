# Heirlooms. Gabinet pamiątek

Wpisz `[heirlooms`. Zwykłe okno UO pozwala porównać przedmioty, prowadzić zlecenie i zwiedzić wystawę. Klient NodeUO może dołożyć własną ilustrację. Na serwerze odpowiada za to przełącznik `adventure.heirlooms`. Dostęp do starszych poleceń `[legends` i `[museum` pozostaje niezależny.

## Osobista kolekcja

W **My case** znajdziesz pojedyncze przedmioty noszone i leżące w głównej części plecaka. Wpisz np. `[heirlooms brass clock` i wybierz **Search public copies**, żeby tymi samymi słowami przeszukać opublikowane kopie. Słowa mogą wystąpić w tytule, podpisie rzemieślnika lub nazwie kuratora. Kolejność słów jest dowolna.

**Begin item history** rozpoczyna historię przedmiotu. Wpisy podążają za nim przy zmianie właściciela. Rozpoczęcie historii nie wystawia jej w muzeum. **Legacy controls** prowadzi do istniejącej obsługi wystawiania lub przekazywania oryginału spadkobiercy. Publikacja wymaga osobnego potwierdzenia.

**Pin for comparison** przypina jedną pamiątkę. Otwórz inną i wybierz **Compare with pin**. Znajdź dwa różne wzory z takim samym podpisem i wybierz **Study matching marks**, by zdobyć przydomek *Collector of Signatures*. Podpis jest tekstem historycznym. Zgodność podpisów nie rozstrzyga tożsamości postaci. Po oddaniu przypiętego przedmiotu gabinet przestaje pokazywać jego szczegóły.

## Zlecenia

Wybierz zapisany przedmiot i **Commission**. Aktywne może być jedno zlecenie. Oddanie go w **Release pledge** zachowuje przedmiot i wcześniejsze pieczęcie.

| Pieczęć | Jak ją uzyskać |
|---|---|
| Reforged | Przekuj przedmiot po podjęciu zlecenia. |
| Victory | Załóż przedmiot i pokonaj wroga kwalifikującego się do wpisu o zwycięstwie. |
| Recovered | Odzyskaj przedmiot po utracie. |

W **Commissions** wybierz **Check progress** i **Claim seal**, dopóki nosisz przedmiot lub masz go w plecaku. Liczy się zdarzenie dopisane do jego historii po złożeniu obietnicy. Dziennik zachowuje początek oraz jedenaście najnowszych wpisów. Zbyt stary wpis może wypaść z tej listy. Zbierz trzy pieczęcie dla przydomka *Keeper of Three Marks*.

## Zwiedzanie i domowe wystawy

**Public tours** pokazuje publiczne kopie. **Passport → Next unseen mark** prowadzi do właściwej strony. Przeczytaj etykietę i użyj **Test me**. W paszporcie jest osiem rodzajów pieczęci za rozpoznanie wytworzenia, rozpoczęcia historii, przekucia, zwycięstwa, utraty, odzyskania, zmiany opiekuna oraz dziedziczenia. Cztery pieczęcie dają *Museum Guide*, osiem daje *Historian of the Eight*.

Gdy eksponat zawiera przynajmniej trzy różne rodzaje zdarzeń, **Bind lost pages** pozwala odtworzyć kolejność ich pierwszych wystąpień w zachowanych wpisach. Pomyłka odsyła do lektury. Rozwiązanie daje *Binder of Lost Pages*, a poprawne ułożenie pięciu rodzajów daje również *Chronologist*.

Właściciel domu może przez **Exhibition planner** wybrać jeden z trzech tytułów, potwierdzić i ustawić gablotę. Potrzebuje publicznego eksponatu i jednego wolnego miejsca na przytwierdzenie. Dostęp do domu pozostaje bez zmian. Gość w zasięgu wzroku do trzech pól od gabloty może użyć **Visit a cabinet** i rozwiązać tam **Test me** dla przydomka *Cabinet Reader*. Serwer sprawdza uprawnienia również w trakcie zagadek. Paszport nie zapisuje lokalizacji, nazwiska właściciela ani treści etykiet.

Testy można uruchomić w `apps/server` poleceniem `pnpm exec vitest run test/heirlooms.test.js`.

## Wdrożone pomysły

- Wielowyrazowe wyszukiwanie łączy nazwy pamiątek, podpisy rzemieślników i imiona kuratorów.
- Te same słowa można przenieść z osobistej kolekcji do wyszukiwarki publicznych kopii.
- Tematyczne półki wydzielają dzieła rzemieślników, trofea, odnowione przedmioty i rodzinne pamiątki.
- Zbiory można porządkować według ostatniego zdarzenia, początku historii, liczby wpisów lub tytułu.
- Czytelnia pozwala przewijać pełne wpisy bez ucinania dłuższych opisów na etykiecie.
- Przypięcie pamiątki pokazuje, kiedy dopisano do niej nową historię.
- Porównanie dwóch przedmiotów zestawia podpisy, daty, pokolenia, zwycięstwa, wzory i barwy.
- Odszukanie dwóch odmiennych wzorów z tym samym podpisem daje przydomek zbieracza sygnatur.
- Dopasowanie wzoru pamiątki odnajduje muzealne kopie o tym samym wyglądzie bazowym.
- Zlecenie przekucia sprawdza, czy kowal dopisał nowy ślad w historii wybranego przedmiotu.
- Zlecenie bojowe nagradza zwycięstwo odnotowane na założonej pamiątce po podjęciu próby.
- Zlecenie odzyskania pozwala zdobyć pieczęć za powrót utraconego przedmiotu.
- Niedokończone zlecenie można wznowić po wczytaniu świata albo zwolnić bez utraty pamiątki.
- Przewodnik po muzeum kieruje gracza do konkretnej strony z brakującym rodzajem zdarzenia.
- Po lekturze etykiety można odgadnąć rodzaj wybranego wpisu z pamięci.
- Osobisty paszport zbiera osiem pieczęci i wyróżnia przewodników oraz historyków.
- Zabawa w składanie rozsypanych kart sprawdza kolejność pierwszych wystąpień zdarzeń z prawdziwej historii.
- Trudniejszy wariant łamigłówki wyróżnia kronikarza, który poprawnie ułoży pięć różnych zdarzeń.
- Planer wystawy sprawdza gotowość domu i pozwala założyć gablotę z wybranym tytułem po potwierdzeniu.
- Zwiedzający domową wystawę mogą zdobyć dodatkową odznakę, rozwiązując zagadkę przy gablocie.
