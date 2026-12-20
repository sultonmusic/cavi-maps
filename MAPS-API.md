# Cavi Maps: ссылки, API и перенос

## Ссылка на координаты

`/Capline-Group/Maps/Tajikistan/Dushanbe/38.559772,68.787038?z=16`

Порядок в ссылке: широта, долгота. При перемещении карты адрес обновляется без перезагрузки. На GitHub Pages перед этим путём будет `/cavi-maps/`. Firebase Hosting и локальный Node-сервер имеют правило открытия этих ссылок; GitHub Pages использует существующий 404 fallback. Адрес не является названием GitHub-репозитория.

## Размещение API

GitHub Pages и обычный Firebase Hosting обслуживают статические файлы; Node API там не запускается. Код API работает через `npm start` после `npm ci && npm run build`, на отдельном Node 22+ сервере за HTTPS reverse proxy. Данные карты остаются локальными. Для API нужны исходные `server/`, `public/route-worker.js`, `public/route-rules.js`, `public/road-graph.json` и указанные в нём graph-файлы, а также `dist/` и зависимости.

На сервере задайте:

- `ATLAS_FIREBASE_PROJECT_ID`: ID Firebase проекта карты.
- `ATLAS_ADMIN_UID`: UID разрешённого пользователя Firebase Authentication (не email).
- `ATLAS_ADMIN_ORIGIN`: точный origin админ-панели, например `https://capline-tj-map-admin.web.app`.
- `PORT`: порт Node сервера.

В `public/runtime-config.json` добавьте `apiBaseUrl`, например `https://api.your-domain.example`, и пересоберите frontend. Существующая Firebase конфигурация и администратор карты остаются прежними. В локальном режиме без Firebase работает существующая серверная admin-сессия. Админ API проверяет Firebase ID token и разрешённый UID; браузер отправляет текущий token, пароль не нужен в конфигурации.

В админ-панели откройте **API**. Создайте ключ, задайте название, точные разрешённые origin и лимит 1–600 запросов/мин. Секрет показывается один раз; на backend сохраняется только SHA-256. Отзыв действует сразу, включая кэшированные маршруты. Ключи лежат в `data/api-keys.json`: сохраните этот каталог на постоянном диске и не публикуйте его. Доменный список ограничивает браузерные запросы, но не доказывает подлинность серверных запросов; ключ держите на сервере такси.

## Маршрут для сайта такси

Запрос **с backend сайта такси**:

```js
const response = await fetch(`${process.env.CAVI_API_URL}/api/v1/routes`, {
  method: 'POST',
  headers: {
    'Authorization': `Bearer ${process.env.CAVI_API_KEY}`,
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({
    start: [38.559772, 68.787038], // широта, долгота
    end: [38.580000, 68.800000],
    mode: 'car' // car | bike | foot
  })
});
const result = await response.json();
if (!response.ok) throw new Error(result.error);
// Верните result браузеру через собственный endpoint такси.
```

Ответ содержит `routes[0].geometry` (GeoJSON LineString: **долгота, широта**), `distanceMeters`, `durationSeconds`, расстояния привязки `startGap`/`endGap` и `traffic:false`. Время оценочное, без пробок. Неверные точки: 400; неверный ключ: 401; запрещённый origin: 403; маршрут не найден: 422; лимит: 429; заполненная очередь или таймаут: 503. Для 429/503 приходит `Retry-After: 60`.

В браузере сайта такси (рабочий пример со всеми кнопками: `public/sdk-demo.html`, на сайте `/sdk-demo.html`):

```html
<div id="taxi-map" style="height:480px"></div>
<script src="https://YOUR-MAP-ORIGIN/cavi-sdk.js"></script>
<script>
const map = new CaviMap(document.getElementById('taxi-map'), {
  mapUrl: 'https://YOUR-MAP-ORIGIN/Capline-Group/Maps/Tajikistan/Dushanbe/38.559772,68.787038',
  ui: 'clean' // только карта и зум; 'full' — весь интерфейс Cavi Maps
});
// Маршрут пришёл с вашего backend (секрет API не в браузере):
map.setRoute(result.routes[0].geometry, {color: '#2563eb', fit: true});
map.setMarker('pickup', {lat: 38.56, lon: 68.787, kind: 'pickup', label: 'Посадка'});
map.setMarker('drop', {lat: 38.58, lon: 68.8, kind: 'dropoff'});
// Каждые 1–3 с по позиции из вашего backend: машина плавно едет и поворачивается
map.moveDriver('car-7', {lat, lon, heading, animateMs: 1000});
map.on('click', e => console.log(e.lat, e.lon));          // нажатие на карту: выбор точки
map.on('markerclick', e => console.log(e.id));            // нажатие на метку
map.on('move', e => console.log(e.lat, e.lon, e.zoom, e.bounds)); // камера остановилась
</script>
```

