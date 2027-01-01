# The Lantern Fair · Jarmark Latarni

Zacznij od `[fair` i wybierz **Open a fair → Wind archery**. Jeżeli jesteś w drużynie, możesz przejść do indywidualnej rozgrywki przez `[fair solo`. W trybie grupowym gospodarz wybiera program, od dwóch do sześciu osób zajmuje miejsca przez **Take a seat**, a gospodarz wybiera **Refresh → Begin together**. Wszystkie konkurencje odbywają się przy stole. Łuk, towary i pieniądze są rekwizytami tej rozgrywki.

## Pięć namiotów

- **Wind archery**. Od celu odejmij poprawkę na wiatr. Przy celu 4 i wietrze –2 użyj **Aim 6**. Strzała trafi w czwórkę. Każde pole odchylenia kosztuje trzy punkty z dziesięciu dostępnych za strzał.
- **Balancing act**. Rozłóż siedem odważników na dwóch szalach. Kolejność jest narzucona. Łączna masa wynosi 28, więc celem jest 14 po każdej stronie. Na koniec naciśnij **Weigh both pans**.
- **Memory parade**. Zapamiętaj kolejność symboli. Po ukryciu wzoru zbuduj pierwszy i trzeci pochód od początku, a drugi od końca.
- **Market basket**. Każda etykieta pokazuje wagę i wartość jednego towaru. Suma wag nie może przekroczyć 10. Ceny i ciężary zmieniają się między jarmarkami. Sprzedaj koszyk przez **Sell basket**, kiedy masz już najlepszy możliwy zestaw.
- **Thorn balloons**. Dwa z dziesięciu losów to kolce. Pierwsze przebicie łata się samo. Po drugim tracisz punkty z tej próby. Możesz wcześniej zakończyć przez **Tie off now**.

## Punktacja

Za namiot można dostać maksymalnie 30 punktów. Przed podpisaniem karty przysługuje jeden bis. Wybierz wcześniej ukończoną konkurencję. Przy balonach czeka inna talia, pozostałe zadania zachowują warunki. Podpisz kartę przez **Sign scorecard** i wybierz **Refresh**, kiedy reszta załogi skończy. Wcześniejsze **Leave → Confirm exit** anuluje rozpoczęty jarmark dla wszystkich.

W pojedynkę potrzebujesz średnio 20 punktów na konkurencję. W standardowej grze grupowej wygrywają wszyscy z najwyższą sumą. W **Guild challenge** decyduje średnia całej drużyny, niezależnie od przynależności do gildii. Trzy perfekcyjne wyniki i zwycięstwo dają tytuł *Master of Three Rings*. Za wspólną wygraną w wyzwaniu drużynowym, jeżeli nie przyznano pierwszego tytułu, otrzymasz *Keeper of the Fair*.

Serwer udostępnia jarmark przez zwykłe okna UO i ustawienie `adventure.fair`. W `_annals.fair` pozostają wyniki zakończonych zawodów. Zmiana składu, pół godziny bezczynności, przeładowanie skryptu lub restart kończą stół. Testy znajdują się w `apps/server/test/social-tables.test.js`.

## Wdrożone pomysły

- Organizator może otworzyć dla drużyny pięciobój na wspólnych, losowanych warunkach.
- Skrócony program Three tents losuje trzy różne konkurencje na jedną sesję.
- Wariant Guild challenge zamienia rywalizację w próbę osiągnięcia średniej całej drużyny.
- Prywatny jarmark pozwala ćwiczyć z celem punktowym również podczas uczestnictwa w drużynie.
- Zawodnicy mogą jednocześnie grać w różnych namiotach i ustalać własną kolejność startów.
- Łucznicy dobierają punkt celowania do siły bocznego wiatru w trzech kolejnych strzałach.
- Jednorazowa osłona przed wiatrem gwarantuje trafienie w wybranej rundzie.
- Pokaz wyważania wymaga podziału siedmiu odważników podawanych w narzuconej kolejności.
- Żongler może raz wycofać ostatnie położenie odważnika przed zatwierdzeniem wyniku.
- Parada pamięciowa wydłuża pochód z trzech do pięciu i siedmiu symboli.
- Środkowy pochód wymaga odtworzenia całego wzoru w odwrotnej kolejności.
- Ponowne podejrzenie wzoru kosztuje dwa punkty i zachowuje poprawnie ułożony początek.
- Kupiec kompletuje koszyk z sześciu losowo wycenionych towarów przy limicie masy.
- Zwrócenie wybranego towaru ponownie otwiera miejsce na cięższy zakup.
- Wynik handlowy mierzy wartość koszyka względem najlepszej możliwej kombinacji na tym jarmarku.
- W namiocie balonów zawodnik sam decyduje, kiedy zabezpieczyć punkty przed przebiciem.
- Pierwsze przebicie zużywa łatę, pozwalając kontynuować próbę bez utraty dotychczasowych punktów.
- Jeden bis na jarmark pozwala wrócić do wybranej konkurencji i zachować lepszy rezultat.
- Podpisanie karty zamyka indywidualne wyniki, a ostatni podpis uruchamia rozstrzygnięcie zawodów.
- Bieżące zestawienie zawodników pokazuje wyniki, brakujące starty i remisy na tym samym miejscu.
- Liderzy każdego namiotu otrzymują oddzielne wstążki, także przy równych dodatnich wynikach.
- Osobista księga przechowuje rekordy wszystkich pięciu konkurencji i liczbę perfekcyjnych występów.
- Zwycięzca z co najmniej trzema bezbłędnymi startami zdobywa przydomek Master of Three Rings.
- Wspólny sukces przy średniej co najmniej 20 punktów daje drużynową ścieżkę do tytułu Keeper of the Fair.
