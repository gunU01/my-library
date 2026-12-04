"""Local background job API for collector.py, used by the web app on the same computer."""
import hashlib
import json
import logging
import os
import sqlite3
import threading
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

import collector
from crawler import CrawlError, validate_url

LOCAL_HOSTS = ('127.0.0.1', 'localhost')
PAGE_ITEMS = 100
PAGE_CHARS = 2_000_000
log = logging.getLogger('jobs')
# The server's default format drops event fields, which hid why a job failed.
_handler = logging.StreamHandler()
_handler.setFormatter(collector.JsonFormatter())
collector.log.addHandler(_handler)
collector.log.propagate = False


def database(url):
    folder = Path(os.getenv('CRAWLER_DATA_DIR') or Path(__file__).parent / 'data')
    return folder / f'{hashlib.sha256(url.encode()).hexdigest()[:32]}.db'


def query(url, sql, parameters=()):
    """Read a job database without creating it. A job that has not stored anything yet is empty."""
    path = database(url)
    if not path.is_file():
        return []
    db = collector.read_only(path)
    try:
        return db.execute(sql, parameters).fetchall()
    except sqlite3.OperationalError as exc:
        if 'no such table' in str(exc):
            return []
        raise
    finally:
        db.close()


def listing_order(url):
    value = parse_qs(urlsplit(url).query).get('sortno', [''])[0]
    return int(value) if value.isdecimal() else None


class Manager:
    """Runs one job at a time. `slot` is shared with /crawl so only one crawl is ever active."""

    def __init__(self):
        self.slot = threading.BoundedSemaphore(1)
        self.reset()

    def reset(self):
        self.url = self.limit = self.reason = self.error = self.thread = None
        self.stop = threading.Event()

    def running(self, url):
        return self.url == url and self.thread is not None and self.thread.is_alive()

    def start(self, url, limit, unblock):
        if not self.slot.acquire(blocking=False):
            return False
        try:
            path = database(url)
            path.parent.mkdir(parents=True, exist_ok=True)
            self.url, self.limit, self.reason, self.error = url, limit, None, None
            self.stop = threading.Event()
            self.thread = threading.Thread(target=self.work, args=(url, path, limit, unblock, self.stop), daemon=True)
            self.thread.start()
        except BaseException:
            self.slot.release()
            raise
        return True

    def work(self, url, path, limit, unblock, stop):
        try:
            result = collector.collect(url, path, limit, unblock=unblock, source=collector.browser_source, stop=stop)
            self.reason, self.error = result['reason'], result['error']
        except (CrawlError, ValueError) as exc:
            self.reason, self.error = 'error', str(exc)
        except Exception as exc:  # The message may contain a URL, so only the type is logged.
            log.error('job failed: %s', type(exc).__name__)
            self.reason, self.error = 'error', '수집 작업이 실패했습니다. 서버 로그를 확인하세요.'
        finally:
            self.slot.release()

    def shutdown(self):
        self.stop.set()
        if self.thread is not None:
            self.thread.join(timeout=90)


manager = Manager()


def local_only(allowed_origins):
    """These routes return collected text. CORS alone does not stop DNS rebinding or simple requests."""
    def check(request: Request):
        host = urlsplit('//' + request.headers.get('host', '')).hostname
        origin = request.headers.get('origin')
        if host not in LOCAL_HOSTS or (origin is not None and origin not in allowed_origins):
            raise HTTPException(403, detail={'code': 'forbidden', 'message': '이 컴퓨터의 허용된 앱에서만 사용할 수 있습니다.'})
    return check


class Job(BaseModel):
    url: str = Field(min_length=1, max_length=4096)


class Start(Job):
    limit: int = Field(ge=1, le=collector.MAX_EPISODES)
    unblock: bool = False


class Results(Job):
    after: int = Field(default=0, ge=0)


def checked(url):
    try:
        return validate_url(url)
    except CrawlError as exc:
        raise HTTPException(403, detail={'code': exc.code, 'message': str(exc)}) from exc


def router(allowed_origins):
    routes = APIRouter(prefix='/jobs', dependencies=[Depends(local_only(allowed_origins))])

    @routes.post('/start', status_code=202)
    def start(body: Start):
        if not manager.start(checked(body.url), body.limit, body.unblock):
            raise HTTPException(429, detail={'code': 'busy', 'message': '다른 수집 작업이 진행 중입니다.'})
        return {'started': True}

    @routes.post('/stop')
    def stop(body: Job):
        running = manager.running(checked(body.url))
        if running:
            manager.stop.set()
        return {'stopping': running}

    @routes.post('/status')
    def status(body: Job):
        url = checked(body.url)
        running = manager.running(url)
        found = dict(query(url, 'SELECT status, COUNT(*) FROM episodes GROUP BY status'))
        counts = {name.lower(): found.get(name, 0) for name in collector.STATUSES}
        errors = query(url, "SELECT error FROM episodes WHERE status IN ('FAILED', 'BLOCKED') AND error IS NOT NULL "
                            "ORDER BY status != 'BLOCKED', id DESC LIMIT 1")
        mine = manager.url == url
        return {'active': running, 'reason': None if running or not mine else manager.reason,
                'limit': manager.limit if mine else None, 'discovered': sum(counts.values()), **counts,
                'last_error': (manager.error if mine else None) or (errors[0][0] if errors else None)}

    @routes.post('/results')
    def results(body: Results):
        url = checked(body.url)
        rows = query(url, "SELECT * FROM episodes WHERE status = 'COMPLETED' AND id > ? "
                          'ORDER BY id LIMIT ?', (body.after, PAGE_ITEMS + 1))
        items, size, last = [], 0, body.after
        for row in rows[:PAGE_ITEMS]:
            size += len(row['content'])
            if items and size > PAGE_CHARS:
                break
            last = row['id']
            # `key` identifies the episode in the app without handing over a URL that may carry a token.
            # `order` is the listing position. Row ids are not: a rediscovered episode gets a new, higher one.
            number = row['ord'] if 'ord' in row.keys() else None  # a database from before the column
            items.append({'key': hashlib.sha256(row['url'].encode()).hexdigest()[:24],
                          'order': listing_order(row['url']) if number is None else number,
                          'title': row['title'], 'text': row['content']})
        found = query(url, 'SELECT intro, keywords, title, genres FROM info')
        info = ({'intro': found[0]['intro'], 'keywords': found[0]['keywords'], 'title': found[0]['title'],
                 'genres': json.loads(found[0]['genres'])} if found else None)  # None: not read yet
        return {'items': items, 'next': last, 'more': len(items) < len(rows), 'info': info}

    return routes