Методы `CaviMap`: `setRoute(geometry, {color, width, fit, padding})`, `clearRoute()`, `setMarker(id, {lat, lon, kind, label, color, heading, animateMs})` (`kind`: `pin`, `dot`, `pickup`, `dropoff`, `car`; повторный вызов с тем же `id` двигает метку, у `car` плавно), `removeMarker(id)`, `clearMarkers()`, `moveDriver(id, {lat, lon, heading, animateMs, color})`, `setCamera({lat, lon, zoom, bearing, pitch, duration})`, `fitBounds([[lat, lon], …], {padding, duration, maxZoom})`, `setUi('clean'|'full')`, `on/off(событие, функция)` с событиями `ready`, `move`, `click`, `markerclick`, `destroy()`. Команды до загрузки карты ставятся в очередь. Координаты в методах — `lat`, `lon` (в отличие от GeoJSON маршрута: долгота, широта). Не более 200 меток; цвет — `#rrggbb`; подписи вставляются как текст. SDK берёт карту только по тому адресу, который вы указали в `mapUrl`, и принимает сообщения только от этого окна и origin; карта слушает только ваш сайт (`parentOrigin`). Адрес `mapUrl` должен вести на само приложение карты (например `https://cavi-maps.web.app/...`), а не на оболочку Firebase Hosting, которая не передаёт команды.

SDK не выполняет адресный поиск: если такси принимает адреса текстом, его backend определяет координаты через `GET /api/v1/geocode`.

## Маршрут: ориентиры, варианты, промежуточные точки

`POST /api/v1/routes` принимает дополнительные поля (все необязательные):

- `steps: true` — в каждом маршруте будет `steps`: `[{instruction, maneuver, distanceMeters, startMeters, location:[lon,lat]}]`. `maneuver`: `straight`, `left`, `right`, `uturn`, `arrive`; `distanceMeters` — длина участка до следующего манёвра, сумма равна длине маршрута. Тексты на русском; это геометрические подсказки без названий улиц и знаков.
- `alternatives: 1–3` — до трёх вариантов; первый самый быстрый. Запасные ищутся только для длинных маршрутов.
- `waypoints: [[lat,lon], …]` — до 3 промежуточных точек (например, «водитель → пассажир → пункт назначения»). Ответ — один маршрут с `legs[]` по участкам. Считается как несколько запросов для лимита ключа.
- `heading: 0–360` — курс автомобиля в начале, чтобы маршрут не требовал разворота; `speedKmh: 3–130` — своя средняя скорость для времени в пути.
- Ответ дополнительно содержит `turns` (число поворотов).

## Таблица расстояний и ближайший водитель

`POST /api/v1/matrix` — `{sources:[[lat,lon],…], destinations:[…], mode, method}`. `method:"exact"` (по умолчанию): настоящие маршруты по дорогам, не более 25 пар (`sources × destinations`), ответ `distances[i][j]` в метрах и `durations[i][j]` в секундах, `null` — маршрута нет. `method:"estimate"`: до 100 × 100, оценка по прямой ×1,35 (`estimated:true`), считается мгновенно — для предварительного отбора. Один «exact» запрос тратит из минутного лимита ключа столько единиц, сколько пар.

`POST /api/v1/nearest` — `{target:[lat,lon], candidates:[{id, point:[lat,lon]}, …] (до 100), top:1–10 (3 по умолчанию), mode, direction:"to"|"from"}`. Кандидаты отбираются по прямой, затем для лучших строится настоящий маршрут (`to`: кандидат → цель, подходит для «какая машина быстрее приедет к клиенту»). Ответ: `results` по возрастанию времени с `id`, `distanceMeters`, `durationSeconds`, `straightMeters`; `unreachable` — кандидаты без пути. Лимит ключа: `top` единиц за запрос.

## Поиск адресов (Geocoding API)

Тот же ключ и те же ограничения доменов, что у маршрутов. Поиск работает по данным самой карты (места, улицы, номера дорог, города и сёла) и понимает кириллицу, латиницу и таджикские буквы: `rudaki`, `хуҷанд`, `R-303`, `аптека`. Вычисления идут в отдельном потоке; для запросов поиска у ключа отдельный лимит: в 5 раз больше лимита маршрутов (не более 3000 в минуту).

```
GET /api/v1/geocode?q=аптека&lat=38.575&lon=68.79&limit=5
GET /api/v1/autocomplete?q=khuj&limit=8
GET /api/v1/reverse?lat=38.5736&lon=68.7864&radius=150&limit=5
```

