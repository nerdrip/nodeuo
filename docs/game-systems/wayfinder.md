# Wayfinder · Pulpit wyprawy

W grze 2D wpisz `[wayfinder`, naciśnij **Alt+Shift+Y** albo otwórz **Field → View → Wayfinder**. Przycisk **Close** zamyka okno, a aktywna gra Echo trwa do rozstrzygnięcia lub wylogowania. W dolnym pasku możesz włączyć **Large type** i **High contrast**. Interfejs pozostaje po angielsku, podobnie jak Field notes.

## Routes · Którędy wracać

1. Ustaw **Survey → Sweep**, wybierz siatkę 3 × 3, rozstaw 6 pól i naciśnij **Add grid**. **Spiral** zaczyna w centrum. Możesz też zacząć od **Add my tile**, wpisać współrzędne, dodać pinezkę z World Map lub dołączyć tamtejszą trasę.
2. **Round trip → Optimize** wyznaczy najkrótszą pętlę od pierwszego przystanku. Dla trasy otwartej zachowuje oba końce. Rozwiązanie dokładne działa dla 3–11 punktów. Większy plan może mieć do 64. **Earlier** pozwala przesunąć postój, **Skip** go usuwa, a **Undo edit** cofa ostatnią zmianę punktów. Wpisz nazwę i wybierz **Save copy**, żeby przechować układ.
3. Zmień prędkość, przerwy i budżet minut. Wciśnij **Recalculate**. Budżet obejmuje także odpoczynek na przystanku pośrednim. **Guide route** przekazuje plan do [kompasu Field notes](field-notes.md). Najpierw zatrzymaj poprzednią nawigację. By dobrać miejsce zbiórki, podaj pozycje uczestników jako postoje i wybierz **Guide group**. Każdy zachowuje samodzielną kontrolę nad postacią.

Oszacowania korzystają z odległości w ośmiu kierunkach. Ruch po skosie kosztuje tyle samo co prosto. Szkic i propozycja zbiórki nie znają przeszkód, wysokości, granic kontynentów ani zawijania mapy. Sprawdź dojazd w świecie.

## Cargo i Workshop · Ile kosztuje zamówienie

Otwórz torby postaci i wybierz **Cargo → Record cargo**. Zrób to przed wyprawą, a po powrocie użyj **Refresh**. System grupuje według numeru grafiki i koloru. Wartości mogą łączyć przedmioty o innych właściwościach. Zniknięcie zawartości torby z pamięci klienta może wyglądać jak utrata rzeczy. Manifest obejmuje widoczne przedmioty z plecaka i noszone wyposażenie. Migawka mieści do 512 rodzajów przedmiotów. Cena 0 usuwa wycenę po kliknięciu **Quote**. Różnica wartości i przelicznik godzinowy dotyczą wycenionych przedmiotów.

**Use in order** kopiuje materiał z ostatnią zatwierdzoną ceną. W **Workshop** ustal wymagania na partię oraz rezerwę. Kliknij **Apply** przy zmienionym składniku. Rezerwa pomniejsza dostępny zapas maksymalnie do zera. Warsztat pomija wyposażenie. Wpisz uzysk na partię, koszt pracy, cenę sprzedaży jednej sztuki i prowizję, potem wciśnij **Calculate**. Przychód po prowizji za całe zamówienie jest zaokrąglany w dół. Kwoty to symulacja na podstawie własnych danych. Materiał z ceną 0 liczy się w kosztorysie jako bezpłatny. Kalkulator nie wysyła ofert ani zleceń.

## Training · Projekt postaci

Po pierwszym uruchomieniu Wayfindera otwórz standardowe okno Skills. Wybierz szablon i potwierdź przez **Confirm** albo określ własne cele. **Total cap** to założenie gracza, domyślnie 700.0. **Plan balance** odejmuje wyłącznie cele od budżetu. **All skills left** odejmuje także rzeczywiste wartości bazowe pozostałych umiejętności z ostatniego odczytu. Starsze pakiety bez indywidualnych limitów mogą pokazywać domyślne 100.0. **Set to rise** i **Set to fall** są wskazówkami. Blokady zmienia się w oknie Skills. Zapisane projekty porównasz pod listą celów.

## Echo · Polowanie na sygnał

