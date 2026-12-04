"""Site profiles, detection and engines, all on made-up local pages."""
import json
import sqlite3
from datetime import datetime, timezone
from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

import collector
import crawler
import login
import jobs
from detector import Tie, detect_site
from engines import DEBUGGER, LOCATOR, EngineError, engine_for
from test_collector import browser, fixture_source, records, run, serve  # noqa: F401  (browser is a fixture)

HOST = 'https://example.com'
NOVEL_URL = HOST + '/novel/w1'
NOVEL = (Path(__file__).parent / 'fixtures' / 'novel_list.html').read_text(encoding='utf-8')
EPISODES = [f'{NOVEL_URL}/e{n}' for n in (1, 2, 3)]


def viewer(text):
    return f'<article class="novel-viewer"><p>{text}</p></article>'


def novel_pages():
    return {NOVEL_URL: (200, NOVEL), **{url: (200, viewer(f'body {n}')) for n, url in enumerate(EPISODES, 1)}}


@pytest.fixture(autouse=True)
def local(monkeypatch):
    monkeypatch.setenv('CRAWLER_ALLOWED_HOSTS', 'example.com,other.example.net,www.example.org')
    monkeypatch.setenv('CRAWLER_LOGIN_URL', 'https://www.example.org/')
    monkeypatch.delenv('CRAWLER_DEBUGGER_HOSTS', raising=False)
    monkeypatch.setattr(crawler, 'REQUEST_DELAY', 0)
    monkeypatch.setattr(crawler, 'SETTLE_SECONDS', 0.3)
    monkeypatch.setattr(crawler, 'SCROLL_WAIT_SECONDS', 0.6)
    monkeypatch.setattr(crawler, 'TIMEOUT', 2000)
    monkeypatch.setattr(crawler, 'public_addresses', lambda host: [])
    monkeypatch.setattr(collector, 'PACE_SECONDS', (0, 0))
    monkeypatch.setattr(collector, 'DEFENDER_WAIT', (0, 0))


def collect(tmp_path, pages, url=NOVEL_URL, requested=None, **options):
    requested = [] if requested is None else requested
    with fixture_source(pages, requested) as source:
        return collector.collect(url, tmp_path / 'job.db', 10, source=source, wait=lambda seconds: None, **options)


def test_novel_work_is_collected_in_episode_order(tmp_path):
    result = collect(tmp_path, novel_pages())
    rows = records(tmp_path)
    assert result['reason'] == 'finished'
    assert [(r['url'], r['cid'], r['title'], r['content']) for r in rows] == [
        (EPISODES[0], 'e1', 'First', 'body 1'), (EPISODES[1], 'e2', 'Second', 'body 2'), (EPISODES[2], 'e3', 'Third', 'body 3')]


def test_novel_title_is_read(browser):
    page = browser.new_page()
    serve(page, {NOVEL_URL: (200, NOVEL)})
    crawler.navigate(page, NOVEL_URL, None, crawler.time.monotonic() + 30)
    assert crawler.profile_of(page) == 'novel'
    assert crawler.extract_book_info(page) == {'intro': '', 'keywords': '', 'title': 'Paper Lantern', 'genres': []}
    page.close()


PARTS = {'detail': '<section class="novel-detail"></section>', 'title': '<div class="nd-info"><h1>t</h1></div>',
         'list': '<ul class="novel-eps"></ul>', 'item': '<div><li data-episode-id="1"></li></div>'}


@pytest.mark.parametrize('host', ['https://example.com', 'https://other.example.net'])
@pytest.mark.parametrize('count,name', [(4, 'novel'), (3, 'novel'), (2, None)])
def test_detection_goes_by_signature_share_on_any_host(browser, host, count, name):
    page = browser.new_page()
    serve(page, {host + '/x': (200, ''.join(list(PARTS.values())[:count]))})
    page.goto(host + '/x')
    found = detect_site(page)
    assert (found.name if found else None) == name
    page.close()


