# Latarnie drużyny

Wpisz `[crew` na serwerze NodeUO. W pojedynkę możesz wytyczyć trasę, ścigać się z własnym rekordem, wykonać kontrakt albo zagrać w **Pearl divers**. Do wspólnej gry zaproś kogoś przez `[party`. Kapitanem jest lider zwykłej drużyny UO.

**Pierwsza wycieczka we dwoje.** Stańcie obok siebie. Niech kapitan wybierze **Lay a course → Light lantern here**, odejdzie o co najmniej osiem pól i zapali drugą latarnię. Druga osoba zostaje przy pierwszej. Kapitan otwiera **Constellation → Begin constellation**. Oboje wpiszcie `[crew stars`, wybierzcie **Light or renew** w odstępie najwyżej 15 sekund i pozostańcie przy swoich latarniach. Wybierz **Refresh**, żeby zobaczyć wspólny wynik.

## Podręczna ściąga

| Polecenie | Zasady |
|---|---|
| `[crew roles` | Sugestia opiera się na najwyższej wartości wśród umiejętności przypisanych do ośmiu ról. Sam wybierasz deklarację widoczną w składzie. |
| `[crew kit` | Prywatny przegląd plecaka i toreb. Komplet reagentów oznacza po jednej sztuce każdego z ośmiu składników magii. Progi to wskazówki. |
| `[crew muster` | Kapitan rozpoczyna 90-sekundową odprawę. Odpowiedź możesz zmienić. Kapitan nadaje sygnał wymarszu po uzyskaniu zgody wszystkich połączonych członków pełnego składu. |
| `[crew vote` | Kapitan zadaje jedno z czterech pytań. Po minucie widać liczby głosów. Wynik pomaga podjąć decyzję i nie uruchamia żadnej akcji w świecie. |
| `[crew signals` | Wybierz **Help**, **Rally**, **Danger** albo **Supplies**, żeby udostępnić bieżące miejsce na trzy minuty. Znacznik pozostaje tam po twoim odejściu. Następny zastępuje poprzedni. |
| `[crew course` | Kapitan publikuje od dwóch do sześciu punktów na jednej mapie i warstwie. Edycja kasuje rekordy tej trasy. Punkty istnieją na tablicy drużyny. |
| `[crew run` | Próby indywidualne i sztafeta trwają maksymalnie dziesięć minut. Wystartuj przy pierwszej latarni. W sztafecie drugi gracz zapala drugą, kolejni podążają według listy z odprawy, po ostatnim znów przychodzi kolej kapitana. |
| `[crew tag` | Potwierdź kolejny punkt biegu bez otwierania tablicy. Można jechać konno i korzystać z magii. Obowiązuje kolejność punktów. |
| `[crew stars` | Dwie minuty na ustawienie załogi. Przy ostatnim zgłoszeniu serwer sprawdza jednocześnie obecność wszystkich ochotników przy ich latarniach. |
| `[crew contract` | Kapitan wybiera zadanie na dziesięć minut. Każdy uczestnik, w tym kapitan, wybiera **Sign contract**. Wycofanie podpisu zatrzymuje dalsze naliczanie wkładu tej osoby. |
| `[crew loot` | Ustalcie konkretny łup na czacie. Kapitan otwiera losowanie kategorii. Wybór **Need**, **Greed** lub **Pass** jest ostateczny. Wynik po zebraniu wszystkich odpowiedzi lub po minucie. |
| `[crew purse` | Wpisz kwotę i wspólne koszty, aby policzyć równe części i resztę. Wyliczenie jest prywatne. Złoto i przedmioty przekazujecie sami. |
| `[crew dive` | Uzbierajcie 30 pereł przed trzecim węgorzem. Rzut 3–6 dodaje tyle pereł do worka, 1–2 traci zawartość worka. Wynurzenie zabezpiecza cały worek. Po wynurzeniu lub węgorzu nurkuje kolejna osoba. |
| `[crew log` | Ostatnie dziesięć wpisów drużyny. |

Przy sygnale wybierz **Volunteer**. Po dotarciu otwórz go ponownie i wybierz **Check in**. Do zaliczenia punktu, zgłoszenia pomocy na miejscu i udziału w rytuale stań najwyżej dwa pola od celu, na tej samej mapie i warstwie, przy różnicy wysokości do pięciu jednostek. Serwer sprawdza odległość przy potwierdzaniu. Kompas pokazuje kierunek w linii prostej. Do wskrzeszenia lub leczenia nadal potrzebujesz zwykłych umiejętności i przedmiotów.

