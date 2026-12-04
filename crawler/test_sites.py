"""Site profiles, detection and engines, all on made-up local pages."""
from pathlib import Path

import pytest

import collector
import crawler
from detector import Tie, detect_site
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
    monkeypatch.setenv('CRAWLER_ALLOWED_HOSTS', 'example.com,other.example.net')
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
    primary = ('<div class="book-info"><p class="title">t</p></div><div class="book-chapter-content"><div class="book-episode-box">'
             '<div class="episode-list"><div class="episode-items"><a data-cid="1">r</a></div></div></div></div>')
    serve(page, {NOVEL_URL: (200, primary + ''.join(PARTS.values()))})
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
