# Convoy · Solny trakt

Wpisz `[convoy` na Trammel. **Market board** pozwala przejrzeć ceny i zapasy. **Local circuit** prowadzi z powrotem do miasta startowego, **Long haul** do innego miasta. Karawana to zlecenie przewozowe w dzienniku z dwoma punktami odprawy. Gracz sam niesie materiały, po drodze może używać magii podróży. Na mapie nie powstaje dodatkowy wóz ani postać NPC.

**Na mecie dobrowolnie przekazujesz miastu pięć rzeczywistych jednostek materiału.** Zapisy i porażki nic nie kosztują. Zwycięstwo daje punkty oraz możliwość zdobycia przydomka. Kupiec zapamiętuje dostawę, tak jak przy darowiźnie przez `[townlife`. Transport nie wypłaca złota.

## Jak rozpocząć pierwszy kurs

1. Podejdź do kowala na odległość do trzech pól z pięcioma zwykłymi sztabkami żelaza na jednym stosie w głównej części plecaka. Wybierz **Local circuit → Sign / iron ingots**. Materiał musi być odpowiedni do zawodu kupca. Inne możliwości obejmują kłody u cieśli, mandragorę u maga, bele materiału u krawca i pszenicę u piekarza.
2. Wybierz nazwę miasta oraz **Start standard**. Zachowaj dokładnie ten stos. Jeśli złożysz go z innym stosem, oryginał może zniknąć. **Withdraw → Release manifest** anuluje umowę bez darowizny.
3. Odejdź np. 16 pól na wschód, wybierz **Stamp this post** i przeczytaj relację z drogi. Wybierz środek zaradczy. Ponowna odprawa wymaga oddalenia się od pierwszego punktu o przynajmniej 16 pól. Możesz np. przejść na drugą stronę miasta, 16 pól na zachód od startu. Pozostań w promieniu 80 pól od miejskiego placu.
4. Po rozwiązaniu drugiego zdarzenia wróć do odpowiedniego kupca w mieście docelowym. Wybierz **Refresh** albo otwórz ponownie `[convoy`. Dopiero **Donate 5** pobiera materiały. Jeśli magazyn się zapełnił, można poczekać na zwolnienie miejsca do końca umowy albo się wycofać.

## Czas i punkty

| Trasa | Zwykła | Ekspresowa |
| --- | --- | --- |
| Miejska | 15 minut | 3 minuty |
| Międzymiastowa | 45 minut | 12 minut |

W trasie dalekiej odległość pierwszej odprawy mierzymy od miejsca podpisania umowy, a drugiej od placu docelowego. W trasie miejskiej obie liczą się od startu. Podczas rozładunku potrzebny jest prawdziwy kupiec odpowiedniego zawodu, z dostępnym miejscem w składzie.

Podstawa punktacji to 100 za kurs lokalny lub 200 za daleki. Ekspres dodaje 80, każda zachowana pieczęć 20, a zaopatrzenie magazynu poniżej 40 jednostek kolejne 50. Oczekiwanie, śmierć i wylogowanie nie zatrzymują zegara. Gdy okno wygaśnie, wpisz ponownie komendę.

Przełącznik to `adventure.convoy`. Dane umowy są w `_annals.convoy`. Dostawy przechodzą przez istniejący mechanizm miejskiego rynku. Na serwerze z tym skryptem można użyć zwykłych okien UO.

## Wdrożone pomysły

- Lokalny obieg towaru pozwala przewoźnikowi zdobyć pierwszy stempel bez opuszczania miasta.
- Kontrakt dalekobieżny prowadzi z miejsca załadunku do wybranego innego miasta na Trammel.
- Tablica handlowa pokazuje zapasy, narzuty zakupowe i tempo uzupełniania magazynów dla pięciu materiałów.
- Planer ustawia potencjalne cele według niedoborów i odrzuca zapełnione składy.
- Przyjęcie frachtu wymaga spotkania kupca specjalizującego się w przewożonym materiale.
- Manifest wiąże transport z konkretnym stosem w plecaku, który można odzyskać i kontynuować przewóz.
- Kurier wybiera między zwykłym frachtem a krótszym ekspresem z mniejszą liczbą pieczęci i wyższą premią.
- Wyjazd wymaga osobistego wyznaczenia pierwszego punktu odprawy w pasie otaczającym miejsce załadunku.
- Druga odprawa sprawdza dotarcie do wybranej dzielnicy i oddalenie od pierwszego posterunku.
- Kartograf od poziomu 50 może wybrać szerszy pas odprawy, od dziesięciu do sześćdziesięciu pól.
- Wskazówka kierunku i odległości do znacznika ułatwia wyznaczenie własnej trasy objazdu.
- Sześć zdarzeń drogowych zależy od dnia, materiału, miasta i etapu transportu.
- Przewoźnik rozpoznaje zagrożenie z opisu i wybiera spośród trzech sposobów ratowania towaru.
- Zamiast ryzykować dwie pieczęcie przy błędnej odpowiedzi, można przejechać w pośpiechu za jedną.
- Jedna porcja pyłu skalnego z wyprawy geologicznej pozwala raz w trasie naprawić uszkodzoną pieczęć.
- Słoik przetworów z własnego sadu umożliwia załodze bezpieczne pokonanie przeszkody.
- Utrata ostatniej pieczęci zamyka kontrakt bez konfiskaty towaru.
- Podczas rozładunku odbiorca sprawdza aktualność zamówienia i prosi o ponowny wybór po zmianie stanu rynku.
- Zatwierdzona dostawa zwiększa prawdziwy zapas miasta i zapisuje pomoc w pamięci kupca.
- Zasilenie niedoborowego magazynu daje osobną premię punktową i przydomek.
- Paszport przechowuje rekordy czasowe lokalnych kursów osobno dla każdego rodzaju ładunku.
- Wyruszenie z ostatniego portu docelowego buduje serię długich tras, z tytułem za trzy połączone dostawy.
- Dostarczenie wszystkich pięciu rodzajów materiałów wyróżnia wszechstronnego przewoźnika.
- Dziennik porównuje punkty i czasy udanych przewozów z przyczynami przerwanych kontraktów.