def test_two_profiles_with_the_same_share_are_not_guessed(browser):
    page = browser.new_page()
    main = ('<div class="book-info"><p class="title">t</p></div><div class="book-chapter-content"><div class="book-episode-box">'
             '<div class="episode-list"><div class="episode-items"><a data-cid="1">r</a></div></div></div></div>')
    serve(page, {NOVEL_URL: (200, main + ''.join(PARTS.values()))})
    page.goto(NOVEL_URL)
    with pytest.raises(Tie):
        detect_site(page)
    page.close()


def test_novel_list_that_grows_on_scroll_is_read_to_the_end(tmp_path):
    grow = NOVEL + '''<div style="height:3000px"></div><script>let added = false; addEventListener('scroll', () => { if (added) return; added = true;
      setTimeout(() => document.querySelector('ul.novel-eps').insertAdjacentHTML('beforeend',
      '<li data-episode-id="e8" data-ep="8"><a class="novel-ep-link" href="/novel/w1/e8">Late</a></li>'), 100); });</script>'''
    pages = {**novel_pages(), NOVEL_URL: (200, grow), NOVEL_URL + '/e8': (200, viewer('body 8'))}
    collect(tmp_path, pages)
    assert [r['cid'] for r in records(tmp_path)] == ['e1', 'e2', 'e3', 'e8']


RESTRICTED = [(401, 'no'), (403, 'no'), (429, 'no'), (451, 'no'), (200, '<p>자동입력 방지 문자를 입력하세요</p>'),
              (200, '<p>로그인 후 이용하시기 바랍니다</p>'), (200, '<input type="password">')]


@pytest.mark.parametrize('answer', RESTRICTED)
@pytest.mark.parametrize('where', [NOVEL_URL, EPISODES[0]])
def test_a_restriction_stops_collection(tmp_path, monkeypatch, answer, where):
    monkeypatch.setattr(crawler, 'SESSION_FILE', tmp_path / 'none.json')
    requested = []
    result = collect(tmp_path, {**novel_pages(), where: answer}, requested=requested)
    assert result['reason'] == 'blocked' if where != NOVEL_URL else result['reason'] in ('blocked', 'discovery_failed')
    assert requested.count(where) == 1 and EPISODES[1] not in requested
    assert not any(r['content'] for r in records(tmp_path))


@pytest.mark.parametrize('url', ['http://example.com/novel/w1', 'https://unlisted.example.org/novel/w1', 'https://127.0.0.1/novel/w1'])
def test_refused_addresses_never_open_a_browser(tmp_path, monkeypatch, url):
    monkeypatch.setattr(crawler, 'sync_playwright', lambda: pytest.fail('a browser was opened'))
    for call in (lambda: crawler.crawl_rows(url), lambda: collector.collect(url, tmp_path / 'job.db', 1)):
        with pytest.raises(crawler.CrawlError) as caught:
            call()
        assert caught.value.code == 'destination_denied'


def test_crawl_returns_novel_rows(monkeypatch):
    with fixture_source(novel_pages(), []):
        assert crawler.crawl(NOVEL_URL) == [{'title': t, 'text': f'body {n}'} for n, t in enumerate(['First', 'Second', 'Third'], 1)]


def test_novel_order_and_profile_are_stored_for_resuming(tmp_path):
    collect(tmp_path, novel_pages())
    assert [r['ord'] for r in records(tmp_path)] == [1, 2, 3]
    store = collector.Store(tmp_path / 'job.db')
    assert store.profile() == 'novel'
    store.db.execute("UPDATE episodes SET status = 'PENDING' WHERE cid = 'e3'")
    store.db.commit()
    store.close()
    requested = []
    result = collect(tmp_path, novel_pages(), requested=requested)  # the listing is fresh: only the episode is read
    assert result['completed'] == 3 and requested == [EPISODES[2]]


