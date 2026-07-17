# Co agent jest w stanie zrobić teraz — analiza możliwości

> Stan sprawdzony lokalnie: Pi `0.80.6`, pidocker `0.1.11`, 16 lipca 2026.
>
> Stan realizacji: baza Notion, sidebar, widoki i pierwsza wersja rozszerzenia Pi są już wdrożone. Pozostały testy/polish oraz instalacja globalna i pidocker.

## Krótka odpowiedź

Technicznie obecna wersja Pi pozwala zbudować prawie cały uzgodniony MVP:

- automatycznie utworzyć kartę w Notion;
- przełączać status na `Agent pracuje`;
- rozpoznać moment, w którym finalna odpowiedź jest gotowa;
- odczytać bieżącą rozmowę i identyfikator sesji;
- przygotować krótki kontekst na kafelek oraz rozszerzony kontekst strony;
- zapisać checkpoint, zakres odpowiedzi, wymagane działanie użytkownika i datę;
- utworzyć bazę, natywne widoki, galerię kafelków, filtry, sortowanie, liczniki i dashboard Notion.

**Część systemu działa już automatycznie.** Istnieje rozszerzenie Pi, klient Notion, tryb live/dry-run, baza z widokami oraz dedykowany token. Pierwszy vertical slice tworzy i aktualizuje karty, obsługuje statusy, kontekst oraz formularze `ask_user_question`. Zrealizowano też trwały, kanoniczny tytuł celu sesji: pierwszy semantyczny handoff go finalizuje, a nazwa Pi i `Nazwa` w Notion pozostają stabilne. Nie ma jeszcze instalacji globalnej, pidocker ani pełnej obsługi `/resume` wykraczającej poza trwałą nazwę.

## Macierz możliwości

| Funkcja | Czy jest możliwa? | Jak |
|---|---:|---|
| Utworzenie karty po pierwszym poleceniu | Tak | Rozszerzenie przechwytuje początek pierwszego przebiegu i wywołuje Notion API |
| Ustawienie `Agent pracuje` | Tak | Event `agent_start` |
| Rozpoznanie, że użytkownik może już odpisać | Tak | Event `agent_settled` |
| Odczyt ostatniej wiadomości użytkownika | Tak | Dane sesji dostępne przez `ctx.sessionManager` |
| Odczyt finalnej odpowiedzi agenta | Tak | `message_end`, `agent_end` albo stan sesji przy `agent_settled` |
| Kilkuwyrazowy kontekst na kafelek | Tak | Generowany przez model w ustrukturyzowanym handoffie |
| Rozszerzony kontekst 1–3 zdania | Tak | Generowany przez model na podstawie ostatniej wymiany |
| Lista tytułów pytań/wątków | Tak | Model odtwarza strukturę wcześniejszych pytań i finalnej odpowiedzi |
| Lista 10 tytułów z dużego review | Tak | Pole tablicowe w narzędziu handoffu, z limitem elementów |
| Checkpoint | Tak | Model przekazuje jedno krótkie zdanie w handoffie |
| `Potrzebuje ode mnie` | Tak | Model klasyfikuje następny krok użytkownika |
| Data aktualizacji | Tak | Ustawiana kodem w chwili handoffu |
| Priorytet | Tak | Początkowo domyślny, później zachowywany jako pole użytkownika |
| Stabilny tytuł sesji | Tak | Pierwszy prompt daje wartość tymczasową, pierwszy semantyczny handoff ją finalizuje; `/queue-title` ręcznie synchronizuje nazwę Pi i samo `Nazwa` w Notion |
| Oznaczenie wyniku agenta | Tak | `Kod gotowy` po zmianach plików albo `Odpowiedź gotowa` po wyniku bez zmian plików; `Zamknięte` pozostaje decyzją użytkownika |
| Utworzenie bazy i schematu Notion | Tak | Aktualne Notion API potrafi utworzyć database z początkowym data source |
| Utworzenie natywnych widoków | Tak | Views API: gallery, list, board, chart i dashboard |
| Liczniki statusów | Tak | Filtrowane widoki typu `chart` z licznikiem wyników |
| Kafelki z krótkim kontekstem | Tak | Widok `gallery` z układem compact i wybranymi właściwościami |
| Dokładny wygląd makiety 1:1 | Częściowo | Natywny dashboard jest możliwy, ale układ pojedynczej karty ma ograniczenia Notion |
| Utworzenie prywatnego tokenu za użytkownika | Nie | Token lub connection musi utworzyć właściciel workspace |
| Działanie na prywatnym Notion już teraz | Nie | Brakuje tokenu i identyfikatora miejsca docelowego |

