# Przejście całego katalogu po Create World

Do uruchomienia z katalogu głównego potrzebne są zależności projektu i lokalny eksport map klienta, w tym Trammel i Ter Mur. Test startuje na pustym zapisie w osobnym procesie. Wykorzystuje pełny Create World, sprawdza katalog i czeka na zakończenie zapisu. Dopiero wtedy powstaje konto Player i jedna wojowniczka w Britain.

```sh
node tools/audit/quest-journey.mjs
node tools/audit/journey-report.mjs
```

Pierwsze polecenie zapisuje wyniki po każdym zadaniu w `artifacts/audit/journey/results.json`. Drugie sprawdza kompletność wyników i unikalność 613 pokonanych przeciwników, po czym tworzy przeszukiwalny `report.html` w tym samym katalogu. Świat próbny ma własny katalog i port na interfejsie lokalnym. Po zakończeniu procesu test usuwa swój zapis. Błąd kończy próbę i pozostawia w JSON ostatnie położenie, dziennik i komunikaty.

Do diagnozy można podać grupę lub identyfikatory po przecinkach. Każda próba zaczyna się od nowa i tworzy osobny plik `sample-<pid>.json`. Przy sprawdzaniu samych polowań warto dodać płatne zadanie na wyposażenie.

```sh
node tools/audit/quest-journey.mjs --only=gather
node tools/audit/quest-journey.mjs --only=rock-and-hard-place,hunt
node tools/audit/quest-journey.mjs --only=escort-to-dugan,pride-of-the-ambush
```

## Co potwierdza test

| Rodzaj | Liczba | Warunek przed odebraniem nagrody |
| --- | ---: | --- |
| Zbiórki | 60 | Oględziny w terenie, wybór techniki z widocznych odpowiedzi i kontrola ilości w każdym celu |
| Polowania | 40 | Osobne walki z echami, śmierć i przyrost właściwego licznika dla każdego celu |
| Przesyłki Night Post | 27 | Przyjęcie przy stanowisku nadania, podróż, wybór właściwego adresata i przekazanie ładunku |
| Eskorty Night Post | 13 | NPC pokonuje trasę własnymi krokami i melduje się razem z graczem |
| Próby Night Post | 8 | Kolejne decyzje w oknie zadania |
| Kolekcje Night Post | 3 | Wycena, powrót i potwierdzona darowizna |
| Żywiołaki Night Post | 2 | Po 12 walk i powrót z meldunkiem |
| Kurak | 1 | Pięć losowych zamków, pięć żywych tygrysiątek w obozie i Czaszka Motazza |

Próba obejmuje 100 wypłat z klasycznego dziennika i 54 z dziennika Mondain. Dla każdej sprawdza zamknięcie wpisu i zmianę zawartości plecaka, złota lub sławy. Zestawienie sławy uwzględnia limit postaci. Kontrola uprawnień obejmuje również polecenia wywołane z okien. W każdej próbie postać musi przeżyć.

Gracz kupuje pałasz i w razie potrzeby mikstury u kwatermistrza. Gdy zaczyna brakować miejsca, korzysta z bankiera. Po zapełnieniu banku może odłożyć zbędne torby z łupem na ziemię. Skrypt zachowuje wyposażenie początkowe i trofea potrzebne do dalszych zleceń.

## Zakres symulacji

Test rozpoczyna sesję po uwierzytelnieniu. Pakiety tworzenia postaci, mowy, ruchu, użycia, odpowiedzi w oknach, zakładania i przekładania rzeczy oraz walki trafiają do zwykłych procedur serwera. Narzędzie czyta stan świata, położenie celów i treść okien. Planuje trasę po danych terenu. Każdy krok wykonuje serwer. Dłuższe podróże wykorzystują publiczne bramy, łodzie, kompas i przejście do Underworld.

Zegar gry działa w przyspieszeniu. Test uruchamia walkę co 100 ms, AI co 500 ms, regenerację i skrypty co sekundę, a odrodzenia co 10 sekund czasu gry. Przegląd AI obejmuje 64 pola wokół postaci oraz aktywną kolejkę. Skrypty obiektów na ziemi działają w promieniu 48 pól, a na Ter Mur uruchamiana jest pełna kolejka, bo o dotarciu młodego decyduje zegar jego odległej klatki. Test nie obejmuje transmisji sieciowej, renderowania okien, konkurencji wielu graczy ani dodatkowych zmian w świecie operatora.

Wynik dotyczy [polowań na echa](import-sources.md) na trasie dla jednej osoby. Oryginalni bossowie zachowują własne statystyki. Przejście pełnego katalogu tą drogą nie stanowi testu samodzielnego pokonania bossów rajdowych.
