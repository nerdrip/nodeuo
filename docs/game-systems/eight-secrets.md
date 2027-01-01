# Dom o ośmiu drzwiach

## Przewodnik gracza

Sześć kamiennych płyt stoi w dwóch rzędach na Malas. Dwie kolejne ściany, oddalone od siebie o kilka pól na mapie Ter Mur, dzieli wysokość całej kondygnacji. Każda ma osobną zagadkę i otwiera własne przejście. Możesz zacząć od dowolnej z nich.

Wpisz `[secrets`, by obejrzeć osiem wpisów, stan każdego mechanizmu i położenie kamieni. Wybierz nazwę na swojej mapie, by włączyć strzałkę. Z odległości do dwóch pól możesz otworzyć zadanie z listy albo kliknąć dwukrotnie samą ścianę. Kamień musi być w zasięgu wzroku. Dolna ściana dzieli pole z innym elementem wystroju, więc w razie trudności z kliknięciem wybierz ją z listy.

Przy tablicy zadań w Britain na Trammel znajdziesz **Expedition compass** (1493, 1628, 10). Działa w obie strony.

- Wybierz `Luna`, aby dotrzeć na Malas. Idź na północny wschód. Podejdź do zachodniego rzędu płyt od strony X = 1072, do wschodniego od X = 1079. Kompas powrotny stoi przy moongate (1013, 527, −69).
- Wybierz `Fire Island` i przejdź dwa pola na północ, by wejść do Underworld na Ter Mur. Od wejścia (1127, 1215, 5) ruszaj na północ do górnej ściany. Stań przy niej na (1135, 1166, −16). Otwiera drogę na niższy poziom. Na wyspę wrócisz przez przejście przy wejściu.

| Kamień | Mapa | X, Y, Z | Zagadka |
|---|---|---|---|
| The Night Watch | Malas | 1073, 450, −90 | Kolejność znaków |
| Embers in the Glass | Malas | 1073, 451, −90 | Świetlny krzyż |
| The Ash Ledger | Malas | 1073, 452, −90 | Rozsypane strony |
| The Hollow Well | Malas | 1078, 450, −90 | Pierścień lamp |
| The Last Ferryman | Malas | 1078, 451, −90 | Znaki z opowieści przewoźnika |
| The Stolen Hour | Malas | 1078, 452, −90 | Przesuwane godziny |
| The Voice Above | Ter Mur | 1136, 1166, −12 | Lustrzane odbicie znaków |
| The Voice Below | Ter Mur | 1140, 1165, −32 | Podziemna konstelacja |

W sekwencji wybieraj znaki zgodnie z inskrypcją. Błąd kasuje bieżącą sekwencję. Na planszy lamp kliknięcie zmienia wybrane pole i jego sąsiadów w pionie i poziomie. W przesuwance możesz przesunąć tylko sąsiada pustego pola. `Hint` wskazuje jeden poprawny ruch z obecnego układu. `Reset` przywraca początkową planszę tego kamienia.

Po rozwiązaniu wybierz `Pass through`. Na Malas znajdziesz się po drugiej stronie wybranej płyty. Na Ter Mur przejdziesz do drugiej ściany. Możesz wrócić przyciskiem `Return` nawet bez rozwiązania drugiej zagadki. Zablokowane wyjście lub brak drugiej ściany wstrzymuje przejście.

Każdy kamień daje jedną unikalną barwną pieczęć na postać. Wybierz `Claim seal`. Jeśli nie masz miejsca w plecaku, wróć po nagrodę później. Osiem rozwiązań daje tytuł **Keeper of the Eighth Door**. Twoje przejścia, stany plansz, wskazówki i odbiory nagród zapisują się niezależnie od innych graczy.

## Instalacja i naprawa

- Etap `RuntimeLandmarks` polecenia CreateWorld uruchamia moduł `eight-secrets`. Odczytuje osiem pozycji z aktywnego katalogu dekoracji. Na pustym świecie stawia sześć płyt na mapie 3 i dwie ściany na mapie 5. Nasze testy na lokalnych mapach potwierdzają wysokość, widoczność i co najmniej dwa możliwe podejścia do każdego punktu interakcji.
- Na starszym świecie wykonaj pełną naprawę w World setup lub użyj `[createworld force`. Moduł przejmuje dokładnie pasujące, niezmienione dekoracje dawnego generatora z zachowaniem numeru seryjnego. Nie zastępuje obiektu o innym właścicielu, nazwie lub skrypcie. Przy konflikcie sprawdź pozycję podaną w logu. Ponowienie uzupełnia braki, a wyładowanie skryptów pozostawia obiekty w świecie.
- Używa standardowych pakietów UO, zwykłych okien odpowiedzi i wspólnego silnika zagadek. Obowiązuje ustawienie funkcji `adventure.puzzles`. Położenie ośmiu stałych mechanizmów pochodzi z `decorations.json`, zasady i nagrody definiuje `systems/eight-secrets.js`. Puzzle Studio nadal zarządza osobnymi szlakami zagadek.
- Testy obejmują ruchy przez pakiety `0x06` i `0xb1`, wszystkie osiem rozwiązań, przejścia w obie strony, osobne stany graczy, powtórzenie odbioru, zapis i odczyt, migrację z wersji 7, usuwanie i naprawę pojedynczej mapy. Z głównego katalogu repozytorium uruchom `pnpm --filter @uo/server exec vitest run test/eight-secrets.test.js`.
