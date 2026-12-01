"""Sequential, authorized HTTPS episode crawler."""
import csv
import ipaddress
import logging
import os
import select
import socket
import socketserver
import sys
import threading
import time
from contextlib import contextmanager
from urllib.parse import urljoin, urlsplit, urldefrag

from playwright.sync_api import sync_playwright, TimeoutError as PlaywrightTimeout, Error as PlaywrightError

EPISODE_SELECTOR = '.book-chapter-content .book-episode-box .episode-list'
TITLE_SELECTOR = '.book-subtitle'
LINK_SELECTOR = '.episode-items a[href][data-cid]'
EPISODE_LINK_SELECTOR = f'{EPISODE_SELECTOR} {LINK_SELECTOR}'
CONTENT_SELECTOR = '.view-scroll ol.text-wrap.no-print font'
REQUEST_DELAY = max(2.0, min(10.0, float(os.getenv("CRAWLER_REQUEST_DELAY", "2"))))
TIMEOUT = 10_000
MAX_PAGES = max(1, min(20, int(os.getenv("CRAWLER_MAX_PAGES", "20"))))
OPERATION_TIMEOUT = 300
MAX_CHARS = 500_000
MAX_TOTAL_CHARS = 2_000_000
log = logging.getLogger('crawler')


class CrawlError(Exception):
    def __init__(self, code, message, rows=None):
        super().__init__(message)
        self.code = code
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
        try:
            line = self.rfile.readline(8192).decode('ascii').split()
            if len(line) != 3 or line[0] != 'CONNECT':
                raise ValueError
            target = line[1]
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
        except (OSError, ValueError, CrawlError):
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


def origin(url):
    p = urlsplit(url)
    return p.scheme, p.hostname, p.port or 443


def check_status(status):
    if status in (401, 403, 429, 451):
        raise CrawlError('access_denied', f'수집 제한 응답: HTTP {status}')
    if status >= 400:
        raise CrawlError('http_error', f'HTTP {status}')


def navigate(page, url, selector, deadline):
    validate_url(url)
    remaining = lambda: max(1, min(TIMEOUT, int((deadline - time.monotonic()) * 1000)))
    if time.monotonic() + REQUEST_DELAY >= deadline:
        raise CrawlError('operation_timeout', '수집 제한 시간을 초과했습니다.')
    time.sleep(REQUEST_DELAY)
    try:
        response = page.goto(url, wait_until='domcontentloaded', timeout=remaining())
    except PlaywrightError as exc:
        raise CrawlError('navigation_error', '페이지 이동 실패 또는 제한 시간 초과') from exc
    if response is None:
        raise CrawlError('navigation_error', '페이지 응답이 없습니다.')
    check_status(response.status)
    validate_url(page.url)
    try:
        page.wait_for_selector(selector, state='attached', timeout=remaining())
    except PlaywrightTimeout as exc:
        raise CrawlError('selector_timeout', f'대상 요소를 찾지 못했습니다: {selector}') from exc
    try:
        page.wait_for_function('''({selector, links}) => Array.from(document.querySelectorAll(selector)).some(el => {
 if (!links) return !!el.innerText?.trim();
 const href = el.getAttribute('href')?.trim();
 if (!href || href.startsWith('#')) return false;
 try { const url = new URL(href, location.href);
  return url.origin === location.origin && url.pathname === '/viewer' && ['cid','bookCode','sortno'].every(key => !!url.searchParams.get(key));
 } catch { return false; } })''',
                               arg={'selector': selector, 'links': selector != CONTENT_SELECTOR}, timeout=remaining())
    except PlaywrightTimeout as exc:
        raise CrawlError('empty_content', '대상 요소는 있지만 유효한 링크 또는 본문이 없습니다.') from exc


def extract_episodes(page):
    data = page.locator(EPISODE_LINK_SELECTOR).evaluate_all(
        '''(anchors, titleSelector) => anchors.map(anchor => {
            const episode = anchor.closest('.episode-list');
            // Search outward while the box holds only this link, so titles are not shared.
            let box = anchor;
            while (box !== episode && !box.querySelector(titleSelector)
                    && box.parentElement?.querySelectorAll('a[data-cid]').length === 1) box = box.parentElement;
            const title = box.querySelector(titleSelector);
            return { title: title?.textContent?.trim() || anchor.textContent?.trim() || '',
                link: anchor.getAttribute('href'), cid: anchor.getAttribute('data-cid') };
        })''', TITLE_SELECTOR)
    seen, episodes = set(), []
    for row in data:
        href = (row.get('link') or '').strip()
        if not href or href.startswith('#') or not (row.get('cid') or '').strip():
            continue
        try:
            link = urldefrag(urljoin(page.url, href))[0]
            parsed = urlsplit(link)
            if origin(link) != origin(page.url) or parsed.path != '/viewer':
                continue
            validate_url(link)
            # Inspect parameter names without decoding or rewriting the original CID.
            keys = {part.partition('=')[0] for part in parsed.query.split('&') if part.partition('=')[1] and part.partition('=')[2]}
            if not {'cid', 'bookCode', 'sortno'}.issubset(keys):
                continue
            if link == urldefrag(page.url)[0] or link in seen:
                continue
        except (ValueError, CrawlError):
            continue
        seen.add(link)
        episodes.append({'title': row['title'], 'link': link})
        log.debug('회차 발견: %s', row['title'])
    log.info('DOM 링크 %d개 / 유효 회차 %d개', len(data), len(episodes))
    return episodes


