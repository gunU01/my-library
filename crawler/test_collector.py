"""Offline tests: local fixtures and fake or fulfilled responses only."""
import csv
import json
import signal
import sqlite3
import threading
from contextlib import contextmanager
from datetime import datetime
from pathlib import Path

import pytest

import collector
import crawler

LIST_URL = 'https://example.com/list?id=1'
PACE = collector.PACE_SECONDS  # the real range, captured before tests disable it
FIXTURE = (Path(__file__).parent / 'fixtures' / 'episode_list.html').read_text(encoding='utf-8')
FIRST = 'https://example.com/viewer?cid=ab%2Bc%2F%3D%3D&bookCode=B1&sortno=3&q=a+b&k=%ED%95%9C'
SECOND = "https://example.com/viewer?cid=c2&bookCode=B1&sortno=7&t=x=y~!*'()"
CONTENT = '<div class="view-scroll"><ol class="text-wrap no-print"><li><font>line one</font></li><li><font>line <font>two</font></font></li></ol></div>'


@pytest.fixture(autouse=True)
def environment(monkeypatch):
    monkeypatch.setenv('CRAWLER_ALLOWED_HOSTS', 'example.com,www.example.org')
    monkeypatch.setenv('CRAWLER_LOGIN_URL', 'https://www.example.org/')
    monkeypatch.setattr(crawler, 'REQUEST_DELAY', 0)
    monkeypatch.setattr(crawler, 'SETTLE_SECONDS', 0.3)
    monkeypatch.setattr(collector, 'PACE_SECONDS', (0, 0))
    monkeypatch.setattr(crawler, 'public_addresses', lambda host: [])


def episodes(n):
    return [{'title': f'ep {i}', 'cid': f'c{i}', 'href': f'/viewer?cid=c{i}&bookCode=b&sortno={i}',
             'link': f'https://example.com/viewer?cid=c{i}&bookCode=b&sortno={i}'} for i in range(1, n + 1)]


class FakeSource:
    """Mocked network: `script` maps a link to a list of results consumed per fetch."""
    def __init__(self, found, script=None, info=None):
        self.found, self.script = found, script or {}
        self.fetched, self.discoveries, self.opened, self.info_calls = [], 0, 0, 0
        if info is not None:  # like the real source, which reads the work page it just opened
            self.info = lambda: self.read_info(info)

    def read_info(self, info):
        self.info_calls += 1
        if isinstance(info, BaseException):
            raise info
        return info

    @contextmanager
    def __call__(self, url):
        self.opened += 1
        yield self

    def discover(self):
        self.discoveries += 1
        result = self.script['list'].pop(0) if self.script.get('list') else self.found
        if isinstance(result, BaseException):
            raise result
        return result

    def fetch(self, link):
        self.fetched.append(link)
        queue = self.script.get(link)
        result = queue.pop(0) if queue else f'body of {link}'
        if callable(result):
            result = result()
        if isinstance(result, BaseException):
            raise result
        return result


def network_error():
    return crawler.CrawlError('navigation_error', 'network failed', transient=True)


def run(tmp_path, source, limit=1000, **kwargs):
    kwargs.setdefault('wait', lambda seconds: None)
    return collector.collect(LIST_URL, tmp_path / 'job.db', limit, source=source, **kwargs)


def records(tmp_path):
    db = sqlite3.connect(tmp_path / 'job.db')
    db.row_factory = sqlite3.Row
    try:
        return [dict(r) for r in db.execute('SELECT * FROM episodes ORDER BY id')]
    finally:
        db.close()


def statuses(tmp_path):
    return [r['status'] for r in records(tmp_path)]


# --- persistence, limit, resume ---------------------------------------------

def test_completed_records_are_persisted(tmp_path):
    result = run(tmp_path, FakeSource(episodes(2)))
    assert result['reason'] == 'finished' and result['completed'] == 2
    row = records(tmp_path)[0]
    assert (row['cid'], row['title'], row['url'], row['href']) == ('c1', 'ep 1', episodes(1)[0]['link'], episodes(1)[0]['href'])
    assert row['status'] == 'COMPLETED' and row['content'].startswith('body of') and row['retry_count'] == 0
    assert row['error'] is None and row['collected_at']


def test_each_episode_is_saved_before_the_next_request(tmp_path):
    seen = []
    def peek():
        seen.append(statuses(tmp_path))
        return 'body'
    run(tmp_path, FakeSource(episodes(2), {episodes(2)[1]['link']: [peek]}))
    assert seen == [['COMPLETED', 'RUNNING']]


def test_limit_counts_earlier_runs(tmp_path):
    first = FakeSource(episodes(5))
    assert run(tmp_path, first, limit=2)['reason'] == 'limit_reached'
    assert len(first.fetched) == 2
    again = FakeSource(episodes(5))
    run(tmp_path, again, limit=2)
    assert again.opened == 0
    more = FakeSource(episodes(5))
    assert run(tmp_path, more, limit=3)['completed'] == 3
    assert more.fetched == [episodes(3)[2]['link']]


def test_absolute_maximum_is_1000(tmp_path):
    source = FakeSource(episodes(1005))
    result = run(tmp_path, source)
    assert result['completed'] == 1000 and len(source.fetched) == 1000 and result['pending'] == 5
    for bad in (0, 1001):
        with pytest.raises(ValueError):
            run(tmp_path, source, limit=bad)


def test_no_duplicates_across_runs(tmp_path):
    run(tmp_path, FakeSource(episodes(2) + episodes(1)))
    source = FakeSource(episodes(3))
    run(tmp_path, source)
    assert len(records(tmp_path)) == 3 and source.fetched == [episodes(3)[2]['link']]


def test_same_cid_with_different_url_is_not_merged(tmp_path):
    a, b = episodes(2)
    b['cid'] = a['cid']
    run(tmp_path, FakeSource([a, b]))
    assert len(records(tmp_path)) == 2


def test_database_holds_a_single_job(tmp_path):
    run(tmp_path, FakeSource(episodes(1)))
    with pytest.raises(ValueError):
        collector.collect('https://example.com/other', tmp_path / 'job.db', 5, source=FakeSource([]))


