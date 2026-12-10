# ADR 004 — Злиття `rank-calculator-service` із `match-analytics-service`

**Статус:** Proposed  
**Дата:** 2026-12-10  
**Автор:** Бабич Віталій (babych.vitalii1123@vu.cdu.edu.ua), Буценко Марія (butsenko.mariia1123@vu.cdu.edu.ua)  
**Область:** межі мікросервісів, DDD Bounded Contexts, Google Cloud Run, Cold Start

---

## 1. Контекст (Context & Problem Statement)

У поточній трисервісній архітектурі **Valorant Tactical Hub** (`roster-service`, `match-analytics-service`, `rank-calculator-service`) під час фіксації результату матчу (`POST /api/v1/matches/submit`) оркестратор `MatchApplicationService.submitMatch()` виконує три послідовні синхронні HTTP-виклики:

1. `GET /api/v1/rosters/{id}` → `roster-service` (перевірка статусу `LOCKED`).
2. `POST /internal/v1/calculate-rating` → `rank-calculator-service` (обчислення `deltaRR` та `tierStatus` через `RankCalculatorClient` із `@Retryable(attempts = "3", delay = "1s", multiplier = "2.0")`).
3. `POST /api/v1/rosters/{id}/archive` → `roster-service` (архівація ростеру перед транзакційним записом матчу в `analytics_db`, із компенсуючим `unarchiveRoster` при збої БД).

Сам сервіс `rank-calculator-service` складається лише з одного контролера `RankController`, health-проби `HealthController` та функціонального інтерфейсу `RatingPolicy` (`defaultCompetitivePolicy`), не має власної бази даних (`stateless`), не зберігає історичних моделей MMR/Elo і не використовується жодним іншим сервісом окрім `match-analytics-service`.

Після розгортання в **Google Cloud Run** з профілем мінімальної вартості (`min-instances=0`, `--memory=512Mi`, `--cpu-boost`) виникає конкретне інфраструктурне та архітектурне вузьке місце:

- **Непрогрітий третій контейнер:** у `frontend/src/main.js` функція `prewarmCloudServices()` будить при завантаженні сторінки лише `roster-service` та `match-analytics-service` через `GET /api/v1/health` (бо фронтенд не має прямого URL `rank-calculator-service`). Тому під час першого сабміту матчу після періоду неактивності (~15 хв) користувач сплачує **каскадну затримку холодного старту** JVM третього контейнера `rank-calculator-service` (плюс повторні спроби `@Retryable` при таймаутах).
- **Надлишковий мережевий стрибок (RPC-overhead):** заради детермінованої арифметичної формули з ~12 рядків коду (сума `marginBonus`, `performanceBonus` та `afkPenalty`) здійснюється HTTP-серіалізація JSON, мережевий запит, повторна валідація DTO у `RankController` і десеріалізація відповіді.

---

## 2. Архітектурна гіпотеза та Рішення (Decision — Варіант Б: Злиття сервісів)

**Архітектурна гіпотеза:** об'єднання `rank-calculator-service` із `match-analytics-service` (видалення `rank-calculator-service` як окремого мережевого мікросервісу та перенесення доменної політики розрахунку рейтингу всередину модуля `match-analytics-service`) усуне додатковий мережевий стрибок, ризик каскадного холодного старту третього контейнера в Cloud Run і потребу у HTTP-повторах (`@Retryable`), знизить операційну складність деплою та збереже чисту модульність домену через Dependency Injection (`jakarta.inject`).

### Конкретний опис змін у межах сервісів, контрактів і даних

1. **Нові межі сервісів (2 мікросервіси замість 3):**
   - `roster-service` — без змін: керування складами (`Roster` aggregate), аутентифікація JWT, власна БД `roster_db`.
   - `match-analytics-service` — поглинає доменну логіку розрахунку рейтингу (`RatingPolicy` / `RatingCalculator`) і виконує її **in-process**.
   - `rank-calculator-service` — виводиться з експлуатації як окремий сервіс Cloud Run, Docker-образ у `cnu-repo` та runtime-залежність у `Makefile`.

2. **Контракти взаємодії та DI (`jakarta.inject`):**
   - Внутрішній HTTP-контракт `POST /internal/v1/calculate-rating` та інтерфейс `RankCalculatorClient` у `match-analytics-service` **скасовуються**.
   - У пакеті `ua.cdu.edu.fotius.fspm.valorant.analytics.domain` (або сервісному підпакеті `domain.service`) вводиться порт/інтерфейс `RatingPolicy` та інжектована `@Singleton`-реалізація (наприклад, `ConfigurableRatingPolicy`) із конфігурованими вагами у `application.yml` (`@ConfigurationProperties` / `@Value`).
   - `MatchApplicationService.submitMatch()` отримує `RatingPolicy` через конструктор (`@Inject`) замість `RankCalculatorClient` і одразу обчислює `RatingChange(deltaRR, tierStatus)` перед створенням агрегата `Match`. Валідація `deaths <= 24` переноситься на вхідний контракт `MatchController.SubmitMatchRequest` / доменний Value Object `PlayerStats`.

