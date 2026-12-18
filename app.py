from __future__ import annotations

import hashlib
import os
import secrets
import sqlite3
import time
from pathlib import Path
from typing import Any

from flask import Flask, jsonify, request, send_from_directory
from flask_socketio import SocketIO, emit, join_room

BASE_DIR = Path(__file__).resolve().parent
DB_PATH = Path(os.environ.get("DELATO_DB", BASE_DIR / "delato.sqlite3"))
SESSION_TTL = 7 * 24 * 60 * 60
PBKDF2_ROUNDS = 200_000

app = Flask(__name__, static_folder=None)
app.config["SECRET_KEY"] = os.environ.get("DELATO_SECRET_KEY", secrets.token_hex(32))
socketio = SocketIO(app, async_mode="threading", cors_allowed_origins="*")

online_sockets: dict[int, set[str]] = {}
socket_users: dict[str, int] = {}


def db() -> sqlite3.Connection:
    connection = sqlite3.connect(DB_PATH, timeout=10)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    return connection


def init_db() -> None:
    with db() as connection:
        connection.executescript(
            """
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                email TEXT NOT NULL UNIQUE,
                name TEXT NOT NULL,
                handle TEXT NOT NULL UNIQUE,
                bio TEXT NOT NULL DEFAULT '',
                password_salt TEXT NOT NULL,
                password_hash TEXT NOT NULL,
                created_at INTEGER NOT NULL,
                last_seen_at INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE IF NOT EXISTS sessions (
                token_hash TEXT PRIMARY KEY,
                user_id INTEGER NOT NULL,
                expires_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS messages (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                sender_user_id INTEGER NOT NULL,
                recipient_user_id INTEGER NOT NULL,
                text TEXT NOT NULL,
                created_at INTEGER NOT NULL,
                read_at INTEGER,
                edited_at INTEGER,
                deleted_at INTEGER
            );
            CREATE INDEX IF NOT EXISTS idx_messages_pair
                ON messages(sender_user_id, recipient_user_id, created_at);
            CREATE INDEX IF NOT EXISTS idx_messages_recipient
                ON messages(recipient_user_id, sender_user_id, created_at);
            """
        )


def now_ms() -> int:
    return int(time.time() * 1000)


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def hash_password(password: str, salt: bytes) -> str:
    return hashlib.pbkdf2_hmac(
        "sha256", password.encode("utf-8"), salt, PBKDF2_ROUNDS
    ).hex()


def make_password(password: str) -> tuple[str, str]:
    salt = secrets.token_hex(16)
    return salt, hash_password(password, bytes.fromhex(salt))


def create_session(user_id: int) -> str:
    token = secrets.token_urlsafe(32)
    with db() as connection:
        connection.execute(
            "INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)",
            (token_hash(token), user_id, int(time.time()) + SESSION_TTL),
        )
    return token


def user_from_token(token: str) -> dict[str, Any] | None:
    if not token:
        return None
    with db() as connection:
        row = connection.execute(
            """
            SELECT u.* FROM sessions s
            JOIN users u ON u.id = s.user_id
            WHERE s.token_hash = ? AND s.expires_at > ?
            """,
            (token_hash(token), int(time.time())),
        ).fetchone()
    return dict(row) if row is not None else None


def current_user() -> dict[str, Any] | None:
    header = request.headers.get("Authorization", "")
    token = header[7:].strip() if header.startswith("Bearer ") else ""
    return user_from_token(token)


def public_user(user: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": user["id"],
        "name": user["name"],
        "handle": user["handle"],
        "bio": user.get("bio", ""),
        "joined": user.get("created_at", 0),
    }


def normalize_handle(value: str) -> str:
    return value.strip().lstrip("@").lower()


def profile_error(name: str, handle: str, bio: str) -> str | None:
    if not 1 <= len(name) <= 80:
        return "Имя должно содержать от 1 до 80 символов"
    if not 3 <= len(handle) <= 20 or any(
        char not in "abcdefghijklmnopqrstuvwxyz0123456789_" for char in handle
    ):
        return "Юзернейм: 3–20 символов, латиница, цифры и подчёркивание"
    if len(bio) > 300:
        return "Описание должно содержать не более 300 символов"
    return None


