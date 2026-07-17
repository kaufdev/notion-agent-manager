# Plan działania — od pustego repo do eleganckiej kolejki w Notion

> Cel: działający system w zwykłym Pi i pidocker, automatycznie tworzący oraz aktualizujący karty sesji w prywatnym workspace Notion.
>
> **Stan wdrożenia:** Notion i rozszerzenie Pi działają w trybie live. Funkcja `▶ Przejdź do` (Notion → WezTerm/tmux) jest zapisana jako odłożony pomysł. Rozszerzenie kolejki zostało zainstalowane globalnie; później pozostają pilot i pidocker.

## Efekt końcowy

Po wdrożeniu codzienny przebieg ma wyglądać tak:

```text
1. Otwierasz Pi lub pidocker.
2. Wysyłasz pierwsze polecenie.
3. W Notion pojawia się karta „Agent pracuje” z tytułem tymczasowym z pierwszego promptu.
4. Agent wykonuje zadanie; pierwszy semantyczny handoff finalizuje stały tytuł celu sesji i nazwę sesji Pi.
5. Gdy możesz już odpisać, karta zachowuje ten tytuł i otrzymuje:
   - właściwy status,
   - krótki kontekst na kafelek,
   - rozszerzony kontekst,
   - tytuły pytań/wątków,
   - checkpoint,
   - „Potrzebuje ode mnie”,
   - datę aktualizacji.
6. W widoku „Moja kolejka” widzisz tylko zadania wymagające uwagi.
```

System ma działać bez ręcznego tworzenia kart i bez kopiowania odpowiedzi do Notion.

---

# Skrócona lista: co musisz zrobić Ty

1. **Potwierdzić cztery ustawienia docelowe** opisane poniżej.
2. W prywatnym workspace utworzyć pustą stronę `Pi — centrum agentów`.
3. Utworzyć osobną Notion internal connection tylko dla tej kolejki.
4. Nadać jej dostęp wyłącznie do strony `Pi — centrum agentów`.
5. Zapisać token lokalnie — nigdy nie wklejać go do rozmowy ani repozytorium.
6. Przekazać agentowi URL strony nadrzędnej; URL nie jest sekretem.
7. Po implementacji wykonać kilka prób w trybie dry-run i ocenić jakość skrótów.
8. Zatwierdzić plan zmian w Notion przed komendą `setup --apply`.
9. Odświeżyć Notion, rozwinąć `Pi — centrum agentów` w sidebarze i ewentualnie dodać najważniejsze strony do Favorites.
10. Po udanym teście wskazać zdalne repozytorium Git albo npm do instalacji pakietu w pidocker.

Całą bazę, właściwości, strony nawigacyjne, linkowane widoki, rozszerzenie oraz testy może przygotować agent.

---

# Decyzje startowe

Plan przyjmuje poniższe wartości domyślne. Przed implementacją wystarczy je zaakceptować albo zmienić.

## 1. Sposób dostępu do Notion

**Dedykowana internal connection — zalecane.**

Dlaczego:

- ma własny, oddzielny token;
- można dać jej dostęp tylko do jednej strony;
- nie korzysta z ewentualnego firmowego `NOTION_API_KEY`;
- jest odpowiednia dla prywatnej automatyzacji działającej w tle.

Personal access token jest alternatywą, ale dziedziczy uprawnienia użytkownika i daje szerszy dostęp.

## 2. Zakończenie zadania

Używamy dwóch statusów zakończenia pracy agenta oraz osobnego pola użytkownika:

- `Kod gotowy` — agent utworzył lub zmienił pliki, które należy przejrzeć albo przetestować;
- `Odpowiedź gotowa` — agent zakończył research, analizę, plan, review lub wyjaśnienie bez zmian plików;
- `Zamknięte` — checkbox użytkownika przenoszący kartę do archiwum.

Oba statusy `… gotowa` znaczą, że agent skończył. `Zamknięte` znaczy, że użytkownik skończył z kartą. Dzięki temu gotowy wynik pozostaje widoczny do świadomego zamknięcia.

## 3. Treść otwartej strony

Sekcje karty są zarządzane przez rozszerzenie i przy każdym handoffie zastępowane aktualnym stanem:

```markdown
## Kontekst odpowiedzi

## Zakres odpowiedzi

## Checkpoint

## Potrzebuje ode mnie
```

