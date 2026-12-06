import sqlite3

DB_PATH = "santa.db"


def get_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    return conn


def init_db():
    conn = get_db()
    cur = conn.cursor()

    cur.execute("""
        CREATE TABLE IF NOT EXISTS users (
            telegram_id INTEGER PRIMARY KEY,
            first_name TEXT NOT NULL,
            username TEXT,
            can_message INTEGER NOT NULL DEFAULT 1
        )
    """)

    cur.execute("""
        CREATE TABLE IF NOT EXISTS rooms (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            code TEXT UNIQUE NOT NULL,
            title TEXT NOT NULL,
            draw_date TEXT NOT NULL,
            exchange_date TEXT NOT NULL,
            budget TEXT NOT NULL,
            theme TEXT DEFAULT '',
            creator_id INTEGER NOT NULL,
            status TEXT NOT NULL DEFAULT 'OPEN',
            reminder_sent INTEGER NOT NULL DEFAULT 0,
            FOREIGN KEY (creator_id) REFERENCES users (telegram_id)
        )
    """)

    cur.execute("""
        CREATE TABLE IF NOT EXISTS participants (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            room_id INTEGER NOT NULL,
            user_id INTEGER NOT NULL,
            anon_number INTEGER NOT NULL,
            want_text TEXT DEFAULT '',
            dont_want_text TEXT DEFAULT '',
            extra_info TEXT DEFAULT '',
            target_user_id INTEGER,
            giver_status TEXT NOT NULL DEFAULT 'в процессе',
            receiver_status TEXT NOT NULL DEFAULT 'ожидаю',
            UNIQUE(room_id, user_id),
            FOREIGN KEY (room_id) REFERENCES rooms (id) ON DELETE CASCADE,
            FOREIGN KEY (user_id) REFERENCES users (telegram_id),
            FOREIGN KEY (target_user_id) REFERENCES users (telegram_id)
        )
    """)

    cur.execute("""
        CREATE TABLE IF NOT EXISTS messages (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            room_id INTEGER NOT NULL,
            sender_id INTEGER NOT NULL,
            receiver_id INTEGER NOT NULL,
            sender_role TEXT NOT NULL,
            text TEXT NOT NULL,
            created_at TEXT NOT NULL,
            FOREIGN KEY (room_id) REFERENCES rooms (id) ON DELETE CASCADE,
            FOREIGN KEY (sender_id) REFERENCES users (telegram_id),
            FOREIGN KEY (receiver_id) REFERENCES users (telegram_id)
        )
    """)

    conn.commit()
    conn.close()