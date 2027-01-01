# Przysięgi pięciu wacht

Wpisz `[oaths`, wybierz rozdział i otwórz jedną z czterech prób. **Swear this oath** zapisuje wybór na postaci. Wystarczy jedno zwycięstwo spełniające warunki. Wszystkie rozdziały są dostępne od początku. **Review or release → Release oath** zwalnia z przysięgi. Możesz też wybrać inną przez **Replace current oath**. Zmiana usuwa dane niedokończonej próby. Zdobyte pieczęcie zostają.

**Pierwsza próba.** W rozdziale **Footwork** wybierz **The anchor**. Zadaj przeciwnikowi obrażenia co najmniej trzy razy, za każdym razem z tego samego pola i poziomu. Możesz poruszać się między ciosami. Po zwycięstwie otwórz ponownie wpis. Na stronie zobaczysz datę, tryb, liczbę zdarzeń obrażeń, własny wkład, maksymalne HP przeciwnika i autora ostatniego ciosu. Po nieudanej próbie na stronie głównej może pojawić się wskazówka.

## Co liczy serwer

* Walcz z dzikim przeciwnikiem o co najmniej 20 maksymalnych HP i oznaczeniu `notoriety` 3, 5 lub 6. Gracze, kupcy, cudze zwierzęta, przywołańcy i cele na arenie PvP są wykluczone. Dobrowolny pojedynek graczy nie daje pieczęci.
* Osobiście zadaj obrażenia równe co najmniej jednej czwartej maksymalnych HP celu. **The breakwater** wymaga połowy. Serwer odcina nadmiar ostatniego uderzenia i pomija ciosy całkowicie pochłonięte przez ochronę. Własne obrażenia zwierzęcia lub przywołańca nie podnoszą wyniku opiekuna.
* Zadaj ostatni cios samodzielnie. W **Two sets of tracks** może cię wyręczyć oswojone zwierzę, w **Borrowed claws** musi to zrobić przywołanie. Liczy się śmierć zarejestrowana po obrażeniach odpowiedniego napastnika. Skryptowe usunięcie stwora lub zmiana jego HP poza wspólną obsługą obrażeń nie wystarczy.
* Liczą się zdarzenia na tej samej mapie i warstwie, do 18 pól od celu. Próba dotyczy jednej postaci i konkretnego przeciwnika. Każda postać może mieć w pamięci osiem ostatnich przeciwników. Dwie minuty bez kolejnego zdarzenia dla tego celu lub dziesięć minut od początku zamykają bieżącą próbę. Kolejna zaczyna się automatycznie.
* Śmierć, ponowne połączenie albo przeładowanie skryptu usuwa niedokończone obserwacje. Wybór przysięgi i zdobyte pieczęcie zapisują się w `_annals.oaths` razem z postacią. System nie dodaje złota, łupów, obrażeń ani premii do statystyk.

## Pięć rozdziałów

| Rozdział | Podpowiedź |
|---|---|
| Steel | Liczy się rzeczywiście założona broń i co najmniej 30 punktów właściwej umiejętności. Dla tarczy serwer sprawdza drugą rękę, aktywną tarczę i Parrying w momencie otrzymania obrażeń. |
| Footwork | Pole odniesienia zmienia się wraz z przeciwnikiem w **Circle of gulls**, a w **The anchor** jest stałe. Obrażenia okresowe też rejestrują położenie gracza. |
| The crucible | Przy mieszanych obrażeniach liczy się dominujący typ z każdego zdarzenia. W **White spark** wypróbuj Lightning Strike. W **A lingering echo** liczy się np. przypisany graczowi impuls trucizny. |
| Bonds | Przed atakiem użyj wyuczonej Anatomy, Animal Lore lub Evaluating Intelligence w promieniu sześciu pól. Obserwacja **Before the blade** przechodzi do walki turowej przy pierwszym ataku. W **The second hand** ulecz własne oswojone zwierzę lub członka swojej drużyny o co najmniej pięć rzeczywistych HP jedną akcją. |
| Night watch | **The last watch** korzysta z zegara świata dostępnego przez `[time`. Noc trwa od 22.00 do 05.00. Zmianę broni w **The duet** zaplanuj w walce w czasie rzeczywistym. |

