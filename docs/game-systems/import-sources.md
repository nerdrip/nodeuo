# Terenowe źródła zleceń

W `[chronicles` można przyjąć zlecenie i kliknąć jego cel, żeby odczytać nazwę najbliższej bramy, nazwę stanowiska i współrzędne. Na Trammel pojawi się także strzałka. Alternatywny szlak działa dla 60 zleceń zbiórki i 40 polowań z katalogu importowanego. Pozostałe źródła surowców i potworów nadal działają.

| Brama na Trammel | Przykładowe stanowiska | Przykładowe polowania |
| --- | --- | --- |
| Britain | Rejestr Ariel Haven, sakiewka złodzieja, zegary | Szczury, szczurołaki, ogry |
| Yew | Leśny tartak, bawełna, grzyby | Wilki, gobliny, Reaper |
| Minoc | Żyły minerałów, probiernia sztabek | Cyklopi, tytani, słudzy Exodusa |
| Moonglow | Destylatory, kryształy pustki | Widma, nieumarli, Red Death |
| Trinsic | Części komory, pamiątki plemion | Myrmidexy, T-Rex, Zipactriotl |
| Jhelom | Ryby, ostrygi, próbki wody | Krakeny, węże morskie, slithy |
| Skara Brae | Skóry, mąka, trofea | Boury, Kepetch Ambusher |

## Kompas wypraw

Osobny wpis `expedition-passages` umieszcza **Expedition compass** w Britain na Trammel (1493, 1628, 10), dwa pola na zachód od tablicy Chronicles. Kliknij go dwukrotnie i wybierz drogę. Zwykłe bramy nadal łączą miasta w obrębie jednej mapy. Przy każdym celu stoi kompas powrotny.

| Cel | Miejsce lądowania | Dalsza droga |
| --- | --- | --- |
| Valley of Eodon | Ter Mur (717, 1861, 40) | Idź na zachód. W `[chronicles pride-of-the-ambush` wskaż wolną klatkę. Przyjmij zadanie przy drzwiach i odprowadź pięć tygrysiątek do Kurak (354, 1894, 2). |
| Luna | Malas (1013, 527, −69) | Obok znajduje się brama Malas. |
| Fire Island | Trammel (4194, 3262, 5) | Dwa kroki na północ prowadzą przez przejście do Underworld (1127, 1215, 5) na Ter Mur. Do misji Dugana idź do Neville’a (1098, 1158, −33). Wróć przez to samo przejście. |

Kompas pokazuje dostępne przystanki. Dla Fire Island sprawdza też obecność obu końców przejścia z katalogu teleportów. Przed każdą podróżą kontroluje dostępność lądowiska, zakazy podróży, stan walki, przedmiot trzymany kursorem i trwającą eskortę Night Post.

## Polowania na echa

Na łowiskach zleceń pojawiają się **echa** oznaczone nazwą `Echo of …`. Zachowują wygląd pierwowzorów. Mają osobne identyfikatory w rodzaju `expedition-t-rex`, własną pulę życia i odpowiadają na atak zwykłą walką wręcz. Najsilniejsze mają do 98 punktów życia, żeby naturalna regeneracja potwora nie przewyższała obrażeń jednego poszukiwacza przygód. Cechy pierwotnych bossów na pozostałych obszarach pozostają bez zmian.

Zabicie echa zalicza się tylko do aktywnych celów, które jawnie uwzględniają ten wariant. Dotyczy to 49 gatunków z importu oraz krwawych i kwasowych żywiołaków Night Post. Nadal można upolować oryginalnego przeciwnika. Echa nie służą do zdobywania łupów z bossów.

Własna broń wystarczy. Jeśli jej potrzebujesz, podejdź do tablicy w Britain (1495, 1628, 10 na Trammel), wpisz `[huntgear` i potwierdź zakup. Kwatermistrz pobiera 95 złotych monet z plecaka za jednoręczny pałasz. Wymaga on 25 siły. Kupiony miecz trzeba wyposażyć w prawą dłoń. Kwatermistrz sprzedaje też mocną miksturę leczenia za 80 złotych monet. Działa standardowy czas odnowienia mikstury. Komendę udostępnia też karta polowania w `[chronicles`.

Przy aktywnym stanowisku i na łowisku dzikie stworzenia z katalogu XML, sąsiednich przygód oraz pięciu nakładających się obszarów dziczy zostawiają w spokoju gracza, który nie zaczepił ich ani nie wysłał przeciw nim zwierzęcia. Na drogach do Kurak i Dugana podróż kompasem daje 15 minut na dojście. Ochrona obejmuje też właściwe zadanie i 15 minut na powrót po wypłacie. Walka z echem nadal działa.