Jeżeli chcesz dopisywać coś ręcznie, najlepiej używać komentarzy. Zapobiega to przypadkowemu usunięciu notatek podczas kolejnej aktualizacji.

## 4. Dystrybucja do pidocker

Najpierw testujemy lokalnie. Po udanym pilocie tworzymy przypiętą wersję w Git, np. `v0.1.0`, i dopiero ją instalujemy w pidocker.

---

# Faza 1 — przygotowanie prywatnego Notion `[ZREALIZOWANO]`

## Twoje działania

### 1. Utwórz stronę nadrzędną

W prywatnym workspace utwórz pustą stronę:

```text
Pi — centrum agentów
```

Nie twórz jeszcze ręcznie bazy, właściwości ani widoków. Automatyczny setup zrobi to spójnie i będzie znał wszystkie techniczne ID.

### 2. Utwórz dedykowaną connection

W Notion Developer Portal:

1. utwórz nową internal connection, np. `Pi Agent Queue`;
2. wybierz prywatny workspace;
3. włącz tylko potrzebne możliwości:
   - odczyt treści i właściwości;
   - wstawianie treści i właściwości;
   - aktualizowanie treści i właściwości;
4. nie nadawaj dostępu do komentarzy, użytkowników ani innych zbędnych zasobów;
5. udostępnij connection wyłącznie stronę `Pi — centrum agentów`.

### 3. Zapisz token bezpiecznie

Nie przesyłaj tokenu w rozmowie.

#### Zwykły Pi na macOS

Zapis w Keychain — ostatnia opcja `-w` otworzy ukryty prompt:

```bash
security add-generic-password \
  -U \
  -a "$USER" \
  -s "pi-agent-queue-notion" \
  -w
```

Rozszerzenie najpierw sprawdza `AGENT_QUEUE_NOTION_API_KEY`, a przy jej braku odczytuje wpis `pi-agent-queue-notion` bezpośrednio z Keychain. Nie trzeba eksportować tokenu przed uruchomieniem Pi; mechanizm działa także po `/reload` w już uruchomionym procesie.

#### Pidocker

Pidocker ma własny, trwały magazyn sekretów:

```bash
pidocker secrets set AGENT_QUEUE_NOTION_API_KEY
```

Polecenie poprosi o wartość bez jej wyświetlania.

## Co przekazujesz agentowi

Tylko:

- URL strony `Pi — centrum agentów`;
- informację, że connection ma już dostęp.

Token pozostaje wyłącznie w Keychain i magazynie pidocker.

## Rezultat fazy

- istnieje bezpieczna granica w prywatnym workspace;
- connection nie widzi pozostałych stron;
- token jest gotowy, ale żaden kod jeszcze z niego nie korzysta.

---

# Faza 2 — implementacja rozszerzenia bez Notion `[ZREALIZOWANO]`

## Działania agenta

Agent przygotowuje:

1. pakiet TypeScript będący globalnym rozszerzeniem Pi;
2. obsługę `before_agent_start`, `agent_start` i `agent_settled`;
3. narzędzie `queue_handoff`;
4. dwa poziomy kontekstu;
5. listę tytułów pytań/wątków;
6. statusy i checkpoint;
7. tryby:
   - `off`;
   - `dry-run`;
   - `live`;
8. komendy diagnostyczne i sterujące, m.in.:
   - `/queue-status`;
   - `/queue-preview`;
   - `/queue-title <nowy tytuł>`;
   - `/queue-close`;
9. testy jednostkowe i integracyjne z fałszywym Notion API.

## Kontrakt `queue_handoff`

Agent przed finalną odpowiedzią przygotowuje:

```typescript
{
  title,
  shortContext,
  expandedContext,
  topics,
  checkpoint,
  needsFromUser,
  waitingStatus
}
```

Zasady:

- `title`: stabilny, najlepiej 3–10-słowowy tytuł głównego celu całej sesji, a nie ostatniej wiadomości; pierwszy poprawny handoff finalizuje go, a późniejsze propozycje modelu są ignorowane;
- `shortContext`: 3–7 słów o ostatniej rundzie;
- `expandedContext`: 1–3 zdania;
- `topics`: wyłącznie krótkie tytuły, bez opisów;
- `checkpoint`: jedno krótkie zdanie;
- `needsFromUser`: jedno konkretne działanie albo informacja, że niczego nie potrzeba;
- `waitingStatus`: `Czeka na mnie`, `Zablokowane`, `Kod gotowy` albo `Odpowiedź gotowa`;
- klasyfikacja: brak dostępu lub zależność zewnętrzna → `Zablokowane`; potrzebna decyzja, dane lub odpowiedź do kontynuacji → `Czeka na mnie`; w pozostałych przypadkach zmiany plików → `Kod gotowy`, a wynik bez zmian plików → `Odpowiedź gotowa`; statusy oczekiwania/blokady mają pierwszeństwo;
- brak pola `Rekomendacja`.

