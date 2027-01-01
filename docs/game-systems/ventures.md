# Venture Atlas · Przewodnik po wyprawach

Wpisz w grze `[ventures`. W kliencie NodeUO po połączeniu z naszym serwerem możesz też zajrzeć do **Folio → Shard**. Wybierz **The Bell Below**, jeśli masz kilka minut i chcesz odkryć jedno z pięciu zakończeń. Jeśli grasz z kimś, wypróbujcie **Lantern Crew → Constellation**. Wymaga dwóch osób przy dwóch rozstawionych latarniach.

Dziewięć kolejnych wypraw znajdziesz w [Podniebnym porcie](sky-harbour.md) pod `[ventures harbour`. W kliencie NodeUO [Wayfinder](wayfinder.md) rozszerza notatnik o planowanie tras i pracę z ładunkiem.

## Co otworzyć

| Komenda | Pierwsze zadanie |
| --- | --- |
| [`[below`](below.md) | Wybierz nurka, oswobodź płaszczkę i napraw mechanizm wieży. |
| [`[wildsong`](wildsong.md) | Zbierz trzy ślady pod miastem na Trammel. Rozpoznaj zwierzę i wróć do pierwszego punktu. |
| [`[crew`](crew.md) | Sprawdź ekwipunek, rozstaw latarnie albo zanurkuj po perły. |
| [`[hearth`](hearth.md) | Na placu miejskim przygotuj placek z pięciu snopków pszenicy. |
| [`[oaths`](oaths.md) | Podejmij próbę **Footwork → The anchor**. Traf przeciwnika trzy razy z jednego pola i wygraj. |
| [`[heirlooms`](heirlooms.md) | W **My case** rozpocznij historię przedmiotu lub porównaj dwa podpisy rzemieślników. |
| [`[fieldnotes`](field-notes.md) | W kliencie NodeUO ustaw obóz i przypnij kompas albo rozpocznij własną próbę czasową. |
| `[titles` | Wybierz zdobyty przydomek. Wpisz np. `[titles keeper`, by zawęzić listę. |

## Jak znaleźć przygodę

**Plan a session** pozwala połączyć kilka filtrów. Wpisz np. `[ventures tactics`, otwórz **Change filters** i ustaw **Limit** na 90 minut, a **Party** na liczebność swojej drużyny. Limit pochodzi z definicji aktywności. Nie przewiduje czasu, jaki zajmie jej przejście. **This client only** odrzuca aktywności wymagające rozszerzenia, jeśli serwer i klient go nie uzgodniły. Na końcu wybierz **View results** lub **Surprise me**.

Otwórz szczegóły. **Stage guide** prowadzi przez etapy, a **Rewards and limits** pokazuje warunki nagród i godziny UTC. Wejście do katalogu i czytanie warunków są bezpłatne. Sprawdź koszt przed **Join / start**. Po dołączeniu do aktywności z ręcznymi akcjami, np. **City Restoration**, w standardowym oknie wybierz **Odds and costs**. W rozszerzonym kliencie po dołączeniu wróć przez **My active runs → City Restoration → Standard controls**. Każda próba podlega ponownej weryfikacji na serwerze. Wynik może się zmienić, kiedy ktoś w grupie wykona akcję.

**Stories** łączy 100 istniejących aktywności w 34 krótkie opowieści. Każda ma trzy różne przystanki. Dwa z nich występują też w innych historiach. Liczą się dotychczasowe zaliczenia tej postaci i dowolna kolejność. Dwie różne pieczęcie odkrywają finał, trzy dają możliwość odebrania tytułu przez **Claim**. W opublikowanym katalogu każdą puentę da się przeczytać na klasycznym kliencie. Sześć opowieści wymaga rozszerzenia `game.systems` do zdobycia trzeciej pieczęci.

## Własny serwer i zgodność

* Nowe okna serwerowe działają przez zwykłe komunikaty UO `0xB0` lub `0xDD` i odpowiedź `0xB1`. Standardowy klient potrzebuje obsługi tych okien i poleceń czatu. Serwer ocenia postępy i koszty.
* Para NodeUO używa uzgodnionych rozszerzeń. Ustawienie klienta `ui.illustratedGumps` pozwala wyłączyć dekoracje oraz związane z nimi odgłosy. [Ilustracje, efekty i opisy do generowania](ventures-art.md).
* Na innym serwerze trzeba mieć odpowiednie skrypty, aby rozpoznał komendy przygód. Prywatne **Field notes** działa po stronie klienta na podstawie otrzymanych danych. Zliczanie zapasów wymaga otwarcia toreb.
* W panelu **Operations → Client settings → Game systems** ustawienia `adventure.ventures`, `below`, `wildsong`, `crew`, `hearth`, `oaths`, `heirlooms`, `routes` i `tactics` są domyślnie włączone. Każdy klucz używa przedrostka `adventure.`. Wyłączenie samego atlasu zostawia bezpośrednie polecenia przygód. Zmiany dotyczą tej instalacji.
* Zapis postaci obejmuje m.in. ulubione i historię atlasu w `_annals.ventures`. Postępy opowieści wynikają z istniejącego `gameSystems.completions`. Notatnik korzysta z lokalnego profilu, a sygnały drużyny są tymczasowe.

## Jak odtworzyć sprawdzenie i raport