Wybierz **Start Harbour → Ping → Pin echo**. Przejdź kilka pól i kliknij odbiornik, aby ponowić pomiar. Szukasz lokalnie wylosowanego punktu. Miętowe pola są nadal możliwe, przerywane kwadraty oznaczają zakresy pomiarów, a złoty pierścień pozycję postaci. Odczyt w zasięgu kończy próbę sukcesem. Możesz też raz zaryzykować **Recover**. Każdy poziom ma inny zapas pomiarów, promień i tolerancję. Śmierć, zmiana mapy, teleport albo wykryty skok o ponad pięć pól kończą rozgrywkę. Duże opóźnienie może zostać uznane za skok.

Wynik za udane odzyskanie wynosi 500 plus 50 za każdy niewykorzystany odczyt, minus przebyte pola, rozpoczęte sekundy i 150 za opcjonalną podpowiedź. Minimum to jeden punkt. Gra nie umieszcza obiektu w świecie i nie wydaje łupów.

## Zgodność

Pulpit używa współrzędnych potwierdzonych przez serwer oraz danych dostępnych klientowi. Działa na obsługiwanych serwerach bez dodatkowego protokołu. Nie odczytuje położenia ukrytych istot. Zapis jest oddzielny dla profilu serwera, postaci i jej numeru w danej przeglądarce. Inny użytkownik tego samego profilu przeglądarki może go odczytać. Przy niedostępnym magazynie stan pozostaje w pamięci sesji. Listy umiejętności i niedokończone Echo są tymczasowe.

Testy z katalogu głównego

```sh
pnpm --filter @uo/client exec vitest run test/wayfinder.test.js
node apps/client/test/wayfinder-browser.mjs
```

## Wdrożone pomysły