3. **Зберігання даних (Database-per-Service зберігається):**
   - Оскільки `rank-calculator-service` був stateless і не мав власної БД, схема даних не ускладнюється: система й далі має рівно дві незалежні бази PostgreSQL у Neon — `roster_db` (`roster-service`) та `analytics_db` (`match-analytics-service`).
   - Результати розрахунку (`delta_rr`, `tier_status`) продовжують атомарно зберігатися в таблиці `match_players` бази `analytics_db` у тій самій JDBI-транзакції `MatchRepository.save(match)`.

| Аспект | До (3 сервіси — ADR 002) | Після (2 сервіси — ADR 004) |
| --- | --- | --- |
| **Сервіси в Cloud Run** | `roster-service`, `match-analytics-service`, `rank-calculator-service` | `roster-service`, `match-analytics-service` |
| **Зовнішні/внутрішні HTTP-виклики у `submitMatch`** | 3 синхронні запити (`roster` GET → `rank` POST → `roster` archive POST) | 2 синхронні запити (`roster` GET → `roster` archive POST) |
| **Розрахунок `DeltaRR`** | Віддалений `POST /internal/v1/calculate-rating` через `RankCalculatorClient` (`@Retryable`) | Локальний виклик `@Singleton` біна `RatingPolicy` у пам'яті `match-analytics-service` |
| **Бази даних у Neon** | `roster_db`, `analytics_db` | `roster_db`, `analytics_db` (без змін) |
| **Черга деплою (`Makefile`)** | 4 кроки (`rank` → `roster` Phase 1 → `analytics` → `roster` Phase 2) | 3 кроки (`roster` Phase 1 → `analytics` → `roster` Phase 2) |

---

## 3. Архітектурний аналіз за чотирма критеріями (Лекція 5, Слайди 11–12)

### 3.1. DDD Bounded Contexts та темп змін (Volatility)

- **Спільний Bounded Context («Аналітика матчу та рейтинг»):** у поточній системі `RatingChange(deltaRR, tierStatus)` уже є невід'ємним Value Object агрегата `Match` у `match-analytics-service`. Єдина мова (Ubiquitous Language) — *Match, RoundMargin, CombatScore, AFK penalty, DeltaRR, TierStatus* — повністю належить до контексту оцінки та збереження результату матчу, а не до керування передматчевим ростером (`roster-service`).
- **Синхронний темп змін (Volatility):** зміна правил підрахунку рейтингу або набору статистичних метрик гравця (наприклад, додавання нового коефіцієнта `firstBloods` чи `damagePerRound`) майже завжди вимагає синхронного оновлення `SubmitMatchRequest`, `PlayerStats`, `MatchApplicationService` і `RatingPolicy`. У трисервісному варіанті це спричиняє *розподілений моноліт*: доводиться оновлювати і перерозгортати одночасно два сервіси та синхронізувати версії DTO (`RankCalculationRequest` / `RankCalculationResponse`).
- **Архітектурний принцип:** відокремлення політики розрахунку варто реалізовувати через **логічну модульність (Strategy / Port `RatingPolicy` + DI `@Singleton`)** всередині домену `match-analytics-service`, а не через мережеву межу.

### 3.2. Модель масштабованості Scale Cube (осі X, Y, Z)

- **Вісь Y (функціональний поділ):** виділення `rank-calculator-service` було прикладом *надмірного поділу по осі Y* (nano-service) — окремий мережевий процес створювався лише навколо однієї чистої арифметичної функції без власного стану чи іншого профілю ресурсів (CPU-навантаження формули незначне порівняно з JSON-серіалізацією та JDBI-запитом).
- **Вісь X (горизонтальне клонування інстансів):** після злиття `match-analytics-service` так само легко масштабується по осі X у Cloud Run (`min-instances=0`, `max-instances=3`) при зростанні потоку `submitMatch`, оскільки розрахунок `RatingPolicy` є чистою функцією в пам'яті без блокувань та розділюваного стану.
- **Вісь Z (партиціонування / шардинг даних):** злиття не впливає на вісь Z, адже `rank-calculator-service` не володів власним сховищем даних, а всі записи матчів як і раніше проходять через `analytics_db`.

### 3.3. Мережеві витрати, відмовостійкість та холодний старт

