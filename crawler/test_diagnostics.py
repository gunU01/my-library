"""Refused responses are told apart and logged without secrets. Pages are served locally."""
import json
import logging
import socket
from urllib.parse import urlsplit

import pytest
from playwright.sync_api import Error as PlaywrightError

import crawler
import diagnostics

SITE = 'https://example.com'
PAGE = SITE + '/page'
SECRETS = ('MARKQUERY', 'MARKCOOKIE', 'MARKAUTH', 'MARKBODY', 'MARKLINK')


@pytest.fixture(autouse=True)
def local(monkeypatch):
    monkeypatch.setenv('CRAWLER_ALLOWED_HOSTS', 'example.com')
    monkeypatch.delenv('CRAWLER_DEBUGGER_HOSTS', raising=False)
    monkeypatch.setattr(crawler, 'REQUEST_DELAY', 0)
    monkeypatch.setattr(crawler, 'SETTLE_SECONDS', 0.3)
    monkeypatch.setattr(crawler, 'TIMEOUT', 5000)
    monkeypatch.setattr(crawler, 'public_addresses', lambda host: [])


def entries(caplog):
    return [json.loads(r.getMessage().split(' ', 1)[1]) for r in caplog.records if r.getMessage().startswith('refused_response ')]


def visit(pages, address=PAGE):
    """Open a local page in the real browser session. A page shows its body text once its other request ended."""
    with crawler.browser_session(address) as (page, go, verify):
        def handle(route):
            if route.request.url not in pages:
                return route.fallback()  # on to the session's own guard
            status, body, headers = pages[route.request.url]
            route.fulfill(status=status, body=body, headers={'content-type': 'text/html; charset=utf-8', **headers})
        page.route('**/*', handle)
        go(address, crawler.content_selector(None), crawler.time.monotonic() + 30)
        verify()


def refused(headers=None):
    body = '<p>refused</p><a href="/x?k=MARKLINK">x</a><script>var token="MARKBODY"</script>'
    return 403, body, headers or {}


def document(script):
    return 200, f'<body><script>const done = () => document.body.insertAdjacentHTML("beforeend", `<div class="view-scroll"><ol class="text-wrap no-print"><font>ok</font></ol></div>`);{script}</script></body>', {}


def test_main_document(caplog):
    address = PAGE + '?access=MARKQUERY#part'
    headers = {'set-cookie': 'a=MARKCOOKIE', 'authorization': 'Bearer MARKAUTH', 'server': 'test'}
    with caplog.at_level(logging.WARNING, 'crawler'), pytest.raises(crawler.CrawlError) as caught:
        visit({PAGE + '?access=MARKQUERY': refused(headers)}, address)
    assert caught.value.code == 'access_denied' and '메인 문서' in str(caught.value)
    [entry] = entries(caplog)
    assert (entry['kind'], entry['status'], entry['method'], entry['main_frame']) == ('main_document', 403, 'GET', True)
    assert entry['url'] == PAGE + '?access=***' and entry['redirect_chain'] == [entry['url']]
    assert entry['headers']['server'] == 'test' and entry['headers']['authorization'] == '***'
    assert 'refused' in entry['body'] and entry['stage'] == 'extraction'
    assert not any(secret in caplog.text for secret in SECRETS)


@pytest.mark.parametrize('script,kind,label', [
    ('fetch("/api").then(done)', 'background_request', '백그라운드 요청'),
    ('const f = document.createElement("iframe"); f.onload = done; f.src = "/api"; document.body.append(f)', 'inner_document', '하위 문서')])
def test_refusal_inside_a_loaded_page_stops(caplog, script, kind, label):
    with caplog.at_level(logging.WARNING, 'crawler'), pytest.raises(crawler.CrawlError) as caught:
        visit({PAGE: document(script), SITE + '/api': refused()})
    assert caught.value.code == 'access_denied' and label in str(caught.value)
    assert [e['kind'] for e in entries(caplog)] == [kind]


def test_other_resource_is_logged_and_collection_goes_on(caplog):
    script = 'const s = document.createElement("script"); s.onerror = done; s.src = "/api"; document.body.append(s)'
    with caplog.at_level(logging.WARNING, 'crawler'):
        visit({PAGE: document(script), SITE + '/api': refused()})
    assert [e['kind'] for e in entries(caplog)] == ['other_resource']


def test_unlisted_host(caplog):
    script = 'location.href = "https://unlisted.example.org/?q=MARKQUERY"'
    with caplog.at_level(logging.WARNING, 'crawler'), pytest.raises(crawler.CrawlError) as caught:
        visit({PAGE: document(script)})
    assert caught.value.code == 'destination_denied' and '허용 목록에 없는 호스트' in str(caught.value)
    assert [e['kind'] for e in entries(caplog)] == ['host_not_allowed'] and 'MARKQUERY' not in caplog.text


def test_proxy_failure_is_named():
    class Page:
        def goto(self, *args, **kwargs):
            raise PlaywrightError('net::ERR_TUNNEL_CONNECTION_FAILED at ' + PAGE)
    with pytest.raises(crawler.CrawlError) as caught:
        crawler.navigate(Page(), PAGE, None, crawler.time.monotonic() + 30)
    assert caught.value.code == 'navigation_error' and '검증 프록시' in str(caught.value)


def test_proxy_refusal_is_logged(caplog):
    with caplog.at_level(logging.WARNING, 'crawler'), crawler.guarded_proxy() as proxy:
        with socket.create_connection(('127.0.0.1', urlsplit(proxy).port), timeout=5) as client:
            client.sendall(b'CONNECT unlisted.example.org:443 HTTP/1.1\r\n\r\n')
            assert client.recv(100).startswith(b'HTTP/1.1 403')
    [entry] = entries(caplog)
    assert (entry['kind'], entry['host'], entry['error']) == ('proxy', 'unlisted.example.org', 'destination_denied')


def test_masking():
    assert diagnostics.mask_url('https://u:p@example.com/a?x=1&flag#f') == 'https://example.com/a?x=***&***'
    assert diagnostics.safe_headers({'Location': '/n?t=1', 'Set-Cookie': 'a=1', 'Cookie': 'a=1'}) == {'location': '/n?t=***', 'set-cookie': '***', 'cookie': '***'}
    assert diagnostics.body_preview('image/png', 'x') == 'unavailable'
    assert diagnostics.body_preview('application/json', '{"id": "' + 'a' * 40 + '"}') == '{"id": "***"}'
    assert len(diagnostics.body_preview('text/plain', 'word ' * 500)) == 500


@pytest.mark.parametrize('text,masked', [
    ('<p>Your IP: 203.0.113.7.</p>', '<p>Your IP: ***.</p>'),
    ('<p>IP 2001:db8:85a3::8a2e:370:7334</p>', '<p>IP ***</p>'),
    ('<b>::ffff:203.0.113.7</b>', '<b>***</b>'),
    ('contact user.name+x@example.com now', 'contact *** now'),
    ('at 12:34:56, version 1.2.3, p::after', 'at 12:34:56, version 1.2.3, p::after')])
def test_body_masks_addresses(text, masked):
    assert diagnostics.body_preview('text/html', text) == masked