Po tool callu agent nadal pokazuje normalną odpowiedź. Dopiero `agent_settled` zapisuje handoff. Dynamiczny krok należy umieszczać w `shortContext` i checkpointcie. Ręczna komenda `/queue-title` zmienia kanoniczny tytuł oraz nazwę Pi; dla istniejącej karty aktualizuje wyłącznie `Nazwa`, a bez karty zapisuje stan lokalnie i niczego nie tworzy. Nowy niezależny cel wymaga `/new`.

## Rezultat fazy

Rozszerzenie działa lokalnie, ale nie wykonuje requestów do prawdziwego Notion.

---

# Faza 3 — dry-run i ocena jakości `[CZĘŚCIOWO — TESTY KODU ZREALIZOWANE, PILOT DO ZROBIENIA]`

## Działania agenta

Tryb dry-run zapisuje skondensowaną kartę lokalnie i pokazuje ją przez `/queue-preview`.

Nie zapisuje:

- pełnej rozmowy;
- pełnej finalnej odpowiedzi;
- tool outputów;
- sekretów.

## Twoje działania

Uruchamiasz minimum pięć reprezentatywnych prób:

1. proste zadanie zakończone pytaniem do Ciebie;
2. implementacja gotowa do sprawdzenia;
3. blokada z powodu braku dostępu;
4. wiadomość typu `wariant B` odpowiadająca na wcześniejsze pytanie;
5. review zawierające dziesięć rozbudowanych punktów.

Dla każdej próby oceniasz:

- czy `Kontekst krótki` pozwala rozpoznać temat na kafelku;
- czy opis 1–3 zdania wystarcza do powrotu do rozmowy;
- czy lista zawiera wszystkie tytuły i nie zawiera długich treści;
- czy checkpoint jest konkretny;
- czy `Potrzebuje ode mnie` mówi dokładnie, co zrobić;
- czy status jest właściwy.

## Bramka jakości

Przechodzimy dalej, jeśli co najmniej 19 z 20 kolejnych rund daje poprawny semantyczny handoff albo akceptowalny prosty fallback.

## Rezultat fazy

Wiemy, że agent tworzy użyteczne karty, zanim dopuścimy go do prywatnego Notion.

---

# Faza 4 — klient Notion i plan setupu `[CZĘŚCIOWO — KLIENT LIVE ZREALIZOWANY, SETUP AUTOMATYCZNY POZA ZAKRESEM]`

## Działania agenta

Agent implementuje klienta dla Notion API `2026-03-11` oraz komendy:

```text
setup --plan
setup --apply
doctor
```

### `setup --plan`

- sprawdza dostęp do strony nadrzędnej;
- pokazuje dokładnie, jaka baza, właściwości i widoki zostaną utworzone;
- niczego nie modyfikuje.

### `setup --apply`

- wykonuje wcześniej pokazany plan;
- zapisuje wygenerowane `database_id`, `data_source_id` i ID widoków;
- nie usuwa obcych zasobów;
- ponowne uruchomienie nie tworzy duplikatów.

### `doctor`

Sprawdza:

- obecność tokenu, ale nigdy nie wyświetla jego wartości;
- dostęp do strony i data source;
- zgodność właściwości;
- obecność zarządzanych widoków;
- możliwość tworzenia i aktualizowania strony testowej.

## Twoje działania

1. Uruchamiasz albo zatwierdzasz `setup --plan`.
2. Czytasz listę planowanych zmian.
3. Dopiero po akceptacji zezwalasz na `setup --apply`.

---

# Faza 5 — automatyczne utworzenie eleganckiego systemu w Notion `[ZREALIZOWANO RĘCZNIE PRZEZ API]`

## Schemat bazy