- Planista łączy do 64 nazwanych przystanków wpisanych przez gracza na jednej mapie.
- Zapis bieżącego stanowiska pomija jeszcze niepotwierdzone kroki postaci.
- Do planu można wstawiać własne pinezki z atlasu bez przepisywania ich współrzędnych.
- Gotową ścieżkę z World Map można dołączyć jako kolejny odcinek planu.
- Automatyczny przegląd terenu prowadzi po równoległych pasach w przeciwnych kierunkach.
- Spirala rozkłada stanowiska od środka obszaru ku jego obrzeżom.
- Wielkość siatki badawczej i rozstaw stanowisk można dostosować do zasięgu obserwacji.
- Szkic planu pokazuje kolejność odwiedzin, punkt początkowy i kształt trasy.
- Planista dokładnie minimalizuje długość przejścia z zachowaniem obu końców otwartej trasy.
- Dla wycieczki w pętli planista dobiera kolejność z uwzględnieniem kosztu powrotu do bazy.
- Wykaz odcinków wskazuje najdłuższe przejście, kierunki i odległości.
- Symulacja czasu przybycia uwzględnia własne tempo marszu i przerwy na stanowiskach.
- Budżet minut wyznacza ostatni osiągalny postój i oznacza kolejne jako zbyt odległe.
- Przy każdym pośrednim postoju można sprawdzić, ile pól zaoszczędzi jego pominięcie.
- Gracz może ręcznie ustalić pierwszeństwo stanowisk i wycofać ostatnią zmianę układu.
- Planista wyznacza punkt zbiórki minimalizujący najdłuższe dojście ze wszystkich zgłoszonych lokalizacji.
- Wyliczoną marszrutę lub punkt spotkania można przekazać do kompasu Field notes bez nadpisywania atlasu.
- Biblioteka przechowuje do ośmiu nazwanych wariantów tras wraz z tempem, przerwami i budżetem.
- Spis ładunku łączy założony ekwipunek z widoczną zawartością własnych toreb, żeby przełożenie broni do ręki nie udawało straty.
- Można zachować pięć datowanych stanów ładunku, np. przed zakupami i po powrocie z polowania.
- Porównanie pokazuje zmianę ilości, w tym całkiem nowe i całkiem utracone rodzaje przedmiotów.
- Filtr zmiany wyposażenia odróżnia zdjęcie lub założenie rzeczy od zmian liczby posiadanych sztuk.
- Przegląd rozproszonych zasobów wskazuje wiele stosów jednego towaru i zajęte przez nie torby.
- Własny cennik wiąże szacowaną wartość jednostki z parą grafika i kolor.
- Wycena obu stanów korzysta z tych samych cen i oddzielnie wskazuje rodzaje bez wyceny.
- Przelicznik godzinowy pokazuje tempo zmiany znanej wartości ładunku po przynajmniej minucie obserwacji.
- Przeszukiwanie manifestu według nazwy lub grafiki i koloru łączy się z filtrami przyrostów i ubytków.
- Porządkowanie według wartości, rozdrobnienia stosów i wielkości zmiany pomaga znaleźć najważniejsze pozycje.
- Z manifestu można przenieść pozycję z aktualną wyceną do kosztorysu rzemieślnika.
- Własne zamówienie przyjmuje do dwunastu składników, także materiał wpisany ręcznie przed zakupem.
- Kalkulator skaluje zużycie materiałów i liczbę wyrobów według wielkości partii oraz uzysku.
- Rezerwa chroni wskazaną część posiadanego surowca przed uwzględnieniem w produkcji.
- Plan produkcji wyłącza używane wyposażenie z zapasu dostępnego dla warsztatu.
- Analiza dostępności wskazuje wszystkie materiały ograniczające wielkość zamówienia.
- Jednym wyborem można dopasować liczbę partii do zasobów w torbach.
- Lista zakupów oblicza brakujące ilości i gotówkę potrzebną do domknięcia zamówienia.
- Bilans po produkcji pokazuje pozostałości każdego surowca po dokupieniu braków.
- Pełny koszt zamówienia uwzględnia także już posiadane materiały oraz pracę na każdą partię.
- Prognoza zysku odejmuje prowizję od sprzedaży i porównuje wpływy z pełnym kosztem.
- Próg rentowności wyznacza najniższą całkowitą cenę jednostkową, która pokryje koszt po prowizji.
- Księga ośmiu zapisanych zamówień przechowuje osobne receptury, rezerwy i ceny dla różnych rynków.
- Plan szkolenia określa docelowe wartości bazowe umiejętności z dokładnością do jednej dziesiątej punktu.
- Pięć gotowych specjalizacji stanowi punkt wyjścia do własnego projektu postaci.
- Gracz ustawia łączny limit umiejętności zgodnie z zasadami swojego serwera.
- Po odczytaniu listy umiejętności symulacja uwzględnia punkty zajęte także przez dziedziny spoza planu.
- Bilans rozdziela punkty potrzebne do zdobycia i punkty możliwe do zwolnienia.
- Weryfikacja wykrywa cele przekraczające znany indywidualny limit danej umiejętności.
- Plan wskazuje blokady i kierunki szkolenia sprzeczne z zamierzonym wzrostem lub spadkiem.
- Przy bazie i bieżącej wartości widać odległość do celu oraz następny próg treningu.
- Podpowiedź wskazuje najbliższy osiągalny cel spośród rosnących umiejętności.
- Wskaźnik realizacji projektu ogranicza wkład każdego wyniku do zaplanowanej wartości.
- Zapisane specjalizacje można porównać według brakujących punktów i miejsca w limicie.
- W Echo gra losuje skrytkę na obrzeżu obszaru wokół bieżącej pozycji postaci.
- Trzy poziomy poszukiwań łączą rozmiar obszaru, zapas pomiarów i tolerancję odzyskania.
- Odczyty z różnych pól pozwalają zawężać możliwe pozycje skrytki przez przecięcie kwadratów odległości.
- Historia nasłuchów pokazuje stanowiska pomiarowe i informuje, czy kolejny pomiar przybliżył gracza do celu.
- Mapa poszukiwań rysuje zasięgi kolejnych odczytów i wypisuje współrzędne po zawężeniu wyboru do dziesięciu pól.
- Odpłatna punktami podpowiedź eliminuje część obszaru, a najtrudniejszy wariant wyłącza tę pomoc.
- Można zaryzykować pojedynczą próbę odzyskania bez zużywania kolejnego nasłuchu.
- Przypięty odbiornik Echo podczas marszu pokazuje ostatni odczyt, pozycję i zapas pomiarów.
- Wynik poszukiwań premiuje oszczędne użycie pomiarów, krótszą drogę i czas. Rekordy są osobne dla poziomów.
- Duży druk i kontrastowy wariant pulpitu ułatwiają odczyt podczas gry na wąskim ekranie.
