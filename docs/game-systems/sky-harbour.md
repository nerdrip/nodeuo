# Podniebny port · druga część Atlasu

Na serwerze NodeUO wpisz `[ventures harbour` albo wybierz **Sky Harbour** w `[ventures`. Każda z dziewięciu przygód otwiera się też bezpośrednio. W kliencie NodeUO działa dodatkowo [Wayfinder](wayfinder.md) pod **Alt+Shift+Y** lub `[wayfinder`. To lokalny przybornik do planowania tras, wyceny ładunku, rachunków w warsztacie i treningu. Echo korzysta z ruchu własnej postaci.

| Dział | Przygoda | Na początek |
| --- | --- | --- |
| Szlaki miejskie | [Prospect](prospect.md) | Rozpocznij poszukiwanie skamielin i sprawdź sąsiednie pola pod kątem gazu. |
| Szlaki miejskie | [Orchard](orchard.md) | Posadź drzewo, podlej je i doprowadź do pierwszego zbioru. |
| Szlaki miejskie | [Convoy](convoy.md) | Sprawdź zapasy rynku i znajdź kupca na swój ładunek. |
| Spotkania | [Masque](masque.md) | Porównaj zeznania podczas maskarady i oskarż złodzieja. |
| Spotkania | [Lifeline](lifeline.md) | Poprowadź ratowników przez zalaną przeprawę. |
| Spotkania | [Fair](fair.md) | Otwórz festyn i spróbuj strzelania z łuku przy zmiennym wietrze. |
| Po zmroku | [Orrery](orrery.md) | W trybie Free captain odwiedź B1 i B3, a następnie zacumuj w B2. |
| Po zmroku | [Deepways](deepways.md) | Znajdź klucz i wyjdź przez D4, zanim zgaśnie lampa. |
| Po zmroku | [Vigil](vigil.md) | Obroń trzy przejścia i odeprzyj ostatnią falę wilków. |

**Passport** odczytuje wyniki z kroniki postaci. W przygodach miejskich wystarczy pierwsze ukończenie. W grach towarzyskich i samotnych próbach potrzebujesz zwycięstwa. Każdy z trzech rozdziałów kończy się krótką sceną i tytułem. Po zdobyciu wszystkich dziewięciu pieczęci przejdź na stronę czwartą. **Claim title** przyznaje tytuł, a `[titles` pozwala go nosić. Nie zużywasz pieczęci. Wyniki lokalnego Wayfindera nie wpływają na nagrody.

[Pełna lista 500 zmian](sky-harbour-index.md) obejmuje też pierwszą część Atlasu. Nowe przygody zaczynają się od pozycji 215. Indeks powstaje z przewodników po uruchomieniu `node tools/audit/ventures-report.mjs --index`. Opcja `--check-index` sprawdza jego aktualność.

## Zgodność

Serwer wysyła zwykły układ okna UO. Klient testowy w `apps/server/test/ventures-compat.test.js` odczytuje odpowiedzi bez rozszerzeń przez TCP. Serwer odrzuca odpowiedzi dla innej postaci lub wyłączonej przygody. Po negocjacji `ui.rich-gumps` klient NodeUO dodaje ilustracje. Na innych serwerach działanie komend zależy od ich skryptów.

W ustawieniach klienta w panelu administracyjnym każda gra ma własne pole `adventure.<komenda>`. Wartość `false` zamyka wejście. Przełącznik `adventure.ventures` odpowiada za główny atlas i port. Bezpośrednie komendy pozostają niezależne. Domyślna wartość to włączone.

## Wdrożone pomysły

- Podniebny port otwiera dziewięć wypraw i podaje ich komendy, uwzględniając dostępność na serwerze.
- Widok Unfinished ukrywa ukończone wyprawy i pozwala skupić się na brakujących pieczęciach.
- Wyróżniona wyprawa dnia wybiera codziennie inną propozycję z bieżącej listy według czasu UTC.
- Przypięty cel wraca przy następnym logowaniu i można go otworzyć jednym kliknięciem z portu.
- Paszport łączy wyniki dziewięciu wypraw na postaci i wskazuje warunek każdej brakującej pieczęci.
- Trzy rozdziały paszportu odkrywają osobne puenty po zakończeniu całej grupy przygód.
- Zgromadzenie wszystkich dziewięciu pieczęci otwiera czwarty finał i tytuł Keeper of Nine Windows.
- Night Cup na trzeciej stronie paszportu sumuje rekordy gier Orrery, Deepways i Vigil. Po zwycięstwie w każdej z nich i zdobyciu łącznie 1200 punktów można odebrać tytuł Night Triathlete.
