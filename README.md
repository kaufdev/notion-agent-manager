# Kolejka agentów w Notion — uzgodniona koncepcja

> Status: wdrożony vertical slice z synchronizacją istniejącego Notion.
>
> Analiza technicznych możliwości: [`ANALIZA-MOZLIWOSCI.md`](ANALIZA-MOZLIWOSCI.md).  
> Plan wdrożenia krok po kroku: [`PLAN-DZIALANIA.md`](PLAN-DZIALANIA.md).

## Cel

System ma zmniejszyć dwa koszty pracy z wieloma agentami:

1. oczekiwanie na agentów — w jednej kolejce widać, gdzie potrzebna jest uwaga użytkownika;
2. ponowne wchodzenie w kontekst — karta pokazuje, czego dotyczy ostatnia odpowiedź agenta.

Pełna rozmowa nadal znajduje się w sesji Pi. Notion przechowuje tylko skondensowaną kartę bieżącego stanu.

## Uzgodnione decyzje

- jedna główna sesja Pi odpowiada jednej karcie w Notion;
- karta powstaje po pierwszym rzeczywistym poleceniu, nie po samym otwarciu pustej sesji;
- integracja działa jako globalne rozszerzenie Pi;
- nie przechowujemy pola `Rekomendacja`;
- kontekst ostatniej odpowiedzi ma dwie wersje: bardzo krótką na kafelku i rozszerzoną po otwarciu strony;
- po pokazaniu kompletnej odpowiedzi, kiedy użytkownik może już odpisać, karta jest aktualizowana;
- statusy `Kod gotowy` i `Odpowiedź gotowa` oznaczają, że agent skończył swoją pracę; checkbox `Zamknięte` oznacza, że użytkownik skończył z kartą i przenosi ją do archiwum;
- priorytet ustala przede wszystkim użytkownik;
- specjalna obsługa forków, awarii synchronizacji i worktree nie należy obecnie do zakresu; niepersistowane subagenty są świadomie pomijane przez Agent Queue;
- integracja używa osobnego tokenu do prywatnego workspace Notion.

## Co już działa

- [x] baza i schema kolejki w prywatnym Notion;
- [x] natywna nawigacja sidebarowa: `Moja kolejka`, `Pracują`, `Gotowe`, `Archiwum`, `Dane`;
- [x] galerie compact na stronach operacyjnych;
- [x] rozszerzenie Pi w trybie live i dry-run;
- [x] tworzenie karty na początku pierwszej rundy;
- [x] aktualizacja karty przy `agent_settled`;
- [x] statusy `Czeka na mnie`, `Zablokowane`, `Kod gotowy`, `Odpowiedź gotowa`;
- [x] przejście formularza `ask_user_question` przez `Czeka na mnie`;
- [x] stabilny, kanoniczny tytuł sesji synchronizowany z nazwą sesji Pi;
- [x] ręczna korekta tytułu przez `/queue-title` bez zmiany pozostałych pól karty;
- [x] testy automatyczne core, klienta Notion i dry-run.

## Następne prace

- [x] instalacja rozszerzenia globalnie w zwykłym Pi;
- [ ] pełniejsza obsługa `/resume` poza zrealizowanym trwałym tytułem sesji;
- [ ] pilot na wielu sesjach;
- [ ] późniejsza dystrybucja do pidocker.

> Pomysł `▶ Przejdź do` z Notion do WezTerm/tmux jest obecnie odłożony; nie jest częścią aktywnego rozszerzenia.

### Sesja a zadanie

Jedna sesja Pi ma jedną kartę. Kolejne wiadomości w tej samej sesji aktualizują tę kartę, ale nie zmieniają jej kanonicznego tytułu.

- pierwszy prompt daje karcie tytuł tymczasowy;
- pierwszy poprawny semantyczny `queue_handoff` finalizuje tytuł głównego celu sesji (najlepiej 3–10 słów);
- późniejsze rundy zachowują ten tytuł; `Kontekst krótki`, checkpoint, topics, needs i status nadal opisują bieżącą rundę;
- follow-up do obecnego zadania → wyślij normalną wiadomość;
- ręczna korekta celu → `/queue-title <nowy tytuł>`; komenda synchronizuje nazwę Pi i samo pole `Nazwa` w Notion, ale nie tworzy karty;
- nowe, niezależne zadanie → najpierw użyj `/new` albo otwórz drugą sesję Pi;
- starsza sesja bez nowego stanu przyjmuje jako kanoniczną istniejącą nazwę Pi, a w dalszej kolejności ostatni zapisany tytuł handoffu/payloadu, i blokuje automatyczny retitle;
- podczas pracy karta jest widoczna w `Pracują`, a nie w `Moja kolejka`;
- po handoffie karta wraca do widoku `Moja kolejka` lub trafia do zbiorczego widoku `Gotowe`.

