import asyncio
import hashlib
import hmac
import json
import os
import random
import string
from contextlib import asynccontextmanager
from datetime import datetime
from pathlib import Path
from typing import Optional
from urllib.parse import parse_qsl

from dotenv import load_dotenv
from fastapi import FastAPI, Header, HTTPException, Depends
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from telegram import InlineKeyboardButton, InlineKeyboardMarkup, Update, WebAppInfo
from telegram.error import BadRequest, Forbidden
from telegram.ext import Application, CommandHandler, ChatMemberHandler, ContextTypes
from database import get_db, init_db

load_dotenv()

BOT_TOKEN = os.environ["BOT_TOKEN"]
WEBAPP_URL = os.environ["WEBAPP_URL"]
BASE_DIR = Path(__file__).parent

bot_app = Application.builder().token(BOT_TOKEN).build()
failed_draw_notified = set()


class RoomCreate(BaseModel):
    title: str
    draw_date: str
    exchange_date: str
    budget: str
    theme: str = ""
    want_text: str = ""
    dont_want_text: str = ""
    extra_info: str = ""


class RoomUpdate(BaseModel):
    title: str
    draw_date: str
    exchange_date: str
    budget: str
    theme: str = ""


class JoinRequest(BaseModel):
    want_text: str = ""
    dont_want_text: str = ""
    extra_info: str = ""


class WishlistUpdate(BaseModel):
    want_text: str = ""
    dont_want_text: str = ""
    extra_info: str = ""


class StatusUpdate(BaseModel):
    giver_status: Optional[str] = None
    receiver_status: Optional[str] = None


class ChatMessageCreate(BaseModel):
    text: str


def verify_init_data(init_data: str) -> dict:
    # Проверка HMAC-подписи Telegram WebApp
    parsed = dict(parse_qsl(init_data, keep_blank_values=True))
    received_hash = parsed.pop("hash", None)
    if not received_hash:
        raise HTTPException(status_code=401, detail="Нет подписи initData")

    data_check_string = "\n".join(f"{k}={v}" for k, v in sorted(parsed.items()))
    secret_key = hmac.new(b"WebAppData", BOT_TOKEN.encode(), hashlib.sha256).digest()
    calculated_hash = hmac.new(secret_key, data_check_string.encode(), hashlib.sha256).hexdigest()

    if not hmac.compare_digest(calculated_hash, received_hash):
        raise HTTPException(status_code=401, detail="Неверная подпись Telegram")

    if "user" not in parsed:
        raise HTTPException(status_code=401, detail="Нет данных пользователя")
    return json.loads(parsed["user"])


def get_current_user(x_telegram_init_data: Optional[str] = Header(default=None)):
    if not x_telegram_init_data:
        raise HTTPException(status_code=401, detail="Откройте приложение через Telegram")

    tg_user = verify_init_data(x_telegram_init_data)
    uid = tg_user["id"]
    first_name = tg_user.get("first_name", "Участник")
    username = tg_user.get("username")
    allows_pm = 1 if tg_user.get("allows_write_to_pm") else 0

    conn = get_db()
    cur = conn.cursor()
    existing = cur.execute("SELECT * FROM users WHERE telegram_id = ?", (uid,)).fetchone()

    if existing:
        can_msg = 1 if (existing["can_message"] == 1 or allows_pm == 1) else 0
        cur.execute(
            "UPDATE users SET first_name = ?, username = ?, can_message = ? WHERE telegram_id = ?",
            (first_name, username, can_msg, uid),
        )
    else:
        cur.execute(
            "INSERT INTO users (telegram_id, first_name, username, can_message) VALUES (?, ?, ?, ?)",
            (uid, first_name, username, allows_pm),
        )

    conn.commit()
    user = cur.execute("SELECT * FROM users WHERE telegram_id = ?", (uid,)).fetchone()
    conn.close()
    return dict(user)


