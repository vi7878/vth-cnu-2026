# 01 — Activity Diagram: `POST /api/v1/matches/submit`

> Лабораторна №2, Частина 1, завдання 1.1 (Лекція 4, слайд 33 — Завдання 01; слайд 20).

## Призначення

Наскрізний сценарій відправки результату матчу: від кліку капітана у Frontend SPA до запису в `analytics_db`.
Діаграма показує відповідальність кожного компонента (swim lanes), усі REST-виклики між ними,
ключові умови розгалуження (guard conditions) та компенсаційний відкат (Saga) у разі збою БД.

## Діаграма

![Activity Diagram: POST /api/v1/matches/submit](01-matches-submit.png)

Джерело діаграми — [`01-matches-submit.puml`](01-matches-submit.puml) (код також наведено нижче).

## Доріжки (Swim Lanes)

| Доріжка | Відповідальність у сценарії |
| --- | --- |
| **Frontend SPA (Client)** | Ініціює відправку за HATEOAS-посиланням `_links.submit_match`, показує результат або картку помилки, робить Re-GET ростеру. |
| **match-analytics-service** | Оркестратор: перевіряє токен, перевіряє стан ростеру, викликає розрахунок рейтингу, архівує ростер, зберігає матч, виконує компенсацію. |
| **roster-service** | Володіє станом ростеру (`DRAFT` / `LOCKED` / `ARCHIVED`) та валідацією JWT. |
| **rank-calculator-service** | Stateless-розрахунок `deltaRR` і `tierStatus`. |
| **analytics_db** | Зберігання матчу (`matches`, `match_players`) однією JDBI-транзакцією. |

## REST-виклики між компонентами

| № | Від → До | Виклик | Призначення |
| --- | --- | --- | --- |
| 1 | Frontend → match-analytics | `POST /api/v1/matches/submit` | Відправка результату матчу (Bearer JWT). |
| 2 | match-analytics → roster-service | `GET /api/v1/rosters/{id}` | Отримання ростеру та його статусу. |
| 3 | match-analytics → rank-calculator | `POST /internal/v1/calculate-rating` | Розрахунок `deltaRR` / `tierStatus`. |
| 4 | match-analytics → roster-service | `POST /api/v1/rosters/{id}/archive` | Архівація ростеру (`LOCKED` → `ARCHIVED`). |
| 5 | match-analytics → analytics_db | `INSERT matches`, `INSERT match_players` | Збереження матчу (SQL, не REST). |
| 6 | match-analytics → roster-service | `POST /api/v1/rosters/{id}/unarchive` | **Компенсація** при збої збереження в БД. |
| 7 | Frontend → roster-service | `GET /api/v1/rosters/{id}` | Re-GET після успіху, щоб отримати актуальні `_links`. |

## Умови розгалуження (guard conditions)

| Умова | Результат для клієнта |
| --- | --- |
| Заголовок `Authorization: Bearer …` відсутній | `401 Unauthorized` |
| roster-service відхилив JWT (`JwtAuthenticationFilter` відповідає `401` ще до контролера, без звернення до `roster_db`; `403` — немає прав) | `401 Unauthorized` / `403 Forbidden` |
| Ростер не знайдено (`404` від roster-service) | `400 Bad Request` (`ROSTER_VERIFICATION_FAILED`) |
| Ростер у статусі `ARCHIVED` | `409 Conflict` (`MATCH_ALREADY_SUBMITTED`) |
| Ростер у статусі `DRAFT` | `400 Bad Request` (`ROSTER_NOT_LOCKED`) |
| Ростер у статусі `LOCKED` | сценарій продовжується |
| Архівація повернула `409` (race condition) | `409 Conflict` (`MATCH_ALREADY_SUBMITTED`) |
| Архівація повернула іншу помилку | `400 Bad Request` (`ROSTER_ARCHIVE_FAILED`) |
| Помилка збереження в `analytics_db` | компенсація `unarchive`, потім `500 Internal Server Error` (`MATCH_PERSISTENCE_FAILED`) |
| Успіх | `200 OK` + `MatchSubmissionResponse {matchId, deltaRR, tierStatus}` |

## Спостереження щодо поточної реалізації

Діаграма описує цільову поведінку згідно з вимогами лабораторної. У поточному коді є нюанси,
які варто мати на увазі:

1. **401/403 від roster-service.** `MatchApplicationService.verifyRosterReadyForSubmission()` обгортає будь-яку
   `HttpClientResponseException`, крім `404`, у `DomainException("ROSTER_VERIFICATION_FAILED")`, а `MatchController`
   мапить її на `400`. Тобто недійсний токен, який відхилив roster-service, зараз дасть `400`, а не `401/403`.
   Статус `401` без заголовка `Authorization` формується вже в `MatchController`.
2. **Компенсація повертає `DRAFT`, а не `LOCKED`.** `Roster.unarchive()` переводить `ARCHIVED → DRAFT`,
   тому для повторної відправки матчу ростер потрібно знову зафіксувати (`lock`).
3. **Помилка rank-calculator** (`400` або недоступність) у `submitMatch()` не перехоплюється і не перетворюється
   на `DomainException`; на діаграмі це показано як `500`.
4. **`403` на `archive`.** Контракт `open-api/openapi.yaml` декларує `403` для `POST /rosters/{id}/archive`,
   але `RosterController.archive()` наразі не перевіряє, чи є викликач капітаном.

## Код діаграми (PlantUML)

