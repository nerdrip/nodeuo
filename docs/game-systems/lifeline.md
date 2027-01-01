# The Last Ferry · Ostatni prom

Wpisz `[lifeline` i wybierz **Flood tide**. W drużynie kapitan otwiera zapisy, chętni wybierają **Take a seat**, a kapitan naciska **Refresh → Begin together**. Stół mieści od dwóch do sześciu osób. Do ćwiczeń służy `[lifeline solo`. Gra toczy się na planszy ratunkowej. Nie wymaga łodzi, nie przenosi postaci, nie zużywa prawdziwych zapasów i nie zatrzymuje walki.

## Pierwszy rejs

Zaczynasz w porcie C3. Współrzędne w nawiasach kwadratowych oznaczają prom. A1 leży na północnym zachodzie, E5 na południowym wschodzie. Wypatruj litery **S** na skraju planszy. Rusz w jej stronę. Po dotarciu wybierz **Rescue**. Jeżeli nie widzisz tej akcji, sprawdź pozycję po fali i liczbę wolnych miejsc na pokładzie. Wpłynięcie do **H** w C3 oddaje wszystkich pasażerów pod opiekę portu.

Na każdy ruch zużywasz jednostkę paliwa. Beczka **F** odnawia sześć jednostek. Rafa **X** uszkadza kadłub przy każdym wpłynięciu na pole. Co czwarty ruch fala spycha prom o jedno pole, po czym kierunek następnej fali obraca się w prawo. Przy brzegu fala skierowana na ląd gaśnie. W porcie prom jest bezpieczny. Uważaj na dwie rafy z rzędu. Uszkodzenia naliczają się przy ruchu oraz przy zniesieniu przez falę.

## Wyposażenie i załoga

W **Shared tools** są dwie kotwice na całą wyprawę. Wyposażenie i podjęcie pasażera zużywają kolejkę, ale nie zużywają paliwa i nie przybliżają fali. **Crew orders** służy do dawania sygnałów i zmiany warty. Na decyzję masz 45 sekund wyłączności. Potem inny ochotnik może przejąć ster. Wybierz **Refresh**, aby odczytać bieżącą sytuację. **Leave → Confirm exit** kończy rozpoczętą wyprawę dla wszystkich.

Ocalenie czterech podróżnych kończy rejs. Za każdego wysadzonego na lądzie człowieka załoga dostaje 40 punktów. Po zwycięstwie każda zachowana jednostka paliwa daje dwa punkty, każdy punkt wytrzymałości kadłuba daje pięć. Drugi i trzeci wariant mają premię 60 punktów. Na zdobycie przydomka trzeba samodzielnie wykonać przynajmniej jedną akcję podczas zwycięskiego rejsu w trudniejszym wariancie.

Klasyczne okno UO wymaga skryptu serwera z aktywnym `adventure.lifeline`. Wyniki trafiają do `_annals.lifeline`. Po zmianie składu, półgodzinie bezczynności, przeładowaniu skryptu albo restarcie gracze zakładają nowy stół. Testy znajdują się w `apps/server/test/social-tables.test.js`.

## Wdrożone pomysły

- Załoga prowadzi jeden prom po wspólnej planszy pięć na pięć pól.
- Przed rejsem zmieniają się miejsca rozbitków, zapasów oraz niebezpiecznych raf.
- Sternik sam wybiera kolejność ratowania czterech imiennych podróżnych.
- Dwa miejsca na pokładzie wymuszają planowanie kursów powrotnych do portu.
- Przybicie do centralnej przystani ratuje wszystkich pasażerów na pokładzie jedną akcją.
- Co czwarty ruch następuje zniesienie przez falę, a kierunek następnego prądu zmienia się o ćwierć obrotu.
- Prognoza prądu podaje kierunek i liczbę ruchów pozostałych do uderzenia fali.
- Brzeg lądu i osłona portu mogą zatrzymać zniesienie bez użycia sprzętu.
- Wejście na rafę niszczy kadłub również wtedy, gdy łódź trafiła na nią po zniesieniu.
- Odnalezione beczki odnawiają zasięg promu, a wyczerpanie paliwa kończy rejs.
- Wariant Midnight fog ukrywa planszę i odsłania bezpośrednie sąsiedztwo podczas ruchu.
- Wariant Broken hull zaczyna się z uszkodzoną łodzią i większą liczbą raf.
- Dwie kotwice pozwalają zawczasu zabezpieczyć prom przed wybraną falą.
- Wspólny komplet nitów pozwala odzyskać do dwóch punktów wytrzymałości kadłuba.
- Zamontowanie uprzęży ratunkowej zwiększa liczbę przewożonych osób do trzech.
- Dzwon poszukiwawczy lokalizuje najbliższego oczekującego rozbitka nawet we mgle.
- Dwie flary pozwalają odkryć większy fragment planszy bez ruszania się z miejsca.
- Piła usuwa widoczną sąsiednią rafę na resztę przeprawy.
- Wiatrowskaz pozwala raz przesunąć kierunek kolejnej fali o ćwierć obrotu.
- Po wykonaniu akcji ster przechodzi do następnego ochotnika, a sternik może dobrowolnie oddać kolejkę.
- Po 45 sekundach oczekiwania członek załogi może przejąć ster od nieobecnej osoby.
- Osoby poza sterem mogą zgłosić priorytet ratunku, powrotu, naprawy albo unikania raf.
- Dziennik okrętowy odtwarza kolejność ostatnich interwencji, uszkodzeń, sygnałów i akcji ratunkowych.
- Księga przepraw porównuje ocalonych, liczbę akcji i rezerwę paliwa oraz wyróżnia zwycięstwa we mgle i na uszkodzonym promie.