Kontrakty liczą tylko udane wyroby o różnych identyfikatorach receptur i pokonanych przeciwników o różnej tożsamości. Do polowania kwalifikują się dzikie cele z oznaczeniem `notoriety` 3, 5 lub 6. Gracze, kupcy, stworzenia oswojone i przywołane są wyłączeni z celów. Zwycięstwo zwierzęcia trafia na konto podpisanego opiekuna. Kontrakty, wyścigi i gra przy stoliku dają wynik w dzienniku, bez wypłaty złota czy przedmiotów.

## Zasięg i zgodność

Wybieraj **Refresh** po ruchu innych graczy. Komunikaty o nowych wezwaniach można wyciszyć przez **Mute notices**. Wspólne dane są przypisane do konkretnego składu do dziesięciu osób. Zmiana składu otwiera nową tablicę. Po 30 minutach bez otwierania tablicy, przeładowaniu skryptu lub restarcie serwera jej zawartość wygasa. Nie trafia do zapisu świata.

Okno korzysta ze zwykłych pakietów UO i odpowiedzi `0xB1`. Ilustracja w kliencie NodeUO jest opcjonalna. Inne klienty dostają te same zasady i przyciski. Na obcym serwerze polecenie wymaga odpowiedniego skryptu. Przełącznik `adventure.crew` działa przy otwieraniu okna, każdej odpowiedzi i rozliczaniu kontraktu. Po ponownym włączeniu obowiązują pierwotne terminy.

Testy lokalne uruchom w katalogu repozytorium poleceniem `pnpm --filter @uo/server exec vitest run test/crew.test.js`.

## Wdrożone pomysły

- Tablica drużyny pokazuje aktywne wydarzenia i działa też dla samotnego podróżnika.
- Każdy gracz otrzymuje prywatną sugestię roli na podstawie wyszkolonych umiejętności.
- Gracze deklarują jedną z ośmiu ról i widzą, których specjalistów jeszcze brakuje.
- Przegląd plecaka obejmuje zagnieżdżone torby i wskazuje niedobory zapasów.
- Licznik pełnych zestawów reagentów uwzględnia najrzadszy składnik.
- Podczas odprawy można zgłosić gotowość, poprosić o czas lub wezwać pomoc.
- Kapitan może ogłosić wspólny wymarsz dopiero po uzyskaniu gotowości całego składu.
- Załoga wybiera cel wyprawy, trasę, zaopatrzenie lub taktykę w tajnym głosowaniu z możliwością zmiany głosu.
- Duch poległego gracza może pozostawić wezwanie pomocy w miejscu, w którym się znajduje.
- Drużyna oznacza punkty zbiórki, zagrożenia i zaopatrzenie bez ciągłego udostępniania położenia.
- Kompas pokazuje kierunek, odległość i różnicę poziomów względem sygnału lub latarni.
- Ochotnik może przejąć zgłoszenie, oddać je innemu graczowi i potwierdzić dotarcie na miejsce.
- Gracz może wyciszyć komunikaty załogi bez opuszczania drużyny.
- Kapitan wytycza w świecie własną trasę z maksymalnie sześcioma latarniami.
- Organizator może cofnąć ostatni punkt lub odwrócić kierunek całego biegu.
- Indywidualne próby czasu pozwalają kilku osobom ścigać się równocześnie na tej samej trasie.
- Podium pokazuje trzy najlepsze wyniki oraz osobisty rekord każdego zawodnika w jego oknie.
- Sztafeta przekazuje kolejny odcinek trasy według kolejności graczy na odprawie.
- Rytuał Konstelacji wymaga jednoczesnej obsady wszystkich latarni i zapalenia ich w ciągu 15 sekund.
- Kontrakty liczą wkład wyłącznie ochotnikom, którzy złożyli podpis i mogą go wycofać.
- Nocna zmiana stawia rzemieślnikom zadanie wykonania trzech różnych receptur w dziesięć minut.
- Polowanie uwzględnia zwycięstwa oswojonych towarzyszy nad dzikimi wrogami.
- Kontrakt Kuźnia i Kieł łączy pracę rzemieślników z polowaniem we wspólnym limicie czasu.
- Rada łupów rozstrzyga pierwszeństwo chętnych za pomocą ukrytych deklaracji i losów bez remisów.
- Prywatny kalkulator dzieli złoto po odjęciu wspólnych kosztów i pokazuje resztę.
- W Poławiaczach pereł załoga decyduje, czy zaryzykować utratę zbioru podczas następnego nurkowania.
- Dzwon ratunkowy pozwala partnerowi raz na rozgrywkę ocalić połowę pereł nurka.
- Po trzydziestu sekundach bezczynności drużyna może przekazać worek następnemu nurkowi.
- Dziennik wyprawy zachowuje dziesięć ostatnich wyników, udanych akcji ratunkowych i decyzji.