async def notify_user(user_id: int, text: str):
    try:
        kb = InlineKeyboardMarkup(
            [[InlineKeyboardButton("Открыть Тайного Санту", web_app=WebAppInfo(url=WEBAPP_URL))]]
        )
        await bot_app.bot.send_message(chat_id=user_id, text=text, reply_markup=kb)
        conn = get_db()
        conn.execute("UPDATE users SET can_message = 1 WHERE telegram_id = ?", (user_id,))
        conn.commit()
        conn.close()
    except (Forbidden, BadRequest):
        conn = get_db()
        conn.execute("UPDATE users SET can_message = 0 WHERE telegram_id = ?", (user_id,))
        conn.commit()
        conn.close()


async def start_cmd(update: Update, context: ContextTypes.DEFAULT_TYPE):
    user = update.effective_user
    if user:
        conn = get_db()
        conn.execute(
            """
            INSERT INTO users (telegram_id, first_name, username, can_message)
            VALUES (?, ?, ?, 1)
            ON CONFLICT(telegram_id) DO UPDATE SET
                first_name = excluded.first_name,
                username = excluded.username,
                can_message = 1
            """,
            (user.id, user.first_name, user.username),
        )
        conn.commit()
        conn.close()

    welcome_text = (
        "Привет! Я бот для организации игры «Тайный Санта».\n\n"
        "Что я умею:\n"
        "• Создавать комнаты с бюджетом, тематикой и датами\n"
        "• Собирать вишлисты и пожелания участников\n"
        "• Проводить случайную жеребьёвку по таймеру или вручную\n"
        "• Связывать Санту и подопечного в анонимном чате\n"
        "• Присылать уведомления об изменениях и напоминать о вручении подарков\n\n"
        "Нажми на кнопку ниже, чтобы открыть приложение:"
    )
    kb = InlineKeyboardMarkup(
        [[InlineKeyboardButton("Открыть приложение", web_app=WebAppInfo(url=WEBAPP_URL))]]
    )
    await update.message.reply_text(welcome_text, reply_markup=kb)

async def on_my_chat_member(update: Update, context: ContextTypes.DEFAULT_TYPE):
    if not update.my_chat_member:
        return
    tg_user = update.my_chat_member.from_user
    new_status = update.my_chat_member.new_chat_member.status
    can_msg = 1 if new_status == "member" else 0
    conn = get_db()
    conn.execute("UPDATE users SET can_message = ? WHERE telegram_id = ?", (can_msg, tg_user.id))
    conn.commit()
    conn.close()

bot_app.add_handler(CommandHandler("start", start_cmd))
bot_app.add_handler(ChatMemberHandler(on_my_chat_member, ChatMemberHandler.MY_CHAT_MEMBER))

bot_app.add_handler(CommandHandler("start", start_cmd))


def make_code() -> str:
    chars = string.ascii_uppercase + string.digits
    return "".join(random.choices(chars, k=6))


def parse_dt(dt_str: str) -> Optional[datetime]:
    try:
        return datetime.fromisoformat(dt_str.replace("Z", ""))
    except ValueError:
        return None


async def execute_draw(room_id: int):
    conn = get_db()
    cur = conn.cursor()
    try:
        cur.execute("BEGIN IMMEDIATE")
        room = cur.execute("SELECT * FROM rooms WHERE id = ?", (room_id,)).fetchone()
        if not room or room["status"] != "OPEN":
            conn.rollback()
            return False

        parts = cur.execute("SELECT * FROM participants WHERE room_id = ?", (room_id,)).fetchall()
        if len(parts) < 3:
            conn.rollback()
            raise HTTPException(status_code=400, detail="Для жеребьёвки нужно минимум 3 участника")

        user_ids = [p["user_id"] for p in parts]
        random.shuffle(user_ids)

        # Замкнутый цикл: каждый дарит следующему в перемешанном списке
        for i in range(len(user_ids)):
            giver = user_ids[i]
            receiver = user_ids[(i + 1) % len(user_ids)]
            cur.execute(
                "UPDATE participants SET target_user_id = ? WHERE room_id = ? AND user_id = ?",
                (receiver, room_id, giver),
            )

        cur.execute("UPDATE rooms SET status = 'DRAWN' WHERE id = ?", (room_id,))
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()

    for uid in user_ids:
        await notify_user(
            uid,
            f"Жеребьёвка в комнате «{room['title']}» прошла! Зайди в приложение, чтобы узнать своего подопечного.",
        )
    return True


