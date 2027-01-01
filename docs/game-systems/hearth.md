# The Seven Kitchens. Miejskie kuchnie

Wpisz `[hearth` i wybierz **Ports**. Podejdź na 12 pól do placu w jednym z siedmiu miast Trammel. W GM Land działa osobna kuchnia przy `[gmland market`, 5782, 1132 na mapie 1. Stań w widocznym miejscu, poza domem i łodzią. Wyjdź z walki. Na placu wszyscy korzystają z jednego stołu. Standardowe okno UO obsługuje całą rozgrywkę. W kliencie NodeUO nagłówek ma dodatkową ilustrację.

## Pierwsze gotowanie

Wybierz przepis i rozpocznij partię za 5 snopków pszenicy z jednego stosu w głównej części plecaka. Druga możliwość to zapłacenie 15 sztuk złota za 5 snopków z lokalnego rynku. Miasto zostawia dla mieszkańców ostatnie 40 jednostek. Potrawa pozostawiona na ogniu przez 5 minut przepada.

| Potrawa | Czynności i czas oczekiwania od poprzedniego kroku | Porcje | Wytrzymałość |
|---|---|---:|---:|
| Quay flatbread | Knead 3 s, Press 3 s, Turn 4 s | 3 | 15 |
| Miller soup | Toast 4 s, Simmer 8 s, Stir 4 s | 5 | 8 |
| Ember cakes | Beat 4 s, Fold 6 s, Glaze 3 s | 4 | 12 |

Odczekaj podany czas i wciśnij przycisk czynności. **Check kitchen** odświeża wskazania. Wcześniejsza próba nie zużywa składników. Okno na zdobycie gwiazdki trwa 7 sekund plus sekunda za każde pełne 10 punktów Cooking osoby wykonującej krok. Spóźniona czynność nadal posuwa gotowanie do przodu. Każda gwiazdka dodaje 2 punkty wytrzymałości do porcji. Czas upływa również po wylogowaniu.

Każdy na placu może przejąć następny krok. Pomoc drugiej postaci przy przygotowaniu daje dodatkową porcję. Kolejna dochodzi za aktywny regionalny rynek plonów przy kończeniu dania. **Smoke** zużywa 5 zwykłych kłód i przedłuża czas wydawania z 3 do 10 minut. Po wydaniu ostatniej porcji można natychmiast zacząć nową partię.

## Przy stole

- **Eat here** przywraca wytrzymałość do limitu postaci. Można degustować również przy pełnym pasku. Obowiązuje minuta przerwy między posiłkami i jedna porcja z każdej partii.
- **Pack for a worker** przeznacza własną porcję dla rzemieślnika. W ciągu pięciu minut znajdź głodnego kupca w tym samym mieście. Podejdź na trzy pola, wybierz **Delivery → Check nearby** i wskaż imię. Ciepła przesyłka widnieje w dzienniku postaci. Obniża głód o 25 do 40 punktów oraz zmęczenie o 10. U kupca zostaje wspomnienie.
- **Diary** pokazuje najlepsze oceny potraw, przy których udało ci się wykonać ostatni etap, liczbę spróbowanych przepisów i dostaw. Przydomki czekają po zdobyciu trzech gwiazdek przy wszystkich trzech przepisach, skosztowaniu całego menu i po pięciu dostawach.

Przełącznik serwera to `adventure.hearth`. Wyłączenie blokuje kolejne interakcje, także w otwartym oknie. Terminy już przygotowanych dań nadal płyną. Weryfikacja z katalogu `apps/server` przez `pnpm exec vitest run test/hearth.test.js`.

## Wdrożone pomysły

- Publiczna kuchnia pozwala obcym graczom gotować przy jednym stole bez zakładania drużyny.
- Spis portów wskazuje wolne kuchnie, rozpoczęte gotowanie i liczbę dostępnych porcji.
- Trzy przepisy pozwalają wybierać między większą liczbą gości a bardziej sycącym posiłkiem.
- Kucharz może użyć własnej pszenicy albo kupić ją z realnych zapasów miasta.
- W czasie niedoboru kuchnia chroni ostatnie 40 jednostek pszenicy dla mieszkańców.
- Każde danie ma własną sekwencję trzech czynności, przy których liczy się moment wykonania.
- Wyższa umiejętność Cooking wydłuża czas na zdobycie gwiazdki.
- Spóźniona czynność obniża jakość posiłku, lecz pozwala dokończyć gotowanie.
- Inny gracz może przejąć niedokończone danie i wypracować dodatkową porcję.
- Regionalna dostawa plonów zwiększa liczbę osób, które można nakarmić.
- Wędzenie za pięć kłód pozwala serwować jedzenie przez dziesięć minut.
- Miejskie wiadomości zapraszają na otwartą ucztę z nazwą potrawy.
- Każdy gość może odzyskać wytrzymałość zależnie od jakości dania.
- Zamiast zjeść własną porcję, można zabrać gorący posiłek w pięciominutowy obchód warsztatów.
- Przewodnik dostaw wskazuje głodnych rzemieślników w zasięgu wzroku.
- Dostarczona porcja zmniejsza głód i zmęczenie kupca oraz zostawia ślad w jego wspomnieniach.
- Prywatny dziennik kucharza łączy rekordy przepisów, degustacje i dostawy.
- Gracze mogą zdobyć przydomki mistrza kuchni, smakosza i przyjaciela warsztatów.
