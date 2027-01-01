# Prospect · Morze w kamieniu

Wpisz `[prospect` na otwartym terenie w promieniu 80 pól od jednego z siedmiu placów Trammel. **Districts** podaje współrzędne. W GM Land działa też Green Acres w okolicy 5782, 1132 na mapie 1. Wybierz **Open survey**. Rozpoczynasz badanie modelu skał pod miastem. Nie zmieniasz terenu ani złóż wykorzystywanych przez `[mine`. W trakcie badania możesz oddalić się od swojego znacznika o cztery pola i osiem poziomów wysokości. Świat wokół gracza działa dalej.

## Pierwsze zejście

Zaczynasz w A1. Naciśnij **East**, aby wejść do B1. Współrzędne pola oraz liczba sąsiednich wyziewów wyświetlają się po prawej. Cyfry na odwiedzonych polach liczą wyłącznie bezpośrednich sąsiadów na północ, wschód, południe i zachód. Zero oznacza, że każdy z tych czterech kierunków jest bezpieczny. Cyfra obok pola oznaczonego X uwzględnia ten wyziew.

| Znak | Znaczenie |
|---|---|
| @ | Pozycja w szybie |
| ? | Niezbadane pole |
| + | Pole sprawdzone sondą, wolne od gazu |
| X | Wyziew. Każde wejście łamie podporę |
| * | Skamieniałość. Wejdź na pole, aby ją zabrać |
| > | Winda w E5. Użyj **Take lift** po zebraniu wymaganych znalezisk |

Pierwsze badanie daje 26 ruchów, dwie sondy i jedną podporę. Ostatnie światło może wystarczyć do wjazdu na pole windy. W zwykłym trybie potrzebujesz dwóch różnych znalezisk, w **Blackout survey** wszystkich trzech. **Leave survey → Leave without finds** zamyka próbę bez utraty wcześniejszej kolekcji. Możesz natychmiast spróbować ponownie. Zamknięcie okna krzyżykiem zachowuje badanie.

## Okazy

Po powrocie **Collection** pokazuje zebrane okazy. Punktacja obejmuje 50 za znalezisko, 5 za niewykorzystane światło, 40 za ominięcie gazu i 100 za Blackout. Komplet trzech znalezisk daje jedną porcję pyłu skalnego, do dziewięciu w dzienniku. Pył służy do ściółkowania podczas suszy w `[orchard` i napraw w `[convoy`.

Zmiana zaczyna się o każdej pełnej godzinie oraz 30 minut po niej, według UTC. Rozpoczęta próba zachowuje poprzedni układ. Powrót zajmuje bieżącą zmianę w danym mieście. Przełącznik serwera to `adventure.prospect`. Zapis znajduje się w `_annals.prospect`. Wystarczy zwykły klient obsługujący okna UO na serwerze z tym skryptem.

## Wdrożone pomysły

- Geolog zakłada własny znacznik powierzchniowy i może wrócić do rozpoczętego badania w tym samym miejscu.
- Podziemna plansza pięć na pięć pozwala wybierać przejścia między sąsiednimi polami szybu.
- Rozmieszczenie wyziewów zmienia się co pół godziny i zachowuje drogę do wszystkich trzech komór.
- Po odwiedzeniu pola gracz poznaje liczbę wyziewów przylegających do niego bokami.
- Mapa zachowuje odczyty z przebytych pól, dzięki czemu można porównać wskazania z różnych stron uskoku.
- Sonda rozpoznaje wybrane niezbadane pole bez ruchu i zużycia światła.
- Wyszkolenie w Mining od poziomu 50 daje dodatkową sondę podczas zwykłego badania.
- Górnik może raz porównać skałę z rudą niesioną w plecaku, aby skalibrować jeszcze jeden pomiar.
- Ograniczony zapas światła wymusza zaplanowanie drogi powrotnej do windy.
- Podpory pochłaniają uderzenia gazu, a kolejne wejście bez osłony przerywa zejście.
- Kilof w plecaku na początku wyprawy zapewnia dodatkową podporę.
- W zwykłym trybie można wybrać dowolne dwie z trzech komór i zakończyć badanie wcześniej.
- Czarny szyb wymaga zebrania kompletu w osiemnastu ruchach bez podpór i sond.
- Po przerwaniu badania można podjąć kolejną próbę w tym samym układzie pól.
- Zebrane skamieniałości tworzą osiem różnych okazów z krótkimi opowieściami.
- Karta okazu zachowuje miejsce i datę pierwszego odkrycia oraz liczbę kolejnych znalezisk.
- Tablica zmian wskazuje miasta z nieznanymi okazami lub brakującymi częściami odlewu.
- Wynik łączy liczbę znalezisk, zachowane światło, tryb trudności i premię za czyste powietrze.
- Kolekcjoner może porównać najlepszy wynik ogólny z rekordem konkretnego okazu.
- Powrót ze wszystkimi trzema znaleziskami wypełnia odlew i daje użyteczny w innych zawodach pył skalny.
- Każdy okaz może otrzymać osobną pieczęć ukończenia czarnego szybu.
- Dziennik zejść zestawia udane wyniki z miejscami utraty światła lub przebicia podpór.
- Po sukcesie złoże odpoczywa do końca zmiany, a pozostałe miasta nadal prowadzą badania.
- Tytuły wyróżniają pełny odlew, ukończenie czarnego szybu i komplet ośmiu odlewów.
