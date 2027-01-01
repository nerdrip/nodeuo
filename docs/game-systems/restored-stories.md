# Nocna poczta · The Night Post

Nocna poczta udostępnia **52 przygody**, które w pliku źródłowym nie miały pełnej obsługi. Prowadzi również przez istniejące zadanie `escort-to-dugan`. To daje 53 pozycje w dzienniku poczty. Ratowanie młodych tygrysów w `pride-of-the-ambush` pozostaje osobną przygodą przy zagrodach Kurak.

## Jak zacząć

Wpisz `[stories` albo użyj kryształowej kuli w Britain na Trammel (1491, 1626, 12). Wybierz kategorię i zadanie. Przycisk **Track** pokazuje bieżący cel na tej samej mapie. Z odległości do dwóch pól kliknij dwukrotnie kulę lub odśwież kartę zadania i wybierz **Accept assignment**. Na końcu trasy szukaj otwartej księgi. Polecenie `[stories <id>` otwiera tę samą kartę z dowolnego miejsca.

Po zakończeniu odbierz nagrodę przyciskiem **Claim reward** lub poleceniem `[mlquest turn <id>`. Stan postaci sprawdzisz przez `[mlquest status`. Polecenie `[mlquest abandon <id>` usuwa aktywne zlecenie wraz z powierzonym ładunkiem lub towarzyszem. Kolejne przyjęcie wymaga powrotu do punktu nadania.

| Rodzaj | Liczba nowych zadań | Co robi gracz |
|---|---:|---|
| Courier | 27 | Odbiera zapieczętowaną przesyłkę, dociera do wskazanej księgi i wybiera podpis adresata. Błędny podpis pozostawia paczkę przy postaci. |
| Escort | 12 | Prowadzi konkretnego podróżnego do miejscowej księgi. Oboje muszą dotrzeć do celu. |
| Collection | 3 | Odbiera eksponat, rozwiązuje problem kustosza i wraca do punktu nadania, by zarejestrować dar dla muzeum, zoo lub biblioteki. |
| Trial | 8 | Rozwiązuje po trzy zadania podczas prób bardów, gry w kości, poszukiwania jaj, akcji ratunkowej, nawigacji lub tropienia węża. Pomyłka powtarza tylko bieżący krok. |
| Hunt | 2 | Zabija 12 żywiołaków krwi lub kwasu i składa raport w księdze odbioru. |

Przesyłka jest zapisem w prywatnym dzienniku zlecenia. Zawiera właściciela, identyfikator zadania, typ, liczbę sztuk i adresata. Nie zajmuje miejsca w plecaku i nie można jej sprzedać ani zaliczyć jako składnika innego zadania. Na przykład w `heave-ho` Sledge odbiera wszystkie pięć skrzyń. Po odbiorze zostaje pokwitowanie, a w przypadku zbiórek także wpis o rodzaju daru.

## Punkty i dojazd

Współrzędne w tabeli są podane w kolejności X, Y, Z. Pierwszych 12 tras leży na Trammel. Każda eskorta obejmuje ostatnie 24 pola dojścia do celu. Gość czeka po utracie kontaktu. Jeśli się zgubi, wróć do kuli i wybierz **Meet guest again**. Po 30 minutach można odebrać go ponownie. Zwierzęta postaci i ich limity pozostają niezależne.

| Miejsce | Kula nadawcza | Księga odbioru |
|---|---|---|
| Britain | 1491, 1626, 12 | 1467, 1626, 20 |
| Yew | 543, 977, 0 | 567, 977, 0 |
| Trinsic | 1820, 2723, 3 | 1844, 2723, 0 |
| Moonglow | 4456, 1091, 0 | 4456, 1115, 0 |
| Vesper | 2870, 670, 0 | 2894, 670, 0 |
| Minoc | 2492, 415, 15 | 2516, 415, 15 |
| New Magincia | 3758, 2235, 20 | 3734, 2235, 20 |
| Skara Brae | 594, 2153, 0 | 570, 2153, 0 |
| Cove | 2233, 1195, 0 | 2257, 1195, 0 |
| Jhelom | 1412, 3817, 0 | 1388, 3817, 0 |
| Nujel'm | 3763, 1295, 0 | 3787, 1295, 0 |
| Serpent's Hold | 2896, 3472, 15 | 2896, 3496, 10 |
| Underworld, Ter Mur | 1098, 1158, -33 | 1098, 1134, -47 |

