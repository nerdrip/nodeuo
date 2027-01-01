# Field notes · notatnik wyprawy

W kliencie NodeUO wybierz **Field → View → Field notes**, naciśnij **Alt+Shift+N** w widoku świata albo wpisz `[fieldnotes` w zwykłym czacie 2D. Polecenie zarezerwowane przez klienta otwiera okno lokalnie. Nie wymaga rozszerzeń NodeUO po stronie serwera. Dostępne na serwerach obsługiwanych przez ten klient, także przez most do zwykłego UO.

## Na szlaku

**Journey** zaczyna obserwację przy pierwszym otwarciu. **Pin HUD** zostawia mały przycisk z najbliższym zadaniem, kierunkiem i alarmami. Kliknij go, żeby wrócić. **Close** chowa oba widoki. **New journey** rozpoczyna nową trasę. **End session** po potwierdzeniu wyłącza obserwację i usuwa bieżącą trasę oraz zegary. Wylogowanie ma taki sam skutek.

**Compass → Set camp here** zapamiętuje miejsce na czas wyprawy. **Retrace** odtwarza w odwrotnej kolejności próbki ostatniego odcinka. Notatnik pamięta do 500 pozycji, a kompas do 96 punktów. Próbki co około 100 ms pomijają niepotwierdzone kroki. Długość drogi to przybliżona suma odległości w polach, gdzie ruch po skosie liczy się jako jedno pole. Przejście na inną mapę, teleport lub skok o ponad pięć pól rozpoczyna nowy odcinek. Pomiar może pominąć zakręty i krótkie skoki. Kompas używa północy z atlasu i nie analizuje przeszkód ani pięter.

Aby pobić własny rekord, zapisz w **World Map** trasę z co najmniej dwoma punktami. Wybierz **Compass → Exact** lub większy promień, potem **Time trial**. Odległość między kolejnymi punktami musi przekraczać dwukrotność promienia. Przypnij HUD. Pomiar rozpoczyna się przy pierwszym punkcie. Przejdź przez wszystkie po kolei i wróć do okna **Compass → Split times**. Próba kończy się po wykryciu śmierci albo przerwy w trasie. Zegar i wyniki są lokalne, bez nagród na serwerze. Klient zachowuje do 12 rekordów. Zmiana mapy, promienia lub kolejności punktów oznacza osobny rekord.

## Zapasy i postępy

W **Field → Pack** otwórz torbę, zaznacz przedmiot i wybierz **Track stock**. W **Tasks** ustaw potrzebną liczbę i zatwierdź przez **Set**. Klient zlicza stosy według grafiki i koloru, więc dwie rzeczy o różnych właściwościach mogą trafić do tej samej sumy. Widać tylko zawartość przekazaną przez serwer. Otwórz też zagnieżdżone torby. Aktualizacja przy widocznym panelu lub HUD następuje co około 1,5 sekundy.

Otwórz **Status** i **Skills** po rozpoczęciu pomiaru, aby uzyskać wartości bazowe. Zmiany złota obejmują wszystkie zaobserwowane różnice stanu. Wykres HP korzysta z jednej próbki na sekundę. Suma otrzymanych obrażeń wykorzystuje komunikaty o trafieniach. Wychodzące obrażenia są sumowane tylko wtedy, gdy serwer wskazał postać gracza jako źródło. Kreska oznacza brak danych.

**Log**, **Tasks**, progi zapasów, rekordy i preferencje są zapisane lokalnie dla serwera, profilu postaci i jej numeru. Nie trafiają do udostępnianych map. Kto ma dostęp do tego samego profilu przeglądarki, może odczytać dane. Przy braku miejsca lub niezwiązanym profilu panel informuje o pracy tylko w pamięci sesji. Zapis pliku tekstowego następuje na żądanie.

## Sprawdzenie