| Właściwość | Typ | Kto nią zarządza | Kafelek |
|---|---|---|---:|
| `Nazwa` | title | pierwszy handoff / `/queue-title` | tak |
| `Status` | status | agent | tak |
| `Priorytet` | select | użytkownik | tak |
| `Kontekst krótki` | rich text | agent, ostatnia runda | tak |
| `Checkpoint` | rich text | agent | tak |
| `Ostatnia aktualizacja` | date | rozszerzenie | tak |
| `Kontekst odpowiedzi` | rich text | agent | nie |
| `Potrzebuje ode mnie` | rich text | agent | nie |
| `Projekt` | rich text | rozszerzenie | nie |
| `Pi Session ID` | rich text | rozszerzenie | nie |
| `Zamknięte` | checkbox | użytkownik | tylko w widokach końcowych |

### Statusy

- `Agent pracuje`;
- `Czeka na mnie`;
- `Zablokowane`;
- `Kod gotowy`;
- `Odpowiedź gotowa`.

### Priorytety

- `Wysoki`;
- `Średni` — wartość początkowa;
- `Niski`.

Rozszerzenie nie nadpisuje ręcznie ustawionego priorytetu.

## Widoki

### `Moja kolejka` — gallery

Filtr:

```text
Zamknięte = false
AND Status IN (Czeka na mnie, Zablokowane, Kod gotowy, Odpowiedź gotowa)
```

Karta compact, bez okładki. Widoczne:

- status;
- priorytet;
- krótki kontekst;
- checkpoint;
- data.

Sortowanie:

1. priorytet;
2. data aktualizacji.

Możemy przygotować drugi wariant tego widoku, jeżeli chcesz przełączać się między kolejnością priorytetową i chronologiczną.

### `Pracują` — gallery

Pokazuje aktywne przebiegi jako takie same kompaktowe kafelki jak `Moja kolejka`, najnowsze pierwsze.

### `Gotowe` — gallery

Nazwa widoku pozostaje zbiorcza. Pokazuje `Zamknięte = false` i status należący do (`Kod gotowy`, `Odpowiedź gotowa`), jako takie same kompaktowe kafelki jak `Moja kolejka`.

### `Archiwum` — list

Pokazuje wyłącznie `Zamknięte = true`.

### `Wszystkie` — table

Techniczny widok administracyjny ze wszystkimi właściwościami.

## Nawigacja w natywnym sidebarze

Automatyczny setup tworzy pod stroną `Pi — centrum agentów` osobne child pages:

```text
📥 Moja kolejka  — gallery
⚡ Pracują        — gallery
✅ Gotowe         — gallery
🗄️ Archiwum      — list
⚙️ Dane — kolejka agentów
```

Każda strona operacyjna zawiera jeden linkowany widok istniejącego data source i wykorzystuje całą szerokość ekranu. Techniczna baza jest przeniesiona pod stronę `Dane — kolejka agentów`.

Notion API może utworzyć strony, ich hierarchię i linkowane widoki, ale nie zarządza osobistymi Favorites. Użytkownik może ręcznie oznaczyć najważniejsze strony gwiazdką, aby pojawiły się wysoko w sidebarze.

## Rezultat fazy

W Notion istnieje pusta, kompletna i estetyczna kolejka gotowa na pierwszą sesję.

---

# Faza 6 — test live w zwykłym Pi

Nie instalujemy jeszcze rozszerzenia globalnie. Uruchamiamy je tymczasowo.

## Scenariusz odbioru

1. Otwieramy pustą sesję — karta nie powstaje.
2. Wysyłamy pierwszy prompt — karta pojawia się jako `Agent pracuje` z tytułem tymczasowym.
3. Agent wykonuje `queue_handoff` i pokazuje finalną odpowiedź; handoff finalizuje stały tytuł, widoczny też jako nazwa sesji Pi.
4. Przy `agent_settled` ta sama karta trafia do właściwego widoku.
5. Wysyłamy drugi prompt — status wraca na `Agent pracuje`, ale tytuł nie zmienia się; dynamiczny pozostaje `Kontekst krótki` i checkpoint.
6. Sprawdzamy `/queue-title`, a dla nowego niezależnego celu używamy `/new`.
7. Ręcznie zmieniamy priorytet w Notion — agent go nie nadpisuje.
8. Testujemy review z dziesięcioma punktami.
9. Testujemy `Czeka na mnie`, `Zablokowane`, `Kod gotowy` i `Odpowiedź gotowa`.
10. Zaznaczamy `Zamknięte` i sprawdzamy Archiwum.

## Twoje działania

- oceniasz kafelki i otwartą stronę;
- sprawdzasz, czy liczniki odpowiadają widokom;
- zgłaszasz ostatnie korekty nazw, kolorów i kolejności właściwości.