def test_second_process_on_same_database_is_refused(tmp_path):
    with collector.job_lock(tmp_path / 'job.db'):
        with pytest.raises(ValueError):
            run(tmp_path, FakeSource(episodes(1)))


def test_crash_leaves_running_task_that_resumes(tmp_path):
    link = episodes(3)[1]['link']
    with pytest.raises(SystemExit):
        run(tmp_path, FakeSource(episodes(3), {link: [SystemExit(9)]}))
    assert statuses(tmp_path) == ['COMPLETED', 'RUNNING', 'PENDING']
    source = FakeSource(episodes(3))
    assert run(tmp_path, source)['completed'] == 3
    assert source.fetched == [e['link'] for e in episodes(3)[1:]]
    assert records(tmp_path)[1]['retry_count'] == 1


def test_repeated_crashes_are_bounded(tmp_path):
    link = episodes(1)[0]['link']
    for _ in range(4):
        with pytest.raises(SystemExit):
            run(tmp_path, FakeSource(episodes(1), {link: [SystemExit(9)]}))
    source = FakeSource(episodes(1))
    run(tmp_path, source)
    # Each later run gives the failed episode exactly one more attempt.
    assert source.fetched == [episodes(1)[0]['link']] and statuses(tmp_path) == ['COMPLETED']


@pytest.mark.parametrize('fails', [False, True])
def test_stop_request_keeps_data_and_costs_no_retry(tmp_path, fails):
    stop = threading.Event()
    def interrupt():
        stop.set()
        return RuntimeError('driver closed') if fails else 'body'
    result = run(tmp_path, FakeSource(episodes(3), {episodes(1)[0]['link']: [interrupt]}), stop=stop)
    assert result['reason'] == 'interrupted'
    assert statuses(tmp_path) == ['PENDING' if fails else 'COMPLETED', 'PENDING', 'PENDING']
    assert records(tmp_path)[0]['retry_count'] == 0
    assert run(tmp_path, FakeSource(episodes(3)))['completed'] == 3


@pytest.mark.parametrize('signum', [signal.SIGINT, signal.SIGTERM])
def test_signals_request_stop(signum):
    stop = threading.Event()
    with collector.stop_on_signals(stop):
        signal.raise_signal(signum)
    assert stop.is_set()


# --- validation and errors ----------------------------------------------------

@pytest.mark.parametrize('body', ['', '  \n ', 'x' * (crawler.MAX_CHARS + 1)])
def test_invalid_content_is_not_completed(tmp_path, body):
    result = run(tmp_path, FakeSource(episodes(1), {episodes(1)[0]['link']: [body, body]}))
    assert result['failed'] == 1 and result['completed'] == 0
    assert records(tmp_path)[0]['error'] and records(tmp_path)[0]['content'] is None


def test_missing_title_fails_without_a_request(tmp_path):
    found = episodes(1)
    found[0]['title'] = ' '
    source = FakeSource(found)
    run(tmp_path, source)
    assert source.fetched == [] and statuses(tmp_path) == ['FAILED']


def test_empty_listing(tmp_path):
    assert run(tmp_path, FakeSource([]))['reason'] == 'discovery_failed'


def test_three_retries_with_backoff_then_failed(tmp_path):
    link = episodes(1)[0]['link']
    source = FakeSource(episodes(1), {link: [network_error() for _ in range(9)]})
    delays = []
    run(tmp_path, source, wait=delays.append)
    assert len(source.fetched) == 5  # 1 + 3 retries, then one last attempt
    assert [2 <= d <= 3 for d in delays[:1]] == [True] and 4 <= delays[1] <= 6 and 8 <= delays[2] <= 12 and len(delays) == 3  # jittered 2, 4, 8
    row = records(tmp_path)[0]
    assert row['status'] == 'FAILED' and row['retry_count'] == 3 and 'network failed' in row['error']
    again = FakeSource(episodes(1))
    run(tmp_path, again)
    assert again.fetched == [link] and statuses(tmp_path) == ['COMPLETED']  # resuming tries it again


def test_backoff_jitter_stays_between_one_and_one_and_a_half_times(monkeypatch):
    seen = []
    monkeypatch.setattr(collector.random, 'uniform', lambda a, b: seen.append((a, b)) or b)
    assert collector.retry_delay(2) == 8 * 1.5 and seen == [(1, 1.5)]


def test_retry_after_raises_the_wait_and_a_long_one_is_not_retried(monkeypatch):
    monkeypatch.setattr(collector.random, 'uniform', lambda a, b: a)
    assert collector.retry_delay(0, 30) == 30  # the server asks for more than the backoff
    assert collector.retry_delay(2, 3) == 8  # the backoff is already longer
    assert collector.retry_delay(0, collector.MAX_RETRY_AFTER + 1) is None  # too long to wait inside a run


def test_retry_after_is_honored_on_a_transient_status(tmp_path, monkeypatch):
    monkeypatch.setattr(collector.random, 'uniform', lambda a, b: a)
    link = episodes(1)[0]['link']
    busy = crawler.CrawlError('http_error', 'HTTP 503', transient=True, retry_after=30)
    delays = []
    run(tmp_path, FakeSource(episodes(1), {link: [busy]}), wait=delays.append)
    assert delays == [30] and statuses(tmp_path) == ['COMPLETED']


def test_a_retry_after_beyond_the_cap_leaves_the_episode_failed(tmp_path):
    link = episodes(1)[0]['link']
    busy = crawler.CrawlError('http_error', 'HTTP 503', transient=True, retry_after=collector.MAX_RETRY_AFTER + 1)
    delays = []
    source = FakeSource(episodes(1), {link: [busy, busy]})
    run(tmp_path, source, wait=delays.append)
    assert delays == [] and source.fetched.count(link) == 2  # one run: first try plus the single end-of-run retry
    assert records(tmp_path)[0]['status'] == 'FAILED'