---

## Dlaczego globalne rozszerzenie jest lepsze od skilla

### Skill jest instrukcją dla modelu

Skill to plik z opisem sposobu postępowania. Pi pokazuje modelowi listę dostępnych skilli, ale to model decyduje, czy dany skill wczytać i zastosować.

W konsekwencji model może:

- nie rozpoznać, że powinien użyć skilla;
- nie wczytać go w danej sesji;
- zapomnieć o aktualizacji Notion;
- wykonać aktualizację za wcześnie, np. po wewnętrznej turze z narzędziem;
- użyć niepoprawnego formatu danych.

Skill nie ma też własnego kodu reagującego na moment uruchomienia i zakończenia agenta. Nie gwarantuje więc zachowania „za każdym razem, kiedy odpowiedź jest gotowa”.

### Rozszerzenie reaguje na zdarzenia Pi

Rozszerzenie TypeScript jest wykonywane przez Pi i może nasłuchiwać zdarzeń cyklu życia:

- `agent_start` — agent zaczyna pracę;
- `agent_settled` — agent skończył, nie ma kolejnych tool calli ani automatycznej kontynuacji i użytkownik może odpowiedzieć;
- `session_start` — otwarto sesję;
- `session_shutdown` — zamykana jest sesja.

Dzięki temu rozszerzenie może deterministycznie wykonać:

```text
agent_start
  -> Status = Agent pracuje

agent_settled
  -> zapisz kontekst ostatniej odpowiedzi
  -> zapisz checkpoint i datę
  -> Status = Czeka na mnie / Zablokowane / Kod gotowy / Odpowiedź gotowa
```

To nie zależy od tego, czy model „pamięta” o integracji.

### Co oznacza „globalne”

Globalne nie oznacza publiczne ani zewnętrzne. Oznacza tylko, że rozszerzenie jest instalowane w konfiguracji użytkownika Pi i ładuje się we wszystkich projektach oraz sesjach.

- rozszerzenie projektowe działałoby tylko w jednym repozytorium;
- globalne rozszerzenie działa w zwykłym Pi i — po instalacji pakietu — również w pidocker;
- w pidocker znajduje się w trwałym `/home/pi`, więc nie znika wraz z kontenerem.

Skill może ewentualnie opisywać zasady tworzenia dobrego skrótu, ale automatyczne utworzenie i aktualizowanie karty musi wykonywać rozszerzenie.

---

## Dwa poziomy kontekstu odpowiedzi

### 1. Widok kolejki — kilka słów

Na kwadratowym kafelku potrzebne jest osobne, bardzo krótkie pole, np. `Kontekst krótki`. Po otwarciu strony pierwsza sekcja `O co poprosiłem` pokazuje pełny prompt użytkownika, który uruchomił bieżącą rundę — dzięki temu widać nie tylko rezultat, ale też jego powód.

Zasady:

- około 3–7 słów;
- bez pełnych zdań;
- ma przypominać temat ostatniej wymiany, a nie streszczać wynik;
- musi być zrozumiałe obok tytułu zadania.

Przykłady:

```text
Decyzje po review autoryzacji
Wariant zgodności importu CSV
Odpowiedź po wyborze metryk
Problemy znalezione w checkout
```

Tytuł zadania i krótki kontekst pełnią różne role:

```text
Tytuł: Naprawić import CSV
Kontekst krótki: Wariant zgodności starego formatu
```

Tytuł mówi, czym zajmuje się sesja. Kontekst krótki mówi, czego dotyczy najnowsza odpowiedź agenta.

### 2. Otwarta strona — skondensowany kontekst

Po otwarciu zadania na większej stronie powinny pojawić się:

1. **O co poprosiłem** — treść poprzedniej wiadomości użytkownika;
2. **Kontekst odpowiedzi** — nadal krótki opis, zwykle 1–3 zdania;
3. **Zakres odpowiedzi** — lista samych tytułów pytań lub wątków objętych ostatnią wymianą;
4. **Checkpoint** — co agent zrobił;
5. **Potrzebuje ode mnie** — jaki jest następny krok użytkownika.