async def background_scheduler():
    while True:
        await asyncio.sleep(60)
        now = datetime.now()

        conn = get_db()
        open_rooms = conn.execute("SELECT * FROM rooms WHERE status = 'OPEN'").fetchall()
        drawn_rooms = conn.execute(
            "SELECT * FROM rooms WHERE status = 'DRAWN' AND reminder_sent = 0"
        ).fetchall()
        conn.close()

        for room in open_rooms:
            draw_dt = parse_dt(room["draw_date"])
            if draw_dt and now >= draw_dt:
                conn = get_db()
                count = conn.execute(
                    "SELECT COUNT(*) FROM participants WHERE room_id = ?", (room["id"],)
                ).fetchone()[0]
                conn.close()

                if count >= 3:
                    await execute_draw(room["id"])
                elif room["id"] not in failed_draw_notified:
                    failed_draw_notified.add(room["id"])
                    await notify_user(
                        room["creator_id"],
                        f"Время жеребьёвки в комнате «{room['title']}» наступило, но участников меньше 3. "
                        "Пригласи друзей и запусти жеребьёвку вручную.",
                    )

        for room in drawn_rooms:
            ex_dt = parse_dt(room["exchange_date"])
            if ex_dt and 0 < (ex_dt - now).total_seconds() <= 86400:
                conn = get_db()
                conn.execute("UPDATE rooms SET reminder_sent = 1 WHERE id = ?", (room["id"],))
                pending = conn.execute(
                    "SELECT user_id FROM participants WHERE room_id = ? AND giver_status = 'в процессе'",
                    (room["id"],),
                ).fetchall()
                conn.commit()
                conn.close()

                for row in pending:
                    await notify_user(
                        row["user_id"],
                        f"Напоминание: до вручения подарков в комнате «{room['title']}» осталось меньше суток! "
                        "Не забудь подготовить подарок и обновить статус.",
                    )


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    await bot_app.initialize()
    await bot_app.start()
    await bot_app.updater.start_polling(drop_pending_updates=True)
    scheduler_task = asyncio.create_task(background_scheduler())
    yield
    scheduler_task.cancel()
    await bot_app.updater.stop()
    await bot_app.stop()
    await bot_app.shutdown()


app = FastAPI(lifespan=lifespan)
app.mount("/static", StaticFiles(directory=BASE_DIR / "static"), name="static")


@app.get("/")
def serve_index():
    return FileResponse(
        BASE_DIR / "static" / "index.html",
        headers={"Cache-Control": "no-store"},
    )


@app.get("/api/me")
async def get_me(user=Depends(get_current_user)):
    can_msg = user["can_message"]
    try:
        await bot_app.bot.send_chat_action(chat_id=user["telegram_id"], action="typing")
        if can_msg == 0:
            conn = get_db()
            conn.execute("UPDATE users SET can_message = 1 WHERE telegram_id = ?", (user["telegram_id"],))
            conn.commit()
            conn.close()
            can_msg = 1
    except Exception as e:
        print(f"[ME] Бот недоступен для {user['telegram_id']}: {e}")
        if can_msg == 1:
            conn = get_db()
            conn.execute("UPDATE users SET can_message = 0 WHERE telegram_id = ?", (user["telegram_id"],))
            conn.commit()
            conn.close()
            can_msg = 0

    print(f"[ME] user={user['telegram_id']} can_msg={can_msg}")
    user_data = dict(user)
    user_data["can_message"] = can_msg
    bot_info = await bot_app.bot.get_me()
    return {"user": user_data, "bot_username": bot_info.username}


@app.post("/api/write-access")
def api_write_access(x_telegram_init_data: Optional[str] = Header(default=None)):
    user = get_current_user(x_telegram_init_data)
    conn = get_db()
    conn.execute("UPDATE users SET can_message = 1 WHERE telegram_id = ?", (user["telegram_id"],))
    conn.commit()
    conn.close()
    return {"ok": True}