## Rezultat fazy

Pierwsza prawdziwa sesja przechodzi cały cykl bez ręcznej obsługi karty.

---

# Faza 6.5 — `▶ Przejdź do`: Notion → WezTerm/tmux → sesja Pi `[ODŁOŻONE]`

## Cel i werdykt feasibility review

Każda karta w `Moja kolejka` ma udostępniać akcję `▶ Przejdź do`. Kliknięcie powinno:

1. przejść do istniejącego pane'a, jeżeli wskazana sesja Pi nadal działa;
2. w przeciwnym razie uruchomić dokładnie tę sesję w nowym splicie dedykowanego okna tmux `agents`;
3. podnieść WezTerm na pierwszy plan.

**Werdykt: możliwe z ograniczeniami.** Pi, tmux i WezTerm udostępniają potrzebne interfejsy. Największe niewiadome dotyczą zachowania Notion Desktop przy otwieraniu localhost oraz deterministycznego podnoszenia właściwego natywnego okna WezTerm na macOS. Przed pełną implementacją wykonujemy mały spike.

## Uzgodnione decyzje

- transport: lokalny HTTP bridge nasłuchujący wyłącznie na `127.0.0.1`;
- nieaktywne sesje trafiają do dedykowanego okna tmux `agents`;
- działająca sesja pozostaje w swoim obecnym window/pane i jest tylko aktywowana;
- dokładna sesja jest otwierana przez `pi --session <path|id>`;
- MVP wspiera jeden aktywny klient tmux działający wewnątrz jednego natywnego pane'a WezTerm;
- bardziej natywny helper macOS bez przejścia przez browser pozostaje wariantem v2.

## Ograniczenie Notion

Natywna właściwość typu Button nie może dynamicznie wyliczyć URL-a dla akcji `Open page or URL` z `Pi Session ID`. Oficjalna dokumentacja wyłącza formuły dla tej akcji.

MVP używa więc widocznej na kafelku właściwości Formula:

```notion
if(
  empty(prop("Pi Session ID")),
  "",
  link(
    "▶ Przejdź do",
    "http://127.0.0.1:32145/v1/resume/" +
      prop("Pi Session ID") +
      "?k=<LOCAL_CAPABILITY>"
  )
)
```

Jest to klikalny link o przyjaznej nazwie, choć nie ma natywnego wyglądu przycisku. Alternatywą jest właściwość URL aktualizowana przez rozszerzenie.

## Minimalna architektura

```text
Notion: ▶ Przejdź do
        │
        ▼
http://127.0.0.1:32145/v1/resume/<Pi Session ID>
        │
        ▼
per-user LaunchAgent: Agent Queue Bridge
        ├─ sesja działa
        │    ├─ zweryfikuj tmux pane i heartbeat
        │    ├─ tmux switch-client -c <client_tty> -t <pane>
        │    ├─ wezterm cli activate-pane --pane-id <wezterm_pane>
        │    └─ open -a WezTerm
        │
        └─ sesja nie działa
             ├─ utwórz/wybierz window tmux `agents`
             ├─ utwórz split
             ├─ uruchom run-live.fish --session <session_file>
             └─ po rejestracji wybierz nowy pane i pokaż WezTerm
```

## Rejestr sesji

Rozszerzenie zapisuje i odświeża lokalne mapowanie:

```text
Pi Session ID
Pi session file
cwd
tmux socket
tmux session/window/pane
tmux client tty
WezTerm pane
PID
instance nonce
heartbeat / last seen
```

- `session_start` rejestruje instancję;
- heartbeat potwierdza, że proces nadal żyje;
- `session_shutdown` wyrejestrowuje konkretny `instanceNonce`;
- crash lub `SIGKILL` jest wykrywany przez wygaśnięcie heartbeat oraz ponowną walidację pane'a i PID;
- metadane pliku sesji pozostają dostępne po zamknięciu procesu, aby można było uruchomić go ponownie.

## Potwierdzone mechanizmy

### Pi

- `pi --session <path|id>` otwiera konkretną sesję;
- rozszerzenie zna `getSessionId()`, `getSessionFile()` oraz `cwd`;
- `/resume` emituje `session_shutdown`, a następnie `session_start` dla wznowionej sesji.

### tmux

Dla aktywnej sesji zalecana jest operacja wskazująca konkretnego klienta:

```bash
tmux -S "$socket" switch-client -c "$client_tty" -t "$tmux_pane"
```

Dla sesji nieaktywnej bridge tworzy okno lub split:

```bash
tmux -S "$socket" new-window -d -t "$tmux_session:" -n agents \
  -c "$cwd" /absolute/path/scripts/run-live.fish --session "$session_file"

# kolejne sesje
tmux -S "$socket" split-window -d -h -t "$agents_window_id" \
  -c "$cwd" /absolute/path/scripts/run-live.fish --session "$session_file"
```

### WezTerm i macOS

```bash
/Applications/WezTerm.app/Contents/MacOS/wezterm \
  cli activate-pane --pane-id "$wezterm_pane"
/usr/bin/open -a WezTerm
```

`activate-pane` wybiera pane w muxie WezTerm, ale nie gwarantuje samodzielnie podniesienia natywnego okna macOS. `open -a WezTerm` jest osobnym krokiem typu best effort.

## Ryzyka wymagające obsługi

1. **Browser flash:** Notion Desktop może przekazać localhost URL do domyślnej przeglądarki. Odpowiedź `204` może ograniczyć efekt, ale nie gwarantuje braku nowej karty.
2. **Wiele okien/klientów:** MVP przyjmuje jeden klient tmux w jednym WezTerm. Obsługa wielu klientów wymaga reguł affinity.
3. **Stary rejestr:** sam fakt istnienia pane'a nie dowodzi, że nadal działa w nim wskazana sesja Pi; potrzebne są heartbeat, PID, nonce i walidacja tmux.
4. **Podwójne kliknięcie:** mutex per Session ID oraz stan `starting` muszą zapobiec utworzeniu dwóch splitów.
5. **Dwie instancje jednej sesji:** są niedozwolone, ponieważ dwa procesy mogłyby zapisywać ten sam plik JSONL. Konflikt kończy się błędem, nie drugim uruchomieniem.
6. **Bezpieczeństwo localhost:** bridge przyjmuje tylko pełny UUID znanej sesji, wymaga capability tokenu, nie przyjmuje komendy/cwd/ścieżki z URL-a, nie używa `sh -c`, nie wystawia CORS i wiąże się tylko z `127.0.0.1`.
7. **Stały port:** port musi być stabilny dla formuły Notion; bridge potrzebuje `/healthz`, logów i czytelnego błędu konfliktu portu.
8. **Liczba splitów:** tmux ostatecznie odmówi tworzenia kolejnych z braku miejsca; limit i komunikat błędu należą do MVP.

## Spike przed implementacją

### A. Notion Desktop i przeglądarki

1. Uruchomić testowy listener na `127.0.0.1`.
2. Dodać Formula link do jednej testowej karty.
3. Kliknąć go w Notion Desktop, Firefox, Chrome i Safari.
4. Sprawdzić request, warning/interstitial, powstawanie nowej karty oraz zachowanie odpowiedzi `204`, `200` i `302`.
5. Sprawdzić, czy browser po chwili nie odbiera ponownie fokusu WezTermowi.

### B. Fokus istniejącego agenta

1. Uruchomić dwa pane'y Pi.
2. Spoza tmux wykonać `switch-client -c ... -t %pane`.
3. Sprawdzić wybór właściwego window/pane.
4. Powtórzyć `activate-pane` oraz `open -a WezTerm` z Notion na foreground.
5. Sprawdzić zwykłe okno, okno zminimalizowane i inny macOS Space.

### C. Uruchomienie nieaktywnej sesji

1. Utworzyć okno `agents`, jeśli nie istnieje.
2. Uruchomić wskazany `session_file` w nowym splicie.
3. Potwierdzić rejestrację i fokus.
4. Wykonać podwójne kliknięcie oraz wymusić crash Pi.
5. Potwierdzić, że powstaje najwyżej jeden proces i stale registry nie jest uznawane za aktywne.

## Kryteria GO

Pełną implementację rozpoczynamy, gdy spike potwierdzi, że:

- Formula link działa z Notion Desktop oraz przynajmniej jedną używaną przeglądarką;
- ewentualny browser flash jest akceptowalny;
- tmux wybiera właściwy pane deterministycznie;
- WezTerm wraca na foreground w codziennym układzie użytkownika;
- podwójne kliknięcie nie uruchamia drugiej instancji;
- zamknięta sesja trafia do `agents` i jest otwierana przez właściwy plik sesji.

## Zakres MVP i v2