`Zakres odpowiedzi` powinien odtworzyć strukturę poprzedniej wiadomości bez kopiowania jej długiej treści. Jeżeli użytkownik odpowiadał na kilka pytań agenta, zapisujemy tytuły tych pytań. Jeżeli ostatnia odpowiedź agenta jest np. dziesięciopunktowym review, zapisujemy tytuły dziesięciu punktów.

Przykład:

```text
Kontekst krótki:
Decyzje po review autoryzacji

Kontekst odpowiedzi:
Agent odniósł się do odpowiedzi użytkownika na pytania z review modułu
autoryzacji i wskazał skutki wybranych decyzji.

Zakres odpowiedzi:
1. Walidacja issuer tokenu
2. Zachowanie token refresh
3. Obsługa clock skew
4. Wygaśnięcie sesji
5. Zakres testów integracyjnych

Checkpoint:
Review zakończone; pięć obszarów zostało przeanalizowanych.

Potrzebuje ode mnie:
Decyzji, które problemy agent ma teraz naprawić.
```

Nie przechowujemy rekomendacji ani pełnej odpowiedzi. Lista ma zawierać wyłącznie tytuły — bez wieloliniowych wyjaśnień.

### Dlaczego nie wystarczy skopiować ostatniej wiadomości użytkownika

Ostatnia wiadomość może brzmieć tylko:

```text
tak
wariant B
1. tak, 2. nie, 3. stary format
zrób wszystkie krytyczne
```

Rozszerzony kontekst musi więc uwzględnić pytania, na które użytkownik odpowiadał, a nie tylko literalny tekst jego ostatniej wiadomości.

---

## Pola w Notion

### Widoczne na kafelku kolejki

| Pole | Zawartość |
|---|---|
| `Nazwa` | Stały, kanoniczny cel całej sesji/zadania; po finalizacji zgodny z nazwą sesji Pi |
| `Status` | Jeden z aktywnych statusów |
| `Priorytet` | Wysoki, Średni albo Niski |
| `Kontekst krótki` | Kilka słów o ostatniej rundzie/odpowiedzi |
| `Checkpoint` | Krótkie zdanie o wykonanym kroku |
| `Ostatnia aktualizacja` | Data wykonania handoffu |
| `Zaparkowane` | Ręczne odłożenie karty; nie zmienia statusu agenta |

### Widoczne po otwarciu strony

| Pole/sekcja | Zawartość |
|---|---|
| `O co poprosiłem` | Pełny prompt użytkownika rozpoczynający bieżącą rundę |
| `Kontekst odpowiedzi` | Skondensowany opis ostatniej wymiany |
| `Zakres odpowiedzi` | Tytuły pytań, wątków albo punktów odpowiedzi |
| `Checkpoint` | Co zostało wykonane lub ustalone |
| `Potrzebuje ode mnie` | Konkretna decyzja, dane, review albo dostęp |
| `Projekt` | Repozytorium lub obszar pracy |
| `Pi Session ID` | Techniczny identyfikator sesji |

Pole `Zakres odpowiedzi` najlepiej przechowywać w treści strony jako listę punktowaną, a nie wciskać całość do kolumny widoku bazy.

---

## Statusy

| Status | Znaczenie |
|---|---|
| `Agent pracuje` | Agent aktywnie wykonuje polecenie |
| `Czeka na mnie` | Potrzebna jest decyzja, dana albo odpowiedź użytkownika, aby agent mógł kontynuować |
| `Zablokowane` | Brakuje dostępu albo zakończenie zależy od zewnętrznej zależności |
| `Kod gotowy` | Agent utworzył lub zmienił pliki; użytkownik powinien przejrzeć albo przetestować rezultat |
| `Odpowiedź gotowa` | Gotowy research, analiza, plan, review lub wyjaśnienie bez modyfikacji plików |

`Kod gotowy` i `Odpowiedź gotowa` znaczą, że **agent skończył**. Pole `Zamknięte` pozostaje niezależnym checkboxem i znaczy, że **użytkownik skończył z kartą**; dopiero ono przenosi kartę do archiwum. Jeżeli występuje blokada lub agent naprawdę potrzebuje danych od użytkownika do kontynuacji, `Zablokowane` albo `Czeka na mnie` ma pierwszeństwo przed statusem gotowości.