```sh
pnpm --dir apps/client exec vitest run test/field-notes.test.js test/field-mode.test.js test/field-detail.test.js test/journal-options.test.js test/pack-catalog.test.js
node apps/client/test/field-notes-browser.mjs
```

Skrypt uruchamia odizolowany GM Land i Edge. Wykonuje próbę czasową z rzeczywistym ruchem postaci, przechodzi przez atlas i plecak, sprawdza widok 360 × 640 i zapisuje zrzuty w `artifacts/audit/field-notes/`.

## Wdrożone pomysły

- Lokalny notatnik otwiera się z menu Field, klawiszem Alt+Shift+N lub poleceniem `[fieldnotes`.
- Stoper wyprawy i licznik przebytej drogi pomijają kroki czekające na potwierdzenie.
- Notatnik oddziela odcinki trasy po teleportach, zmianach mapy i dużych skokach pozycji.
- Minutowy wykres zdrowia pokazuje luki w pomiarze oraz minimum z całej wyprawy.
- Ostrzeżenie o niskim zdrowiu ma dwa progi i wyłącznik.
- Dziennik ciosów sumuje otrzymane obrażenia i wyróżnia najmocniejsze trafienie.
- Osobny licznik obrażeń zadanych przez gracza wymaga potwierdzonego źródła ciosu.
- Bilans złota pokazuje oddzielnie zaobserwowane przyrosty i ubytki.
- Wskaźnik udźwigu podaje pozostałe miejsce albo wielkość przeciążenia.
- Raport treningu porównuje bazowe wartości umiejętności od pierwszego odczytu.
- Licznik zgonów zapamiętuje pozycję ostatniego upadku i pozwala obrać ją za cel.
- Jednym przyciskiem można zapisać podsumowanie wyprawy z czasem i położeniem.
- Kompas wskazuje kierunek i odległość do wpisanych współrzędnych.
- Gracz może wyznaczyć obóz i znaleźć drogę powrotną do niego.
- Funkcja Retrace prowadzi po ostatnich śladach gracza w odwrotnej kolejności.
- Zapisane prywatne znaczniki z World Map można wybierać jako cele kompasu.
- Kompas prowadzi przez punkty zapisanej trasy w obu kierunkach.
- Próg zaliczenia punktu można ustawić dokładnie na cel albo na dwa lub pięć pól.
- Lokalna próba czasowa startuje na początku własnej trasy i wymaga odwiedzenia kolejnych punktów.
- Międzyczasy można porównać punkt po punkcie z rekordowym przejściem.
- Notatnik pamięta rekordy różnych tras i pozwala ponowić próbę.
- Śledzenie zapasów w plecaku łączy stosy z otwartych toreb według grafiki i koloru.
- HUD ostrzega o niedoborach według osobnych progów dla ośmiu rodzajów przedmiotów.
- Lista zadań obsługuje ręczne liczniki ilości oraz oznaczanie całej pozycji jako wykonanej.
- Gotowe listy przygotowań do wyprawy, pracy i rejsu można łączyć bez duplikatów.
- Gracz wybiera priorytet zadania, a HUD podpowiada pierwszy niezakończony cel.
- Listę można wykorzystać ponownie po wyzerowaniu liczników lub usunąć tylko ukończone pozycje.
- Sześć nazwanych zegarów działa niezależnie z pauzą, wznowieniem i ponownym startem.
- Zakończone odliczenia pozostają widoczne i pozwalają odroczyć sygnał o minutę.
- Prywatny dziennik zapisuje notatki z datą, mapą i pozycją pod własnym profilem postaci.
- Wyszukiwarka filtruje notatki po tekście, miejscu i dacie.
- Z wpisu można otworzyć atlas we wskazanym miejscu albo ustawić kierunek powrotu.
- Eksport zapisuje dziennik w lokalnym pliku tekstowym.
- Przypinany HUD znika podczas celowania i robienia zdjęć.
- Panel i HUD mają większy krój pisma, tryb zwiększonego kontrastu i wybór strony ekranu.
