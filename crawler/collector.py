"""Resumable, SQLite-backed episode collection built on crawler.py's guarded browser."""
import argparse
import csv
import json
import logging
import os
import random
import signal
import sqlite3
import sys
import threading
import time
from contextlib import ExitStack, contextmanager
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlsplit

try:
    import fcntl
except ImportError:  # pragma: no cover - the collector supports macOS and Linux only
    fcntl = None

import crawler
from crawler import CrawlError

MAX_EPISODES = 1000
MAX_RETRIES = 3
BACKOFF_SECONDS = 2  # 2, 4, 8, each stretched by up to JITTER
JITTER = 0.5
DEFENDER_RETRIES = 2  # a /defender redirect may be a site glitch: wait and look again this many times, then stop
DEFENDER_WAIT = (120, 240)
LISTING_TTL = 3600  # a listing read this recently is not scrolled again
MAX_RETRY_AFTER = 60  # a longer request from the site is not waited out inside a run
PACE_SECONDS = (5, 20)  # random pause before each episode request
MAX_CONSECUTIVE_FAILURES = 3
VISIT_TIMEOUT = 60
LISTING_TIMEOUT = 240  # scrolling a lazy list takes longer than one visit
RESTRICTIONS = ('access_denied', 'destination_denied', 'anti_bot', 'captcha_required')
STATUSES = ('PENDING', 'RUNNING', 'COMPLETED', 'FAILED', 'BLOCKED')
EXPORT_FIELDS = ('id', 'cid', 'title', 'url', 'href', 'content', 'collected_at')
log = logging.getLogger('collector')


def retry_delay(attempt, retry_after=None):
    """Seconds to wait before a retry: jittered backoff, raised to the site's Retry-After. None when the site asks for too long."""
    if retry_after and retry_after > MAX_RETRY_AFTER:
        return None
    return max(BACKOFF_SECONDS * 2 ** attempt * random.uniform(1, 1 + JITTER), retry_after or 0)


def event(name, level=logging.INFO, **fields):
    # Never pass URLs or headers here: query strings may carry access tokens.
    # The one exception is the masked entry for a refused response, written by diagnostics.py.
    log.log(level, name, extra={'fields': fields})


def blocked_message(message):
    """The error kept for a block, ending with the moment it happened in this computer's local time."""
    return f'{message} (차단 시각 {datetime.now():%Y-%m-%d %H:%M})'


class JsonFormatter(logging.Formatter):
    def format(self, record):
        return json.dumps({'time': datetime.now(timezone.utc).isoformat(timespec='seconds'),
                           'level': record.levelname, 'event': record.getMessage(),
                           **getattr(record, 'fields', {})}, ensure_ascii=False)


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
        return name if not name or name in crawler.BY_NAME else crawler.PRIMARY.name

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


@contextmanager
def job_lock(db_path):
    """Two processes on one job would recover each other's tasks and could exceed the limit."""
    if fcntl is None:
        raise ValueError('collector.py는 macOS와 Linux만 지원합니다.')
    with open(f'{db_path}.lock', 'a') as handle:
        try:
            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            raise ValueError('같은 데이터베이스를 사용하는 작업이 이미 실행 중입니다.') from None
        yield


@contextmanager
def stop_on_signals(stop):
    def request_stop(signum, frame):
        stop.set()
    previous = {s: signal.signal(s, request_stop) for s in (signal.SIGINT, signal.SIGTERM)}
    try:
        yield
    finally:
        for signum, handler in previous.items():
            signal.signal(signum, handler)