---

## Klasyfikacja zakończenia rundy

Docelowe statusy mają rozdzielone znaczenia:

- `Agent pracuje` — aktywny przebieg;
- `Czeka na mnie` — agent potrzebuje decyzji, danych lub odpowiedzi użytkownika, aby kontynuować;
- `Zablokowane` — brakuje dostępu albo istnieje zewnętrzna zależność;
- `Kod gotowy` — rezultatem rundy są utworzone lub zmienione pliki do review/testu;
- `Odpowiedź gotowa` — gotowy research, analiza, plan, review lub wyjaśnienie bez zmian plików.

Blokada i rzeczywista potrzeba odpowiedzi użytkownika mają pierwszeństwo przed statusami gotowości. Oba statusy `… gotowa` oznaczają, że agent skończył swoją pracę. Niezależny checkbox `Zamknięte` oznacza, że użytkownik skończył z kartą. `Moja kolejka` obejmuje `Czeka na mnie`, `Zablokowane`, `Kod gotowy` i `Odpowiedź gotowa`, zawsze przy `Zamknięte = false`.

---

## Co Pi udostępnia rozszerzeniu

### 1. Dokładny moment rozpoczęcia i zakończenia pracy

Pi ma eventy `agent_start`, `agent_end` oraz `agent_settled`. Dokumentacja wprost wskazuje `agent_settled` jako event dla integracji statusowych, ponieważ wtedy nie ma już automatycznego retry, compaction ani kolejnej wiadomości oczekującej.

Kod Pi najpierw oznacza przebieg jako nieaktywny, następnie **czeka na zakończenie handlerów rozszerzeń**, a dopiero później publikuje event `agent_settled` i kończy oczekiwanie na stan idle.

W praktyce pozwala to wykonać:

```text
agent_start
  -> PATCH Notion: Agent pracuje

agent_settled
  -> odczytaj finalny stan rozmowy
  -> PATCH Notion: karta powrotu + właściwy status
```

Źródła:

- [`agent_start`, `agent_end`, `agent_settled` w dokumentacji Pi 0.80.6](https://github.com/earendil-works/pi/blob/2b3fda9921b5590f285165287bd442a25817f17b/packages/coding-agent/docs/extensions.md#L550-L563)
- [implementacja oczekująca na handlery `agent_settled`](https://github.com/earendil-works/pi/blob/2b3fda9921b5590f285165287bd442a25817f17b/packages/coding-agent/src/core/agent-session.ts#L524-L541)

### 2. Dostęp do rozmowy

Rozszerzenie ma tylko do odczytu dostęp do bieżącej gałęzi sesji:

- wszystkich wpisów;
- aktywnej gałęzi rozmowy;
- wiadomości po uwzględnieniu compaction;
- identyfikatora sesji.

Może więc znaleźć:

- wcześniejsze pytania agenta;
- ostatnią odpowiedź użytkownika;
- finalną odpowiedź agenta;
- tytuły sekcji i punktów odpowiedzi;
- wykonane tool calle, jeżeli będą potrzebne do checkpointu.

Źródło: [`ctx.sessionManager` i metody odczytu sesji](https://github.com/earendil-works/pi/blob/2b3fda9921b5590f285165287bd442a25817f17b/packages/coding-agent/docs/extensions.md#L964-L975).

### 3. Trwały zapis małego stanu integracji

Rozszerzenie może zapisać custom entry w sesji, np.:

```json
{
  "notionPageId": "...",
  "canonicalTitle": "Naprawić import CSV",
  "titleFinalized": true,
  "lastHandoff": 4
}
```

Taki wpis nie trafia do kontekstu modelu, ale zostaje w pliku sesji i może zostać odtworzony po ponownym otwarciu Pi.

Źródła:

- [`pi.appendEntry()` i odtwarzanie stanu](https://github.com/earendil-works/pi/blob/2b3fda9921b5590f285165287bd442a25817f17b/packages/coding-agent/docs/extensions.md#L1429-L1444)
- [zapis custom entry w implementacji Pi](https://github.com/earendil-works/pi/blob/2b3fda9921b5590f285165287bd442a25817f17b/packages/coding-agent/src/core/agent-session.ts#L2324-L2329)

---

## Najważniejsze ograniczenie: agent nie może wykonać tool calla po swojej finalnej odpowiedzi

Po wysłaniu finalnej odpowiedzi model kończy swój przebieg. Nie może wtedy powiedzieć:

```text
finalna odpowiedź
-> teraz jeszcze wywołam queue_handoff
```

Aby uzyskać semantyczny skrót, istnieją trzy warianty.

### Wariant A — handoff przed finalną odpowiedzią

Główny agent przed napisaniem finalnej odpowiedzi wywołuje narzędzie:

```typescript
queue_handoff({
  title: "Naprawić import CSV", // stały, 3–10-słowowy główny cel sesji
  shortContext: "Wariant zgodności starego formatu",
  expandedContext: "...",
  topics: ["Kompatybilność", "Migracja plików", "Walidacja nagłówków"],
  checkpoint: "...",
  needsFromUser: "...",
  waitingStatus: "Czeka na mnie"
})
```

Narzędzie nie musi jeszcze aktualizować Notion. Zapisuje przygotowany handoff w pamięci bieżącej rundy. Agent następnie pokazuje normalną, pełną odpowiedź. Gdy Pi wyemituje `agent_settled`, rozszerzenie wysyła przygotowane dane do Notion.

**Zalety:**

- brak drugiego wywołania modelu;
- model posiada pełny kontekst pytań użytkownika;
- update przy `agent_settled` jest krótki — to tylko request do Notion;
- dodatkowa praca odbywa się, zanim użytkownik zobaczy zakończenie przebiegu.

**Ograniczenie:** model może sporadycznie pominąć narzędzie pomimo instrukcji.

Pi wspiera narzędzia ze ścisłym schematem oraz instrukcjami w system prompt. Oficjalny przykład pokazuje przekazywanie nagłówka, podsumowania i listy elementów jako danych strukturalnych: [`structured-output.ts`](https://github.com/earendil-works/pi/blob/2b3fda9921b5590f285165287bd442a25817f17b/packages/coding-agent/examples/extensions/structured-output.ts#L18-L43).

### Wariant B — drugie wywołanie modelu po odpowiedzi

Przy `agent_settled` rozszerzenie może odczytać faktyczną finalną odpowiedź i uruchomić mały model tylko do utworzenia karty Notion.

Pi oficjalnie pokazuje taki mechanizm w rozszerzeniu `summarize`: rozszerzenie odczytuje gałąź sesji, pobiera uwierzytelnienie modelu i wywołuje `complete()` z własnym promptem.

**Zalety:**

- skrót jest tworzony z faktycznie pokazanej finalnej odpowiedzi;
- nie zależy od pamiętania o `queue_handoff` przez głównego agenta;
- łatwo wymusić JSON ze wszystkimi polami.

**Wady:**

- dodatkowy koszt jednego krótkiego wywołania modelu na każdą rundę;
- aktualizacja Notion nastąpi chwilę po pokazaniu odpowiedzi;
- jeżeli handler będzie oczekiwany, Pi pozostanie technicznie w obsłudze `agent_settled` do końca podsumowania.

Źródło: [oficjalny przykład dodatkowego podsumowania przez `complete()`](https://github.com/earendil-works/pi/blob/2b3fda9921b5590f285165287bd442a25817f17b/packages/coding-agent/examples/extensions/summarize.ts#L145-L204).

### Wariant C — zwykłe parsowanie tekstu

Kod może zebrać:

- nagłówki Markdown;
- numerowane punkty;
- pogrubione tytuły;
- pierwsze zdanie odpowiedzi.

Nie potrafi jednak niezawodnie zrozumieć, do jakich wcześniejszych pytań odnosi się wiadomość typu „wariant B” albo „1. tak, 2. nie”. Ten wariant nie realizuje najważniejszego wymagania dotyczącego odzyskiwania kontekstu.

### Najlepszy wariant dla MVP

Dla obecnych wymagań najlepszy jest **wariant A**:

1. `queue_handoff` przygotowuje oba poziomy kontekstu przed finalną odpowiedzią;
2. pierwszy poprawny handoff finalizuje kanoniczny tytuł głównego celu sesji, najlepiej w 3–10 słowach;
3. `agent_settled` wykonuje właściwy zapis do Notion i wymusza ten sam tytuł w późniejszych payloadach;
4. bieżący krok trafia do `Kontekst krótki` i checkpointu;
5. gdy handoffu brakuje, stosowany jest prosty fallback z tytułów Markdown — bez dodatkowego modelu i bez retitle.

Wariant B można dodać później, jeśli jakość lub regularność handoffów głównego agenta okaże się niewystarczająca.

---

## Co agent może utworzyć w Notion

Aktualne Notion API w wersji `2026-03-11` pozwala nie tylko zapisywać strony, lecz także przygotować cały workspace kolejki.

### Automatyczna konfiguracja

Po uzyskaniu dostępu agent może:

1. utworzyć database i początkowy data source;
2. utworzyć właściwości: status, priorytet, konteksty, checkpoint, daty i session ID;
3. utworzyć widok `Moja kolejka` jako gallery lub listę;
4. ustawić filtr i sortowanie po priorytecie oraz dacie;
5. utworzyć widoki `Pracują`, `Gotowe` i `Archiwum`; `Gotowe` jest widokiem zbiorczym obejmującym `Kod gotowy` oraz `Odpowiedź gotowa`;
6. utworzyć osobne child pages w natywnym sidebarze;
7. osadzić na każdej stronie jeden linkowany widok tego samego data source;
8. odseparować techniczną bazę pod stroną `Dane — kolejka agentów`;
9. utworzyć dashboard i liczniki, jeżeli taki wariant będzie później potrzebny;
10. ustawić, które właściwości są widoczne na kafelku galerii.

Oficjalne źródła:

- [Create a database](https://developers.notion.com/reference/create-database)
- [Working with views](https://developers.notion.com/guides/data-apis/working-with-views)
- [Create a view](https://developers.notion.com/reference/create-view)

Natywny widok gallery obsługuje kompaktowe karty. Po teście dashboardu wybrano prostszy układ: osobne strony z linkowanymi widokami w natywnym sidebarze Notion. Jest czytelniejszy, zawsze dostępny i wykorzystuje pełną szerokość ekranu. Osobiste Favorites nadal wymagają ręcznego kliknięcia użytkownika.

### Aktualizacja pojedynczej karty

Po każdej rundzie agent może:

- zmienić właściwości strony;
- nadpisać krótki i rozszerzony kontekst;
- odtworzyć sekcję `Zakres odpowiedzi` jako listę punktowaną;
- ustawić status oraz czas aktualizacji;
- zachować priorytet ustawiony ręcznie przez użytkownika.

---

## Co mogę przygotować w tym repozytorium już teraz

Bez żadnego tokenu Notion mogę zaimplementować i sprawdzić lokalnie:

1. strukturę pakietu Pi w TypeScript;
2. globalne rozszerzenie z eventami `agent_start` i `agent_settled`;
3. narzędzie `queue_handoff` ze ścisłym schematem danych;
4. odczyt wiadomości z bieżącej sesji;
5. generator payloadów Notion;
6. klienta Notion API przyjmującego dedykowane zmienne środowiskowe;
7. tryb `dry-run`, który zamiast Notion zapisuje wynik do lokalnego JSON;
8. testy jednostkowe statusów, limitów długości i listy tematów;
9. testy z fałszywym serwerem Notion API;
10. komendę instalacyjną tworzącą schemat i widoki po późniejszym podaniu dostępu;
11. dokumentację instalacji w zwykłym Pi i pidocker;
12. paczkę możliwą do zainstalowania przez `pidocker packages add ...` po opublikowaniu lub wskazaniu repozytorium Git.

Można więc przygotować prawie cały kod oraz testy bez dostępu do prywatnych danych użytkownika.

## Czego nie mogę zrobić teraz

W bieżącym środowisku nie ma:

```text
AGENT_QUEUE_NOTION_API_KEY
AGENT_QUEUE_NOTION_DATA_SOURCE_ID
```

Dlatego obecnie nie mogę:

- wejść do prywatnego workspace;
- utworzyć tam prawdziwej bazy;
- sprawdzić wyglądu natywnych widoków na koncie użytkownika;
- wykonać prawdziwego end-to-end update'u z Pi do Notion.

Nie mogę też samodzielnie utworzyć sekretnego tokenu działającego jako użytkownik. Właściciel workspace musi utworzyć internal connection albo personal access token i nadać dostęp do odpowiedniej strony. Notion opisuje te uprawnienia tutaj: [Internal connections](https://developers.notion.com/guides/get-started/internal-connections).

Token nie powinien być przesyłany w rozmowie. Użytkownik może zapisać go samodzielnie:

```bash
pidocker secrets set AGENT_QUEUE_NOTION_API_KEY
```

Jeżeli setup ma tworzyć bazę automatycznie, potrzebny będzie również identyfikator strony nadrzędnej lub zgoda na utworzenie prywatnej bazy na poziomie workspace. Jeżeli baza zostanie przygotowana ręcznie, wystarczy później zapisać jej data source ID:

```bash
pidocker secrets set AGENT_QUEUE_NOTION_DATA_SOURCE_ID
```

---

## Realny poziom autonomii

Po wdrożeniu rozszerzenia agent będzie mógł samodzielnie obsłużyć cały normalny cykl:

```text
1. Użytkownik wysyła pierwsze polecenie; karta dostaje tytuł tymczasowy.
2. Rozszerzenie tworzy kartę i ustawia „Agent pracuje”.
3. Agent wykonuje zadanie.
4. Agent przygotowuje strukturalny handoff; pierwszy handoff blokuje kanoniczny tytuł i nazwę sesji Pi.
5. Agent pokazuje finalną odpowiedź.
6. Pi emituje agent_settled.
7. Rozszerzenie aktualizuje Notion, zachowując stałe `Nazwa`, a odświeżając kontekst ostatniej rundy.
8. Karta trafia do kolejki użytkownika. Nowy niezależny cel zaczyna się przez `/new`; korekta tytułu przez `/queue-title`.
```

Ręczne działania użytkownika pozostaną potrzebne tylko do:

- jednorazowego utworzenia i zapisania dostępu do prywatnego Notion;
- ustawiania priorytetu;
- odpowiadania agentowi, wykonywania review i zamykania zadań;
- ewentualnej korekty natywnego wyglądu dashboardu.

## Stan wdrożenia

Zrealizowano:

- [x] baza `Kolejka agentów Pi` i schema w Notion;
- [x] sidebar: `Moja kolejka`, `Pracują`, `Gotowe`, `Archiwum`, `Dane`;
- [x] galerie compact na stronach operacyjnych;
- [x] live Notion API z dedykowanym tokenem;
- [x] karta tworzona przy pierwszym promptcie;
- [x] status `Agent pracuje` podczas pracy;
- [x] dwa poziomy kontekstu, checkpoint, tematy i data;
- [x] statusy `Czeka na mnie`, `Zablokowane`, `Kod gotowy`, `Odpowiedź gotowa`;
- [x] przejście `ask_user_question` → `Czeka na mnie` → `Agent pracuje`;
- [x] kanoniczny tytuł sesji, migracja starszych stanów i synchronizacja nazwy Pi z Notion;
- [x] ręczny retitle `/queue-title`, aktualizujący wyłącznie `Nazwa` istniejącej karty;
- [x] testy: 19/19 przechodzi.

Pozostało:

- [ ] globalna instalacja rozszerzenia w zwykłym Pi;
- [ ] dopracowanie obsługi `/resume` poza zrealizowaną trwałą nazwą sesji;
- [ ] test pilotażowy wielu sesji;
- [ ] dystrybucja do pidocker.