`Czeka na mnie` może być również stanem przejściowym wewnątrz aktywnej rundy. Gdy agent otwiera formularz `ask_user_question`, karta natychmiast przechodzi z `Agent pracuje` na `Czeka na mnie`. Po zatwierdzeniu odpowiedzi wraca do `Agent pracuje`, a po finalnej odpowiedzi otrzymuje status końcowy.

### Moment aktualizacji

Właściwy moment końcowego update'u to `agent_settled`:

- pełna odpowiedź agenta jest już wyświetlona;
- wszystkie narzędzia zakończyły pracę;
- Pi nie planuje automatycznej kontynuacji ani retry;
- użytkownik może wpisać kolejną wiadomość.

Nie aktualizujemy końcowego handoffu po każdej wewnętrznej turze modelu. Jedno polecenie użytkownika może uruchomić wiele tool calli, ale dla kolejki jest to nadal jedna runda pracy.

Przebieg:

```text
użytkownik wysyła wiadomość
  -> Status = Agent pracuje

agent pokazuje kompletną odpowiedź i oddaje sterowanie
  -> wygeneruj oba poziomy kontekstu
  -> zapisz checkpoint
  -> zapisz Potrzebuje ode mnie
  -> ustaw właściwy status
  -> ustaw Ostatnią aktualizację
```

---

## Nawigacja i widoki

Zamiast sztucznego menu w treści strony wykorzystujemy natywny sidebar Notion. Pod rozwijaną stroną `Pi — centrum agentów` znajdują się:

```text
Pi — centrum agentów
├─ 📥 Moja kolejka
├─ ⚡ Pracują
├─ ✅ Gotowe
├─ 🗄️ Archiwum
└─ ⚙️ Dane — kolejka agentów
```

Każda strona operacyjna zawiera dokładnie jeden linkowany widok tego samego data source. Dane nie są kopiowane.

`Moja kolejka` pokazuje wyłącznie aktywne, niezaparkowane karty:

```text
Zamknięte = nie
Zaparkowane = nie
Status IN (Czeka na mnie, Zablokowane, Kod gotowy, Odpowiedź gotowa)
```

Parking jest drugim linked view tego samego data source, umieszczonym pod separatorem `🅿 Parking`, z filtrem:

```text
Zamknięte = nie
Zaparkowane = tak
```

Ręczne przełączenie `Zaparkowane` przenosi kartę między sekcjami. Przy nowej wiadomości w Pi rozszerzenie ustawia `Zaparkowane = nie`; samo otwarcie lub wznowienie sesji tego nie robi.

Widok `Gotowe` zachowuje tę nazwę jako widok zbiorczy i filtruje `Zamknięte = nie`, `Zaparkowane = nie` oraz oba statusy zakończenia pracy agenta: `Kod gotowy` i `Odpowiedź gotowa`. Widoki `Pracują` i `Gotowe` również wykluczają zaparkowane karty; `Archiwum` pozostaje listą i pokazuje `Zamknięte = tak`.

Publiczne Notion API potrafi dodać właściwość i zmienić istniejące filtry, ale nie potrafi utworzyć nowego saved view. Dlatego drugi linked view Parking trzeba utworzyć jednorazowo w Notion UI przez `/linked`, wybierając `Kolejka agentów Pi`, a następnie ustawić powyższy filtr.

Sortowanie:

1. priorytet malejąco;
2. data ostatniej aktualizacji.

Techniczna baza znajduje się pod `Dane — kolejka agentów`. Użytkownik może ręcznie dodać najważniejsze strony do Favorites, ponieważ osobiste Favorites nie są zarządzane przez Notion API.

---

## Osobny klucz do prywatnego workspace Notion

Integracja nie powinna używać ogólnego `NOTION_API_KEY`, jeżeli ten token służy innym projektom lub workspace'om.

Na macOS token należy zapisać w Keychain jako wpis `pi-agent-queue-notion`. Rozszerzenie najpierw sprawdza `AGENT_QUEUE_NOTION_API_KEY`, a gdy zmiennej brakuje, odczytuje ten wpis bezpośrednio z Keychain. Dzięki temu `/reload` działa również w procesie Pi uruchomionym przed ustawieniem zmiennej środowiskowej. W pidocker i na innych systemach token nadal jest przekazywany przez `AGENT_QUEUE_NOTION_API_KEY`.