`geocode` и `autocomplete` — параметры: `q` (обязательно, до 200 символов), `lat` и `lon` (только вместе: ближайшие результаты выше, в ответе `distanceMeters`), `city` (название города, чтобы искать только в нём), `types` (через запятую: `place`, `street`, `settlement`, `road`, `district`, `coordinate`), `limit` (до 50 и 10 соответственно). Строка с координатами `38.575, 68.79` возвращает точку.

Ответ: `{query, coordinatesOrder:'lat,lon', results:[{id, name, type, kind, lat, lon, address, city, region, zoom, postcode?, phone?, openingHours?, distanceMeters?}]}`.

`reverse` возвращает ближайшую улицу, город и места рядом: `{result:{address, street, streetDistanceMeters, city, cityDistanceKm, region, inTown, nearbyPlaces[]}}`. `radius` — 10–1000 м (по умолчанию 150). Номера домов есть только там, где они есть в данных карты; уличный адрес «ул. Х, 12» для всех зданий API не придумывает.

Ошибки: 400 неверные параметры, 401/403 ключ или домен, 405 метод, 429 лимит, 503 сервис занят. Нагрузка (локальный компьютер): поиск около 50 запросов в секунду, reverse — тысячи; `node scripts/load-test-partner-api.mjs`. Для запуска API нужен Node 22.18+ или 24 (сервер загружает `lib/place-search.ts` напрямую).

## Нагрузка и границы

Расчёт выполняется в отдельном Worker Thread с переиспользованием графа; основной HTTP поток не блокируется. Очередь ограничена 24 ожидающими запросами, один расчёт одновременно, таймаут 60 секунд; кэш до 200 маршрутов на 60 секунд с ограничением памяти. Frontend получает хешированные assets с immutable-кешированием на Firebase. Это защита от перегрузки одного backend, а не измеренная гарантия числа пользователей. Для нескольких реплик нужны общая база ключей, распределённый rate limit и резервирование; файловый backend рассчитан на один процесс с постоянным диском. Перед большой рекламной кампанией выполните нагрузочное тестирование на реальном сервере.

## Перенос на Capline-Group.tj@gmail.com

Самый простой вариант для Firebase — передать доступ к существующему проекту, сохранив ID `capline-tj-map`, данные и адреса сайтов. Владелец текущего проекта должен добавить `Capline-Group.tj@gmail.com` в управление доступом проекта с ролью Owner; получатель принимает приглашение, если оно требуется. Затем проверить доступ к Hosting, Firestore, Authentication и billing, если он используется. Старого владельца удалять только после проверки нового. Email владельца Google Cloud не заменяет автоматически пользователя Firebase Authentication или UID администратора карты.

Если нужен новый Firebase проект, дополнительно нужны его projectId, конфигурация Web App, созданный admin Authentication UID, перенос Firestore, обновление runtime-config.json, `.firebaserc`, hosting site IDs в firebase.json и admin UID в firestore.rules; далее публикация rules и frontend. Нельзя просто заменить email в коде.

Для переноса GitHub репозитория `sultonmusic/cavi-maps` нужен **GitHub username или организация** получателя. Gmail адрес для операции repository transfer недостаточен. После переноса проверить GitHub App доступ, Pages/Actions, deployment secrets и базовый путь. Текущий код не выполняет передачу владения и не удаляет старые ресурсы.

## Проверка

`npm run check`, `npm run build`, `node scripts/check-routing.mjs --real`, `node --test tests/partner-api.test.mjs tests/geocoding-api.test.mjs tests/routing-api-extended.test.mjs`.

## GitHub Pages после переноса в Capline-group/Maps

Workflow автоматически берёт base из имени репозитория: `/cavi-maps/` в исходном репозитории и `/Maps/` в целевом. Локальный deploy-gh-pages.sh определяет тот же путь по origin. При копировании проекта сохраните полный код и public/ с данными, включите Actions, а в Settings → Pages выберите ветку gh-pages и папку / (root). Результирующий сайт имеет вид https://<owner>.github.io/<repository>/; наличие репозитория ещё не подтверждает публикацию сайта.

GitHub репозиторий принадлежит username, а не Gmail адресу. Доступ к новой учётной записи GitHub должен быть подключён отдельно. `Capline-group/Maps` пока не доступен текущему connector: 404; перенос и запись в него не выполнены. Firebase Hosting для выбранного варианта не требуется, Firebase можно использовать отдельно для данных и Authentication после настройки новой базы и администратора.

GitHub Pages не является безлимитным CDN: soft bandwidth limit — 100 GB в месяц (https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits). На бесплатном тарифе приватный репозиторий может не поддерживать Pages; проверьте доступность Pages в новом аккаунте.