W **Honours** znajdziesz trzy tytuły. **Keeper of Salt** przysługuje za pierwszą pieczęć, **Warden of Five Ways** za pieczęć z każdego rozdziału, a **The Unbroken Bell** za komplet. Decyzja o pokazaniu tytułu pozostaje po stronie gracza.

## Zgodność i sprawdzenie

Okno wykorzystuje zwykłe odpowiedzi UO. Dodatkowa ilustracja w kliencie NodeUO jest opcjonalna. Na innym serwerze potrzebny jest skrypt rozpoznający komendę. Walka turowa wymaga obsługujących ją klienta i serwera oraz uzgodnienia `combat.turns`. Księgę otwórz przed wejściem w tury. Oba tryby korzystają z tych samych zdarzeń `combat:damage`, `mobile:killed`, `creature:studied` i `care:resolved`. Dostępne czynności zależą od trybu. Przykładowo zwykła zmiana wyposażenia podczas tur jest zablokowana.

Przełącznik `adventure.oaths` kontroluje okno, odpowiedzi i zaliczanie prób. Sprawdzenie w izolowanym świecie uruchom poleceniem `pnpm --filter @uo/server exec vitest run test/oaths.test.js`.

## Wdrożone pomysły

- Gracz wybiera jedną dobrowolną przysięgę PvE i może ją bezpłatnie zastąpić lub porzucić.
- Sól na stali wymaga kończącego ciosu wyuczoną bronią do walki wręcz z sąsiedniego pola.
- Ponad przybojem wymaga trafienia kończącego z broni dystansowej z co najmniej sześciu pól.
- Puste dłonie sprawdzają wyszkolenie w zapasach i obie wolne ręce podczas ostatniego uderzenia.
- Mur portowy wymaga przetrwania ciosu przeciwnika z tarczą w ręce i wyuczonym parowaniem.
- Kotwica wymaga zadania obrażeń co najmniej trzy razy z jednego pola i poziomu.
- Krąg mew wymaga zaatakowania tego samego przeciwnika z trzech różnych kierunków.
- Przypływ nagradza otwarcie walki z co najmniej pięciu pól i zakończenie jej z bliska.
- Cały płaszcz wymaga co najmniej dwóch trafień świeżego przeciwnika bez utraty HP z jego ręki.
- Ogień w deszczu sprawdza dominujący typ obrażeń kończącego trafienia.
- Łamacz pryzmatów wymaga użycia dwóch rodzajów obrażeń przeciw jednemu celowi.
- Gasnące echo łączy zwykłe trafienie z obrażeniami okresowymi przypisanymi tej samej postaci.
- Biała iskra wyróżnia zwycięstwa z trafieniem krytycznym potwierdzonym przez silnik walki.
- Przed ostrzem wymaga zbadania celu wyuczoną umiejętnością przed pierwszym trafieniem.
- Dwa tropy wymagają wspólnego ataku opiekuna i oswojonego zwierzęcia.
- Pożyczone pazury powierzają zadanie ostatniego ciosu przywołanemu sojusznikowi.
- Pomocna dłoń wymaga skutecznego leczenia sprzymierzeńca lub własnego zwierzęcia po pierwszym trafieniu.
- Drugi oddech wymaga skutecznego samoleczenia po otrzymaniu rany od później pokonanego przeciwnika.
- Ostatnia wachta wyróżnia zwycięstwa w nocnych godzinach zegara świata.
- Falochron wymaga osobistego zadania połowy maksymalnych HP celowi mającemu co najmniej 300 HP.
- Duet sprawdza użycie wyuczonej broni dystansowej i białej w tej samej walce.
- Księga zachowuje na postaci szczegóły pierwszego zwycięstwa w każdej próbie.
- Po nieudanej próbie gracz dostaje wskazówkę dotyczącą brakującego warunku.
- Trzy kolejne tytuły wyróżniają pierwsze zwycięstwo, poznanie pięciu wacht i pełną kolekcję pieczęci.
