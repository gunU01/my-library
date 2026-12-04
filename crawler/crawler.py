"""Sequential, authorized HTTPS episode crawler."""
import csv
import ipaddress
import json
import logging
import os
import select
import socket
import socketserver
import sys
import threading
import time
from contextlib import contextmanager
from email.utils import parsedate_to_datetime
from pathlib import Path
from urllib.parse import urlsplit, urldefrag

from playwright.sync_api import sync_playwright, TimeoutError as PlaywrightTimeout, Error as PlaywrightError

import diagnostics
from adapters import BY_NAME, PRIMARY, recognize_generic
from adapters.base import origin
from detector import Tie, detect_site
from engines import LOCATOR, EngineError, engine_for

SCROLL_WAIT_SECONDS = 4.0
MAX_SCROLLS = 100
EPISODE_LINK_SELECTOR = PRIMARY.link_selector
DATA_DIR = Path(__file__).parent / 'data'
SESSION_FILE = Path(os.getenv('CRAWLER_SESSION_FILE') or DATA_DIR / 'session.json')
HEADLESS = True  # the collection browser never shows a window; CRAWLER_HEADLESS is ignored
REQUEST_DELAY = max(2.0, min(10.0, float(os.getenv("CRAWLER_REQUEST_DELAY", "2"))))
TIMEOUT = 10_000
SETTLE_SECONDS = 1.0
TRANSIENT_STATUSES = (408, 500, 502, 503, 504)
MAX_PAGES = max(1, min(20, int(os.getenv("CRAWLER_MAX_PAGES", "20"))))
OPERATION_TIMEOUT = 300
MAX_CHARS = 500_000
MAX_TOTAL_CHARS = 2_000_000
log = logging.getLogger('crawler')


class CrawlError(Exception):
    def __init__(self, code, message, rows=None, transient=False, retry_after=None):
        super().__init__(message)
        self.code = code
        self.transient = transient
        self.retry_after = retry_after  # seconds the site asked us to wait, or None
        self.rows = rows or []


def allowed_hosts():
    return {h.strip().lower() for h in os.getenv('CRAWLER_ALLOWED_HOSTS', '').split(',') if h.strip()}


def validate_url(url):
    try:
        p = urlsplit(url)
        if (len(url) > 4096 or any(ord(c) < 33 for c in url) or '\\' in url
                or p.scheme != 'https' or not p.hostname or p.username is not None
                or p.password is not None or p.port not in (None, 443)
                or p.hostname not in allowed_hosts()):
            raise ValueError
    except ValueError:
        raise CrawlError('destination_denied', '허용된 HTTPS 호스트의 주소만 수집할 수 있습니다.') from None
    return urldefrag(url)[0]


def public_addresses(host):
    try:
        records = socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)
    except OSError as exc:
        raise CrawlError('dns_error', 'DNS 조회 실패') from exc
    if not records or any(not ipaddress.ip_address(r[4][0]).is_global or ipaddress.ip_address(r[4][0]).is_multicast for r in records):
        raise CrawlError('destination_denied', '비공개 또는 특수 목적 IP는 허용되지 않습니다.')
    return records