@pytest.mark.parametrize('header,seconds', [('30', 30), (' 7 ', 7), ('0', 0), ('-5', None), ('soon', None), (None, None)])
def test_retry_after_header_is_parsed(header, seconds):
    assert crawler.parse_retry_after(header) == seconds


def test_retry_after_header_accepts_an_http_date():
    import email.utils
    when = email.utils.formatdate(1_000_000_090, usegmt=True)
    assert crawler.parse_retry_after(when, now=1_000_000_000) == 90


def test_status_carries_retry_after():
    with pytest.raises(crawler.CrawlError) as exc:
        crawler.check_status(503, '20')
    assert exc.value.retry_after == 20 and exc.value.transient
    with pytest.raises(crawler.CrawlError) as exc:
        crawler.check_status(429, '20')
    assert exc.value.code == 'access_denied' and '20' in str(exc.value)


def test_transient_error_recovers(tmp_path):
    link = episodes(1)[0]['link']
    run(tmp_path, FakeSource(episodes(1), {link: [network_error()]}))
    assert statuses(tmp_path) == ['COMPLETED'] and records(tmp_path)[0]['retry_count'] == 1


def missing(times=1):
    return [crawler.CrawlError('selector_timeout', 'missing') for _ in range(times)]


def test_failed_episode_is_retried_once_after_the_others(tmp_path):
    first, second = [e['link'] for e in episodes(2)]
    source = FakeSource(episodes(2), {first: missing()})
    assert run(tmp_path, source)['reason'] == 'finished'
    assert source.fetched == [first, second, first] and statuses(tmp_path) == ['COMPLETED', 'COMPLETED']
    assert records(tmp_path)[0]['error'] is None


def test_second_failure_stays_failed(tmp_path):
    first = episodes(2)[0]['link']
    source = FakeSource(episodes(2), {first: missing(9)})
    assert run(tmp_path, source)['reason'] == 'finished'
    assert source.fetched.count(first) == 2 and statuses(tmp_path) == ['FAILED', 'COMPLETED']


def test_failed_episode_is_retried_before_the_limit_is_filled(tmp_path):
    first, second, third, _ = [e['link'] for e in episodes(4)]
    source = FakeSource(episodes(4), {first: missing()})
    result = run(tmp_path, source, limit=3)
    assert source.fetched == [first, second, third, first]
    assert result['reason'] == 'limit_reached' and result['completed'] == 3


def test_permanent_failure_does_not_stop_the_limit_from_filling(tmp_path):
    first = episodes(4)[0]['link']
    source = FakeSource(episodes(4), {first: missing(9)})
    assert run(tmp_path, source, limit=3)['completed'] == 3
    assert source.fetched.count(first) == 2


def test_broken_old_failures_do_not_trap_a_resume(tmp_path):
    found = episodes(5)
    broken = {e['link']: missing(9) for e in found[:3]}
    assert run(tmp_path, FakeSource(found, broken))['reason'] == 'repeated_failures'
    source = FakeSource(found, {e['link']: missing(9) for e in found[:3]})
    assert run(tmp_path, source)['reason'] == 'finished'
    assert statuses(tmp_path) == ['FAILED'] * 3 + ['COMPLETED'] * 2


def test_repeated_failures_stop_the_job(tmp_path):
    found = episodes(10)
    source = FakeSource(found, {e['link']: [crawler.CrawlError('selector_timeout', 'missing')] for e in found})
    assert run(tmp_path, source)['reason'] == 'repeated_failures'
    assert len(source.fetched) == 3


@pytest.mark.parametrize('code', ['access_denied', 'destination_denied'])
def test_restriction_stops_immediately_and_stays_stopped(tmp_path, code):
    link = episodes(3)[1]['link']
    source = FakeSource(episodes(3), {link: [crawler.CrawlError(code, 'HTTP 429')]})
    result = run(tmp_path, source)
    assert result['reason'] == 'blocked' and len(source.fetched) == 2
    assert statuses(tmp_path) == ['COMPLETED', 'BLOCKED', 'PENDING']
    again = FakeSource(episodes(3))
    assert run(tmp_path, again)['reason'] == 'blocked' and again.opened == 0
    assert run(tmp_path, again, unblock=True)['completed'] == 3


def test_restriction_on_listing_is_not_retried(tmp_path):
    source = FakeSource([], {'list': [crawler.CrawlError('access_denied', 'HTTP 403')]})
    assert run(tmp_path, source)['reason'] == 'blocked'
    assert source.discoveries == 1


def test_listing_network_errors_are_bounded(tmp_path):
    source = FakeSource([], {'list': [network_error() for _ in range(9)]})
    assert run(tmp_path, source)['reason'] == 'discovery_failed'
    assert source.discoveries == 4


@pytest.mark.parametrize('status,transient', [(404, False), (500, True), (503, True)])
def test_status_transience(status, transient):
    with pytest.raises(crawler.CrawlError) as exc:
        crawler.check_status(status)
    assert exc.value.transient is transient


# --- export ---------------------------------------------------------------------

def test_export_only_completed_utf8(tmp_path):
    found = episodes(3)
    found[0]['title'] = '1화, "시작"'
    run(tmp_path, FakeSource(found, {found[0]['link']: ['첫 줄\n둘째 줄'], found[1]['link']: ['', '']}))
    out_csv, out_jsonl = tmp_path / 'o.csv', tmp_path / 'o.jsonl'
    assert collector.export(tmp_path / 'job.db', out_csv, out_jsonl) == 2
    with out_csv.open(encoding='utf-8-sig', newline='') as file:
        rows = list(csv.DictReader(file))
    lines = [json.loads(line) for line in out_jsonl.read_text(encoding='utf-8').splitlines()]
    assert rows[0]['title'] == lines[0]['title'] == '1화, "시작"'
    assert rows[0]['content'] == lines[0]['content'] == '첫 줄\n둘째 줄'
    assert [r['url'] for r in rows] == [r['url'] for r in lines] == [found[0]['link'], found[2]['link']]
    assert '첫' in out_jsonl.read_text(encoding='utf-8')