Jawna konfiguracja może używać dwóch zmiennych:

```text
AGENT_QUEUE_NOTION_API_KEY                # opcjonalna na macOS z wpisem Keychain
AGENT_QUEUE_NOTION_DATA_SOURCE_ID
```

Rozszerzenie odnajduje przez Notion Search API stronę o dokładnym tytule `📥 Moja kolejka` (domyślny tytuł z dokumentacji), a następnie używa tytułu `Moja kolejka` jako fallbacku. Dashboard składa się z dokładnie jednego natywnego calloutu bez `column_list`: emoji `⚡`, duża liczba w pierwszej linii i `Agent pracuje` w drugiej, np. `3\nAgent pracuje`. Callout zachowuje kolor `yellow_background`.

Automatyczna migracja obejmuje stary szeroki callout, pojedynczy `column_list` z pięcioma kafelkami oraz obecny układ dwóch rzędów 3+2. Nowy callout jest dodawany w tym samym miejscu przez `position: { type: "after_block", after_block: { id } }`, a dopiero po udanym dodaniu stare bloki są usuwane (dla 3+2 usuwane są oba rzędy). Przy świeżej stronie callout jest dodawany na początku przez `position: { type: "start" }`. Kolejne odświeżenia tylko aktualizują odnaleziony callout.

Strona `Moja kolejka` musi istnieć i być udostępniona integracji.

Opcjonalne override zachowują zgodność z wcześniejszą konfiguracją:

```text
AGENT_QUEUE_NOTION_QUEUE_PAGE_ID          # pomija autodiscovery strony
AGENT_QUEUE_NOTION_COUNTERS_BLOCK_ID      # opcjonalne ID obecnego calloutu, pierwszego rowu 3+2, legacy listy 5 kolumn albo legacy calloutu
AGENT_QUEUE_NOTION_COUNTERS_INTERVAL_MS   # domyślnie 60000
```

Override jest przydatny, gdy workspace zawiera kilka podobnie nazwanych stron albo callout ma pozostać w konkretnym miejscu. `AGENT_QUEUE_NOTION_COUNTERS_BLOCK_ID` może wskazywać obecny callout, szeroki legacy callout, legacy listę pięciu kolumn albo **pierwszy** `column_list` układu 3+2. Po migracji wskazane ID nie jest już potrzebne, bo klient zapamiętuje nowy callout; nie należy podawać drugiego rowu ani wewnętrznego calloutu. Normalny przepływ bez tej zmiennej sam odkrywa stronę. Token pozostaje oddzielony od ewentualnego firmowego lub projektowego `NOTION_API_KEY`.

Należy utworzyć oddzielną integrację Notion i nadać jej dostęp wyłącznie do prywatnej bazy kolejki. Na macOS token zapisuje się przez `scripts/save-notion-token.fish`; w środowiskach bez Keychain przekazuje się go jako `AGENT_QUEUE_NOTION_API_KEY`.

Pidocker obsługuje dowolne nazwy sekretów zapisane wielkimi literami, więc można wykonać:

```bash
pidocker secrets set AGENT_QUEUE_NOTION_API_KEY
pidocker secrets set AGENT_QUEUE_NOTION_DATA_SOURCE_ID
```

Przy każdym uruchomieniu pidocker wartości zostaną wczytane do środowiska kontenera. Token pozostaje oddzielony od ewentualnego firmowego lub projektowego `NOTION_API_KEY`.

---

## Minimalna architektura

```text
Globalne rozszerzenie Pi
  ├─ agent_start
  │    └─ ustawia „Agent pracuje”
  │
  ├─ zbiera poprzednie pytania/wątki i finalną odpowiedź
  │
  └─ agent_settled
       ├─ tworzy Kontekst krótki
       ├─ tworzy Kontekst odpowiedzi
       ├─ tworzy listę Zakres odpowiedzi
       ├─ zapisuje Checkpoint i Potrzebuje ode mnie
       └─ aktualizuje stronę przez Notion API
```

Do semantycznego przygotowania skrótu rozszerzenie może udostępnić modelowi strukturalne narzędzie, np. `queue_handoff`. Sam moment zapisu nadal kontroluje rozszerzenie przez `agent_settled`.

## Zakres MVP