W katalogu głównym uruchom kolejno poniższe polecenia. Testy przeglądarkowe korzystają z odizolowanych zapisów GM Land. Domyślną przeglądarką jest Edge, a jej kanał wybiera zmienna `BROWSER_CHANNEL`. Raport korzysta ze zrzutów wszystkich przebiegów, opisów w katalogu przewodników i danych gry. W `artifacts/atlas500/` powstają samodzielny `NodeUO.html`, numerowana `Lista.md` oraz `Lista.csv`. Liczby testów jednostkowych pochodzą z opcjonalnych logów `server-final.log` i `client-final.log` w tym samym katalogu. Odśwież logi przed porównaniem wersji.

```sh
pnpm --filter @uo/server exec vitest run test/ventures.test.js test/ventures-compat.test.js test/wildsong.test.js test/hearth.test.js test/crew.test.js test/oaths.test.js test/heirlooms.test.js
pnpm --filter @uo/client exec vitest run test/field-notes.test.js
node apps/client/test/field-notes-browser.mjs
node tools/audit/ventures-browser.mjs
node apps/client/test/wayfinder-browser.mjs
node tools/audit/second-atlas-browser.mjs
node tools/audit/ventures-report.mjs
```

Próba `ventures-compat` korzysta z lokalnego połączenia TCP. Klient testowy loguje się, wybiera postać, otwiera atlas i rozpoczyna cichy szlak i wykonuje rejs przez klasyczne okna. Dla konkretnego klienta zewnętrznego potrzebna jest dodatkowa próba w tym programie.

## Wdrożone pomysły

- Atlas łączy sześć nowych przygód i dotychczasowy katalog pod jedną komendą.
- Po uzgodnieniu funkcji z serwerem Folio pokazuje siedem ilustrowanych skrótów do obsługiwanych poleceń.
- Wyszukiwanie łączy słowa z nazwy, identyfikatora, kategorii i umiejętności w dowolnej kolejności.
- Siedem dziedzin ma oddzielne liczniki zaliczonych aktywności.
- Zdobycie przynajmniej jednej pieczęci w każdej dziedzinie odblokowuje tytuł Walker of Seven Roads.
- Rekomendacje uwzględniają wyszkolenie, trudność, skład, otwarte wyprawy i dotychczasowe zwycięstwa.
- Gracz może uporządkować propozycje według dopasowania, czasu, trudności, umiejętności lub alfabetu.
- Planer odrzuca aktywności z limitem czasu powyżej 45, 90 lub 180 minut.
- Filtr drużyny porównuje aktualny skład z minimum i maksimum konkretnej wyprawy.
- Filtr dostępności klienta ukrywa aktywności wymagające nieuzgodnionego rozszerzenia.
- Widok Unplayed pomaga znaleźć przygody, których postać jeszcze nie ukończyła.
- Losowanie wybiera niespodziankę spośród wyników spełniających wszystkie aktywne filtry.
- Widok otwartych grup wyszukuje wolne miejsca poza własnymi wyprawami gracza.
- Z karty aktywności można przejść bezpośrednio do istniejącej wyszukiwarki drużyn.
- Lista aktywnych wypraw prowadzi do bieżącego etapu z jego pozostałym czasem i stanem pauzy.
- Gracz zachowuje na postaci do 24 ulubionych aktywności.
- Historia pozwala wrócić do 12 ostatnio otwieranych aktywności bez powtórzeń.
- Karta zestawia wpisowe, podstawowe nagrody i wymagany udział przed przystąpieniem do gry.
- Rozpiska warunków pokazuje godziny UTC, dopuszczalne regiony, wiek konta i wcześniejsze zwycięstwa.
- Gracz może sprawdzić, czy limit ukończeń obowiązuje postać czy całe konto i jak długo trwa przerwa.
- Lista możliwych łupów podaje ich ilości oraz procentowe szanse uzyskania.
- Przewodnik etapów rozróżnia ręczne akcje, narzędzia klienta i cele realizowane w świecie.
- Podgląd etapu wskazuje właściwe źródła i cele zdarzeń oraz zasady zaliczania powtórzeń.
- Odsyłacze decyzji prowadzą do alternatywnych etapów przed podjęciem ryzyka.
- Trzy strony skrótów zbierają usługi miast, drużyn i kronik dostępne graczom.
- Opowieści łączą zwycięstwa w różnych systemach niezależnie od kolejności ich zdobywania.
- Dwie pieczęcie otwierają zakończenie, a komplet trzech pozwala odebrać unikalny przydomek.
- Wyróżniona historia dnia zmienia się o północy UTC.
- Sortowanie według postępu wysuwa na początek historie, którym brakuje jednej pieczęci.
- Karta aktywności wskazuje powiązaną opowieść, a jej przystanki prowadzą z powrotem do gry.
- W standardowym oknie można porównać szanse, koszt wytrzymałości i spodziewany postęp przed wykonaniem akcji.
- Gracz widzi skupienie postaci, serię powodzeń, rozpęd drużyny i sposób ich wykorzystania przez daną taktykę.
- Prognoza wskazuje czas do następnej próby i pozwala wykonać dostępną akcję bez zamykania porównania.
- W kliencie NodeUO można wrócić do klasycznych przycisków rozpoczętej aktywności z obsługą obu trybów.
- Zmiana grupy lub ceny po wyświetleniu klasycznej oferty wymaga ponownego potwierdzenia wejścia.
- Długie aktywności mają strony z maksymalnie sześcioma etapami, aby kolejne wiersze nie zasłaniały ceny.
- Kronika pozwala przeglądać wszystkie zdobyte przydomki i wyszukiwać je po fragmencie nazwy.
- Ilustrowane okna korzystają z kolorów motywu i powiększonych obszarów klikania.
- Administrator może indywidualnie wyłączać przygody, historie atlasu oraz podgląd taktyk.