def test_export_neutralises_formulas_in_csv_only(tmp_path):
    found = episodes(1)
    found[0]['title'] = '=1+1'
    run(tmp_path, FakeSource(found, {found[0]['link']: ['- line']}))
    out_csv, out_jsonl = tmp_path / 'o.csv', tmp_path / 'o.jsonl'
    collector.export(tmp_path / 'job.db', out_csv, out_jsonl)
    with out_csv.open(encoding='utf-8-sig', newline='') as file:
        row = next(csv.DictReader(file))
    line = json.loads(out_jsonl.read_text(encoding='utf-8'))
    assert (row['title'], row['content']) == ("'=1+1", "'- line")
    assert (line['title'], line['content']) == ('=1+1', '- line')
    stored = collector.read_only(tmp_path / 'job.db')
    assert tuple(stored.execute('SELECT title, content FROM episodes').fetchone()) == ('=1+1', '- line')
    stored.close()


def test_export_does_not_create_a_missing_database(tmp_path):
    with pytest.raises(ValueError):
        collector.export(tmp_path / 'none.db', tmp_path / 'o.csv', None)
    assert not (tmp_path / 'none.db').exists()


# --- real Chromium, fulfilled responses only ------------------------------------

@pytest.fixture
def browser():
    from playwright.sync_api import sync_playwright
    with sync_playwright() as pw:
        instance = pw.chromium.launch()
        yield instance
        instance.close()


def serve(page, pages):
    """Answer every request locally; `pages` maps an exact URL to (status, html)."""
    def handle(route):
        status, body = pages.get(route.request.url, (404, 'missing'))
        route.fulfill(status=status, content_type='text/html; charset=utf-8', body=body)
    page.route('**/*', handle)


def test_fixture_extraction(browser):
    page = browser.new_page()
    serve(page, {LIST_URL: (200, FIXTURE)})
    page.goto(LIST_URL)
    found = crawler.extract_episodes(page)
    assert [(e['title'], e['cid'], e['link']) for e in found] == [('Prologue', 'c1', FIRST), ('Chapter, "Two"', 'c2', SECOND)]
    assert found[0]['href'] == '/viewer?cid=ab%2Bc%2F%3D%3D&bookCode=B1&sortno=3&q=a+b&k=%ED%95%9C'
    page.close()


def test_navigate_waits_until_dynamic_list_settles(browser):
    page = browser.new_page()
    late = '''<div class="book-chapter-content"><div class="book-episode-box" id="box"></div></div><script>
    let n = 0; const timer = setInterval(() => { n++; document.getElementById('box').insertAdjacentHTML('beforeend',
    `<div class="episode-list"><b class="book-subtitle">t${n}</b><div class="episode-items"><a data-cid="${n}" href="/viewer?cid=${n}&bookCode=b&sortno=${n}">r</a></div></div>`);
    if (n === 4) clearInterval(timer); }, 150);</script>'''
    serve(page, {LIST_URL: (200, late)})
    crawler.navigate(page, LIST_URL, crawler.EPISODE_LINK_SELECTOR, crawler.time.monotonic() + 30)
    assert len(crawler.extract_episodes(page)) == 4
    page.close()


@contextmanager
def fixture_source(pages, requested):
    """The real browser session and security guard, with network responses fulfilled locally."""
    original = crawler.browser_session

    @contextmanager
    def session(url, **kwargs):
        with original(url, **kwargs) as (page, visit, verify):
            def handle(route):
                requested.append(route.request.url)
                status, body = pages.get(route.request.url, (404, 'missing'))
                route.fulfill(status=status, content_type='text/html; charset=utf-8', body=body)
            page.route('**/*', handle)
            yield page, visit, verify

    crawler.browser_session = session
    try:
        yield collector.browser_source
    finally:
        crawler.browser_session = original


def info_rows(tmp_path):
    db = sqlite3.connect(tmp_path / 'job.db')
    try:
        return [tuple(r) for r in db.execute('SELECT intro, keywords, title, genres FROM info')]
    finally:
        db.close()


def test_book_info_is_read_only_the_first_time(tmp_path):
    first = FakeSource(episodes(2), info={'intro': 'about', 'keywords': 'a, b', 'title': 'Name', 'genres': ['장르 가']})
    run(tmp_path, first, limit=1)
    assert first.info_calls == 1 and info_rows(tmp_path) == [('about', 'a, b', 'Name', '["장르 가"]')]
    later = FakeSource(episodes(2), info={'intro': 'changed', 'keywords': 'z', 'title': 'Other', 'genres': []})
    run(tmp_path, later)
    assert later.info_calls == 0 and info_rows(tmp_path) == [('about', 'a, b', 'Name', '["장르 가"]')]


def test_work_without_info_is_skipped_and_not_asked_again(tmp_path):
    nothing = {'intro': '', 'keywords': '', 'title': '', 'genres': []}
    first = FakeSource(episodes(1), info=nothing)
    run(tmp_path, first)
    assert first.info_calls == 1 and info_rows(tmp_path) == [('', '', '', '[]')]
    later = FakeSource(episodes(2), info={'intro': 'new', 'keywords': 'x', 'title': 'T', 'genres': ['장르 나']})
    run(tmp_path, later)
    assert later.info_calls == 0 and info_rows(tmp_path) == [('', '', '', '[]')]


def test_failing_info_does_not_stop_the_collection(tmp_path):
    broken = FakeSource(episodes(2), info=crawler.CrawlError('navigation_error', 'page changed', transient=True))
    assert run(tmp_path, broken)['completed'] == 2 and info_rows(tmp_path) == []
    retry = FakeSource(episodes(2), info={'intro': 'late', 'keywords': '', 'title': 'T', 'genres': []})
    run(tmp_path, retry)
    assert retry.info_calls == 1 and info_rows(tmp_path) == [('late', '', 'T', '[]')]