# Only CONNECT to explicitly allowed HTTPS destinations. Connect to the verified
# numeric address, never resolve the hostname again after validation.
class ConnectHandler(socketserver.StreamRequestHandler):
    def handle(self):
        self.connection.settimeout(10)
        host = None
        try:
            line = self.rfile.readline(8192).decode('ascii').split()
            if len(line) != 3 or line[0] != 'CONNECT':
                raise ValueError
            target = line[1]
            host = target.rsplit(':', 1)[0]
            url = validate_url('https://' + target)
            host = urlsplit(url).hostname
            for _ in range(100):
                header = self.rfile.readline(8192)
                if header in (b'\r\n', b'\n'):
                    break
                if not header or len(header) >= 8192:
                    raise ValueError
            else:
                raise ValueError
            records = public_addresses(host)
            family, kind, proto, _, sockaddr = records[0]
            with socket.socket(family, kind, proto) as upstream:
                upstream.settimeout(10)
                upstream.connect(sockaddr)
                self.connection.sendall(b'HTTP/1.1 200 Connection Established\r\n\r\n')
                end = time.monotonic() + OPERATION_TIMEOUT
                transferred = 0
                while time.monotonic() < end:
                    ready, _, _ = select.select([self.connection, upstream], [], [], 1)
                    for source in ready:
                        chunk = source.recv(65536)
                        if not chunk:
                            return
                        transferred += len(chunk)
                        if transferred > 25_000_000:
                            return
                        (upstream if source is self.connection else self.connection).sendall(chunk)
        except (OSError, ValueError, CrawlError) as exc:
            diagnostics.write('proxy', host=host, error=getattr(exc, 'code', type(exc).__name__))
            try:
                self.connection.sendall(b'HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
            except OSError:
                pass


class ProxyServer(socketserver.ThreadingTCPServer):
    daemon_threads = True
    request_queue_size = 32

    def __init__(self, *args):
        self.slots = threading.BoundedSemaphore(16)
        super().__init__(*args)

    def process_request(self, request, address):
        if not self.slots.acquire(blocking=False):
            self.shutdown_request(request)
            return
        try:
            super().process_request(request, address)
        except BaseException:
            self.slots.release()
            raise

    def process_request_thread(self, request, address):
        try:
            super().process_request_thread(request, address)
        finally:
            self.slots.release()


@contextmanager
def guarded_proxy():
    with ProxyServer(('127.0.0.1', 0), ConnectHandler) as server:
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            yield f'http://127.0.0.1:{server.server_address[1]}'
        finally:
            server.shutdown()
            thread.join()


def parse_retry_after(value, now=None):
    """Seconds from a Retry-After header (a number or an HTTP date), or None when it is absent or unreadable."""
    value = (value or '').strip()
    if value.isdigit():
        return int(value)
    try:
        when = parsedate_to_datetime(value).timestamp()
    except (TypeError, ValueError):
        return None
    return max(0, round(when - (time.time() if now is None else now)))


def check_status(status, retry_after=None, kind=None):
    wait = parse_retry_after(retry_after)
    if status in diagnostics.RESTRICTION_STATUSES:
        hint = f' (사이트 요청 대기 시간: {wait}초)' if wait else ''
        where = f' ({diagnostics.LABELS[kind]})' if kind else ''
        raise CrawlError('access_denied', f'수집 제한 응답: HTTP {status}{where}{hint}', retry_after=wait)
    if status >= 400:
        raise CrawlError('http_error', f'HTTP {status}', transient=status in TRANSIENT_STATUSES, retry_after=wait)


def site_of(page):
    """The profile and engine chosen for this page; a page without them is read as primary with the locator engine."""
    chosen = getattr(page, '__dict__', {})
    return chosen.get('crawler_site') or PRIMARY, chosen.get('crawler_engine') or LOCATOR


def profile_of(page):
    """The name of the profile chosen for this page, or None before one was chosen."""
    adapter = getattr(page, '__dict__', {}).get('crawler_site')
    return adapter.name if adapter else None


def use_site(page, profile):
    page.crawler_site = BY_NAME[profile]


def content_selector(profile=None):
    return BY_NAME.get(profile, PRIMARY).content_selector


UNRECOGNIZED = '페이지 구조를 인식하지 못했습니다.'


def recognize(page, address, deadline):
    """Wait until the page matches a profile well enough, and keep the choice on the page."""
    page.crawler_site = None
    engine = site_of(page)[1]
    end = min(deadline, time.monotonic() + TIMEOUT / 1000)
    while True:
        try:
            adapter = detect_site(page, engine)
        except Tie as exc:
            raise CrawlError('unrecognized_structure', f'{UNRECOGNIZED} (같은 비율로 일치: {exc})') from exc
        except PlaywrightError as exc:  # the page is still changing under the query
            if time.monotonic() >= end:
                raise unreadable(exc) from exc
            adapter = None
        if adapter:
            page.crawler_site = adapter
            log.info('사이트 구조: %s (%s 엔진)', adapter.name, engine.name)
            return adapter
        if time.monotonic() >= end:
            return read_unregistered(page, address, deadline)
        page.wait_for_timeout(100)


def read_unregistered(page, address, deadline):
    """The generic reader, only for a page that shows no sign of a restriction."""
    raise_wall(page)
    if sign := restriction_signal(page, address):
        raise access_wall(sign)
    engine = site_of(page)[1]
    wait_until_settled(page, 'a[href]', deadline)
    try:
        adapter = recognize_generic(page, engine)
    except PlaywrightError as exc:
        raise unreadable(exc) from exc
    if adapter is None:
        raise CrawlError('unrecognized_structure', UNRECOGNIZED)
    page.crawler_site = adapter
    log.info('사이트 구조: %s (%s 엔진)', adapter.name, engine.name)
    return adapter


def unreadable(exc):
    if isinstance(exc, EngineError):
        return CrawlError('engine_error', f'DOM 조회 엔진이 실패했습니다: {exc}')
    return CrawlError('navigation_error', '페이지 구조를 읽지 못했습니다.', transient=True)


def access_wall(sign):
    return CrawlError('access_denied', f'인증 요구 또는 접근 제한 페이지로 보입니다. (징후: {sign})')


def navigate(page, url, selector, deadline):
    """Open `url` and wait for `selector`. Without a selector the page is a work page whose profile is detected."""
    validate_url(url)
    remaining = lambda: max(1, min(TIMEOUT, int((deadline - time.monotonic()) * 1000)))
    if time.monotonic() + REQUEST_DELAY >= deadline:
        raise CrawlError('operation_timeout', '수집 제한 시간을 초과했습니다.')
    time.sleep(REQUEST_DELAY)
    try:
        response = page.goto(url, wait_until='domcontentloaded', timeout=remaining())
    except PlaywrightError as exc:
        proxy = any(code in str(exc) for code in ('ERR_TUNNEL_CONNECTION_FAILED', 'ERR_PROXY'))
        where = f" ({diagnostics.LABELS['proxy']})" if proxy else ''
        raise CrawlError('navigation_error', f'페이지 이동 실패 또는 제한 시간 초과{where}', transient=True) from exc
    if response is None:
        raise CrawlError('navigation_error', '페이지 응답이 없습니다.', transient=True)
    check_status(response.status, response.headers.get('retry-after'), 'main_document')
    validate_url(page.url)
    if selector is None:
        selector = recognize(page, url, deadline).link_selector
    try:
        page.wait_for_selector(selector, state='attached', timeout=remaining())
    except PlaywrightTimeout as exc:
        raise CrawlError('selector_timeout', f'대상 요소를 찾지 못했습니다: {selector}') from exc
    adapter, _ = site_of(page)
    try:
        page.wait_for_function('''({selector, links, pattern, keys}) => Array.from(document.querySelectorAll(selector)).some(el => {
 if (!links) return !!el.innerText?.trim();
 const href = el.getAttribute('href')?.trim();
 if (!href || href.startsWith('#')) return false;
 try { const url = new URL(href, location.href);
  return url.origin === location.origin && new RegExp(pattern).test(url.pathname) && keys.every(key => !!url.searchParams.get(key));
 } catch { return false; } })''',
                               arg={'selector': selector, 'links': selector != adapter.content_selector,
                                    'pattern': adapter.link_pattern, 'keys': list(adapter.link_keys)}, timeout=remaining())
    except PlaywrightTimeout as exc:
        raise CrawlError('empty_content', '대상 요소는 있지만 유효한 링크 또는 본문이 없습니다.') from exc
    wait_until_settled(page, selector, deadline)


def wait_until_settled(page, selector, deadline):
    """Wait until dynamically rendered matches stop changing, so partial results are not read."""
    state, since = None, time.monotonic()
    try:
        while True:
            current = page.locator(selector).evaluate_all(
                'els => els.length + ":" + els.reduce((n, el) => n + el.textContent.length, 0)')
            now = time.monotonic()
            if current != state:
                state, since = current, now
            elif now - since >= SETTLE_SECONDS:
                return
            if now >= deadline:
                raise CrawlError('operation_timeout', '수집 제한 시간을 초과했습니다.')
            page.wait_for_timeout(100)
    except PlaywrightError as exc:
        raise CrawlError('navigation_error', '페이지가 안정되기 전에 변경되었습니다.', transient=True) from exc


LOGIN_WALL_TEXT = ('로그인 후 이용하시기 바랍니다', '로그인을 해주세요')
SESSION_MISSING = '로그인이 필요한 작품입니다(성인 작품 등). 저장된 로그인이 없습니다. crawler 폴더에서 .venv/bin/python login.py 로 로그인한 뒤 서버를 다시 시작하세요.'
SESSION_EXPIRED = '저장된 로그인이 만료되었습니다. crawler 폴더에서 .venv/bin/python login.py 로 다시 로그인한 뒤 서버를 다시 시작하세요.'
LOGIN_REQUIRED = SESSION_MISSING
LOGIN_UNSUPPORTED = '로그인이 필요한 페이지입니다. 이 사이트에는 저장된 로그인을 쓰지 않습니다.'
def login_site():
    """The domain of the main site, from the sign-in address; empty when it is not set."""
    return (urlsplit(os.getenv('CRAWLER_LOGIN_URL', '').strip()).hostname or '').removeprefix('www.')


def login_domain(host):
    site, host = login_site(), (host or '').lstrip('.').lower()
    return bool(site) and (host == site or host.endswith('.' + site))


def private_folder(folder):
    """Create a folder only its owner can read. Of the existing ones, only the default data folder is tightened."""
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    if folder.resolve() == DATA_DIR.resolve():
        folder.chmod(0o700)


def login_allowed(url):
    """The saved login belongs to the main site: it is never used for another site."""
    return login_domain(urlsplit(url).hostname)


def saved_login():
    """The cookies and storage saved by login.py, cut down to the main site's own."""
    try:
        state = json.loads(SESSION_FILE.read_text(encoding='utf-8'))
        return {'cookies': [c for c in state.get('cookies', []) if login_domain(c.get('domain'))],
                'origins': [o for o in state.get('origins', []) if login_domain(urlsplit(o.get('origin', '')).hostname)]}
    except (OSError, ValueError, AttributeError) as exc:
        raise CrawlError('session_expired', SESSION_EXPIRED) from exc


def login_wall(page):
    """True when the page asks the reader to log in, as the main site does for adult works."""
    try:
        text = page.evaluate('document.body.innerText')
    except PlaywrightError:
        return False
    return any(sign in text for sign in LOGIN_WALL_TEXT)


CAPTCHA_FRAMES = ('iframe[src*="recaptcha/api2/bframe"]:visible, iframe[src*="hcaptcha.com"]:visible, '
                  'iframe[src*="challenges.cloudflare.com"]:visible, .g-recaptcha:visible, .h-captcha:visible, .cf-turnstile:visible')
CAPTCHA_TEXT = ('자동입력 방지', '자동 입력 방지', '보안문자', '캡차')
CAPTCHA_REQUIRED = '캡차(자동 입력 방지) 화면이 나타났습니다. 사이트가 사람 확인을 요구하므로 수집을 중단합니다. 브라우저에서 직접 확인한 뒤 나중에 다시 시도하세요.'


def captcha_wall(page):
    """True when the page asks for a captcha. Only detected: it is never solved or avoided."""
    try:
        if page.locator(CAPTCHA_FRAMES).count() > 0:
            return True
        text = page.evaluate('document.body.innerText')
    except PlaywrightError:
        return False
    return any(sign in text for sign in CAPTCHA_TEXT)


DEFENDER_PATH = '/defender'
DEFENDER_MESSAGE = '사이트가 확인 화면(/defender)으로 보냈습니다. 사이트 오류일 수도 있어 시간을 두고 다시 확인합니다. 확인 화면을 넘기려고 하지는 않습니다.'


def defender_redirect(page):
    """True when the site sent the visit to its own /defender page. Only noted: the page is never opened further or passed."""
    try:
        return urlsplit(page.url).path.startswith(DEFENDER_PATH)
    except PlaywrightError:
        return False


def raise_wall(page, cause=None):
    """Raise when the page is a screen that asks for a person: the site's check page, a captcha or a login."""
    if defender_redirect(page):
        raise CrawlError('defender_redirect', DEFENDER_MESSAGE) from cause
    if captcha_wall(page):
        raise CrawlError('captcha_required', CAPTCHA_REQUIRED) from cause
    if login_wall(page):
        raise CrawlError('login_required', LOGIN_REQUIRED) from cause


def restriction_signal(page, address):
    """Describe a generic sign of an access wall, or return None."""
    try:
        current = urlsplit(page.url)
        if current.scheme == 'https' and current.path != urlsplit(address).path:
            return f'다른 경로로 이동: {current.path}'  # the path only: a query may hold a token
        if page.locator('input[type=password]:visible').count() > 0:
            return '비밀번호 입력란'
    except PlaywrightError:
        pass
    return None


def load_lazy_episodes(page, deadline):
    """Scroll the listing until no more episode links appear (seen on the real page: 25 per scroll)."""
    selector = site_of(page)[0].link_selector
    links = page.locator(selector)
    try:
        for _ in range(MAX_SCROLLS):
            if time.monotonic() >= deadline:
                raise CrawlError('operation_timeout', '회차 목록을 끝까지 불러오기 전에 제한 시간을 초과했습니다.')
            count = links.count()
            page.evaluate('window.scrollTo(0, document.documentElement.scrollHeight)')
            wait_end = time.monotonic() + SCROLL_WAIT_SECONDS
            while links.count() <= count and time.monotonic() < wait_end:
                page.wait_for_timeout(100)
            if links.count() <= count:
                return
            wait_until_settled(page, selector, deadline)
        log.warning('스크롤 한도 %d회에 도달했습니다. 목록이 더 있을 수 있습니다.', MAX_SCROLLS)
    except PlaywrightError as exc:
        raise CrawlError('navigation_error', '회차 목록을 불러오는 중 오류가 났습니다.', transient=True) from exc


def read(call, *args):
    """Run an adapter's query, naming a failure of the engine."""
    try:
        return call(*args)
    except EngineError as exc:
        raise unreadable(exc) from exc


def extract_episodes(page):
    adapter, engine = site_of(page)
    return read(adapter.episodes, page, engine, validate_url)


def extract_book_info(page):
    """The work's summary, keywords, title and genres from its page. Whatever the page lacks is empty."""
    adapter, engine = site_of(page)
    return read(adapter.info, page, engine)


def oldest_first(episodes):
    """Sort by the episode number when the profile reads one. Else reverse a newest-first listing: `sortno` only
    tells the direction; it is not read as an episode number."""
    if episodes and all(e.get('order') is not None for e in episodes):
        return sorted(episodes, key=lambda e: e['order'])
    def sort_value(episode):
        return int(dict(part.partition('=')[::2] for part in urlsplit(episode['link']).query.split('&'))['sortno'])
    try:
        newest_first = len(episodes) > 1 and sort_value(episodes[0]) > sort_value(episodes[-1])
    except (KeyError, ValueError):
        return episodes
    return episodes[::-1] if newest_first else episodes


def extract_content(page):
    adapter, engine = site_of(page)
    if adapter.cautious:
        raise_wall(page)
    text = read(adapter.content, page, engine)
    if text is None:
        raise CrawlError('unrecognized_structure', f'{UNRECOGNIZED} (본문 영역을 하나로 정할 수 없습니다.)')
    return text


@contextmanager
def browser_session(url, browser_handles_signals=True, logged_in=False):
    """Yield (page, visit, verify) inside the guarded proxy and request filter.

    Pages are opened without an account. `logged_in` adds the cookies saved by login.py and is
    used only for a work that asks for a login, so the account is not exposed to every request."""
    try:
        with guarded_proxy() as proxy, sync_playwright() as pw:
            browser = pw.chromium.launch(headless=HEADLESS, proxy={'server': proxy, 'bypass': '<-loopback>'}, args=['--disable-quic', '--disable-background-networking', '--force-webrtc-ip-handling-policy=disable_non_proxied_udp'],
                                         handle_sigint=browser_handles_signals, handle_sigterm=browser_handles_signals)
            try:
                context_options = {'service_workers': 'block', 'accept_downloads': False}
                if logged_in and login_allowed(url) and SESSION_FILE.is_file():  # Cookies saved by login.py, so adult works open as for the logged-in reader.
                    context_options['storage_state'] = saved_login()
                user_agent = os.getenv('CRAWLER_USER_AGENT', '').strip()
                if user_agent:
                    context_options['user_agent'] = user_agent
                context = browser.new_context(**context_options)
                try:
                    denied = []
                    stage = ['discovery']
                    blocked_hosts = set()  # data hosts refused by the allowlist; names only, never URLs
                    def guard(route):
                        request = route.request
                        try:
                            validate_url(request.url)
                            if request.is_navigation_request() and origin(request.url) != origin(url):
                                raise CrawlError('destination_denied', '다른 출처로 이동할 수 없습니다.')
                        except CrawlError:
                            if request.is_navigation_request():
                                listed = urlsplit(request.url).hostname in allowed_hosts()
                                kind = 'navigation_refused' if listed else 'host_not_allowed'
                                diagnostics.write(kind, stage[0], **diagnostics.request_fields(request))
                                denied.append(kind)
                            elif request.resource_type in ('xhr', 'fetch'):
                                blocked_hosts.add(urlsplit(request.url).hostname or '?')
                            route.abort()
                            return
                        if request.resource_type in ('image', 'media', 'font'):
                            route.abort()
                        else:
                            route.continue_()
                    context.route('**/*', guard)
                    context.route_web_socket('**/*', lambda ws: ws.close())
                    page = context.new_page()
                    page.crawler_engine = engine_for(urlsplit(url).hostname, allowed_hosts())  # settled before any visit
                    pending, restricted = [], []  # refused responses not yet logged; those that stop the collection
                    page.on('response', lambda r: pending.append(r) if r.status in diagnostics.RESTRICTION_STATUSES else None)

                    def log_pending():
                        while pending:
                            response = pending.pop(0)
                            kind = diagnostics.record(response, page, stage[0])
                            if response.request.resource_type in diagnostics.STOPPING_TYPES:
                                restricted.append((response.status, response.headers.get('retry-after'), kind))

                    def verify():
                        log_pending()
                        if denied:
                            where = f" ({diagnostics.LABELS[denied[0]]})" if denied[0] in diagnostics.LABELS else ''
                            raise CrawlError('destination_denied', f'허용되지 않은 페이지 이동이 차단되었습니다.{where}')
                        if restricted:
                            check_status(*restricted[0])

                    def visit(address, selector, deadline):
                        log_pending()  # late ones belong to the visit before
                        stage[0] = 'discovery' if selector is None else 'extraction'
                        denied.clear()
                        restricted.clear()
                        try:
                            navigate(page, address, selector, deadline)
                        except CrawlError as exc:
                            if exc.code in ('selector_timeout', 'empty_content', 'unrecognized_structure'):
                                raise_wall(page, exc)
                                if sign := restriction_signal(page, address):
                                    raise access_wall(sign) from exc
                                if blocked_hosts:
                                    raise CrawlError(exc.code, f'{exc} (허용 목록에 없어 차단한 데이터 호스트: {", ".join(sorted(blocked_hosts))})') from exc
                            raise
                        finally:
                            verify()
                        if origin(page.url) != origin(url):
                            raise CrawlError('destination_denied', '다른 출처로 이동할 수 없습니다.')
                        if site_of(page)[0].redirected(address, page.url):
                            # A redirect away from the viewer is often a captcha or login screen. Only its path is reported.
                            raise_wall(page)
                            raise access_wall(f'다른 경로로 이동: {urlsplit(page.url).path}')

                    try:
                        yield page, visit, verify
                    finally:
                        diagnostics.read(log_pending)
                finally:
                    context.close()
            finally:
                browser.close()
    except PlaywrightError as exc:
        raise CrawlError('browser_error', '브라우저 실행 또는 처리 실패') from exc


def crawl_rows(url):
    url = validate_url(url)
    public_addresses(urlsplit(url).hostname)
    rows = []
    deadline = time.monotonic() + OPERATION_TIMEOUT
    try:
        with browser_session(url) as (page, visit, _):
            visit(url, None, deadline)
            adapter = site_of(page)[0]
            if adapter is not PRIMARY:  # the main site keeps this short call as it was: the first screen of the listing
                load_lazy_episodes(page, deadline)
            episodes = extract_episodes(page)
            if adapter is not PRIMARY:
                episodes = oldest_first(episodes)
            if not episodes:
                raise CrawlError('empty_content', '허용된 회차 링크가 없습니다.')
            total = min(len(episodes), MAX_PAGES)
            for index, episode in enumerate(episodes[:total], 1):
                visit(episode['link'], adapter.content_selector, deadline)
                text = extract_content(page)
                if not text:
                    raise CrawlError('empty_content', '회차 본문이 비어 있습니다.')
                if len(text) > MAX_CHARS or sum(len(r['text']) for r in rows) + len(text) > MAX_TOTAL_CHARS:
                    raise CrawlError('size_limit', '본문 크기 제한을 초과했습니다.')
                rows.append({**episode, 'text': text})
                log.info('[%d/%d] %s: %d자', index, total, episode['title'], len(text))
            if len(episodes) > total:
                raise CrawlError('page_limit', f'최대 {MAX_PAGES}회차까지만 수집했습니다.')
    except CrawlError as exc:
        exc.rows = rows
        raise
    return rows


def crawl(url: str) -> list[dict]:
    return [{'title': r['title'], 'text': r['text']} for r in crawl_rows(url)]


def csv_cell(value):
    """A spreadsheet runs text that starts like a formula; a leading quote keeps it text."""
    return "'" + value if isinstance(value, str) and value.startswith(('=', '+', '-', '@', '\t', '\r')) else value


def save_csv(rows, out):
    with open(out, 'w', newline='', encoding='utf-8-sig') as file:
        writer = csv.DictWriter(file, fieldnames=['title', 'link', 'content'])
        writer.writeheader()
        writer.writerows({k: csv_cell(v) for k, v in (('title', r['title']), ('link', r['link']), ('content', r['text']))} for r in rows)


if __name__ == '__main__':
    logging.basicConfig(level=logging.INFO, format='%(message)s')
    if len(sys.argv) not in (2, 3):
        sys.exit('Usage: python crawler.py URL [OUT.csv]')
    try:
        rows = crawl_rows(sys.argv[1])
    except CrawlError as exc:
        save_csv(exc.rows, sys.argv[2] if len(sys.argv) == 3 else 'result.csv')
        sys.exit(str(exc))
    save_csv(rows, sys.argv[2] if len(sys.argv) == 3 else 'result.csv')