def message_data(row: sqlite3.Row, self_id: int) -> dict[str, Any]:
    deleted = row["deleted_at"] is not None
    return {
        "id": row["id"],
        "sender_id": row["sender_user_id"],
        "recipient_id": row["recipient_user_id"],
        "text": "" if deleted else row["text"],
        "deleted": deleted,
        "created_at": row["created_at"],
        "read_at": row["read_at"],
        "edited_at": row["edited_at"],
        "mine": row["sender_user_id"] == self_id,
    }


def api_error(message: str, status: int) -> tuple[Any, int]:
    return jsonify({"error": message}), status


@app.get("/")
def index() -> Any:
    return send_from_directory(BASE_DIR, "index.html")


@app.get("/app.js")
def app_js() -> Any:
    return send_from_directory(BASE_DIR, "app.js")


@app.get("/styles.css")
def styles_css() -> Any:
    return send_from_directory(BASE_DIR, "styles.css")


@app.get("/socket.io.min.js")
def socket_io_js() -> Any:
    return send_from_directory(BASE_DIR, "socket.io.min.js")


@app.post("/api/register")
def register() -> Any:
    data = request.get_json(silent=True) or {}
    email = str(data.get("email", "")).strip().lower()
    name = str(data.get("name", "")).strip()
    handle = normalize_handle(str(data.get("handle", "")))
    bio = str(data.get("bio", "")).strip()
    password = str(data.get("password", ""))

    if not email or "@" not in email:
        return api_error("Введите корректный email", 400)
    error = profile_error(name, handle, bio)
    if error is not None:
        return api_error(error, 400)
    if len(password) < 4:
        return api_error("Пароль должен содержать не менее 4 символов", 400)

    salt, digest = make_password(password)
    created_at = now_ms()
    try:
        with db() as connection:
            cursor = connection.execute(
                """
                INSERT INTO users
                    (email, name, handle, bio, password_salt, password_hash,
                     created_at, last_seen_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (email, name, handle, bio, salt, digest, created_at, created_at),
            )
            user_id = cursor.lastrowid
    except sqlite3.IntegrityError:
        return api_error("Email или юзернейм уже занят", 409)

    token = create_session(int(user_id))
    user = {
        "id": user_id,
        "name": name,
        "handle": handle,
        "bio": bio,
        "created_at": created_at,
    }
    return jsonify({"token": token, "user": public_user(user)}), 201


@app.post("/api/login")
def login() -> Any:
    data = request.get_json(silent=True) or {}
    email = str(data.get("email", "")).strip().lower()
    password = str(data.get("password", ""))

    with db() as connection:
        row = connection.execute(
            "SELECT * FROM users WHERE email = ?", (email,)
        ).fetchone()

    if row is None or hash_password(password, bytes.fromhex(row["password_salt"])) != row[
        "password_hash"
    ]:
        return api_error("Неверный email или пароль", 401)

    seen_at = now_ms()
    with db() as connection:
        connection.execute(
            "UPDATE users SET last_seen_at = ? WHERE id = ?", (seen_at, row["id"])
        )

    user = dict(row)
    user["last_seen_at"] = seen_at
    return jsonify({"token": create_session(row["id"]), "user": public_user(user)})


@app.post("/api/logout")
def logout() -> Any:
    user = current_user()
    if user is None:
        return api_error("Не авторизован", 401)
    header = request.headers.get("Authorization", "")
    token = header[7:].strip()
    with db() as connection:
        connection.execute("DELETE FROM sessions WHERE token_hash = ?", (token_hash(token),))
    return jsonify({"ok": True})


@app.get("/api/me")
def me() -> Any:
    user = current_user()
    return jsonify({"user": public_user(user) if user is not None else None})


@app.patch("/api/profile")
def update_profile() -> Any:
    user = current_user()
    if user is None:
        return api_error("Не авторизован", 401)

    data = request.get_json(silent=True) or {}
    name = str(data.get("name", "")).strip()
    handle = normalize_handle(str(data.get("handle", "")))
    bio = str(data.get("bio", "")).strip()
    error = profile_error(name, handle, bio)
    if error is not None:
        return api_error(error, 400)

    try:
        with db() as connection:
            connection.execute(
                "UPDATE users SET name = ?, handle = ?, bio = ? WHERE id = ?",
                (name, handle, bio, user["id"]),
            )
            row = connection.execute(
                "SELECT * FROM users WHERE id = ?", (user["id"],)
            ).fetchone()
    except sqlite3.IntegrityError:
        return api_error("Юзернейм уже занят", 409)
    return jsonify({"user": public_user(dict(row))})


@app.get("/api/profile/<int:user_id>")
def profile(user_id: int) -> Any:
    if current_user() is None:
        return api_error("Не авторизован", 401)
    with db() as connection:
        row = connection.execute(
            "SELECT id, name, handle, bio, created_at, last_seen_at FROM users WHERE id = ?",
            (user_id,),
        ).fetchone()
    if row is None:
        return api_error("Профиль не найден", 404)

    data = public_user(dict(row))
    online = user_id in online_sockets and bool(online_sockets[user_id])
    data["online"] = online
    data["status"] = "в сети" if online else "не в сети"
    return jsonify(data)


@app.get("/api/users")
def users() -> Any:
    user = current_user()
    if user is None:
        return api_error("Не авторизован", 401)

    query = request.args.get("q", "").strip().lower().lstrip("@")
    with db() as connection:
        rows = connection.execute(
            "SELECT id, name, handle, bio, created_at, last_seen_at FROM users WHERE id != ? ORDER BY name",
            (user["id"],),
        ).fetchall()
        result = []
        for row in rows:
            if query and query not in row["name"].lower() and query not in row["handle"].lower():
                continue
            unread = connection.execute(
                """
                SELECT COUNT(*) FROM messages
                WHERE sender_user_id = ? AND recipient_user_id = ?
                  AND read_at IS NULL AND deleted_at IS NULL
                """,
                (row["id"], user["id"]),
            ).fetchone()[0]
            online = row["id"] in online_sockets and bool(online_sockets[row["id"]])
            result.append(
                {
                    "id": row["id"],
                    "name": row["name"],
                    "handle": row["handle"],
                    "bio": row["bio"],
                    "joined": row["created_at"],
                    "online": online,
                    "status": "в сети" if online else "не в сети",
                    "last_seen_at": row["last_seen_at"],
                    "unread": unread,
                }
            )
    return jsonify(result)


@app.get("/api/messages")
def messages() -> Any:
    user = current_user()
    if user is None:
        return api_error("Не авторизован", 401)

    try:
        peer_id = int(request.args.get("peer_id", "0"))
    except ValueError:
        return api_error("Некорректный пользователь", 400)

    with db() as connection:
        peer = connection.execute("SELECT id FROM users WHERE id = ?", (peer_id,)).fetchone()
        if peer is None:
            return api_error("Пользователь не найден", 404)
        rows = connection.execute(
            """
            SELECT * FROM messages
            WHERE (sender_user_id = ? AND recipient_user_id = ?)
               OR (sender_user_id = ? AND recipient_user_id = ?)
            ORDER BY created_at, id
            LIMIT 300
            """,
            (user["id"], peer_id, peer_id, user["id"]),
        ).fetchall()
    return jsonify([message_data(row, user["id"]) for row in rows])


@app.post("/api/messages")
def send_message() -> Any:
    user = current_user()
    if user is None:
        return api_error("Не авторизован", 401)

    data = request.get_json(silent=True) or {}
    try:
        peer_id = int(data.get("peer_id", 0))
    except (TypeError, ValueError):
        return api_error("Некорректный пользователь", 400)
    text = str(data.get("text", "")).strip()
    if not peer_id or not text or len(text) > 4000:
        return api_error("Сообщение должно содержать от 1 до 4000 символов", 400)

    created_at = now_ms()
    with db() as connection:
        peer = connection.execute("SELECT id FROM users WHERE id = ?", (peer_id,)).fetchone()
        if peer is None:
            return api_error("Пользователь не найден", 404)
        cursor = connection.execute(
            """
            INSERT INTO messages
                (sender_user_id, recipient_user_id, text, created_at)
            VALUES (?, ?, ?, ?)
            """,
            (user["id"], peer_id, text, created_at),
        )
        row = connection.execute(
            "SELECT * FROM messages WHERE id = ?", (cursor.lastrowid,)
        ).fetchone()

    payload = message_data(row, user["id"])
    socketio.emit("message", payload, room=f"user:{peer_id}")
    return jsonify(payload), 201


@app.post("/api/messages/read")
def read_messages() -> Any:
    user = current_user()
    if user is None:
        return api_error("Не авторизован", 401)

    data = request.get_json(silent=True) or {}
    try:
        peer_id = int(data.get("peer_id", 0))
    except (TypeError, ValueError):
        return api_error("Некорректный пользователь", 400)

    read_at = now_ms()
    with db() as connection:
        connection.execute(
            """
            UPDATE messages SET read_at = ?
            WHERE sender_user_id = ? AND recipient_user_id = ?
              AND read_at IS NULL AND deleted_at IS NULL
            """,
            (read_at, peer_id, user["id"]),
        )
    socketio.emit("message_read", {"peer_id": user["id"], "read_at": read_at}, room=f"user:{peer_id}")
    return jsonify({"ok": True, "read_at": read_at})


@app.post("/api/messages/<int:message_id>/edit")
def edit_message(message_id: int) -> Any:
    user = current_user()
    if user is None:
        return api_error("Не авторизован", 401)

    data = request.get_json(silent=True) or {}
    text = str(data.get("text", "")).strip()
    if not text or len(text) > 4000:
        return api_error("Сообщение должно содержать от 1 до 4000 символов", 400)

    edited_at = now_ms()
    with db() as connection:
        row = connection.execute(
            "SELECT * FROM messages WHERE id = ?", (message_id,)
        ).fetchone()
        if row is None or row["sender_user_id"] != user["id"] or row["deleted_at"] is not None:
            return api_error("Сообщение недоступно для изменения", 403)
        connection.execute(
            "UPDATE messages SET text = ?, edited_at = ? WHERE id = ?",
            (text, edited_at, message_id),
        )
        updated = connection.execute(
            "SELECT * FROM messages WHERE id = ?", (message_id,)
        ).fetchone()

    payload = message_data(updated, user["id"])
    socketio.emit("message_edited", payload, room=f"user:{updated['recipient_user_id']}")
    return jsonify(payload)


@app.delete("/api/messages/<int:message_id>")
def delete_message(message_id: int) -> Any:
    user = current_user()
    if user is None:
        return api_error("Не авторизован", 401)

    deleted_at = now_ms()
    with db() as connection:
        row = connection.execute(
            "SELECT * FROM messages WHERE id = ?", (message_id,)
        ).fetchone()
        if row is None or user["id"] not in (row["sender_user_id"], row["recipient_user_id"]):
            return api_error("Сообщение не найдено", 404)
        connection.execute("UPDATE messages SET deleted_at = ? WHERE id = ?", (deleted_at, message_id))
        updated = connection.execute(
            "SELECT * FROM messages WHERE id = ?", (message_id,)
        ).fetchone()

    payload = message_data(updated, user["id"])
    socketio.emit(
        "message_deleted", payload, room=f"user:{updated['recipient_user_id']}"
    )
    return jsonify(payload)


@socketio.on("join")
def handle_join(data: dict[str, Any]) -> None:
    user = user_from_token(str(data.get("token", ""))) if isinstance(data, dict) else None
    if user is None:
        emit("unauthorized")
        return
    sid = request.sid
    socket_users[sid] = user["id"]
    online_sockets.setdefault(user["id"], set()).add(sid)
    join_room(f"user:{user['id']}")
    with db() as connection:
        connection.execute(
            "UPDATE users SET last_seen_at = ? WHERE id = ?", (now_ms(), user["id"])
        )
    emit("presence", {"user_id": user["id"], "online": True}, broadcast=True)


@socketio.on("typing")
def handle_typing(data: dict[str, Any]) -> None:
    sender_id = socket_users.get(request.sid)
    if sender_id is None or not isinstance(data, dict):
        return
    try:
        peer_id = int(data.get("peer_id", 0))
    except (TypeError, ValueError):
        return
    if not peer_id:
        return
    emit(
        "typing",
        {"user_id": sender_id, "peer_id": peer_id, "typing": bool(data.get("typing"))},
        room=f"user:{peer_id}",
    )


@socketio.on("disconnect")
def handle_disconnect() -> None:
    sid = request.sid
    user_id = socket_users.pop(sid, None)
    if user_id is None:
        return
    sockets = online_sockets.get(user_id, set())
    sockets.discard(sid)
    if not sockets:
        online_sockets.pop(user_id, None)
        with db() as connection:
            connection.execute(
                "UPDATE users SET last_seen_at = ? WHERE id = ?", (now_ms(), user_id)
            )
        emit("presence", {"user_id": user_id, "online": False}, broadcast=True)


init_db()

if __name__ == "__main__":
    socketio.run(app, host="0.0.0.0", port=5000, debug=True)
