# NodeUO · przewodnik po poligonie

Zacznij od `[gmland studio`. [Studia i Atelier](atelier.md) prowadzą przez ogrody klimatyczne, inspektor, testy obciążenia i instalację pierwszego projektu.

## Pięć minut na początek

1. Po [przygotowaniu klienta](../QUICKSTART.md) uruchom na Windows `tools\bats\run-all.bat`. W panelu [GM Land](http://127.0.0.1:2596/#gmland) wybierz **Start town** lub **Resume world**. Jeśli masz już sesję, **Refresh world** wczyta jej stan.
2. Jako **GM** lub **Admin** wybierz **Play in browser** i utwórz postać. Wchodzisz z sesji panelu. **ClassicUO login** daje jednorazowy kod na 90 sekund. Jako Admin możesz też użyć **Invite a tester → Create tester** do założenia [konta tylko na poligonie](admin/gm-land.md#konto-dla-testera).
3. Na czacie gry wpisz `[gmland`. [Okno testów](admin/gm-land.md#okno-testów-w-grze) ma 10 zakładek. Kliknij **Field kit**, następnie **Systems → Dreamwalking** i rozpocznij rozdział. **Chronicle** pokazuje opactwo i warunki wyprawy. **Travel** prowadzi do 13 miejsc. `[gmland gate` wraca na plac.
4. W głównym panelu kliknij **Refresh world**, wybierz postać, ustaw statystyki i daj jej wyposażenie. **Save checkpoint** rozłącza testerów. Wejdź ponownie, wybierz rangę **Player**, sprawdź tor `[gmland run` lub kryptę `[gmland vault`. Przywracanie przez **Restore** obejmuje świat i konta. Kopia skryptów pozostaje bieżąca.
5. W kliencie ustaw **Atmosphere → Cinematic** i włącz dźwięk otoczenia. Wybierz `[gmland lamps`, ustaw w panelu noc i deszcz. Wpisz `[photo echo`, wykonaj kilka ruchów, po sześciu sekundach otwórz zdjęcie w pobliżu miejsca nagrania i wybierz **Replay on site**.

## Co można sprawdzić

| Obszar | Próba i zakres |
| --- | --- |
| 1. [GM Land](admin/gm-land.md) | Osobny proces, zapis, robocze skrypty, konta, role, start pustej łąki i zaproszenie testera. **Encounter Studio** odtwarza starcie z ziarnem. [Ember Vault](admin/green-acres-vault.md) to fizyczna krypta z sześcioma komnatami. |
| 2. [Obraz](../apps/client/ATMOSPHERE.md) | **Automatic**, **Classic**, **Enhanced**, **Cinematic**. Na nabrzeżu porównaj odbicia, ślady, cienie i mgłę. Przejdź przez drzwi z lampą, obserwując zmianę światła i dachu. Ustawienie atmosfery jest niezależne od opcjonalnej paczki Originals. |
| 3. [Mieszkańcy](game-systems/living-towns.md) | `[gmland market` i `[townlife`. Poznaj rytm pracy kupców, rodzinę, potrzeby, pamięć, konsekwencje niedoboru, kryzysy i akcje ratunkowe. Alys i Tomas podróżują między Vesper a Minoc. Pozostałe dostawy są rozliczane przez magazyny. |
| 4. [Magia](arcane-codex.md) | **Arcane Schema Codex → Spell graph**. Przygotuj zwój, przekaż go drugiej postaci i naucz ją czaru. **House magic → Academy trial** łączy reguły z przedmiotami w domu. Sprawdź sygnały, reakcje na gościa, hasło, porę, pełnię i wspólny rytuał. |
| 5. [Budowanie](letters-and-plans.md) | `[gmland build` i `[architect`. Wypróbuj narzędzia pomieszczeń, dach, obrót, przekrój, historię, wykrywanie odciętych pomieszczeń, import i eksport. Udostępnij projekt drugiej osobie. `[architect furnish` przenosi wyposażenie. `[architect kit 1 3` przygotowuje zestaw mechanizmów do sprzedaży. |
| 6. [Dźwięk](../apps/client/ATMOSPHERE.md) | Porównaj kroki na trawie i w zabudowie, tłumienie za drzwiami i pogłos w krypcie. Włącz **Environmental sound** i **Adaptive score accents**. Zestaw 14 fraz reaguje na wykryte otoczenie. |
| 7. [Historia](game-systems/living-towns.md) | `[legends`, `[museum`, `[guildchronicle`, `[gazette`. Przekaż pamiątkę, urządź wystawę, postaw pomnik, wydrukuj gazetę i sprawdź kronikę miasta. |
| 8. [Przygody](game-systems/astral-archive.md) | `[dungeon` → **Write the story** → **Publish this map**. Przekaż kod do `[delve KOD`. Dwa konta jednej gildii mogą rozdzielić wskazówki i pieczęcie podczas `[expedition`. |
| 9. Admin Studio | **GM Land → Studio shortcuts** otwiera narzędzia bieżącego serwera. Do prób na kopii wybierz najpierw **GM Land panel**. Szczegóły poniżej. |
| 10. [Serwer](architecture/performance-lab.md) | AI w pobliżu działa częściej, dalsze sektory ograniczają symulację. Workery przejmują odtwarzanie walk i obciążenia. **Performance** mierzy czasy, wskazuje kosztowne wywołania i porównuje wersje. [Bezpieczny start](architecture/world-boot-recovery.md) obejmuje również migrację starszych graczy. |
| 11. Dodatkowe zajęcia | Sny, fotografie i echa, żywe obrazy, orkiestry, gazety, zakony, jarmarki, ekspedycje, cuda świata, akademie i własne lochy. Zacznij od `[gmland tour`. Wypróbuj też `[society` nocą oraz `[orchestra` z drugą osobą, `[wonders` i `[university`. |
| 12. Zgodność | Podstawą pozostają komunikaty UO. Klient webowy może stosować lokalne efekty z innymi emulatorami. Na serwerze NodeUO standardowe gumpy i przedmioty obsługują podróże, handel i przygody. Edytory NodeUO i pełne projekcje korzystają z uzgodnionych rozszerzeń. |

## Narzędzia dla twórców

| Panel | Jak go użyć |
| --- | --- |
| World Editor, World Design | Na mapie edytuj warstwy i prefabrykaty. **Inspect** i kliknięcie znacznika NPC pokazują trasę i historię. **Copy to GM Land** odtwarza szablon i zachowanie. W **World Design** ustaw regiony, spawny oraz tabele łupów. |
| [NPC Studio](admin/npc-studio.md) i [Item Studio](admin/item-studio.md) | Wybierz **Default**, **Override** lub **Custom**. Zapis domyślnej definicji tworzy lokalne nadpisanie. **Compare & restore** przywraca jeden wpis. **Duplicate** tworzy osobny wpis z własnym ID. Bez pakietu Originals oba edytory pokazują wyłącznie Classic. |
| NPC Studio, AI Graphs | W **Content → NPCs & mobs → Animations** wybierz ciało, akcję i kierunek. Możesz przewijać klatki i porównywać dostępne grafiki. W **AI Graphs** wybierz zapisany graf i numer przypisanego NPC. **Follow NPC** pokazuje do ośmiu przejść z ostatniego kroku. **Freeze** zatrzymuje podgląd. |
| Quest Studio, Director | **World Design → Quest + dialogue editor** analizuje projekt, symuluje odpowiedzi i sprawdza etapy. **Director** łączy sceny z obsadą, dialogami oraz podglądem postępów. |
| Spell Studio | W **Content → Catalogues → Spells** wybierz `config/spells.json` i **Check draft**. Przejdź przez siedem etapów na zadanych parametrach. Oddzielny formularz reagentów pokazuje ich użycie. W GM Land **Inspect selected player** odczytuje działające reguły domu. |
| Housing Studio | W **Content → Items** edytuj przedmioty, a w **Content → Catalogues → House customization** wybieraj elementy domów. Projekty osiedli można rozstawiać prefabrykatami w **World Editor**. |
| Economy Studio | W głównym **GM Land** wybierz **Load live markets**, wpisz parametry i użyj **Simulate trade**. Wykres oraz tabela pokazują stan magazynu, cenę i przepływ złota. |
| Script Studio | Otwórz `/script-studio`. Skorzystaj z dokumentacji i wyszukiwania użyć. **Visual → Test** przechodzi po blokach reguły. Punkty zatrzymania dotyczą symulacji wizualnych bloków. Edycję dowolnego JavaScript sprawdzaj w zaufanej kopii skryptów na poligonie. |
| Performance Studio | **Performance → Run replay → Save baseline**. Porównaj kolejną wersję z tym samym obciążeniem. Możesz też wybrać dwa raporty klienta z **Resource diagnostics → Export bundle**. |

## Powtarzalne sprawdzanie

Z katalogu głównego uruchom `pnpm audit:gm-land` dla lokalnego serwera TCP, WebSocket i panelu albo `node tools/audit/gm-land.mjs --render` dla sesji z klientem webowym. Próba celowo przerywa własny proces poligonu i odtwarza ostatni zapis. Do weryfikacji obciążenia użyj `pnpm audit:performance-lab` i `pnpm audit:equipment-window`. Pozostałe krótkie kontrole to `pnpm audit:quest-chains`, `pnpm audit:xml-live` i `pnpm audit:script-studio`.

Symulacja walki, formularz czaru i prognoza rynku służą do porównań z kontrolowanymi danymi. Wpływ sieci, mapy i zewnętrznych skryptów najlepiej sprawdzić postacią w działającym świecie. Widok w lustrze pokazuje zatwierdzone obiekty, a światło i przechodniość w projekcie domu są przybliżone. Próbę TCP wykonuje narzędzie protokołu. Pełna zgodność z daną wersją obcego klienta lub emulatora wymaga sprawdzenia tego konkretnego programu.