def test_info_saved_by_an_older_version_is_read_again(tmp_path):
    # Before the title and genres were read, the table had two columns and a row for a checked page.
    db = sqlite3.connect(tmp_path / 'job.db')
    db.execute('CREATE TABLE info (id INTEGER PRIMARY KEY CHECK (id = 1), intro TEXT NOT NULL, keywords TEXT NOT NULL)')
    db.execute("INSERT INTO info VALUES (1, 'old', 'old')")
    db.commit()
    db.close()
    source = FakeSource(episodes(1), info={'intro': 'fresh', 'keywords': 'k', 'title': 'T', 'genres': ['장르 나']})
    run(tmp_path, source)
    assert source.info_calls == 1 and info_rows(tmp_path) == [('fresh', 'k', 'T', '["장르 나"]')]


INFO_PAGE = FIXTURE + '''<div class="keyword"><div class="inner">
<a data-id="book-detail-keyword" href="/s?w=1">원작</a><a data-id="book-detail-keyword" href="/s?w=2"> 둘째 </a>
<a data-id="book-detail-keyword" href="/s?w=3">원작</a><a data-id="other" href="/s?w=4">not a keyword</a></div></div>
<div class="book-summary"><p>첫 줄<br>둘째 줄</p></div>
<div class="book-info"><div class="sort"><div class="items"><span>장르 가</span><span><b>연재중</b></span></div></div>
<div class="title">[원작]   작품 제목</div></div>'''


@pytest.mark.parametrize('page, expected', [(INFO_PAGE, ('첫 줄\n둘째 줄', '원작, 둘째', '[원작] 작품 제목', '["장르 가", "연재중"]')), (FIXTURE, ('', '', '', '[]'))])
def test_info_is_read_from_the_work_page(tmp_path, page, expected):
    sent = SECOND.replace("'", '%27')
    with fixture_source({LIST_URL: (200, page), FIRST: (200, CONTENT), sent: (200, CONTENT)}, []) as source:
        assert run(tmp_path, source)['completed'] == 2
    assert info_rows(tmp_path) == [expected]


def test_end_to_end_with_real_session(tmp_path):
    requested = []
    sent = SECOND.replace("'", '%27')  # Chromium encodes the apostrophe on the wire only.
    with fixture_source({LIST_URL: (200, FIXTURE), FIRST: (200, CONTENT), sent: (200, CONTENT)}, requested) as source:
        result = run(tmp_path, source)
    assert result['reason'] == 'finished' and result['completed'] == 2
    assert requested == [LIST_URL, FIRST, sent]
    assert [r['url'] for r in records(tmp_path)] == [FIRST, SECOND]
    assert records(tmp_path)[0]['content'] == 'line one\nline two'


@pytest.mark.parametrize('answer', [
    (429, 'slow down'),
    (200, '<form><input type="password" name="pw"></form>'),
    (200, '<script>location.replace("/login")</script>'),
])
def test_real_session_blocks_on_restriction(tmp_path, monkeypatch, answer):
    monkeypatch.setattr(crawler, 'TIMEOUT', 2000)
    requested = []
    pages = {LIST_URL: (200, FIXTURE), FIRST: answer, SECOND: (200, CONTENT),
             'https://example.com/login': (200, '<p>sign in</p>')}
    with fixture_source(pages, requested) as source:
        result = run(tmp_path, source)
    assert result['reason'] == 'blocked' and SECOND not in requested
    assert statuses(tmp_path) == ['BLOCKED', 'PENDING']


def test_existing_crawl_rows_still_works_with_real_session(monkeypatch):
    requested = []
    sent = SECOND.replace("'", '%27')
    with fixture_source({LIST_URL: (200, FIXTURE), FIRST: (200, CONTENT), sent: (200, CONTENT)}, requested):
        # fixture_source patches crawler.browser_session, which crawl_rows uses.
        rows = crawler.crawl_rows(LIST_URL)
    assert [(r['title'], r['text']) for r in rows] == [('Prologue', 'line one\nline two'), ('Chapter, "Two"', 'line one\nline two')]


# --- structure seen on the real listing page (2026-12-01) ------------------------

def real_item(n):
    return (f'<div class="episode-items"><a data-cid="c{n}" href="/viewer?cid=c{n}&bookCode=b&sortno={n}">'
            f'<div class="info-box"><div class="chapter-tt"><p>{n} 화</p></div><div class="caption"><span>13.2 K</span>'
            '<span>2023.09.05</span></div></div></a></div>')


def real_list(inner, script=''):
    return ('<div class="book-chapter-content"><div class="book-episode-box"><div class="episode-list" id="list">'
            f'{inner}</div></div></div>{script}')


def test_shared_headings_are_not_used_as_episode_titles(browser):
    page = browser.new_page()
    serve(page, {LIST_URL: (200, real_list('<div class="book-subtitle">arc</div>' + real_item(3) + real_item(2)))})
    page.goto(LIST_URL)
    assert [e['title'] for e in crawler.extract_episodes(page)] == ['3 화', '2 화']
    page.close()


def test_scrolling_loads_the_whole_lazy_list(browser, monkeypatch):
    monkeypatch.setattr(crawler, 'SCROLL_WAIT_SECONDS', 1.0)
    script = '''<style>.episode-items { height: 200px }</style><script>
    let n = 10, busy = false;
    addEventListener('scroll', () => {
      if (busy || n >= 35 || innerHeight + scrollY < document.documentElement.scrollHeight - 5) return;
      busy = true;
      setTimeout(() => { for (let i = 0; i < 5 && n < 35; i++) { n++; document.getElementById('list').insertAdjacentHTML('beforeend', ITEM.replaceAll('NUM', n)); } busy = false; }, 200);
    });</script>'''.replace('ITEM', json.dumps(real_item('NUM')).replace('</', '<\\/'))
    page = browser.new_page()
    serve(page, {LIST_URL: (200, real_list(''.join(real_item(i) for i in range(1, 11)), script))})
    crawler.navigate(page, LIST_URL, crawler.EPISODE_LINK_SELECTOR, crawler.time.monotonic() + 30)
    crawler.load_lazy_episodes(page, crawler.time.monotonic() + 60)
    assert len(crawler.extract_episodes(page)) == 35
    with pytest.raises(crawler.CrawlError) as exc:
        crawler.load_lazy_episodes(page, crawler.time.monotonic() - 1)
    assert exc.value.code == 'operation_timeout'
    page.close()


