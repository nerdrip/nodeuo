# Wildsong. Poszukiwania zaginionego chóru

Wpisz `[wildsong` i otwórz **Routes**. Na Trammel wybierz dowolne z siedmiu miast. W GM Land wystarczy `[gmland market`, okolica 5782, 1132 na mapie 1. Gra używa zwykłego okna UO. Klient NodeUO ma dodatkową ilustrację. Na obcym serwerze klient nie wysyła żądań tej przygody automatycznie. Przełącznik serwera to `adventure.wildsong`.

## Pierwsze wyjście

1. W promieniu 72 pól od znacznika, na otwartym terenie poza domem i łodzią, wybierz **Start here**. To twój pierwszy punkt. Zapisz go w pamięci, bo wrócisz tu ze zwierzęciem.
2. Przejdź 14 pól w dowolnym kierunku i wybierz **Listen here**. Skręć o 90 stopni, przejdź kolejne 14 pól i posłuchaj ponownie. Omijaj przeszkody. Liczy się odległość między punktami, mierzona dłuższą różnicą współrzędnych. Wysokość trójkąta nad pierwszym odcinkiem musi wynosić przynajmniej połowę wymaganego odstępu.
3. Porównaj ślady z opisami pod ośmioma nazwami. Nieprzerwany ślad, łuski i rozgryzione kości oznaczają **Ground / Scales / Prey**, czyli Bell adder. W zwykłym trybie pomyłka wymaga kolejnej próby w odległości co najmniej pięciu pól od zatartego śladu. **Quiet trail** kończy się po jednym błędzie.
4. Wróć na cztery pola od pierwszego punktu, w zasięg wzroku. Wybierz **Check position**, potem **Release into shelter** albo **Lead train**. Pierwsza decyzja uruchamia lokalne schronienie na 15 minut, podczas burzy na 25. Druga zużywa 5 snopków pszenicy i dostarcza 12 jednostek towaru do najsłabiej zaopatrzonego warsztatu spośród czterech branż. Oferta znika, kiedy brakuje miejsca na pełną dostawę.
5. Otwórz **Folio** i odszukaj gatunek. Do oprawienia książki przygotuj 5 zwykłych kłód. Każdy materiał powinien być na jednym stosie w głównej części plecaka. Wydruk dostajesz raz za ostatnią obserwację gatunku. Możesz go sprzedać albo podarować.

## Migracje i współpraca

Gatunki zmieniają miasta co 15 minut czasu rzeczywistego. Zakończenie wyprawy zużywa wizytę w danym mieście w bieżącym przedziale. Rozpoczęte poszukiwania zachowują gatunek i warunki z chwili startu, także po zmianie pogody i zapisie świata. Noc trwa od 19.00 do 6.00 czasu gry. Burza ma pierwszeństwo. Zwierzęta przedstawiają ślady, odgłosy i wpisy w atlasie. Nie tworzą nowych NPC ani celów do oswajania.

Zwykły odstęp to 10 pól. Burza dodaje 2 pola. Tracking od 50 odejmuje 2, lokalne schronienie odejmuje 3. Animal Lore od 50 tłumaczy tropy. Własne oswojone zwierzę na widoku w promieniu 3 pól odrzuca złą dietę. W zakładce **Shelter** można dostarczyć 5 sztab żelaza na wspólny wiatrowskaz. Zbiera trzeci ślad przez 15 minut, a przy Tinkering od 50 przez 30 minut. Po pomyłce trzeba już szukać samodzielnie. W **Quiet trail** obowiązuje stały odstęp 14 pól, bez pomocy.

Weryfikacja z katalogu `apps/server` przez `pnpm exec vitest run test/wildsong.test.js`. Scenariusze odtwarzają świat z migawki, sprawdzają różne postaci, ochronę zasobów, odpowiedzi starych okien i wyłączenie systemu.

## Wdrożone pomysły

- W siedmiu miastach Trammel można szukać śladów mitycznych zwierząt na prawdziwej mapie.
- Co kwadrans gatunki migrują między miastami, a odkryte wcześniej nazwy pojawiają się w rozkładzie.
- Gracz sam wybiera trzy stanowiska i sprawdza trop z trójkąta utworzonego podczas marszu.
- Przewodnik wylicza kierunek skrętu z poprzednich obserwacji i ostrzega przed zbyt płaskim trójkątem.
- Trzy ślady opisujące ruch, okrywę ciała i dietę jednoznacznie wskazują jeden z ośmiu gatunków.
- Błędne rozpoznanie zaciera ostatni trop i wymaga wyznaczenia nowego stanowiska.
- Cichy szlak wyłącza pomoce, wydłuża odstępy i kończy wyprawę po pierwszej pomyłce.
- Pora dnia i lokalna burza pozwalają odkryć 24 odmiany obserwacji.
- Burza zwiększa wymagany odstęp między stanowiskami, a wyszkolony tropiciel może go skrócić.
- Znajomość zwierząt tłumaczy opisowe ślady na nazwy cech z klucza.
- Oswojony towarzysz z bliska odrzuca cztery gatunki o niewłaściwym zapachu.
- Gracze montują za żelazo wspólny wiatrowskaz, który zbiera trzeci ślad.
- Wprawny majster potrafi podwoić czas działania wiatrowskazu.
- Po rozpoznaniu zwierzęcia trzeba doprowadzić je w zasięg wzroku pierwszego stanowiska.
- Wypuszczenie zwierzęcia do schronienia ułatwia tropienie innym graczom w mieście.
- Ratunek podczas burzy wydłuża ochronę schronienia o dziesięć minut.
- Alternatywne zakończenie pozwala za pszenicę sprowadzić transport do warsztatu z najmniejszym zapasem.
- Skutki przybycia transportu lub otwarcia schronienia pojawiają się w miejskich wiadomościach.
- Tropy mają prywatne efekty i opisy tekstowe, a finał widzą i słyszą pobliscy gracze.
- Osobisty atlas gromadzi opowieści, warunki obserwacji i pieczęcie cichego szlaku.
- Z kłód można oprawić podpisaną, czytelną i zbywalną książkę o napotkanym gatunku.
- Cztery przydomki wyróżniają początkującego badacza, pełny atlas, ciche szlaki i komplet warunków.
- Niedokończona wyprawa zachowuje stanowiska i warunki po zmianie migracji lub odtworzeniu świata.
- Skrócona trasa Green Acres pozwala przećwiczyć cały cykl w GM Land.
