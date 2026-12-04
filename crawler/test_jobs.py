"""Offline tests for the local job API: the collector source is faked."""
import importlib
import threading
import time
from contextlib import contextmanager

import pytest
from fastapi.testclient import TestClient

import collector
import crawler
import jobs
import server

URL = 'https://example.com/list'
ORIGIN = 'http://127.0.0.1:5500'


@pytest.fixture(autouse=True)
def environment(monkeypatch, tmp_path):
    monkeypatch.setenv('CRAWLER_ALLOWED_HOSTS', 'example.com')
    monkeypatch.setenv('CRAWLER_DATA_DIR', str(tmp_path))
    monkeypatch.setattr(crawler, 'public_addresses', lambda host: [])
    monkeypatch.setattr(collector, 'PACE_SECONDS', (0, 0))
    yield
    jobs.manager.shutdown()
    jobs.manager.reset()


@pytest.fixture
def client():
    return TestClient(server.app, base_url='http://127.0.0.1:8000', headers={'Origin': ORIGIN})


def fake_source(count, gate=None, error=None, info=None):
    found = [{'title': f'ep {i}', 'cid': str(i), 'href': f'/viewer?cid={i}',
              'link': f'https://example.com/viewer?cid={i}&token=secret'} for i in range(1, count + 1)]

    class Source:
        def discover(self):
            return found

        def fetch(self, link):
            if gate and 'cid=2&' in link:
                gate.wait(5)
            if error:
                raise error
            return 'text ' + link.split('cid=')[1].split('&')[0]

    if info is not None:
        Source.info = lambda self: info

    @contextmanager
    def source(url):
        yield Source()
    return source


def finish(client):
    for _ in range(200):
        status = client.post('/jobs/status', json={'url': URL}).json()
        if not status['active']:
            return status
        time.sleep(.02)
    raise AssertionError('job did not finish')


def start(client, limit=1000, **extra):
    return client.post('/jobs/start', json={'url': URL, 'limit': limit, **extra})


def test_start_status_and_results(client, monkeypatch):
    monkeypatch.setattr(collector, 'browser_source', fake_source(3))
    assert start(client).status_code == 202
    status = finish(client)
    assert (status['reason'], status['completed'], status['discovered'], status['limit']) == ('finished', 3, 3, 1000)
    result = client.post('/jobs/results', json={'url': URL}).json()
    assert [(i['title'], i['text']) for i in result['items']] == [('ep 1', 'text 1'), ('ep 2', 'text 2'), ('ep 3', 'text 3')]
    assert not result['more'] and len({i['key'] for i in result['items']}) == 3
    assert 'secret' not in str(result)


def test_results_carry_the_work_info(client, monkeypatch):
    monkeypatch.setattr(collector, 'browser_source', fake_source(2, info={'intro': 'about', 'keywords': 'a, b', 'title': 'Name', 'genres': ['장르 가', '연재중']}))
    start(client)
    finish(client)
    assert client.post('/jobs/results', json={'url': URL}).json()['info'] == {'intro': 'about', 'keywords': 'a, b', 'title': 'Name', 'genres': ['장르 가', '연재중']}


def test_results_without_info_say_so(client, monkeypatch):
    monkeypatch.setattr(collector, 'browser_source', fake_source(1))
    start(client)
    finish(client)
    assert client.post('/jobs/results', json={'url': URL}).json()['info'] is None


def test_results_are_paged(client, monkeypatch):
    monkeypatch.setattr(collector, 'browser_source', fake_source(5))
    monkeypatch.setattr(jobs, 'PAGE_ITEMS', 2)
    start(client)
    finish(client)
    seen, after = [], 0
    while True:
        page = client.post('/jobs/results', json={'url': URL, 'after': after}).json()
        seen += [i['title'] for i in page['items']]
        after = page['next']
        if not page['more']:
            break
    assert seen == [f'ep {i}' for i in range(1, 6)]
    monkeypatch.setattr(jobs, 'PAGE_CHARS', 1)
    assert len(client.post('/jobs/results', json={'url': URL}).json()['items']) == 1


def test_running_job_is_exclusive_and_stoppable(client, monkeypatch):
    gate = threading.Event()
    monkeypatch.setattr(collector, 'browser_source', fake_source(4, gate))
    assert start(client).status_code == 202
    assert start(client).status_code == 429
    assert client.post('/crawl', json={'url': URL}).status_code == 429
    assert client.post('/jobs/stop', json={'url': URL}).json() == {'stopping': True}
    gate.set()
    status = finish(client)
    assert status['reason'] == 'interrupted' and status['pending'] >= 2
    assert client.post('/jobs/stop', json={'url': URL}).json() == {'stopping': False}
    assert start(client).status_code == 202
    assert finish(client)['completed'] == 4