@contextmanager
def browser_source(url):
    # This process handles SIGINT/SIGTERM itself, so Playwright must not close the browser first.
    open_session = lambda logged_in: stack.enter_context(
        crawler.browser_session(url, browser_handles_signals=False, logged_in=logged_in))
    with ExitStack() as stack:
        current = list(open_session(False))  # [page, visit, verify]
        account = []  # filled once the account is in use

        def visit(address, selector):
            if source.profile:  # known from the listing, also on a page of a reopened browser
                crawler.use_site(current[0], source.profile)
            try:
                current[1](address, selector, time.monotonic() + VISIT_TIMEOUT)
            except CrawlError as exc:
                if exc.code != 'login_required':
                    raise
                if not crawler.login_allowed(url):
                    raise CrawlError('login_required', crawler.LOGIN_UNSUPPORTED) from exc
                if account:  # the wall is still there with the account: the login is stale
                    raise CrawlError('session_expired', crawler.SESSION_EXPIRED) from exc
                # Only a work that asks for a login is opened with the account, and only if one was saved.
                if not crawler.SESSION_FILE.is_file():
                    raise CrawlError('login_required', crawler.SESSION_MISSING) from exc
                event('login_used', logging.INFO)
                stack.close()  # Playwright cannot be started twice in one thread, so the first browser goes first
                current[:] = open_session(True)
                account.append(True)
                visit(address, selector)

        class Source:
            profile = None

            def discover(self):
                visit(url, None)
                self.profile = crawler.profile_of(current[0])
                crawler.load_lazy_episodes(current[0], time.monotonic() + LISTING_TIMEOUT)
                found = crawler.oldest_first(crawler.extract_episodes(current[0]))
                current[2]()
                return found

            def info(self):
                return crawler.extract_book_info(current[0])  # the work page is still open after discover()

            def fetch(self, link):
                visit(link, crawler.content_selector(self.profile))
                text = crawler.extract_content(current[0])
                current[2]()
                return text

        source = Source()
        yield source


def content_problem(text):
    if not text or not text.strip():
        return '회차 본문이 비어 있습니다.'
    if len(text) > crawler.MAX_CHARS:
        return '본문 크기 제한을 초과했습니다.'
    return None


def discover(source, stop, wait):
    """Return (episodes, None, None), or (None, reason, error). The listing page gets the same retry bound."""
    for attempt in range(MAX_RETRIES + 1):
        if stop.is_set():
            return None, 'interrupted', None
        try:
            found = source.discover()
        except CrawlError as exc:
            if stop.is_set():
                return None, 'interrupted', None
            if exc.code in RESTRICTIONS or exc.code == 'defender_redirect':
                event('access_restricted', logging.ERROR, stage='discovery', code=exc.code, error=str(exc))
                return None, 'blocked', blocked_message(str(exc))
            delay = retry_delay(attempt, exc.retry_after) if exc.transient else None
            if delay is None or attempt == MAX_RETRIES:
                event('discovery_failed', logging.ERROR, code=exc.code, error=str(exc))
                return None, 'discovery_failed', f'{exc.code}: {exc}'
            event('retry', logging.WARNING, stage='discovery', attempt=attempt + 1, delay=delay, code=exc.code)
            wait(delay)
        else:
            if not found:
                event('discovery_failed', logging.ERROR, error='허용된 회차 링크가 없습니다.')
                return None, 'discovery_failed', '허용된 회차 링크가 없습니다.'
            return found, None, None


def report(store, limit):
    counts = store.counts()
    target = min(limit, counts['discovered'])
    percent = round(min(counts['completed'], target) * 100 / target, 1) if target else 0.0
    event('progress', limit=limit, percent=percent, **counts)


def read_info(store, session):
    """Read the summary and keywords once. A work without any is recorded too, so it is not asked again."""
    reader = getattr(session, 'info', None)
    if reader is None or store.info_known():
        return
    try:
        info = reader()
    except (CrawlError, crawler.PlaywrightError) as exc:  # not worth stopping the episodes; the next run tries again
        event('info_failed', logging.WARNING, error=str(getattr(exc, 'code', type(exc).__name__)))
        return
    store.set_info(info)
    event('info_saved', has_intro=bool(info['intro']), has_title=bool(info.get('title')),
          keywords=len([k for k in info['keywords'].split(',') if k.strip()]), genres=len(info.get('genres', [])))


