# Delato

Простой веб-мессенджер на Flask + Socket.IO с личными чатами в реальном времени.

## Возможности

- Регистрация и вход по email/паролю (сессии, PBKDF2-хеширование паролей)
- Профиль пользователя: имя, юзернейм, описание
- Поиск людей и личные диалоги
- Сообщения в реальном времени через WebSocket (Socket.IO)
- Индикатор набора текста, статусы прочтения, редактирование и удаление сообщений
- Хранение данных в SQLite

## Стек

- Backend: Python, Flask, Flask-SocketIO
- Frontend: Vanilla JS, HTML, CSS
- База данных: SQLite (`delato.sqlite3`)

## Запуск локально

Требования: Python 3.10+.

```bash
python -m venv .venv
source .venv/bin/activate  # Windows: .venv\Scripts\activate
pip install -r requirements.txt
python app.py
```

После запуска приложение будет доступно по адресу: http://localhost:5000

## Переменные окружения

- `DELATO_SECRET_KEY` — секретный ключ Flask (по умолчанию генерируется случайно при запуске)
- `DELATO_DB` — путь к файлу SQLite (по умолчанию `delato.sqlite3` в корне проекта)

## Структура проекта

```
.
├── app.py            # Backend: API, WebSocket-события, работа с БД
├── index.html        # Разметка интерфейса
├── app.js            # Клиентская логика
├── styles.css        # Стили
├── socket.io.min.js  # Клиент Socket.IO
└── requirements.txt  # Python-зависимости
```

## Примечания

- Проект использует `async_mode="threading"` в Flask-SocketIO и подходит для локального запуска/демо.
- Файл базы данных `delato.sqlite3` создаётся автоматически и не должен коммититься в репозиторий.