```plantuml
@startuml 01-matches-submit
title POST /api/v1/matches/submit — Activity Diagram (Swim Lanes)

skinparam shadowing false
skinparam defaultFontName DejaVu Sans
skinparam defaultFontSize 12
skinparam ArrowColor #455A64
skinparam ActivityBorderColor #455A64
skinparam ActivityBackgroundColor #FFFFFF
skinparam ActivityDiamondBackgroundColor #FFF9C4
skinparam ActivityDiamondBorderColor #455A64
skinparam NoteBackgroundColor #FFFDE7
skinparam NoteBorderColor #9E9E9E
skinparam swimlaneWidth same
skinparam swimlaneTitleFontStyle bold

|#E3F2FD|C| Frontend SPA (Client)
|#E8F5E9|MA| match-analytics-service
|#FFF3E0|RS| roster-service
|#F3E5F5|RC| rank-calculator-service
|#ECEFF1|DB| analytics_db

|C|
start
:Капітан натискає «Submit match»
(є _links.submit_match у ростері зі статусом LOCKED);
:**POST** /api/v1/matches/submit
Authorization: Bearer <JWT>
body: rosterId, playerId, mapName, isWin,
roundMargin, kills, deaths, assists, combatScore, isAfk;

|MA|
:MatchController.submitMatch():
перевірка заголовка Authorization;
if (Bearer-токен присутній?) then ([ні])
  :**401 Unauthorized**
Missing or invalid Bearer token;
  (E)
  detach
else ([так])
endif

:MatchApplicationService.submitMatch():
перевірка ростеру перед відправкою;
:**GET** /api/v1/rosters/{id}
Authorization: Bearer <JWT>;

|RS|
:JwtAuthenticationFilter: валідація JWT;
if (JWT валідний?) then ([так])
  :RosterController.getRoster():
читання з roster_db →
200 (RosterResponse: status, _links) або 404;
else ([ні])
  :**401 Unauthorized**
(запит відхилено у фільтрі,
без звернення до roster_db);
endif

|MA|
switch (HTTP-статус відповіді roster-service?)
case ( [401 / 403] )
  :**401 Unauthorized / 403 Forbidden**
ErrorDto;
  (E)
  detach
case ( [404 Not Found] )
  :**400 Bad Request**
ROSTER_VERIFICATION_FAILED;
  (E)
  detach
case ( [200 OK] )
endswitch

switch (Статус ростеру?)
case ( [ARCHIVED] )
  :**409 Conflict**
MATCH_ALREADY_SUBMITTED;
  (E)
  detach
case ( [DRAFT] )
  :**400 Bad Request**
ROSTER_NOT_LOCKED;
  (E)
  detach
case ( [LOCKED] )
endswitch

:**POST** /internal/v1/calculate-rating
body: isWin, roundMargin, kills,
deaths, assists, combatScore, isAfk;

|RC|
:Валідація тіла (@Valid)
та RatingPolicy.calculate();

|MA|
if (Відповідь rank-calculator-service?) then ([400 / недоступний])
  :**500 Internal Server Error**
(помилка залежності, Match не створюється);
  (E)
  detach
else ([200 OK: deltaRR, tierStatus])
endif

:Match.record(...):
створення доменного агрегату з RatingChange;
:**POST** /api/v1/rosters/{id}/archive
Authorization: Bearer <JWT>;

|RS|
:RosterController.archive():
Roster.archive() → status = ARCHIVED (roster_db);

|MA|
switch (HTTP-статус архівації?)
case ( [409 Conflict: вже ARCHIVED] )
  :**409 Conflict**
MATCH_ALREADY_SUBMITTED;
  (E)
  detach
case ( [інша помилка] )
  :**400 Bad Request**
ROSTER_ARCHIVE_FAILED;
  (E)
  detach
case ( [204 No Content] )
endswitch

:MatchRepository.save(match)
(JDBI-транзакція);

|DB|
:**INSERT** INTO matches
**INSERT** INTO match_players;

|MA|
if (Збереження успішне?) then ([помилка БД])
  :Компенсація (Saga):
**POST** /api/v1/rosters/{id}/unarchive
Authorization: Bearer <JWT>;
  |RS|
  :RosterController.unarchive():
Roster.unarchive() → ARCHIVED → DRAFT;
  |MA|
  note right
    Якщо компенсація теж не вдалась —
    лише WARN у логах, клієнт все одно
    отримує 500.
  end note
  :**500 Internal Server Error**
MATCH_PERSISTENCE_FAILED;
  (E)
  detach
else ([успішно])
endif

:**200 OK**
MatchSubmissionResponse {matchId, deltaRR, tierStatus};

|C|
:renderMatchResult(): показати «+/- RR» і tierStatus;
:loadRoster(): **GET** /api/v1/rosters/{id}
(Re-GET для актуальних _links);

|RS|
:Відповідь: status = ARCHIVED,
_links.unarchive (для капітана);

|C|
:Оновити UI ростеру;
stop

(E)
|C|
:Показати картку помилки
(Match Submission Failed / Match Already Submitted);
note right
  Окрема гілка: сюди ведуть усі
  з'єднувачі (E) з гілок помилок.
  Це не продовження успішного сценарію.
end note
stop

legend right
  Доменні помилки повертаються як ErrorDto {code, message}.
  Жирним позначено HTTP-статуси відповідей,
  у квадратних дужках — guard conditions.
  (E) — перехід до відображення помилки на клієнті.
endlegend
@enduml
```

Перегенерувати зображення:

```bash
java -jar plantuml.jar -tpng -charset UTF-8 docs/01-matches-submit.puml
```
