# Telegram Aero (React + TelegramUI + Node ws + Supabase)

Архитектура: браузер входит через Supabase Auth → получает JWT → отправляет его в WebSocket.
Сервер проверяет JWT и ходит в базу **с токеном пользователя**, поэтому RLS действует на каждый запрос.
Секретные ключи (service_role / secret) не используются.

## 1. Supabase
1. SQL Editor → вставь и выполни `supabase/schema.sql`.
2. Authentication → Providers → Email: выключи **Confirm email**, минимальную длину пароля поставь 8.
3. (по желанию) Authentication → Rate Limits: оставь лимиты по умолчанию.

## 2. Render
1. Залей проект в GitHub (папки node_modules/client не нужны).
2. Render → New → Blueprint (подхватит render.yaml) или Web Service вручную:
   Build `npm install && npm run build`, Start `npm start`, Health Check `/healthz`.
3. Переменные окружения: SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY, NODE_VERSION=22.

## Локально
    cp .env.example .env   # затем: set -a; . ./.env; set +a
    npm install && npm run build && npm start
