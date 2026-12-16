"""The SQLite storage of one collection job."""
import json
import sqlite3
from datetime import datetime, timezone

from adapters import BY_NAME, PRIMARY

MAX_RETRIES = 3
STATUSES = ('PENDING', 'RUNNING', 'COMPLETED', 'FAILED', 'BLOCKED')


class Store:
    """One database file holds one collection job. Every change is committed immediately."""

    def __init__(self, path):
        self.db = sqlite3.connect(path)
        self.db.row_factory = sqlite3.Row
        self.db.execute('PRAGMA journal_mode=WAL')
        self.db.execute('PRAGMA synchronous=FULL')
        with self.db:
            self.db.execute('CREATE TABLE IF NOT EXISTS job (id INTEGER PRIMARY KEY CHECK (id = 1), source_url TEXT NOT NULL)')
            if 'listing_checked_at' not in {row[1] for row in self.db.execute('PRAGMA table_info(job)')}:
                self.db.execute('ALTER TABLE job ADD COLUMN listing_checked_at TEXT')
            if 'profile' not in {row[1] for row in self.db.execute('PRAGMA table_info(job)')}:
                self.db.execute('ALTER TABLE job ADD COLUMN profile TEXT')  # empty in older jobs, which are the main site's
            # One row once the work page was read, even when it had no summary or keywords: it is read only once.
            self.db.execute('''CREATE TABLE IF NOT EXISTS info (id INTEGER PRIMARY KEY CHECK (id = 1), intro TEXT NOT NULL, keywords TEXT NOT NULL,
                title TEXT NOT NULL DEFAULT '', genres TEXT NOT NULL DEFAULT '[]')''')
            if 'title' not in {row[1] for row in self.db.execute('PRAGMA table_info(info)')}:
                # Saved before the title and genres were read: add them and read the page once more.
                self.db.execute("ALTER TABLE info ADD COLUMN title TEXT NOT NULL DEFAULT ''")
                self.db.execute("ALTER TABLE info ADD COLUMN genres TEXT NOT NULL DEFAULT '[]'")
                self.db.execute('DELETE FROM info')
            self.db.execute(f'''CREATE TABLE IF NOT EXISTS episodes (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                url TEXT NOT NULL UNIQUE,
                href TEXT NOT NULL,
                cid TEXT NOT NULL,
                title TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN {STATUSES}),
                content TEXT,
                retry_count INTEGER NOT NULL DEFAULT 0,
                error TEXT,
                collected_at TEXT,
                CHECK (status != 'COMPLETED' OR (length(title) > 0 AND length(content) > 0 AND collected_at IS NOT NULL)))''')
            if 'ord' not in {row[1] for row in self.db.execute('PRAGMA table_info(episodes)')}:
                self.db.execute('ALTER TABLE episodes ADD COLUMN ord INTEGER')  # the site's episode number, when it gives one

    def bind(self, source_url):
        with self.db:
            self.db.execute('INSERT OR IGNORE INTO job (id, source_url) VALUES (1, ?)', (source_url,))
        if self.db.execute('SELECT source_url FROM job').fetchone()[0] != source_url:
            raise ValueError('이 데이터베이스는 다른 목록 주소의 작업입니다. 다른 --db 파일을 사용하세요.')

    def listing_fresh(self, ttl):
        row = self.db.execute('SELECT listing_checked_at FROM job').fetchone()
        if row is None or not row[0]:
            return False
        age = (datetime.now(timezone.utc) - datetime.fromisoformat(row[0])).total_seconds()
        return 0 <= age < ttl

    def mark_listing(self):
        with self.db:
            self.db.execute('UPDATE job SET listing_checked_at = ?', (datetime.now(timezone.utc).isoformat(timespec='seconds'),))

    def profile(self):
        row = self.db.execute('SELECT profile FROM job').fetchone()
        name = row['profile'] if row else None
        # A name no adapter has was stored by an older version for the main site.
        return name if not name or name in BY_NAME else PRIMARY.name

    def set_profile(self, name):
        with self.db:
            self.db.execute('UPDATE job SET profile = ?', (name,))

    def add(self, episodes):
        with self.db:
            self.db.executemany('INSERT OR IGNORE INTO episodes (url, href, cid, title, ord) VALUES (?, ?, ?, ?, ?)',
                                [(e['link'], e['href'], e['cid'], e['title'].strip(), e.get('order')) for e in episodes])

    def recover(self):
        """A RUNNING row means the last process died mid-task; that attempt counts as a retry."""
        with self.db:
            failed = self.db.execute(
                "UPDATE episodes SET status = 'FAILED', error = 'interrupted too many times' "
                "WHERE status = 'RUNNING' AND retry_count >= ?", (MAX_RETRIES,)).rowcount
            requeued = self.db.execute(
                "UPDATE episodes SET status = 'PENDING', retry_count = retry_count + 1 WHERE status = 'RUNNING'").rowcount
        return requeued, failed

    def unblock(self):
        with self.db:
            # Only a person asks for this. A screen that is still there blocks the run again at its first request.
            return self.db.execute("UPDATE episodes SET status = 'PENDING', error = NULL WHERE status = 'BLOCKED'").rowcount

    def info_known(self):
        return self.db.execute('SELECT 1 FROM info').fetchone() is not None

    def set_info(self, info):
        with self.db:
            self.db.execute('INSERT OR IGNORE INTO info (id, intro, keywords, title, genres) VALUES (1, ?, ?, ?, ?)',
                            (info['intro'], info['keywords'], info.get('title', ''), json.dumps(info.get('genres', []), ensure_ascii=False)))

    def requeue_failed(self, skip):
        """Put FAILED rows not in `skip` back in the queue and return their ids. BLOCKED rows are never touched."""
        ids = [row[0] for row in self.db.execute("SELECT id FROM episodes WHERE status = 'FAILED'") if row[0] not in skip]
        with self.db:
            self.db.executemany("UPDATE episodes SET status = 'PENDING' WHERE id = ?", [(i,) for i in ids])
        return ids

    def next_pending(self):
        return self.db.execute("SELECT * FROM episodes WHERE status = 'PENDING' ORDER BY id LIMIT 1").fetchone()

    def set_status(self, task_id, status, error=None, retry=False):
        with self.db:
            self.db.execute('UPDATE episodes SET status = ?, error = COALESCE(?, error), retry_count = retry_count + ? WHERE id = ?',
                            (status, error, int(retry), task_id))

    def complete(self, task_id, content):
        with self.db:
            self.db.execute("UPDATE episodes SET status = 'COMPLETED', content = ?, error = NULL, collected_at = ? WHERE id = ?",
                            (content, datetime.now(timezone.utc).isoformat(timespec='seconds'), task_id))

    def counts(self):
        found = dict(self.db.execute('SELECT status, COUNT(*) FROM episodes GROUP BY status').fetchall())
        counts = {status.lower(): found.get(status, 0) for status in STATUSES}
        return {'discovered': sum(counts.values()), **counts}

    def close(self):
        self.db.close()