def extract_content(page):
    parts = page.locator(CONTENT_SELECTOR).evaluate_all('''els => els.filter(el => !el.parentElement.closest('font')).map(el => el.innerText.trim()).filter(Boolean)''')
    return '\n'.join(parts)


def crawl_rows(url):
    url = validate_url(url)
    public_addresses(urlsplit(url).hostname)
    rows = []
    deadline = time.monotonic() + OPERATION_TIMEOUT
    try:
        with guarded_proxy() as proxy, sync_playwright() as pw:
            browser = pw.chromium.launch(headless=True, proxy={'server': proxy, 'bypass': '<-loopback>'}, args=['--disable-quic', '--disable-background-networking', '--force-webrtc-ip-handling-policy=disable_non_proxied_udp'])
            try:
                context = browser.new_context(service_workers='block', accept_downloads=False)
                try:
                    denied = []
                    def guard(route):
                        request = route.request
                        try:
                            validate_url(request.url)
                            if request.is_navigation_request() and origin(request.url) != origin(url):
                                raise CrawlError('destination_denied', '다른 출처로 이동할 수 없습니다.')
                        except CrawlError:
                            if request.is_navigation_request():
                                denied.append(request.url)
                            route.abort()
                            return
                        if request.resource_type in ('image', 'media', 'font'):
                            route.abort()
                        else:
                            route.continue_()
                    context.route('**/*', guard)
                    context.route_web_socket('**/*', lambda ws: ws.close())
                    page = context.new_page()
                    restricted = []
                    page.on('response', lambda r: restricted.append(r.status) if r.status in (401, 403, 429, 451) and r.request.resource_type in ('document', 'xhr', 'fetch') else None)
                    def visit(address, selector):
                        denied.clear()
                        restricted.clear()
                        try:
                            navigate(page, address, selector, deadline)
                        finally:
                            if denied:
                                raise CrawlError('destination_denied', '허용되지 않은 페이지 이동이 차단되었습니다.')
                            if restricted:
                                check_status(restricted[0])
                        if origin(page.url) != origin(url):
                            raise CrawlError('destination_denied', '다른 출처로 이동할 수 없습니다.')
                    visit(url, EPISODE_LINK_SELECTOR)
                    episodes = extract_episodes(page)
                    if not episodes:
                        raise CrawlError('empty_content', '허용된 회차 링크가 없습니다.')
                    total = min(len(episodes), MAX_PAGES)
                    for index, episode in enumerate(episodes[:total], 1):
                        visit(episode['link'], CONTENT_SELECTOR)
                        text = extract_content(page)
                        if not text:
                            raise CrawlError('empty_content', '회차 본문이 비어 있습니다.')
                        if len(text) > MAX_CHARS or sum(len(r['text']) for r in rows) + len(text) > MAX_TOTAL_CHARS:
                            raise CrawlError('size_limit', '본문 크기 제한을 초과했습니다.')
                        rows.append({**episode, 'text': text})
                        log.info('[%d/%d] %s: %d자', index, total, episode['title'], len(text))
                    if len(episodes) > total:
                        raise CrawlError('page_limit', f'최대 {MAX_PAGES}회차까지만 수집했습니다.')
                finally:
                    context.close()
            finally:
                browser.close()
    except CrawlError as exc:
        exc.rows = rows
        raise
    except PlaywrightError as exc:
        raise CrawlError('browser_error', '브라우저 실행 또는 처리 실패', rows) from exc
    return rows


def crawl(url: str) -> list[dict]:
    return [{'title': r['title'], 'text': r['text']} for r in crawl_rows(url)]


def save_csv(rows, out):
    with open(out, 'w', newline='', encoding='utf-8-sig') as file:
        writer = csv.DictWriter(file, fieldnames=['title', 'link', 'content'])
        writer.writeheader()
        writer.writerows({'title': r['title'], 'link': r['link'], 'content': r['text']} for r in rows)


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