- **Мережеві витрати та Latency:** кількість синхронних міжсервісних викликів на один запит `POST /api/v1/matches/submit` зменшується з **3 до 2** (приблизно на 33% менше внутрішніх RPC-стрибків). Зникає подвійна HTTP-валідація й JSON-маршалінг між `match-analytics-service` та `rank-calculator-service`.
- **Холодний старт (`min-instances=0` у Cloud Run):** усувається каскадне пробудження третього JVM-контейнера, яке не покривалося фронтендовим `prewarmCloudServices()`. Перший сабміт матчу після тривалого простою більше не чекає 4–6 секунд на старт `rank-calculator-service` і не витрачає додатковий час на затримки `@Retryable` (`1s` + `2s`).
- **Відмовостійкість (Fault Tolerance):** зникає цілий клас відмов часткової доступності мережі (Connection Refused, Read Timeout на 25 с, 503 від третього сервісу) між `verifyRosterReadyForSubmission` та `archiveRosterForMatch`. При цьому сам розрахунок рейтингу може тестуватися миттєво як чистий модульний Java-тест без Testcontainers або mock-сервера HTTP.

### 3.4. Когнітивне навантаження та операційна складність

- **Модулі та артефакти збірки:** кількість Gradle-модулів, Docker-образів в **Artifact Registry (`cnu-repo`)** та окремих сервісів у **Cloud Run** зменшується з 3 до 2 (економія ~30% часу збірки Jib та місця у 0.5 ГБ free-tier ліміті Artifact Registry).
- **Конфігурація та деплой (`Makefile` / `application-cloud.yml`):** із цілі `deploy-cloud` у `Makefile` зникає крок `[1/4] Deploying rank-calculator-service`, передача `RANK_CALCULATOR_URL` / `RANK_SERVICE_URL` та конфігурація HTTP-клієнта `RankCalculatorClient`.
- **Підтримка командою (2 розробники):** команда з двох студентів не витрачає час на узгодження міжсервісного контракту `/internal/v1/calculate-rating`, підтримку окремого `HealthController` і налагодження локального порту `:8082` (`application-test.yml`), зберігаючи простий і прозорий код усередині `match-analytics-service`.

---

## 4. Наслідки та компроміси (Consequences & Trade-offs)

### Переваги (`+`)
- **Менший tail-latency та відсутність холодного старту третього контейнера:** операція `submitMatch` більше не блокується запуском окремого JVM-інстанса `rank-calculator-service` у Cloud Run.
- **Вища надійність саги `submitMatch`:** вилучення HTTP-залежності прибирає відмови мережі та потребу у `@Retryable` перед кроком архівації ростеру.
- **Простіші CI/CD та локальний запуск:** замість 3 Java-процесів і 3 Docker-образів команда будує, тестує та деплоїть лише 2 сервіси (`roster-service` і `match-analytics-service`), зменшуючи споживання пам'яті та квоти Artifact Registry.
- **Чистіша підтримка DI (`jakarta.inject`):** політика рейтингу лишається ізольованою за інтерфейсом `RatingPolicy` у домені та конфігурується через `application.yml`, тож заміна або розширення формули відбувається без змін у контролері.

### Компроміси та мінуси (`-`)
- **Неможливість незалежного масштабування рушія рейтингу (втрата незалежної осі Y):** якщо в майбутньому розрахунок рейтингу перестане бути простою формулою і перетвориться на важкий ML-сервіс (наприклад, модель TrueSkill/MMR на Python або GPU), його масштабування буде жорстко зв'язане з інстансами `match-analytics-service`.
- **Повторне розгортання `match-analytics-service` при зміні формули рейтингу:** зміна ваг у коді або `application.yml` вимагатиме рестарту чи редеплою сервісу аналітики матчів (проте на поточному етапі вони й так належать до одного сценарію та релізяться разом).
- **Рефакторинг наявної структури проєкту:** необхідно акуратно перенести класи політики та тести (`RatingPolicy`, тести з `RankCalculatorBDDTest`) у `match-analytics-service` і прибрати згадки `:8082` з OpenAPI (`open-api/openapi.yaml`) та `Makefile`.

### Умова перегляду рішення (Re-evaluation Trigger)
Повернення до окремого сервісу розрахунку рейтингу варто розглядати **лише тоді**, коли з'явиться хоча б одна з таких вимог:
1. Введення **історичної глобальної моделі рейтингу** (TrueSkill / batch-перерахунок по всій таблиці лідерів), яка потребуватиме окремого CPU/RAM-профілю, іншого стеку (наприклад, Python ML) або асинхронної черги повідомлень.
2. Поява **другого незалежного споживача** розрахунку рейтингу (наприклад, окремий сервіс турнірних сіток або симулятор матчів поза `match-analytics-service`).