def test_a_database_from_before_this_feature_resumes_and_exports(tmp_path):
    first, second = HOST + '/viewer?cid=c1&bookCode=B&sortno=1', HOST + '/viewer?cid=c2&bookCode=B&sortno=2'
    db = sqlite3.connect(tmp_path / 'job.db')
    db.executescript(f"""
        CREATE TABLE job (id INTEGER PRIMARY KEY CHECK (id = 1), source_url TEXT NOT NULL, listing_checked_at TEXT);
        CREATE TABLE info (id INTEGER PRIMARY KEY CHECK (id = 1), intro TEXT NOT NULL, keywords TEXT NOT NULL,
            title TEXT NOT NULL DEFAULT '', genres TEXT NOT NULL DEFAULT '[]');
        CREATE TABLE episodes (id INTEGER PRIMARY KEY AUTOINCREMENT, url TEXT NOT NULL UNIQUE, href TEXT NOT NULL,
            cid TEXT NOT NULL, title TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'PENDING', content TEXT,
            retry_count INTEGER NOT NULL DEFAULT 0, error TEXT, collected_at TEXT);
        INSERT INTO job VALUES (1, '{HOST}/book', '{datetime.now(timezone.utc).isoformat()}');
        INSERT INTO info VALUES (1, '', '', 'n', '[]');
        INSERT INTO episodes (url, href, cid, title, status, content, collected_at) VALUES ('{first}', 'h', 'c1', 'one', 'COMPLETED', 'kept', 'then');
        INSERT INTO episodes (url, href, cid, title) VALUES ('{second}', 'h', 'c2', 'two');
    """)
    db.close()
    pages = {second: (200, '<div class="view-scroll"><ol class="text-wrap no-print"><font>new</font></ol></div>')}
    assert collect(tmp_path, pages, url=HOST + '/book')['completed'] == 2
    collector.export(tmp_path / 'job.db', jsonl_path=tmp_path / 'out.jsonl')
    out = [json.loads(line) for line in (tmp_path / 'out.jsonl').read_text(encoding='utf-8').splitlines()]
    assert [r['content'] for r in out] == ['kept', 'new'] and tuple(out[0]) == collector.EXPORT_FIELDS


@pytest.mark.parametrize('numbered', [True, False])
def test_job_results_give_the_stored_order_also_for_old_databases(tmp_path, monkeypatch, numbered):
    monkeypatch.setenv('CRAWLER_DATA_DIR', str(tmp_path))
    url = HOST + '/book'
    db = sqlite3.connect(jobs.database(url))
    db.executescript('CREATE TABLE episodes (id INTEGER PRIMARY KEY, url TEXT, title TEXT, content TEXT, status TEXT%s);'
                     % (', ord INTEGER' if numbered else ''))
    db.execute('CREATE TABLE info (intro TEXT, keywords TEXT, title TEXT, genres TEXT)')
    db.execute("INSERT INTO episodes VALUES (1, ?, 't', 'c', 'COMPLETED'%s)" % (', 7' if numbered else ''), (HOST + '/viewer?sortno=4',))
    db.commit()
    db.close()
    app = FastAPI()
    app.include_router(jobs.router(['http://127.0.0.1:5500']))
    client = TestClient(app, base_url='http://127.0.0.1', client=('127.0.0.1', 1))
    answer = client.post('/jobs/results', json={'url': url}, headers={'origin': 'http://127.0.0.1:5500'}).json()
    assert answer['items'][0]['order'] == (7 if numbered else 4)


def test_only_main_site_cookies_are_loaded_from_the_saved_login(tmp_path, monkeypatch):
    session = tmp_path / 'session.json'
    session.write_text(json.dumps({'cookies': [{'domain': '.example.org', 'name': 'a'}, {'domain': 'example.com', 'name': 'b'},
                                               {'domain': 'notexample.org', 'name': 'c'}],
                                   'origins': [{'origin': 'https://www.example.org'}, {'origin': 'https://example.com'}]}))
    monkeypatch.setattr(crawler, 'SESSION_FILE', session)
    state = crawler.saved_login()
    assert [c['name'] for c in state['cookies']] == ['a'] and len(state['origins']) == 1
    assert not crawler.login_allowed(NOVEL_URL) and crawler.login_allowed('https://www.example.org/book/1')


