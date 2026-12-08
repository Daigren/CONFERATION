# Conferation

Веб-приложение для подачи и рассмотрения заявок на участие в конференциях (React + Vite + Express + SQLite).

## Требования

- **Node.js 22.5+** (рекомендуется **Node.js 24 LTS** — используется встроенный модуль `node:sqlite`).

## Быстрый локальный старт (разработка)

```bash
npm install
npm run dev
```

Команда запускает:
- API-сервер (`server/index.js`) на `http://localhost:3001`;
- Vite dev-сервер на `http://localhost:5173` с проксированием `/api/*` на backend.

## Продакшн-сборка и запуск на сервере

```bash
cp .env.example .env
# Отредактируйте .env (для боевого сервера задайте SEED_DEMO_DATA=false, ADMIN_EMAIL и ADMIN_PASSWORD)
npm ci
npm run build
npm start
```

Сервер запустится на порту `3000` (настраивается в `.env`), отдавая и собранный frontend (`dist/`), и REST/SSE API (`/api/*`), и загруженные документы.

Для запуска в Docker используйте `Dockerfile` и `deploy/docker-compose.yml`, а также готовые конфиги прокси `deploy/Caddyfile`, `deploy/nginx.conf` и unit-файл `deploy/conferation.service`.

## Проверка и резервное копирование

```bash
npm test      # интеграционные тесты API, БД, RBAC, файлов, SSE и SPA
npm run backup # горячее резервное копирование SQLite в ./backups/
```

## Демонстрационные учётные записи (`SEED_DEMO_DATA=true`)

При первом запуске с пустой базой данных создаются демонстрационные аккаунты:

| Роль | E-mail | Пароль |
| --- | --- | --- |
| Администратор | admin@conferation.ru | admin123 |
| Участник | ivanov@example.com | user123 |
| Участник | petrova@example.com | user123 |
| Участник | sidorov@example.com | user123 |

## Устройство проекта

- `server/index.js`, `server/app.js` — HTTP-сервер Express, маршруты REST API, SSE-уведомления (`/api/events`), раздача статики `dist/`.
- `server/db/schema.sql`, `server/db/database.js` — реляционная схема SQLite (WAL-режим, внешние ключи, транзакции, горячий бэкап).
- `server/services/` — аутентификация (`scrypt` + `HttpOnly` cookie-сессии), конструктор конференций, подача/доработка/модерация заявок, серверное файловое хранилище с проверкой SHA-256 и размера.
- `src/api/` — клиентский слой работы с сервером (`fetch` + SSE + реактивный кэш для `useSyncExternalStore`).
- `src/pages/`, `src/components/` — интерфейс участника и администратора.