def run_tasks(store, source, limit, stop, wait):
    failures = 0
    retried = set()  # each failed episode gets one more attempt per run, including ones from earlier runs
    while True:
        if stop.is_set():
            return 'interrupted'
        counts = store.counts()
        if counts['completed'] >= limit:
            return 'limit_reached'
        task = store.next_pending()
        # The retry comes after this batch: when nothing is waiting, or the episodes tried so far fill the limit.
        if task is None or counts['completed'] + counts['failed'] >= limit:
            if ids := store.requeue_failed(retried):
                retried.update(ids)
                event('retry_failed', count=len(ids))
                continue
            if task is None:
                return 'finished'
        task_id = task['id']
        if not task['title']:
            store.set_status(task_id, 'FAILED', '회차 제목이 없습니다.')
            event('validation_failed', logging.WARNING, id=task_id, error='missing title')
            report(store, limit)
            continue
        # navigate() already sleeps REQUEST_DELAY, so only the rest of the drawn pause is waited here.
        pause = max(0, random.uniform(*PACE_SECONDS) - crawler.REQUEST_DELAY) if PACE_SECONDS[1] else 0
        if pause:
            event('waiting', id=task_id, seconds=round(pause, 1))
            wait(pause)  # returns early on a stop request
            if stop.is_set():
                return 'interrupted'
        store.set_status(task_id, 'RUNNING')
        event('collecting', id=task_id, title=task['title'], retry=task['retry_count'])
        try:
            text = source.fetch(task['url'])
        except Exception as exc:
            if stop.is_set():  # Ctrl+C also reaches the browser driver; this is not a task failure.
                store.set_status(task_id, 'PENDING')
                return 'interrupted'
            if not isinstance(exc, (CrawlError, crawler.PlaywrightError)):
                raise
            code = getattr(exc, 'code', 'browser_error')
            message = f'{code}: {exc}' if isinstance(exc, CrawlError) else '브라우저 처리 실패'
            if code == 'defender_redirect':
                if task['retry_count'] < DEFENDER_RETRIES:
                    delay = round(random.uniform(*DEFENDER_WAIT), 2)
                    store.set_status(task_id, 'PENDING', message, retry=True)
                    event('retry', logging.WARNING, id=task_id, attempt=task['retry_count'] + 1, delay=delay, error=message)
                    wait(delay)
                    if stop.is_set():
                        return 'interrupted'
                    continue
                message = blocked_message(message)
                store.set_status(task_id, 'BLOCKED', message)  # not anti_bot: a person who checked the site may --unblock
                event('access_restricted', logging.ERROR, id=task_id, error=message)
                report(store, limit)
                return 'blocked'
            # the main site asks for a login on single adult works; on other sites a login wall ends the job.
            if code in RESTRICTIONS or (code == 'login_required' and getattr(source, 'profile', None) not in (None, 'primary')):
                message = blocked_message(message)
                store.set_status(task_id, 'BLOCKED', message)
                event('access_restricted', logging.ERROR, id=task_id, error=message)
                report(store, limit)
                return 'blocked'
            if code == 'session_expired':
                # Every further page would show the login wall again, so stop with the episode still waiting.
                store.set_status(task_id, 'PENDING', message)
                event('session_expired', logging.ERROR, id=task_id)
                report(store, limit)
                return 'session_expired'
            delay = retry_delay(task['retry_count'], getattr(exc, 'retry_after', None)) if getattr(exc, 'transient', False) else None
            if delay is not None and task['retry_count'] < MAX_RETRIES:
                store.set_status(task_id, 'PENDING', message, retry=True)
                event('retry', logging.WARNING, id=task_id, attempt=task['retry_count'] + 1, delay=delay, error=message)
                wait(delay)
                continue
        else:
            message = content_problem(text)
            if message is None:
                store.complete(task_id, text)  # A database error propagates; the row stays RUNNING.
                failures = 0
                event('saved', id=task_id, characters=len(text))
                report(store, limit)
                continue
            event('validation_failed', logging.WARNING, id=task_id, error=message)
        store.set_status(task_id, 'FAILED', message)
        event('failed', logging.ERROR, id=task_id, error=message)
        report(store, limit)
        if task_id not in retried:  # known failures must not stop a run before it reaches the waiting episodes
            failures += 1
        if failures >= MAX_CONSECUTIVE_FAILURES:
            return 'repeated_failures'