def test_blocked_data_host_is_named_in_the_error(tmp_path, monkeypatch):
    monkeypatch.setattr(crawler, 'TIMEOUT', 2000)
    html = '<script>fetch("https://api.other.test/list?token=secret").catch(() => {})</script>'
    original = crawler.browser_session

    @contextmanager
    def session(url, **kwargs):
        with original(url, **kwargs) as (page, visit, verify):
            def handle(route):
                if route.request.url == LIST_URL:
                    route.fulfill(content_type='text/html', body=html)
                else:
                    route.fallback()  # let the real guard decide
            page.route('**/*', handle)
            yield page, visit, verify

    monkeypatch.setattr(crawler, 'browser_session', session)
    result = run(tmp_path, collector.browser_source)
    assert result['reason'] == 'discovery_failed'
    assert 'api.other.test' in result['error'] and 'secret' not in result['error']


@pytest.mark.parametrize('order', [[3, 2, 1], [1, 2, 3]])
def test_listing_is_ordered_from_the_first_episode(order):
    found = [episodes(3)[n - 1] for n in order]
    assert [e['cid'] for e in crawler.oldest_first(found)] == ['c1', 'c2', 'c3']


def test_order_is_kept_when_the_direction_is_unknown():
    found = [{'link': 'https://example.com/viewer?sortno=b'}, {'link': 'https://example.com/viewer?sortno=a'}]
    assert crawler.oldest_first(found) == found


def test_limit_takes_the_first_episodes_of_a_newest_first_listing(tmp_path):
    items = ''.join(real_item(n) for n in (4, 3, 2, 1))
    link = lambda n: f'https://example.com/viewer?cid=c{n}&bookCode=b&sortno={n}'
    requested = []
    pages = {LIST_URL: (200, real_list(items)), link(1): (200, CONTENT), link(2): (200, CONTENT)}
    with fixture_source(pages, requested) as source:
        result = run(tmp_path, source, limit=2)
    assert result['reason'] == 'limit_reached' and requested == [LIST_URL, link(1), link(2)]
    assert [r['title'] for r in records(tmp_path)] == ['1 화', '2 화', '3 화', '4 화']


def defender():
    return crawler.CrawlError('defender_redirect', 'viewer sent to /defender')


def test_a_defender_redirect_is_retried_after_a_long_wait(tmp_path, monkeypatch):
    monkeypatch.setattr(collector.random, 'uniform', lambda low, high: high)
    link = episodes(1)[0]['link']
    waits = []
    source = FakeSource(episodes(1), {link: [defender()]})
    run(tmp_path, source, wait=waits.append)
    assert waits == [collector.DEFENDER_WAIT[1]] and statuses(tmp_path) == ['COMPLETED'] and source.fetched.count(link) == 2


def test_a_repeated_defender_redirect_stops_after_the_bounded_retries(tmp_path):
    first = episodes(2)[0]['link']
    source = FakeSource(episodes(2), {first: [defender() for _ in range(9)]})
    waits = []
    result = run(tmp_path, source, wait=waits.append)
    assert result['reason'] == 'blocked' and len(waits) == collector.DEFENDER_RETRIES
    assert source.fetched == [first] * (collector.DEFENDER_RETRIES + 1)  # nothing else is requested
    assert statuses(tmp_path) == ['BLOCKED', 'PENDING'] and records(tmp_path)[0]['error'].startswith('defender_redirect:')
    again = FakeSource(episodes(2))
    run(tmp_path, again, unblock=True)  # a person who checked the site may resume by hand
    assert again.opened == 1 and statuses(tmp_path) == ['COMPLETED', 'COMPLETED']


def clock_at(monkeypatch, hour):
    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return cls(2026, 1, 2, hour, 4, 5, tzinfo=tz)
    monkeypatch.setattr(collector, 'datetime', Clock)


@pytest.mark.parametrize('code', ['access_denied', 'defender_redirect'])
def test_a_blocked_episode_keeps_the_local_time_of_the_block(tmp_path, monkeypatch, code):
    clock_at(monkeypatch, 3)
    link = episodes(1)[0]['link']
    run(tmp_path, FakeSource(episodes(1), {link: [crawler.CrawlError(code, 'stopped') for _ in range(9)]}))
    assert records(tmp_path)[0]['error'] == f'{code}: stopped (차단 시각 2026-01-02 03:04)'
    clock_at(monkeypatch, 9)
    assert run(tmp_path, FakeSource(episodes(1)))['reason'] == 'blocked'  # looking again later does not move the time
    assert records(tmp_path)[0]['error'].endswith('(차단 시각 2026-01-02 03:04)')


def test_a_blocked_listing_reports_the_local_time_of_the_block(tmp_path, monkeypatch):
    clock_at(monkeypatch, 3)
    result = run(tmp_path, FakeSource([], {'list': [crawler.CrawlError('access_denied', 'HTTP 403')]}))
    assert result['reason'] == 'blocked' and result['error'] == 'HTTP 403 (차단 시각 2026-01-02 03:04)'


def test_redirect_to_defender_is_reported_by_the_real_session(tmp_path, monkeypatch):
    monkeypatch.setattr(crawler, 'TIMEOUT', 2000)
    requested = []
    pages = {LIST_URL: (200, FIXTURE), FIRST: (200, '<script>location.replace("/defender")</script>'),
             'https://example.com/defender': (200, '<label><input type="checkbox">check</label>'), SECOND: (200, CONTENT)}
    with fixture_source(pages, requested) as source:
        result = run(tmp_path, source)
    assert result['reason'] == 'blocked' and SECOND not in requested
    assert requested.count(FIRST) == collector.DEFENDER_RETRIES + 1
    assert records(tmp_path)[0]['error'].startswith('defender_redirect:')


