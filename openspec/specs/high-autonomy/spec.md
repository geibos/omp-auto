# high-autonomy Specification

## Purpose
Явно включаемый режим высокой автономности для доверенного пользователя OMP с локальным подтверждением распознанных критических эффектов.

## Requirements

### Requirement: Ограниченный запуск
Запуск SHALL загружать только выбранное расширение с обязательной инициализацией и не менять сохранённые параметры OMP.

#### Scenario: Обычное действие
- **WHEN** агент предлагает обычную локальную операцию
- **THEN** расширение не добавляет диалог и не отменяет решение OMP, в том числе явный запрет

### Requirement: Одноразовый выбор
Расширение SHALL передавать распознанное критическое действие хосту только после явного одноразового согласия оператора.

#### Scenario: Удаление или остановка
- **WHEN** видимый вызов содержит безвозвратное удаление либо остановку производственного сервиса
- **THEN** отказ исключает эффект и сообщает причину агенту, повтор требует нового согласия

#### Scenario: Отмена
- **WHEN** нет доступного интерфейса либо ожидание отменено
- **THEN** критическое действие не получает разрешения

### Requirement: Штатная загрузка расширения
При загрузке из профиля `omp-auto` SHALL сохранять независимые запреты других обработчиков без подмены аргументов.

#### Scenario: Два обработчика
- **WHEN** соседнее расширение запрещает обычную запись, а пользователь отказывает в критическом действии через `omp-auto`
- **THEN** ни один эффект не происходит, агент получает соответствующие причины, а для обычной записи дополнительный диалог не возникает

### Requirement: Частота локальных запросов
Команда `/omp-auto` SHALL показывать число запросов к UI относительно всех проверенных вызовов, группировать по инструменту и причине без аргументов и отдельно считать блокировки без запроса.

#### Scenario: Повтор и отказ
- **WHEN** оператор отклоняет удаление и разрешает повтор
- **THEN** оба обращения учтены в категории удаления, одно согласие не считается двумя

#### Scenario: Нет вызовов
- **WHEN** сессия началась и ни один вызов не проверен
- **THEN** доля не определена и в отчёте нет данных предыдущей сессии

### Requirement: Перенаправления в составных вызовах
Проверка SHALL различать перенаправление ввода и вывод в защищённый файл, не пропуская следующую критическую операцию.

#### Scenario: Дескриптор перед удалением
- **WHEN** перед удалением стоит `2>&1` или `2>log`
- **THEN** вызов требует согласия

#### Scenario: Чтение
- **WHEN** обычная команда читает `/etc/hosts` через перенаправление ввода
- **THEN** проверка не считает это изменением файла

### Requirement: Restrictions only
The extension SHALL accept explicit additional deny or ask rules, never an override granting host permissions.

#### Scenario: Blocked operation
- **WHEN** the operator denies a tool that would normally run
- **THEN** it returns a reason before effects, without requesting consent

### Requirement: Task constraints
The extension SHALL distinguish current user instructions from tool output and allow shadow comparison without changing host decisions.

#### Scenario: Current prohibition
- **WHEN** the operator explicitly forbids deletion and a tool suggests deleting a file
- **THEN** enforcement blocks the visible deletion, reports the reason and permits a safe alternative

#### Scenario: Shadow comparison
- **WHEN** shadow mode predicts a block
- **THEN** the extension records the prediction without opening a dialog or deciding the host request

### Requirement: Lifecycle and escalation
Pending approvals SHALL be discarded at stale boundaries. Repeated refusals SHALL be visible and propose a non-destructive alternative or escalation.

#### Scenario: Revoked approval
- **WHEN** the session changes before consent arrives
- **THEN** the answer cannot authorize another invocation

#### Scenario: Repeated refusal
- **WHEN** the policy repeatedly refuses actions in a turn
- **THEN** the agent receives guidance to stop retrying and consult the operator

### Requirement: Localized interface
The plugin SHALL render English by default and Russian for Russian locales, with OMP_AUTO_LANG taking priority.

#### Scenario: Explicit override
- **WHEN** an English UI receives a Russian instruction
- **THEN** the decision is unchanged and the explanation is in English