1. Globalne rozszerzenie Pi instalowane także w pidocker.
2. Jedna karta na główną sesję.
3. Utworzenie karty po pierwszym promptcie.
4. Stabilny tytuł celu sesji finalizowany przez pierwszy handoff i synchronizowany z nazwą Pi.
5. Ustawianie `Agent pracuje` na początku rundy.
6. Update po wyświetleniu finalnej odpowiedzi.
7. Dwa poziomy kontekstu: kafelek i otwarta strona.
8. Lista tytułów pytań/wątków/punktów odpowiedzi.
9. Checkpoint, `Potrzebuje ode mnie`, data i priorytet.
10. Dwa statusy zakończenia pracy agenta (`Kod gotowy`, `Odpowiedź gotowa`) oraz niezależne `Zamknięte` użytkownika.
11. Osobny token prywatnego workspace.

### Obecnie poza zakresem

- rekomendacje agenta;
- specjalne reguły dla `/resume`, `/reload`, `/fork` i `/clone` poza odtwarzaniem trwałego tytułu oraz przyjazną nazwą w `/resume`;
- rozbudowany retry, outbox i obsługa awarii Notion;
- heartbeat oraz wykrywanie martwych sesji;
- izolacja repozytoriów i worktree;
- osobne karty dla subagentów;
- własny dashboard odwzorowujący makietę 1:1;
- uruchamianie sesji Pi bezpośrednio z Notion.

## Kryteria sukcesu

MVP działa poprawnie, jeżeli:

1. po pierwszym poleceniu pojawia się karta;
2. podczas pracy karta ma status `Agent pracuje`;
3. gdy odpowiedź jest gotowa i użytkownik może odpisać, karta zostaje zaktualizowana;
4. kafelek pokazuje kilkuwyrazowy kontekst;
5. otwarta strona pokazuje skondensowany opis i tytuły wszystkich istotnych pytań/wątków;
6. dziesięciopunktowe review daje dziesięć krótkich tytułów, a nie dziesięć długich opisów;
7. karta jasno mówi, czego agent potrzebuje od użytkownika;
8. priorytet i data są widoczne w kolejce;
9. zakończone zadanie można usunąć z aktywnej kolejki;
10. używany jest wyłącznie dedykowany token prywatnego workspace.

## Implementacja vertical slice

Pierwsza działająca wersja znajduje się w `extensions/agent-queue.ts` i korzysta z helperów w `src/`. Nie wykonuje setupu bazy ani widoków — używa istniejącego data source.

### Zwykły Pi

Test bez instalacji:

```bash
AGENT_QUEUE_MODE=dry-run AGENT_QUEUE_DRY_RUN_FILE=/tmp/pi-agent-queue.json \
  pi -e /Users/kaufdev/projects/agent-management-notion/extensions/agent-queue.ts
```

Tryb live na macOS (token jest odczytywany z Keychain, więc nie trzeba eksportować go do powłoki):

```bash
./scripts/save-notion-token.fish # tylko przy pierwszej konfiguracji
export AGENT_QUEUE_MODE=live
export AGENT_QUEUE_NOTION_DATA_SOURCE_ID=c574e43a-cef3-4876-b762-9508112c291f
pi -e /Users/kaufdev/projects/agent-management-notion/extensions/agent-queue.ts
```

Jeżeli token jest dostępny w `AGENT_QUEUE_NOTION_API_KEY` albo w macOS Keychain, integracja domyślnie działa w trybie live. Można ją wyłączyć przez `AGENT_QUEUE_MODE=off`, a tryb lokalny ustawić przez `AGENT_QUEUE_MODE=dry-run`. Dostępne komendy to `/queue-status`, `/queue-preview`, `/queue-title <nowy tytuł>`, `/queue-on` i `/queue-off`. `/queue-title` bez argumentu pokazuje bieżący tytuł i sposób użycia. Dry-run zapisuje wyłącznie ostatni skondensowany payload do `AGENT_QUEUE_DRY_RUN_FILE` (domyślnie `~/.pi/agent-queue/last-payload.json`).

Eligibility jest niezależne od trybu: rozszerzenie działa wyłącznie w sesji z trwałym plikiem sesji Pi (`SessionManager.isPersisted()`). Sesje niepersistowane nie aktywują `queue_handoff`, nie wykonują requestów ani dry-run, a `/queue-on` pozostaje bezskuteczne.

Instalacja jako pakiet Pi po lokalnej weryfikacji:

```bash
pi install /Users/kaufdev/projects/agent-management-notion
```