def collect(url, db_path, limit, unblock=False, source=browser_source, stop=None, wait=None):
    url = crawler.validate_url(url)
    if not 1 <= limit <= MAX_EPISODES:
        raise ValueError(f'수집 제한은 1~{MAX_EPISODES}이어야 합니다.')
    stop = stop or threading.Event()
    wait = wait or stop.wait
    with job_lock(db_path):
        store = Store(db_path)
        try:
            store.bind(url)
            error = None
            requeued, exhausted = store.recover()
            if requeued or exhausted:
                event('recovered', requeued=requeued, failed=exhausted)
            if unblock:
                event('unblocked', count=store.unblock())
            if store.counts()['blocked']:
                reason = 'blocked'
                event('access_restricted', logging.ERROR,
                      error='이전 실행에서 차단된 작업이 있습니다. 접근 권한을 확인한 뒤 --unblock으로 다시 실행하세요.')
            elif store.counts()['completed'] >= limit:
                reason = 'limit_reached'
            else:
                crawler.public_addresses(urlsplit(url).hostname)
                reason = None
                # The summary is read from the open listing page, so a work without it is always read again.
                cached = store.listing_fresh(LISTING_TTL) and store.info_known()
                if cached:
                    event('listing_cached', **store.counts())
                try:
                    if cached and not (store.counts()['pending'] or store.counts()['failed']):
                        reason = 'finished'  # nothing to fetch and nothing to look up: no request at all
                    else:
                        with source(url) as session:
                            if saved := store.profile():
                                session.profile = saved
                            found, reason = [], None
                            if not cached:
                                found, reason, error = discover(session, stop, wait)
                            if found is not None:
                                if not cached:
                                    if name := getattr(session, 'profile', None):
                                        store.set_profile(name)
                                    store.add(found)
                                    store.mark_listing()
                                    event('discovered', in_listing=len(found), **store.counts())
                                    read_info(store, session)
                                reason = run_tasks(store, session, limit, stop, wait)
                except Exception as exc:
                    # After a stop request, errors from closing a signalled browser are expected.
                    if stop.is_set():
                        reason = reason or 'interrupted'
                    elif isinstance(exc, CrawlError):
                        event('browser_failed', logging.ERROR, code=exc.code, error=str(exc))
                        reason = reason or 'browser_error'
                    else:
                        raise
            report(store, limit)
            event('terminated', reason=reason)
            return {'reason': reason, 'error': error, **store.counts()}
        finally:
            store.close()


def read_only(db_path):
    if not Path(db_path).is_file():
        raise ValueError('데이터베이스 파일이 없습니다.')
    db = sqlite3.connect(Path(db_path).resolve().as_uri() + '?mode=ro', uri=True)
    db.row_factory = sqlite3.Row
    return db


@contextmanager
def replacing(path, **kwargs):
    """Write to a temporary file first, so a failed export keeps any earlier file."""
    temporary = f'{path}.tmp'
    with open(temporary, 'w', **kwargs) as file:
        yield file
    os.replace(temporary, path)


def export(db_path, csv_path=None, jsonl_path=None):
    db = read_only(db_path)
    try:
        rows = [dict(r) for r in db.execute(
            f"SELECT {', '.join(EXPORT_FIELDS)} FROM episodes WHERE status = 'COMPLETED' ORDER BY id")]
    finally:
        db.close()
    if csv_path:
        # utf-8-sig matches crawler.py's CSV and opens correctly in Excel.
        with replacing(csv_path, newline='', encoding='utf-8-sig') as file:
            writer = csv.DictWriter(file, fieldnames=EXPORT_FIELDS)
            writer.writeheader()
            writer.writerows({k: crawler.csv_cell(v) for k, v in r.items()} for r in rows)
    if jsonl_path:
        with replacing(jsonl_path, newline='\n', encoding='utf-8') as file:
            file.writelines(json.dumps(r, ensure_ascii=False) + '\n' for r in rows)
    event('exported', records=len(rows), csv=bool(csv_path), jsonl=bool(jsonl_path))
    return len(rows)


def main(argv=None):
    parser = argparse.ArgumentParser(description='Resumable collection of authorized episodes.')
    commands = parser.add_subparsers(dest='command', required=True)
    run = commands.add_parser('collect', help='start or resume a collection job')
    run.add_argument('url')
    run.add_argument('--db', required=True)
    run.add_argument('--limit', type=int, required=True, help=f'completed episodes in this job, 1-{MAX_EPISODES}')
    run.add_argument('--unblock', action='store_true', help='retry BLOCKED tasks after confirming access is permitted')
    out = commands.add_parser('export', help='export completed records')
    out.add_argument('--db', required=True)
    out.add_argument('--csv')
    out.add_argument('--jsonl')
    args = parser.parse_args(argv)

    handler = logging.StreamHandler()
    handler.setFormatter(JsonFormatter())
    logging.basicConfig(level=logging.INFO, handlers=[handler])
    try:
        if args.command == 'export':
            if not args.csv and not args.jsonl:
                parser.error('--csv or --jsonl is required')
            export(args.db, args.csv, args.jsonl)
            return 0
        stop = threading.Event()
        with stop_on_signals(stop):
            result = collect(args.url, args.db, args.limit, unblock=args.unblock, stop=stop)
    except (CrawlError, ValueError, OSError, sqlite3.Error) as exc:
        event('error', logging.ERROR, error=str(exc))
        return 1
    if result['reason'] == 'interrupted':
        return 130
    if result['reason'] == 'blocked':
        return 3
    return 0 if result['reason'] in ('finished', 'limit_reached') and not result['failed'] else 1


if __name__ == '__main__':
    sys.exit(main())