PLAIN_URL = HOST + '/works/9'
PLAIN = (Path(__file__).parent / 'fixtures' / 'plain_list.html').read_text(encoding='utf-8')
PARTS_URLS = [f'{PLAIN_URL}/part/{n}' for n in (1, 2, 3)]


def plain_pages(listing=PLAIN, body=lambda n: f'<article>{str(n) * 250}</article>'):
    return {PLAIN_URL: (200, listing), **{url: (200, body(n)) for n, url in enumerate(PARTS_URLS, 1)}}


def test_unregistered_structure_is_read_by_the_generic_reader(tmp_path):
    assert collect(tmp_path, plain_pages(), url=PLAIN_URL)['reason'] == 'finished'
    rows = records(tmp_path)
    assert [(r['url'], r['title'], r['content'], r['ord']) for r in rows] == [
        (url, f'Part {word}', str(n) * 250, n) for n, (url, word) in enumerate(zip(PARTS_URLS, ['one', 'two', 'three']), 1)]
    assert collector.Store(tmp_path / 'job.db').profile() == 'generic'


@pytest.mark.parametrize('listing', [
    PLAIN + '<a href="/page/1">1</a><a href="/page/2">2</a><a href="/page/3">3</a>',  # two groups of links
    PLAIN + '<h1>another title</h1>',
    '<h1>t</h1><a href="/works/9/part/1">a</a><a href="/works/9/part/2">b</a>',  # too few
])
def test_an_ambiguous_page_stores_nothing(tmp_path, listing):
    requested = []
    result = collect(tmp_path, plain_pages(listing), url=PLAIN_URL, requested=requested)
    assert result['reason'] == 'discovery_failed' and result['error'].startswith('unrecognized_structure:')
    assert records(tmp_path) == [] and requested == [PLAIN_URL]


@pytest.mark.parametrize('body', ['<main>short</main>', '<article>%s</article><article>%s</article>' % ('a' * 250, 'b' * 250),
                                  '<main>%s 자동입력 방지</main>' % ('a' * 250)])
def test_an_unclear_or_walled_body_is_not_stored(tmp_path, body):
    requested = []
    collect(tmp_path, plain_pages(body=lambda n: body), url=PLAIN_URL, requested=requested)
    assert not any(r['content'] for r in records(tmp_path))


@pytest.mark.parametrize('answer', RESTRICTED)
def test_the_generic_reader_never_runs_on_a_restricted_page(tmp_path, monkeypatch, answer):
    monkeypatch.setattr(crawler, 'SESSION_FILE', tmp_path / 'none.json')
    monkeypatch.setattr(crawler, 'recognize_generic', lambda *a: pytest.fail('the generic reader ran'))
    result = collect(tmp_path, {PLAIN_URL: (answer[0], PLAIN + answer[1])}, url=PLAIN_URL)
    assert result['reason'] in ('blocked', 'discovery_failed') and records(tmp_path) == []


MAIN_FIXTURE = (Path(__file__).parent / 'fixtures' / 'episode_list.html').read_text(encoding='utf-8')
MAIN_PAGE = MAIN_FIXTURE + ('<div class="book-info"><p class="title">Name</p></div><div class="book-summary"><p>about</p></div>')
MAIN_BODY = '<div class="view-scroll"><ol class="text-wrap no-print"><font>outer <font>inner</font></font><font>next</font></ol></div>'


@pytest.mark.parametrize('url,html,body', [(NOVEL_URL, NOVEL, viewer('line<br>two<span style="display:none">hidden</span>')),
                                           (HOST + '/book', MAIN_PAGE, MAIN_BODY)])
def test_both_engines_read_the_same(browser, url, html, body):
    page = browser.new_page()
    results = []
    for engine in (LOCATOR, DEBUGGER):
        serve(page, {url: (200, html), url + '/body': (200, body)})
        page.crawler_engine = engine
        crawler.navigate(page, url, None, crawler.time.monotonic() + 30)
        found = (crawler.profile_of(page), crawler.extract_episodes(page), crawler.extract_book_info(page))
        page.goto(url + '/body')
        results.append((*found, crawler.extract_content(page)))
    assert results[0] == results[1] and results[0][1] and results[0][3]
    page.close()