def test_captcha_screen_stops_the_job_and_stops_again_when_unblocked_while_it_is_still_there(tmp_path, monkeypatch):
    monkeypatch.setattr(crawler, 'TIMEOUT', 2000)
    requested = []
    pages = {LIST_URL: (200, FIXTURE), FIRST: (200, '<p>자동입력 방지 문자를 입력하세요</p>'), SECOND: (200, CONTENT)}
    with fixture_source(pages, requested) as source:
        result = run(tmp_path, source)
    assert result['reason'] == 'blocked' and SECOND not in requested
    assert records(tmp_path)[0]['error'].startswith('captcha_required:')
    requested.clear()
    with fixture_source(pages, requested) as again:
        assert run(tmp_path, again, unblock=True)['reason'] == 'blocked'
    assert requested.count(FIRST) == 1 and SECOND not in requested  # one request, then it stops again
    assert statuses(tmp_path)[0] == 'BLOCKED'


def test_redirect_to_a_captcha_screen_is_reported_as_captcha_required(tmp_path, monkeypatch):
    monkeypatch.setattr(crawler, 'TIMEOUT', 2000)
    requested = []
    pages = {LIST_URL: (200, FIXTURE), FIRST: (200, '<script>location.replace("/check")</script>'),
             'https://example.com/check': (200, '<p>자동입력 방지 문자를 입력하세요</p>'), SECOND: (200, CONTENT)}
    with fixture_source(pages, requested) as source:
        result = run(tmp_path, source)
    assert result['reason'] == 'blocked' and SECOND not in requested
    assert records(tmp_path)[0]['error'].startswith('captcha_required:')


def test_redirect_to_an_unknown_page_names_only_its_path(tmp_path, monkeypatch):
    monkeypatch.setattr(crawler, 'TIMEOUT', 2000)
    pages = {LIST_URL: (200, FIXTURE), FIRST: (200, '<script>location.replace("/somewhere?token=secret")</script>'),
             'https://example.com/somewhere?token=secret': (200, '<p>hello</p>'), SECOND: (200, CONTENT)}
    with fixture_source(pages, []) as source:
        run(tmp_path, source)
    error = records(tmp_path)[0]['error']
    assert error.startswith('access_denied:') and '/somewhere' in error and 'secret' not in error


def test_login_wall_is_reported_as_login_required(tmp_path, monkeypatch):
    monkeypatch.setattr(crawler, 'TIMEOUT', 2000)
    monkeypatch.setattr(crawler, 'SESSION_FILE', tmp_path / 'none.json')  # no saved login: the wall is final
    pages = {LIST_URL: (200, '<p>본 작품은 성인 콘텐츠가 포함되어 있습니다. 인증을 위해 로그인 후 이용하시기 바랍니다.</p>')}
    with fixture_source(pages, []) as source:
        result = run(tmp_path, source)
    assert result['reason'] == 'discovery_failed' and result['error'].startswith('login_required:')


MAIN_LIST = 'https://www.example.org/book/1'  # the saved login is used only on the main site


def fake_browser(monkeypatch, tmp_path, session_exists, needs_login=True):
    """Replace the browser: a work that needs a login shows the login wall to a visit without the account."""
    opened, visits = [], []
    session = tmp_path / 'session.json'
    if session_exists:
        session.write_text('{}')
    monkeypatch.setattr(crawler, 'SESSION_FILE', session)

    @contextmanager
    def fake_session(url, browser_handles_signals=True, logged_in=False):
        opened.append(logged_in)

        def visit(address, selector, deadline):
            visits.append((logged_in, address))
            if needs_login and not logged_in:
                raise crawler.CrawlError('login_required', 'login')
        yield object(), visit, lambda: None
    monkeypatch.setattr(crawler, 'browser_session', fake_session)
    monkeypatch.setattr(crawler, 'load_lazy_episodes', lambda page, deadline: None)
    monkeypatch.setattr(crawler, 'extract_episodes', lambda page: [{'title': '1 화', 'link': FIRST}])
    monkeypatch.setattr(crawler, 'oldest_first', lambda found: found)
    return opened, visits


def test_the_account_is_used_only_for_a_work_that_asks_for_a_login(tmp_path, monkeypatch):
    opened, visits = fake_browser(monkeypatch, tmp_path, session_exists=True)
    with collector.browser_source(MAIN_LIST) as source:
        assert len(source.discover()) == 1
    assert opened == [False, True] and visits == [(False, MAIN_LIST), (True, MAIN_LIST)]


def test_the_first_browser_is_closed_before_the_account_one_opens(tmp_path, monkeypatch):
    fake_browser(monkeypatch, tmp_path, session_exists=True)
    fake, live = crawler.browser_session, []

    @contextmanager
    def exclusive(url, **options):
        assert not live  # Playwright's sync API cannot be started twice in one thread
        live.append(True)
        try:
            with fake(url, **options) as opened:
                yield opened
        finally:
            live.pop()
    monkeypatch.setattr(crawler, 'browser_session', exclusive)
    with collector.browser_source(MAIN_LIST) as source:
        assert len(source.discover()) == 1
    assert not live


def test_a_work_that_needs_no_login_never_gets_the_account(tmp_path, monkeypatch):
    opened, visits = fake_browser(monkeypatch, tmp_path, session_exists=True, needs_login=False)
    with collector.browser_source(MAIN_LIST) as source:
        assert len(source.discover()) == 1
    assert opened == [False]


def test_without_a_saved_login_the_login_error_is_reported(tmp_path, monkeypatch):
    opened, visits = fake_browser(monkeypatch, tmp_path, session_exists=False)
    with collector.browser_source(MAIN_LIST) as source:
        with pytest.raises(crawler.CrawlError) as caught:
            source.discover()
    assert caught.value.code == 'login_required' and opened == [False]


def test_an_expired_login_is_told_apart_from_a_missing_one(tmp_path, monkeypatch):
    opened, visits = fake_browser(monkeypatch, tmp_path, session_exists=True)
    monkeypatch.setattr(crawler, 'browser_session', _always_login_wall(opened))
    with collector.browser_source(MAIN_LIST) as source:
        with pytest.raises(crawler.CrawlError) as caught:
            source.discover()
    assert caught.value.code == 'session_expired' and opened == [False, True]  # one more visit with the account, no more