**MVP:** formula link, localhost bridge, LaunchAgent, rejestr/heartbeat, jedno okno `agents`, fokus aktywnego pane'a, start nieaktywnej sesji, mutex i walidacja bezpieczeństwa.

**V2:** wiele klientów i natywnych okien WezTerm, socket activation launchd, bardziej natywny helper macOS bez browsera, zaawansowane odzyskiwanie po awarii i automatyczny podział na dodatkowe okna `agents-2`, `agents-3`.

## Estymacja z review

- spike: `0,5–1,5 dnia`;
- MVP po pozytywnym spike'u: `4–7 dni roboczych`;
- hardening i instalator LaunchAgent: `2–4 dni`;
- rozszerzona obsługa wielu klientów/okien: osobna faza v2.

## Źródła

- [Pi — sessions i `--session`](https://github.com/earendil-works/pi-mono/blob/216e672e7c9fc65682553394b74e483c0c9e47f7/packages/coding-agent/README.md#L236-L249)
- [Pi — lifecycle rozszerzeń](https://github.com/earendil-works/pi-mono/blob/216e672e7c9fc65682553394b74e483c0c9e47f7/packages/coding-agent/docs/extensions.md#L388-L509)
- [Notion — database buttons](https://www.notion.com/help/database-buttons)
- [Notion — formula syntax](https://www.notion.com/help/formula-syntax)
- [WezTerm — `activate-pane`](https://wezterm.org/cli/cli/activate-pane.html)
- [WezTerm — `split-pane`](https://wezterm.org/cli/cli/split-pane.html)
- [tmux 3.5a manual](https://github.com/tmux/tmux/blob/3.5a/tmux.1)
- [Apple — Creating Launch Daemons and Agents](https://developer.apple.com/library/archive/documentation/MacOSX/Conceptual/BPSystemStartup/Chapters/CreatingLaunchdJobs.html)

---

# Faza 7 — globalna instalacja w zwykłym Pi `[WYKONANE]`

Rozszerzenie zostało zainstalowane globalnie z lokalnego pakietu:

```bash
pi install /Users/kaufdev/projects/agent-management-notion
```

Od tej pory ładuje się automatycznie we wszystkich sesjach Pi. Pakiet wskazuje bezpośrednio lokalny katalog, więc po zmianach kodu wystarczy użyć `/reload` w aktywnej sesji.

Po zaakceptowaniu testu:

```bash
pi install /Users/kaufdev/projects/agent-management-notion
```

Bez `-l`: pakiet trafia do globalnych ustawień użytkownika i działa we wszystkich projektach.

Następnie przeprowadzamy krótki pilot:

- minimum pięć sesji;
- minimum dwadzieścia rund;
- różne typy statusów i odpowiedzi;
- kontrola jakości skrótów.

Dopiero po pilocie uznajemy wersję hostową za stabilną.

---

# Faza 8 — instalacja w pidocker

Obecny katalog nie jest repozytorium Git, a pidocker celowo nie montuje prywatnych katalogów hosta. Potrzebna jest przypięta dystrybucja.

## Zalecany wariant: repozytorium Git

### Twoje działania

1. Tworzysz zdalne repozytorium — prywatne albo publiczne.
2. Jeżeli prywatne, uruchamiasz:

```bash
pidocker setupssh
```

3. Dodajesz pokazany klucz publiczny jako deploy key do repozytorium.

### Działania agenta

- inicjalizuje repozytorium lokalne;
- przygotowuje commit oraz tag, np. `v0.1.0`;
- podaje dokładną komendę instalacji.

Przykład:

```bash
pidocker packages add git:git@github.com:<owner>/<repo>@v0.1.0
```

Alternatywnie można opublikować przypięty pakiet npm.

## Konfiguracja pidocker

```bash
pidocker secrets set AGENT_QUEUE_NOTION_API_KEY
pidocker secrets set AGENT_QUEUE_NOTION_DATA_SOURCE_ID
```

`data_source_id` nie jest sekretem, ale ten mechanizm zapewnia trwałe przekazanie go do kontenera.

## Test

1. Uruchamiasz pidocker.
2. `/queue-status` pokazuje tryb `live` i właściwy data source.
3. Pierwszy prompt tworzy kartę w tej samej kolejce.
4. Restart kontenera nie usuwa pakietu ani konfiguracji.

---

# Podział odpowiedzialności

| Obszar | Ty | Agent |
|---|---:|---:|
| Wybór prywatnego workspace | ✓ | |
| Utworzenie strony nadrzędnej | ✓ | |
| Utworzenie connection i tokenu | ✓ | |
| Bezpieczny zapis tokenu | ✓ | |
| Projekt schematu bazy | zatwierdzasz | ✓ |
| Kod rozszerzenia | | ✓ |
| Testy bez Notion | oceniasz wyniki | ✓ |
| Utworzenie bazy i widoków | zatwierdzasz | ✓ |
| Ocena estetyki | ✓ | poprawia |
| Priorytet kart | ✓ | nie nadpisuje |
| Automatyczne statusy i handoff | | ✓ |
| Repo/tag dla pidocker | wskazujesz miejsce | przygotowuje |
| Instalacja i test pidocker | wykonujesz komendy | prowadzi i weryfikuje |

---

# Definicja „system działa elegancko”

System jest gotowy, jeżeli:

## Automatyzacja

- [x] pusta sesja nie tworzy karty;
- [x] pierwszy prompt tworzy jedną kartę;
- [x] podczas pracy status wynosi `Agent pracuje`;
- [x] po finalnej odpowiedzi karta jest aktualizowana w ciągu kilku sekund;
- [x] kolejna runda aktualizuje tę samą kartę;
- [x] otwarte `ask_user_question` przełącza kartę na `Czeka na mnie`;
- [x] pierwszy handoff finalizuje kanoniczny tytuł, kolejne rundy go zachowują;
- [x] nazwa sesji Pi i `Nazwa` w Notion są synchronizowane;
- [x] `/queue-title` ręcznie zmienia tytuł bez tworzenia karty i bez zmiany statusu, priorytetu, zamknięcia, checkpointu ani daty.

## Kontekst

- [x] kafelek zawiera 3–7 słów kontekstu;
- [x] otwarta strona zawiera 1–3 zdania;
- [x] wszystkie ważne pytania/wątki są pokazane jako same tytuły;
- [x] dziesięciopunktowe review daje dziesięć tytułów;
- [x] `Potrzebuje ode mnie` jest jednoznaczne;
- [x] do Notion nie trafia pełna rozmowa ani pełna odpowiedź.

## Widoki

- [x] `Moja kolejka` pokazuje cztery statusy uwagi użytkownika: oczekiwanie, blokadę i oba gotowe wyniki;
- [x] `Pracują`, zbiorczy widok `Gotowe` i `Archiwum` działają osobno;
- [ ] liczniki są zgodne z zawartością widoków — liczniki nie są jeszcze wdrożone;
- [x] priorytet i data są widoczne na kafelku;
- [x] ręczny priorytet nie jest nadpisywany.

## Instalacja

- [ ] rozszerzenie działa globalnie w zwykłym Pi — obecnie uruchamiane przez `pi -e`;
- [ ] pidocker korzysta z przypiętej wersji pakietu;
- [x] zwykłe Pi używa osobnego prywatnego tokenu;
- [x] token nie znajduje się w repozytorium, logach ani rozmowie.

---

# Co możesz zrobić jako pierwsze

Na tym etapie potrzebne są tylko trzy działania:

1. Potwierdź przyjęte ustawienia:
   - internal connection;
   - `Kod gotowy` / `Odpowiedź gotowa` + niezależne `Zamknięte`;
   - treść strony zarządzana przez rozszerzenie;
   - Git jako docelowa dystrybucja do pidocker.
2. Utwórz w Notion pustą stronę `Pi — centrum agentów`.
3. Utwórz connection, udostępnij jej tę stronę i zapisz token lokalnie.

Następnie należy wykonać pilot na kilku sesjach, zainstalować rozszerzenie globalnie w zwykłym Pi, a dopiero później przygotować dystrybucję do pidocker. Trwały tytuł widoczny w `/resume` jest zrealizowany; pełniejsza obsługa `/resume` pozostaje osobnym zadaniem.

## Oficjalne materiały

- [Notion — internal connections](https://developers.notion.com/guides/get-started/internal-connections)
- [Notion — personal access tokens](https://developers.notion.com/guides/get-started/personal-access-tokens)
- [Notion — create database](https://developers.notion.com/reference/create-database)
- [Notion — working with views](https://developers.notion.com/guides/data-apis/working-with-views)
- [Notion — create view](https://developers.notion.com/reference/create-view)
- [Notion — update page content as Markdown](https://developers.notion.com/reference/update-page-markdown)