def test_blocked_job_reports_the_error_and_needs_unblock(client, monkeypatch):
    monkeypatch.setattr(collector, 'browser_source', fake_source(2, error=crawler.CrawlError('access_denied', 'HTTP 429')))
    start(client)
    status = finish(client)
    assert status['reason'] == 'blocked' and status['blocked'] == 1 and 'HTTP 429' in status['last_error']
    monkeypatch.setattr(collector, 'browser_source', fake_source(2))
    start(client)
    assert finish(client)['reason'] == 'blocked'
    start(client, unblock=True)
    assert finish(client)['completed'] == 2


def test_unknown_job_is_empty_and_creates_nothing(client, tmp_path):
    status = client.post('/jobs/status', json={'url': URL}).json()
    assert status['discovered'] == 0 and status['reason'] is None
    assert client.post('/jobs/results', json={'url': URL}).json() == {'items': [], 'next': 0, 'more': False, 'info': None}
    assert list(tmp_path.iterdir()) == []


@pytest.mark.parametrize('default', [True, False])
def test_only_the_default_data_folder_is_tightened(client, tmp_path, monkeypatch, default):
    folder = tmp_path / 'data'
    folder.mkdir()
    folder.chmod(0o755)
    if default:
        monkeypatch.delenv('CRAWLER_DATA_DIR')
        monkeypatch.setattr(crawler, 'DATA_DIR', folder)
    else:
        monkeypatch.setenv('CRAWLER_DATA_DIR', str(folder))
    monkeypatch.setattr(collector, 'browser_source', fake_source(1))
    start(client)
    finish(client)
    assert folder.stat().st_mode & 0o777 == (0o700 if default else 0o755)


def test_a_new_custom_data_folder_is_owner_only(client, tmp_path, monkeypatch):
    monkeypatch.setenv('CRAWLER_DATA_DIR', str(tmp_path / 'new'))
    monkeypatch.setattr(collector, 'browser_source', fake_source(1))
    start(client)
    finish(client)
    assert (tmp_path / 'new').stat().st_mode & 0o777 == 0o700


def test_invalid_requests(client):
    for limit in (0, 1001):
        assert start(client, limit).status_code == 422
    assert client.post('/jobs/start', json={'url': 'https://other.test/', 'limit': 1}).status_code == 403


@pytest.mark.parametrize('path', ['/jobs/start', '/jobs/status', '/jobs/stop', '/jobs/results'])
@pytest.mark.parametrize('headers', [{'Origin': 'https://evil.test'}, {'Origin': 'null'}, {'Host': 'rebound.evil.test'}])
def test_only_local_host_and_allowed_origin(client, path, headers):
    assert client.post(path, json={'url': URL, 'limit': 1}, headers=headers).status_code == 403


PUBLIC_APP = 'https://gunu01.github.io'


@pytest.fixture
def preflight(monkeypatch):
    def send(origin, configured=None):
        if configured is None:
            monkeypatch.delenv('CRAWLER_FRONTEND_ORIGINS', raising=False)
        else:
            monkeypatch.setenv('CRAWLER_FRONTEND_ORIGINS', configured)
        importlib.reload(server)
        client = TestClient(server.app, base_url='http://127.0.0.1:8000')
        return client.options('/jobs/status', headers={'Origin': origin, 'Access-Control-Request-Method': 'POST'})
    yield send
    monkeypatch.undo()
    importlib.reload(server)


@pytest.mark.parametrize('origin', [PUBLIC_APP, 'http://127.0.0.1:8000', 'http://localhost:8000', ORIGIN, 'http://localhost:5500'])
def test_default_origins_are_accepted(preflight, origin):
    assert preflight(origin).headers.get('access-control-allow-origin') == origin


def test_default_refuses_other_public_origins(preflight):
    assert preflight('https://other.github.io').status_code == 400


def test_configured_origins_replace_the_default(preflight):
    assert preflight(PUBLIC_APP, configured=ORIGIN).status_code == 400


def test_discovery_error_reaches_the_status(client, monkeypatch):
    @contextmanager
    def source(url):
        class Source:
            def discover(self):
                raise crawler.CrawlError('selector_timeout', 'blocked data host: api.example.net')
        yield Source()
    monkeypatch.setattr(collector, 'browser_source', source)
    start(client)
    status = finish(client)
    assert status['reason'] == 'discovery_failed' and 'api.example.net' in status['last_error']