Z kuli w Britain dostępne są dwukierunkowe rejsy do Nujel'm, Serpent's Hold, New Magincia i Cove. Przeprawa sprawdza ograniczenia podróży, wolne ręce, stan walki, obciążenie i lądowisko. Najpierw zakończ eskortę. Do Underworld prowadzi kompas ekspedycji w Britain (1493, 1628). Wybierz Fire Island i przejdź dwa pola na północ do przejścia (4194, 3260).

Na polowanie w `atangled-web` wyrusz z Britain w okolice (1280, 1280). W `untangling-the-web` startuj z Cove i szukaj polany przy (1970, 974). W obu miejscach pojawiają się do trzech ech żywiołaków. Są przeznaczone do walki w pojedynkę i nie dają dodatkowego łupu. Do wymaganej dwunastki zaliczają się także dzikie żywiołaki tego samego gatunku z innych miejsc.

## Pochodzenie, wypłaty i zapis

Sceny, trasy, adresaci, próby, dobór konkretnych żywiołaków i poniższe stawki uzupełniające to autorska wersja NodeUO. Źródło wyznacza identyfikatory, typy przesyłek i zbiórek, liczby sztuk i dotychczasowe nagrody. Historie można rozpoczynać niezależnie. Podobnie nazwane przygody `[chain` mają oddzielny postęp.

Z 52 przygód 18 zachowuje nagrody przedmiotowe, a 12 eskort po 500 sztuk złota. W 22 wpisach bez nagród przyjęto następujące stawki.

| Zlecenia | Liczba | Złoto | Sława |
|---|---:|---:|---:|
| Miejscowa dostawa | 5 | 180 | 25 |
| Dostawa między miastami | 14 | 320 | 25 |
| Zarejestrowanie daru | 3 | 400 | 75 |

Po odebraniu nagrody nowe zadania są jednorazowe z trzema wyjątkami. `getting-even`, `empty-nest` i `catch-me-if-you-can` pozwalają ponownie zdobyć przedmioty używane w innych zadaniach. Dugan zachowuje dotychczasową powtarzalność, 500 punktów sławy i talizman.

Postęp mieści się w `mlQuests` postaci. Dawna flaga ukończenia pustego wpisu nie wystarcza do wypłaty. Przy ponownym wystawieniu zlecenia w punkcie nadania wcześniejsze liczniki zostają w `previousAssignment`. Poprzednia ukończona eskorta Dugana wymaga zapisanego przybycia, identyfikatora podróżnego i zgodnych czasów. Odebrane nagrody pozostają w historii.

## Kontrola po utworzeniu świata

`CreateWorld` instaluje wpis `restored-stories` w sekcji RuntimeLandmarks. Dla Trammel przewidziano 24 punkty i 2 grupy potworów, dla Ter Mur 2 punkty. Po restarcie istniejące punkty uruchamiają kontrolery grup. Pusty świat nie tworzy punktów przy samej rejestracji skryptów. Przy tworzeniu tylko wybranych map dziennik oznacza niekompletne trasy jako zamknięte.

Z katalogu głównego uruchom `node tools/audit/restored-story-sites.mjs` po wyodrębnieniu map klienta. Skrypt sprawdza teren 26 punktów, prowadzi 13 postaci przez rzeczywisty mechanizm ruchu NPC i uruchamia obie grupy potworów w odizolowanym świecie. Pełny test `apps/server/test/restored-stories.test.js` odtwarza przyjęcie, obsługę i odbiór wszystkich 53 nagród przez klasyczne odpowiedzi okien. W teście komend pozycje gracza i zdarzenia walki są symulowane. Te próby nie zastępują ręcznego przejścia wszystkich szlaków między miastami na serwerze z lokalnymi zmianami.