@app.post("/api/rooms")
def api_create_room(data: RoomCreate, x_telegram_init_data: Optional[str] = Header(default=None)):
    user = get_current_user(x_telegram_init_data)
    conn = get_db()
    cur = conn.cursor()

    code = make_code()
    while cur.execute("SELECT 1 FROM rooms WHERE code = ?", (code,)).fetchone():
        code = make_code()

    cur.execute(
        """
        INSERT INTO rooms (code, title, draw_date, exchange_date, budget, theme, creator_id)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        (
            code,
            data.title.strip(),
            data.draw_date,
            data.exchange_date,
            data.budget.strip(),
            data.theme.strip(),
            user["telegram_id"],
        ),
    )
    room_id = cur.lastrowid

    cur.execute(
        """
        INSERT INTO participants (room_id, user_id, anon_number, want_text, dont_want_text, extra_info)
        VALUES (?, ?, 1, ?, ?, ?)
        """,
        (
            room_id,
            user["telegram_id"],
            data.want_text.strip(),
            data.dont_want_text.strip(),
            data.extra_info.strip(),
        ),
    )
    conn.commit()
    conn.close()
    return {"code": code, "room_id": room_id}


@app.get("/api/rooms/preview/{code}")
def api_preview_room(code: str, x_telegram_init_data: Optional[str] = Header(default=None)):
    user = get_current_user(x_telegram_init_data)
    conn = get_db()
    room = conn.execute("SELECT * FROM rooms WHERE code = ?", (code.strip().upper(),)).fetchone()
    if not room:
        conn.close()
        raise HTTPException(status_code=404, detail="Комната с таким кодом не найдена")

    already = conn.execute(
        "SELECT 1 FROM participants WHERE room_id = ? AND user_id = ?",
        (room["id"], user["telegram_id"]),
    ).fetchone()
    conn.close()

    if room["status"] != "OPEN" and not already:
        raise HTTPException(status_code=400, detail="Жеребьёвка уже прошла, вход закрыт")

    return {
        "id": room["id"],
        "code": room["code"],
        "title": room["title"],
        "draw_date": room["draw_date"],
        "exchange_date": room["exchange_date"],
        "budget": room["budget"],
        "theme": room["theme"],
        "status": room["status"],
        "already_joined": bool(already),
    }


@app.post("/api/rooms/{code}/join")
async def api_join_room(code: str, data: JoinRequest, x_telegram_init_data: Optional[str] = Header(default=None)):
    user = get_current_user(x_telegram_init_data)
    conn = get_db()
    cur = conn.cursor()

    room = cur.execute("SELECT * FROM rooms WHERE code = ?", (code.strip().upper(),)).fetchone()
    if not room:
        conn.close()
        raise HTTPException(status_code=404, detail="Комната не найдена")

    existing = cur.execute(
        "SELECT * FROM participants WHERE room_id = ? AND user_id = ?",
        (room["id"], user["telegram_id"]),
    ).fetchone()

    if existing:
        conn.close()
        return {"ok": True, "already_joined": True}

    if room["status"] != "OPEN":
        conn.close()
        raise HTTPException(status_code=400, detail="Жеребьёвка уже прошла, вход закрыт")

    max_num = cur.execute(
        "SELECT COALESCE(MAX(anon_number), 0) FROM participants WHERE room_id = ?",
        (room["id"],),
    ).fetchone()[0]
    new_num = max_num + 1

    cur.execute(
        """
        INSERT INTO participants (room_id, user_id, anon_number, want_text, dont_want_text, extra_info)
        VALUES (?, ?, ?, ?, ?, ?)
        """,
        (
            room["id"],
            user["telegram_id"],
            new_num,
            data.want_text.strip(),
            data.dont_want_text.strip(),
            data.extra_info.strip(),
        ),
    )
    conn.commit()
    conn.close()

    if room["creator_id"] != user["telegram_id"]:
        await notify_user(
            room["creator_id"],
            f"В комнату «{room['title']}» вступил новый участник (Участник {new_num}).",
        )

    return {"ok": True, "already_joined": False}


@app.get("/api/my-rooms")
def api_my_rooms(x_telegram_init_data: Optional[str] = Header(default=None)):
    user = get_current_user(x_telegram_init_data)
    uid = user["telegram_id"]
    conn = get_db()

    created_rows = conn.execute(
        "SELECT * FROM rooms WHERE creator_id = ? ORDER BY id DESC", (uid,)
    ).fetchall()

    created_list = []
    for r in created_rows:
        r_dict = dict(r)
        parts = conn.execute(
            """
            SELECT anon_number, giver_status, receiver_status
            FROM participants
            WHERE room_id = ?
            ORDER BY anon_number ASC
            """,
            (r["id"],),
        ).fetchall()
        r_dict["participants"] = [dict(p) for p in parts]
        created_list.append(r_dict)

    joined_rows = conn.execute(
        """
        SELECT r.*, p.anon_number, p.want_text, p.dont_want_text, p.extra_info,
               p.target_user_id, p.giver_status, p.receiver_status
        FROM rooms r
        JOIN participants p ON p.room_id = r.id
        WHERE p.user_id = ?
        ORDER BY r.id DESC
        """,
        (uid,),
    ).fetchall()

    joined_list = []
    for row in joined_rows:
        item = dict(row)
        ward_id = item.pop("target_user_id")
        item["ward"] = None

        if item["status"] in ("DRAWN", "FINISHED") and ward_id:
            ward_row = conn.execute(
                """
                SELECT u.first_name, u.username, p.want_text, p.dont_want_text, p.extra_info
                FROM participants p
                JOIN users u ON u.telegram_id = p.user_id
                WHERE p.room_id = ? AND p.user_id = ?
                """,
                (item["id"], ward_id),
            ).fetchone()
            if ward_row:
                item["ward"] = dict(ward_row)

        joined_list.append(item)

    conn.close()
    return {"created": created_list, "joined": joined_list}


@app.put("/api/rooms/{code}")
async def api_update_room(code: str, data: RoomUpdate, x_telegram_init_data: Optional[str] = Header(default=None)):
    user = get_current_user(x_telegram_init_data)
    conn = get_db()
    room = conn.execute("SELECT * FROM rooms WHERE code = ?", (code.upper(),)).fetchone()

    if not room or room["creator_id"] != user["telegram_id"]:
        conn.close()
        raise HTTPException(status_code=403, detail="Нет прав на изменение комнаты")
    if room["status"] != "OPEN":
        conn.close()
        raise HTTPException(status_code=400, detail="Нельзя менять параметры после жеребьёвки")

    new_title = data.title.strip()
    new_budget = data.budget.strip()
    new_theme = data.theme.strip()

    conn.execute(
        """
        UPDATE rooms
        SET title = ?, draw_date = ?, exchange_date = ?, budget = ?, theme = ?
        WHERE id = ?
        """,
        (new_title, data.draw_date, data.exchange_date, new_budget, new_theme, room["id"]),
    )
    members = conn.execute(
        "SELECT user_id FROM participants WHERE room_id = ? AND user_id != ?",
        (room["id"], user["telegram_id"]),
    ).fetchall()
    conn.commit()
    conn.close()

    failed_draw_notified.discard(room["id"])

    theme_text = f"\nТематика: {new_theme}" if new_theme else ""
    msg = (
        f"Организатор обновил условия комнаты «{new_title}»:\n"
        f"Бюджет: {new_budget}{theme_text}\n"
        f"Жеребьёвка: {data.draw_date.replace('T', ' ')}\n"
        f"Вручение: {data.exchange_date.replace('T', ' ')}"
    )
    for m in members:
        await notify_user(m["user_id"], msg)

    return {"ok": True}


@app.delete("/api/rooms/{code}")
async def api_delete_room(code: str, x_telegram_init_data: Optional[str] = Header(default=None)):
    user = get_current_user(x_telegram_init_data)
    conn = get_db()
    room = conn.execute("SELECT * FROM rooms WHERE code = ?", (code.upper(),)).fetchone()

    if not room or room["creator_id"] != user["telegram_id"]:
        conn.close()
        raise HTTPException(status_code=403, detail="Нет прав на удаление комнаты")

    members = conn.execute(
        "SELECT user_id FROM participants WHERE room_id = ? AND user_id != ?",
        (room["id"], user["telegram_id"]),
    ).fetchall()

    conn.execute("DELETE FROM rooms WHERE id = ?", (room["id"],))
    conn.commit()
    conn.close()

    for m in members:
        await notify_user(m["user_id"], f"Организатор удалил комнату «{room['title']}».")
    return {"ok": True}


@app.put("/api/rooms/{code}/wishlist")
async def api_update_wishlist(code: str, data: WishlistUpdate, x_telegram_init_data: Optional[str] = Header(default=None)):
    user = get_current_user(x_telegram_init_data)
    conn = get_db()
    room = conn.execute("SELECT * FROM rooms WHERE code = ?", (code.upper(),)).fetchone()
    if not room:
        conn.close()
        raise HTTPException(status_code=404, detail="Комната не найдена")

    conn.execute(
        """
        UPDATE participants
        SET want_text = ?, dont_want_text = ?, extra_info = ?
        WHERE room_id = ? AND user_id = ?
        """,
        (
            data.want_text.strip(),
            data.dont_want_text.strip(),
            data.extra_info.strip(),
            room["id"],
            user["telegram_id"],
        ),
    )

    santa_id = None
    if room["status"] in ("DRAWN", "FINISHED"):
        santa_row = conn.execute(
            "SELECT user_id FROM participants WHERE room_id = ? AND target_user_id = ?",
            (room["id"], user["telegram_id"]),
        ).fetchone()
        if santa_row:
            santa_id = santa_row["user_id"]

    conn.commit()
    conn.close()

    if santa_id:
        await notify_user(
            santa_id,
            f"Ваш подопечный в комнате «{room['title']}» обновил пожелания к подарку! "
            "Откройте приложение, чтобы посмотреть изменения.",
        )

    return {"ok": True}


@app.put("/api/rooms/{code}/status")
async def api_update_status(code: str, data: StatusUpdate, x_telegram_init_data: Optional[str] = Header(default=None)):
    user = get_current_user(x_telegram_init_data)
    allowed_giver = {"в процессе", "готов", "подарил"}
    allowed_receiver = {"ожидаю", "получил"}

    if data.giver_status and data.giver_status not in allowed_giver:
        raise HTTPException(status_code=400, detail="Некорректный статус подарка")
    if data.receiver_status and data.receiver_status not in allowed_receiver:
        raise HTTPException(status_code=400, detail="Некорректный статус получения")

    conn = get_db()
    room = conn.execute("SELECT * FROM rooms WHERE code = ?", (code.upper(),)).fetchone()
    if not room:
        conn.close()
        raise HTTPException(status_code=404, detail="Комната не найдена")

    ward_id = None
    if data.giver_status:
        conn.execute(
            "UPDATE participants SET giver_status = ? WHERE room_id = ? AND user_id = ?",
            (data.giver_status, room["id"], user["telegram_id"]),
        )
        if data.giver_status == "подарил" and room["status"] in ("DRAWN", "FINISHED"):
            row = conn.execute(
                "SELECT target_user_id FROM participants WHERE room_id = ? AND user_id = ?",
                (room["id"], user["telegram_id"]),
            ).fetchone()
            if row:
                ward_id = row["target_user_id"]

    if data.receiver_status:
        conn.execute(
            "UPDATE participants SET receiver_status = ? WHERE room_id = ? AND user_id = ?",
            (data.receiver_status, room["id"], user["telegram_id"]),
        )

    conn.commit()
    conn.close()

    if ward_id:
        await notify_user(
            ward_id,
            f"Ваш Тайный Санта в комнате «{room['title']}» отметил, что подарок уже подарен!",
        )

    return {"ok": True}


@app.post("/api/rooms/{code}/draw")
async def api_manual_draw(code: str, x_telegram_init_data: Optional[str] = Header(default=None)):
    user = get_current_user(x_telegram_init_data)
    conn = get_db()
    room = conn.execute("SELECT * FROM rooms WHERE code = ?", (code.upper(),)).fetchone()
    conn.close()

    if not room or room["creator_id"] != user["telegram_id"]:
        raise HTTPException(status_code=403, detail="Запустить жеребьёвку может только организатор")
    if room["status"] != "OPEN":
        raise HTTPException(status_code=400, detail="Жеребьёвка уже проведена")

    await execute_draw(room["id"])
    return {"ok": True}


@app.get("/api/chats")
def api_chats(x_telegram_init_data: Optional[str] = Header(default=None)):
    user = get_current_user(x_telegram_init_data)
    conn = get_db()
    rooms = conn.execute(
        """
        SELECT r.id, r.title
        FROM rooms r
        JOIN participants p ON p.room_id = r.id
        WHERE p.user_id = ? AND r.status IN ('DRAWN', 'FINISHED')
        ORDER BY r.id DESC
        """,
        (user["telegram_id"],),
    ).fetchall()
    conn.close()

    dialogs = []
    for r in rooms:
        dialogs.append({
            "room_id": r["id"],
            "room_title": r["title"],
            "chat_type": "my_santa",
            "title": f"Мой Санта · {r['title']}",
        })
        dialogs.append({
            "room_id": r["id"],
            "room_title": r["title"],
            "chat_type": "my_ward",
            "title": f"Мой подопечный · {r['title']}",
        })
    return dialogs


def resolve_chat_partner(conn, room_id: int, user_id: int, chat_type: str):
    room = conn.execute("SELECT * FROM rooms WHERE id = ?", (room_id,)).fetchone()
    if not room or room["status"] not in ("DRAWN", "FINISHED"):
        raise HTTPException(status_code=400, detail="Чат доступен только после жеребьёвки")

    if chat_type == "my_ward":
        me_part = conn.execute(
            "SELECT target_user_id FROM participants WHERE room_id = ? AND user_id = ?",
            (room_id, user_id),
        ).fetchone()
        if not me_part or not me_part["target_user_id"]:
            raise HTTPException(status_code=404, detail="Подопечный не найден")
        return room, me_part["target_user_id"], "SANTA", "WARD"

    if chat_type == "my_santa":
        santa_part = conn.execute(
            "SELECT user_id FROM participants WHERE room_id = ? AND target_user_id = ?",
            (room_id, user_id),
        ).fetchone()
        if not santa_part:
            raise HTTPException(status_code=404, detail="Санта не найден")
        return room, santa_part["user_id"], "WARD", "SANTA"

    raise HTTPException(status_code=400, detail="Неизвестный тип чата")


@app.get("/api/chats/{room_id}/{chat_type}")
def api_get_messages(room_id: int, chat_type: str, x_telegram_init_data: Optional[str] = Header(default=None)):
    user = get_current_user(x_telegram_init_data)
    uid = user["telegram_id"]
    conn = get_db()
    _, partner_id, my_role, partner_role = resolve_chat_partner(conn, room_id, uid, chat_type)

    rows = conn.execute(
        """
        SELECT id, sender_id, text, created_at
        FROM messages
        WHERE room_id = ? AND (
            (sender_id = ? AND receiver_id = ? AND sender_role = ?)
            OR
            (sender_id = ? AND receiver_id = ? AND sender_role = ?)
        )
        ORDER BY id ASC
        """,
        (room_id, uid, partner_id, my_role, partner_id, uid, partner_role),
    ).fetchall()
    conn.close()

    return [
        {
            "id": r["id"],
            "text": r["text"],
            "created_at": r["created_at"],
            "is_mine": r["sender_id"] == uid,
        }
        for r in rows
    ]


@app.post("/api/chats/{room_id}/{chat_type}")
async def api_send_message(
    room_id: int,
    chat_type: str,
    data: ChatMessageCreate,
    x_telegram_init_data: Optional[str] = Header(default=None),
):
    text = data.text.strip()
    if not text:
        raise HTTPException(status_code=400, detail="Пустое сообщение")

    user = get_current_user(x_telegram_init_data)
    uid = user["telegram_id"]
    conn = get_db()
    room, partner_id, my_role, _ = resolve_chat_partner(conn, room_id, uid, chat_type)

    now_str = datetime.now().strftime("%H:%M")
    conn.execute(
        """
        INSERT INTO messages (room_id, sender_id, receiver_id, sender_role, text, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
        """,
        (room_id, uid, partner_id, my_role, text, now_str),
    )
    conn.commit()
    conn.close()

    who = "твоего Тайного Санты" if my_role == "SANTA" else "твоего подопечного"
    await notify_user(partner_id, f"Новое сообщение от {who} в комнате «{room['title']}»:\n{text}")
    return {"ok": True}