def test_the_debugger_engine_does_not_enter_a_closed_shadow_root(browser):
    page = browser.new_page()
    serve(page, {NOVEL_URL: (200, '''<div id="host"></div><script>
      document.getElementById('host').attachShadow({mode: 'closed'}).innerHTML = '<p class="secret">kept</p>';</script>''')})
    page.goto(NOVEL_URL)
    assert DEBUGGER.count(page, '.secret') == 0 and DEBUGGER.count(page, '#host') == 1
    page.close()


@pytest.mark.parametrize('listed,allowed,name', [('', 'example.com', 'locator'), ('example.com', 'example.com', 'browser_debugger'),
                                                 ('other.test', 'example.com,other.test', 'locator'), ('example.com', '', 'locator')])
def test_the_debugger_engine_is_only_for_listed_and_allowed_hosts(monkeypatch, listed, allowed, name):
    monkeypatch.setenv('CRAWLER_DEBUGGER_HOSTS', listed)
    assert engine_for('example.com', set(allowed.split(','))).name == name


@pytest.mark.parametrize('listed', [True, False])
def test_a_collection_uses_one_engine_only(tmp_path, monkeypatch, listed):
    monkeypatch.setenv('CRAWLER_DEBUGGER_HOSTS', 'example.com' if listed else '')
    monkeypatch.setattr(LOCATOR if listed else DEBUGGER, 'run', lambda *a: pytest.fail('the other engine ran'))
    assert collect(tmp_path, novel_pages())['completed'] == 3


@pytest.mark.parametrize('answer', RESTRICTED)
def test_a_restriction_does_not_change_the_engine(tmp_path, monkeypatch, answer):
    monkeypatch.setattr(crawler, 'SESSION_FILE', tmp_path / 'none.json')
    monkeypatch.setenv('CRAWLER_DEBUGGER_HOSTS', 'example.com')
    monkeypatch.setattr(LOCATOR, 'run', lambda *a: pytest.fail('the other engine ran'))
    requested = []
    result = collect(tmp_path, {**novel_pages(), EPISODES[0]: answer}, requested=requested)
    assert result['reason'] == 'blocked' and EPISODES[1] not in requested


def test_a_failing_debugger_engine_is_reported_and_not_replaced(tmp_path, monkeypatch):
    def broken(*args):
        raise EngineError('no protocol')
    monkeypatch.setenv('CRAWLER_DEBUGGER_HOSTS', 'example.com')
    monkeypatch.setattr(DEBUGGER, 'run', broken)
    monkeypatch.setattr(LOCATOR, 'run', lambda *a: pytest.fail('the other engine ran'))
    result = collect(tmp_path, novel_pages())
    assert result['reason'] == 'discovery_failed' and result['error'].startswith('engine_error:')


def test_nothing_is_allowed_or_signed_in_without_settings(monkeypatch):
    monkeypatch.delenv('CRAWLER_ALLOWED_HOSTS', raising=False)
    monkeypatch.delenv('CRAWLER_LOGIN_URL', raising=False)
    assert crawler.allowed_hosts() == set()
    assert not crawler.login_allowed('https://www.example.org/') and not crawler.login_domain('')
    with pytest.raises(crawler.CrawlError):
        crawler.validate_url('https://www.example.org/')
    monkeypatch.setattr(login, 'START', '')
    with pytest.raises(SystemExit, match='CRAWLER_LOGIN_URL'):
        login.main()


@pytest.mark.parametrize('stored,read', [('older-name', 'primary'), ('novel', 'novel'), (None, None)])
def test_older_stored_profile_is_the_main_site(tmp_path, stored, read):
    store = collector.Store(tmp_path / 'job.db')
    store.bind(NOVEL_URL)
    store.set_profile(stored)
    assert store.profile() == read