def test_a_missing_login_names_login_py(tmp_path, monkeypatch):
    opened, visits = fake_browser(monkeypatch, tmp_path, session_exists=False)
    with collector.browser_source(MAIN_LIST) as source:
        with pytest.raises(crawler.CrawlError) as caught:
            source.discover()
    assert caught.value.code == 'login_required' and 'login.py' in str(caught.value) and crawler.SESSION_MISSING == str(caught.value)


def _always_login_wall(opened):
    @contextmanager
    def fake_session(url, browser_handles_signals=True, logged_in=False):
        opened.append(logged_in)

        def visit(address, selector, deadline):
            raise crawler.CrawlError('login_required', 'login')
        yield object(), visit, lambda: None
    return fake_session


def test_an_expired_login_stops_the_job_at_once(tmp_path):
    link = episodes(2)[0]['link']
    expired = crawler.CrawlError('session_expired', crawler.SESSION_EXPIRED)
    source = FakeSource(episodes(2), {link: [expired]})
    result = run(tmp_path, source)
    assert result['reason'] == 'session_expired' and source.fetched == [link]
    assert statuses(tmp_path) == ['PENDING', 'PENDING'] and 'session_expired' in records(tmp_path)[0]['error']


# --- listing cache -------------------------------------------------------------------

INFO = {'intro': '', 'keywords': '', 'title': 'T', 'genres': []}


def test_a_fresh_listing_with_nothing_waiting_opens_no_browser(tmp_path):
    first = FakeSource(episodes(2), info=INFO)
    run(tmp_path, first)
    again = FakeSource(episodes(2), info=INFO)
    result = run(tmp_path, again)
    assert result['reason'] == 'finished' and again.opened == 0 and again.discoveries == 0 and again.fetched == []


def test_a_fresh_listing_is_not_scrolled_again_while_episodes_wait(tmp_path):
    run(tmp_path, FakeSource(episodes(3), info=INFO), limit=1)
    again = FakeSource(episodes(3), info=INFO)
    result = run(tmp_path, again, limit=3)
    assert again.discoveries == 0 and len(again.fetched) == 2 and result['completed'] == 3


def test_a_stale_listing_is_read_again(tmp_path, monkeypatch):
    run(tmp_path, FakeSource(episodes(2), info=INFO))
    monkeypatch.setattr(collector, 'LISTING_TTL', 0)
    again = FakeSource(episodes(3), info=INFO)
    run(tmp_path, again)
    assert again.discoveries == 1 and len(records(tmp_path)) == 3


def test_a_failed_listing_is_not_remembered(tmp_path):
    run(tmp_path, FakeSource(episodes(2), {'list': [network_error()] * 9}, info=INFO))
    again = FakeSource(episodes(2), info=INFO)
    run(tmp_path, again)
    assert again.discoveries == 1


def test_a_work_without_saved_info_still_reads_its_page(tmp_path):
    run(tmp_path, FakeSource(episodes(2)))  # no info reader: nothing was saved
    again = FakeSource(episodes(2), info=INFO)
    run(tmp_path, again)
    assert again.discoveries == 1 and again.info_calls == 1


def test_a_database_from_before_the_cache_is_upgraded(tmp_path):
    run(tmp_path, FakeSource(episodes(1), info=INFO))
    db = sqlite3.connect(tmp_path / 'job.db')
    db.execute('ALTER TABLE job DROP COLUMN listing_checked_at')
    db.commit()
    db.close()
    again = FakeSource(episodes(1), info=INFO)
    run(tmp_path, again)
    assert again.discoveries == 1


def test_the_account_is_opened_by_a_fetch_that_meets_the_login_wall(tmp_path, monkeypatch):
    opened, visits = fake_browser(monkeypatch, tmp_path, session_exists=True)
    monkeypatch.setattr(crawler, 'extract_content', lambda page: 'text')
    with collector.browser_source(MAIN_LIST) as source:
        source.fetch(FIRST)  # no discovery ran, so the account is not open yet
        source.fetch(SECOND)
    assert opened == [False, True] and visits == [(False, FIRST), (True, FIRST), (True, SECOND)]


# --- random pause between episodes -------------------------------------------------

@pytest.mark.parametrize('request_delay', [0, 2])
def test_random_pause_before_each_episode(tmp_path, monkeypatch, request_delay):
    monkeypatch.setattr(collector, 'PACE_SECONDS', PACE)
    monkeypatch.setattr(crawler, 'REQUEST_DELAY', request_delay)
    ranges, values = [], iter([5.0, 12.5, 20.0])
    monkeypatch.setattr(collector.random, 'uniform', lambda low, high: ranges.append((low, high)) or next(values))
    waits = []
    run(tmp_path, FakeSource(episodes(3)), wait=waits.append)
    assert ranges == [(5, 20)] * 3
    # navigate() adds REQUEST_DELAY itself, so the two together equal the drawn pause.
    assert waits == [value - request_delay for value in (5.0, 12.5, 20.0)]


def test_the_drawn_pause_keeps_its_decimals(tmp_path, monkeypatch):
    monkeypatch.setattr(collector, 'PACE_SECONDS', PACE)
    monkeypatch.setattr(crawler, 'REQUEST_DELAY', 0)
    values = iter([7.123456, 12.987654, 5.005])
    monkeypatch.setattr(collector.random, 'uniform', lambda low, high: next(values))
    waits = []
    run(tmp_path, FakeSource(episodes(3)), wait=waits.append)
    assert waits == [7.123456, 12.987654, 5.005]


def test_stop_during_the_pause_requests_nothing_more(tmp_path, monkeypatch):
    monkeypatch.setattr(collector, 'PACE_SECONDS', PACE)
    stop = threading.Event()
    source = FakeSource(episodes(3))
    result = run(tmp_path, source, stop=stop, wait=lambda seconds: stop.set())
    assert result['reason'] == 'interrupted' and source.fetched == []
    assert statuses(tmp_path) == ['PENDING'] * 3
