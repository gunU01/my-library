"""Record which request a site, the allowed host list or the checking proxy refused.

Entries stay in the local log. Query values, unlisted headers and token-like text are masked."""
import ipaddress
import json
import logging
import re
from datetime import datetime, timezone
from urllib.parse import urlsplit, urlunsplit

log = logging.getLogger('crawler')

RESTRICTION_STATUSES = (401, 403, 429, 451)
STOPPING_TYPES = ('document', 'xhr', 'fetch')
LABELS = {'main_document': '메인 문서', 'inner_document': '하위 문서', 'background_request': '백그라운드 요청',
          'host_not_allowed': '허용 목록에 없는 호스트', 'proxy': '검증 프록시'}
LISTED_HEADERS = {'content-type', 'content-length', 'server', 'date', 'retry-after', 'location', 'cache-control'}
MASK = '***'
BODY_CHARS = 500
UNAVAILABLE = 'unavailable'


def kind_of(resource_type, main_frame):
    if resource_type == 'document':
        return 'main_document' if main_frame else 'inner_document'
    return 'background_request' if resource_type in ('xhr', 'fetch') else 'other_resource'


def mask_url(url):
    """The address without user information or fragment, with every query value masked."""
    try:
        p = urlsplit(url)
        query = '&'.join(f"{part.split('=', 1)[0]}={MASK}" if '=' in part else MASK for part in p.query.split('&') if part)
        return urlunsplit((p.scheme, p.netloc.rsplit('@', 1)[-1], p.path, query, ''))
    except ValueError:
        return UNAVAILABLE


def safe_headers(headers):
    return {name: (mask_url(value) if name == 'location' else value) if name in LISTED_HEADERS else MASK
            for name, value in ((name.lower(), value) for name, value in headers.items())}


def mask_addresses(text):
    """Block pages often print the reader's own IP address."""
    def ipv6(match):
        found = match.group().rstrip('.')
        try:
            ipaddress.IPv6Address(found)
        except ValueError:
            return match.group()
        return MASK + match.group()[len(found):]

    text = re.sub(r'[\w.+-]+@[\w-]+(\.[\w-]+)+', MASK, text)
    text = re.sub(r'(?<![\w:.])(?=[0-9A-Fa-f]*:[0-9A-Fa-f]*:)[0-9A-Fa-f:.]+(?!\w)', ipv6, text)
    return re.sub(r'(?<![\d.])(\d{1,3}\.){3}\d{1,3}(?!\.?\d)', MASK, text)


def body_preview(content_type, text):
    if not re.match(r'text/|application/([\w.+-]*\+)?(json|xml|javascript)', (content_type or '').lower()):
        return UNAVAILABLE
    text = mask_addresses(text[:20_000])
    text = re.sub(r'''([?&][^=&\s"'<>]+=)[^&\s"'<>]+''', rf'\1{MASK}', text)
    text = re.sub(r'''(?i)((?:token|passw|secret|session|auth|cookie|key|sid)[\w-]*["']?\s*[:=]\s*["']?)[^"'\s,;&<>}]+''', rf'\1{MASK}', text)
    text = re.sub(r'[A-Za-z0-9+/_=.%-]{24,}', MASK, text)
    return text[:BODY_CHARS]


def redirect_chain(request):
    chain = []
    while request:
        chain.append(mask_url(request.url))
        request = request.redirected_from
    return chain[::-1]


def read(getter):
    """A detail that cannot be read must never change the result of a collection."""
    try:
        return getter()
    except Exception:
        return UNAVAILABLE


def write(kind, stage=None, **fields):
    entry = {'time': datetime.now(timezone.utc).isoformat(timespec='seconds'), 'stage': stage, 'kind': kind, **fields}
    log.warning('refused_response %s', json.dumps(entry, ensure_ascii=False))


def request_fields(request):
    url = read(lambda: request.url)
    return {'method': read(lambda: request.method), 'resource_type': read(lambda: request.resource_type),
            'host': read(lambda: urlsplit(url).hostname), 'url': mask_url(url)}


def record(response, page, stage):
    """Log one refused response and return its kind."""
    request = response.request
    main_frame = read(lambda: request.frame == page.main_frame) is True
    kind = kind_of(request.resource_type, main_frame)
    headers = read(response.all_headers)
    content_type = headers.get('content-type') if isinstance(headers, dict) else None
    write(kind, stage, status=response.status, main_frame=main_frame, **request_fields(request),
          redirect_chain=read(lambda: redirect_chain(request)),
          headers=read(lambda: safe_headers(headers)),
          body=read(lambda: body_preview(content_type, response.text())))
    return kind
