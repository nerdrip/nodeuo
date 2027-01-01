# The Ninth Mask · Kradzież pod maską

Wpisz `[masque`. W pojedynkę wybierz **First case → Tell the truth → Seal testimony → Evidence**. W drużynie gospodarz wybiera wariant, chętni zgłaszają się przez **Take a seat**, po czym gospodarz wybiera **Refresh → Begin together**. Przy stole zasiada od dwóch do sześciu graczy. `[masque solo` otwiera próbę indywidualną nawet w drużynie. Podczas gry zamknięcie okna pozostawia cię przy stole, a **Leave → Confirm exit** kończy rozpoczętą partię dla wszystkich.

## Jak odgadnąć maskę

Przeczytaj kartę na osobności. Cechy tworzą trzy pary. Kolor to Ivory albo Onyx, ozdoba to Wing albo Horn, a znak to Moon albo Sun. Prawdziwa jest jedna cecha z każdej pary. Guild widzi własną cechę. Forger zna całość i może odwrócić swoją wskazówkę. Każdy może ukryć swoje zeznanie jako Fog. Sprawdź, co podajesz do wiadomości innych, i zatwierdź przez **Seal testimony**. Po złożeniu zeznań przez pozostałych wybierz **Refresh**.

Na ekranie **Evidence** gwiazdka oznacza postać symulowaną przy stole. Taki świadek mówi prawdę, a symulowany fałszerz zawsze kłamie. W grze solo to właśnie jeden z trzech statystów jest fałszerzem. Jeżeli dwóch świadków podaje **Horn** i **Wing**, sprawdź jednego z nich przez **Private audit**. Jeżeli wskazówka pochodzi od człowieka, pamiętaj, że fałszerz może również powiedzieć prawdę. Przy przygaszonym świetle w wariancie **Blackout** użyj zagadki. Jeśli np. Onyx i Sun występują razem lub wcale, maska z kości słoniowej musi mieć księżyc.

Wróć do stołu. **Choose stolen mask** wybiera jeden z ośmiu wzorów, **Name the forger** wskazuje podejrzanego, a **Seal verdict** zamyka oba głosy. Fałszerz wybiera **Slip away**. Liczą się wyłącznie głosy graczy gildii. Większość musi rozpoznać wzór. Gdy trafi dokładnie połowa, rozstrzyga większość poprawnie wskazująca fałszerza.

## Wynik i prywatność

Za zwycięstwo otrzymujesz 50 punktów, w ciemności dodatkowe 20. Trafny wzór daje 20, trafne wskazanie fałszerza 10, a niewykorzystanie audytu 10. Uciekający dostaje odpowiednio 20 za uniknięcie większości oskarżeń i 10 za całkowity brak podejrzeń. Punkty i przydomki są pamiątkami. Stół nie pobiera złota ani nie przenosi przedmiotów.

Na serwerze ustawienie `adventure.masque` steruje dostępem do klasycznego okna. Stół znika po zmianie składu, półgodzinie bezczynności, przeładowaniu skryptu lub restarcie. Postać zachowuje wyniki w `_annals.masque`. Komenda wymaga skryptu na serwerze. Zachowanie standardowych klientów sprawdza m.in. `apps/server/test/social-tables.test.js`.

## Wdrożone pomysły

- Przy stole można poprowadzić tajną rozprawę o kradzież maski dla maksymalnie sześciu ochotników.
- Statyści uzupełniają obsadę małych drużyn do czterech świadków.
- W jednoosobowej zagadce jeden ze statystów zawsze kłamie, a pozostali mówią prawdę.
- Losowanie zwierzęcych pseudonimów i miejsc przy stole ukrywa tożsamość świadków przed wyrokiem.
- Każda kradzież dotyczy jednego z ośmiu wzorów złożonych z koloru, ozdoby i znaku nieba.
- Rozdanie wskazówek zapewnia gildii wiedzę o wszystkich trzech cechach skradzionego przedmiotu.
- Tajny fałszerz zna cały wzór i może świadomie podać przeciwną cechę.
- Dowolny świadek może zachować milczenie i zostawić lukę w materiale dowodowym.
- Zeznanie można zmieniać prywatnie do chwili przyłożenia pieczęci.
- Wszystkie oświadczenia stają się jawne równocześnie po zamknięciu ostatniej koperty.
- Tablica dowodów zestawia sprzeczne relacje pod pseudonimami, z oznaczeniem statystów.
- Uczestnik może raz potajemnie zweryfikować cudzą wypowiedź, zachowując wynik dla siebie.
- Wariant Blackout zastępuje audyt publiczną zagadką wiążącą dwie cechy logicznym warunkiem.
- Poręczenie pozwala pod własnym pseudonimem poprzeć zeznanie innego świadka.
- Publiczne zakwestionowanie cudzego twierdzenia pozwala blefować również fałszerzowi.
- Odtworzenie skradzionego wzoru odbywa się w tajnym głosowaniu gildii.
- Osobny wybór podejrzanego może rozstrzygnąć remis w głosowaniu nad maską.
- Po zakończeniu sprawy można zdjąć maski i porównać każde zeznanie z prawdą.
- Prywatny wynik śledczego nagradza trafne wnioski nawet przy przegranej całej gildii.
- Rozwiązanie sprawy bez prywatnej weryfikacji podnosi wynik osobisty.
- Fałszerz dostaje dodatkowe punkty za uniknięcie podejrzeń i może zdobyć tytuł Shadow at the Feast.
- Poprawne rozwiązanie obu pytań w zwycięskiej ciemnej rozprawie daje tytuł Reader of Ash.
- Album na postaci kompletuje wzory masek ze zwycięskich rozpraw.
- Kronika porównuje bezbłędne dedukcje z udanymi ucieczkami bez ani jednego oskarżenia.