Gdy kolejka odrodzeń jest przeciążona, zajęte łowiska mogą wykorzystać do jednej czwartej budżetu sprawdzeń. Obowiązują te same terminy odrodzeń i limity populacji. [Próba całego katalogu](quest-journey.md) sprawdza te źródła na zwykłej postaci.

## Próba gracza

1. Otwórz `[chronicles token-of-love`, przyjmij zadanie i wybierz cel. Podejdź do **Cutpurse's cache** na Trammel (1367, 1996, 0), maksymalnie na dwa pola.
2. Kliknij obiekt dwukrotnie. Przeczytaj opis i dobierz technikę. Przy kilku aktywnych zamówieniach na ten sam surowiec najpierw wybierz jedno z nich.
3. Po nieudanej próbie lub zebranej partii odczekaj dwie sekundy. Każda udana próba dostarcza najwyżej jedną piątą zapotrzebowania po zaokrągleniu w górę, a dla zamówień powyżej 50 sztuk jedną dziesiątą. Przy zbiórce 500 sztabek daje to dziesięć partii po 50.
4. Sprawdź postęp i odbierz zapłatę w `[chronicles`. Na polowaniu, np. `[chronicles discipline`, zamiast stanowiska odszukaj przeciwników w pobliżu wskazanego punktu. Liczy się zabicie przeciwnika.

## Trwałość i granice

- `[createworld` z Trammel obejmuje dwa wpisy w RuntimeLandmarks. `import-sources` wystawia 88 nieruchomych obiektów, a `import-hunts` uruchamia 49 grup potworów. Na pustym świecie sam start skryptów nie stawia obiektów. Na wypełnionym odtwarza sterowniki grup z zachowaniem żyjących stworzeń.
- Zawartość atlasu i współrzędne są w [`_import-atlas.js`](../../apps/scripts/src/quests/_import-atlas.js). [`import-sources.js`](../../apps/scripts/src/quests/import-sources.js) udostępnia `api.systems.importSources.locations(id)` w kolejności celów. Pola `target` i `kind` rozdzielają oryginalną nazwę celu i identyfikator potwora. [`_expedition.js`](../../apps/scripts/src/quests/_expedition.js) wyprowadza z niego identyfikator echa.
- Próby terenowe obsługuje [`_import-fieldwork.js`](../../apps/scripts/src/quests/_import-fieldwork.js) przez standardową listę gump. Serwer przy odpowiedzi sprawdza sesję, obecność gracza i obiektu, dystans, bieżące zlecenie oraz zawartość plecaka. Dwie sekundy przerwy obowiązują daną postać w bieżącym procesie skryptów.
- Znaleziska trafiają wyłącznie do `importFinds[definitionId]` aktywnego zlecenia w `activeQuests` albo `mlQuests`. Nie powstaje przedmiot do sprzedaży. Obowiązuje limit brakującej ilości. Jeżeli gracz przynosi część materiałów w plecaku, przy rozliczeniu oddaje tylko faktycznie potrzebną resztę. Rezygnacja usuwa postęp danego podejścia.
- Grupy `import-hunt:<kind>` aktywują się do 22 pól od prostokąta łowiska. Wykorzystują zwykłe AI, walkę i powiadomienia o śmierci. Dodatkowe stwory mają wyłączone oswajanie, złoto, tabelę łupów i skrzynie paragona. Pojedynczy przeciwnik ma blokadę odrodzenia przez 150 sekund.

## Weryfikacja

```powershell
pnpm --filter @uo/server exec vitest run --maxWorkers=1 test/import-sources.test.js test/expedition-passages.test.js test/kurak-enclosure.test.js
```

[Test integracyjny](../../apps/server/test/import-sources.test.js) przechodzi oba dzienniki do wypłaty. Dla każdego z nich obejmuje 108 celów zbiórki (1827 jednostek w 327 partiach) i 50 celów polowań (589 zabitych stworzeń). W teście walki serwer wykonuje śmierć i księguje zabicie, bez symulacji całego pojedynku. Z lokalnym eksportem `map1.bin` test przejść sprawdza dojście i powrót krok po kroku od siedmiu bram, omijając pola z katalogu dekoracji. Nie uwzględnia późniejszych budowli graczy i własnych dodatków operatora. Bez eksportu pomija test geometrii i podstawia płaski teren pod próby spawnerów.
