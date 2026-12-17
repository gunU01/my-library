"""Screens that ask for a person or refuse the visit. They are only noticed, never solved or passed."""
from urllib.parse import urlsplit

from playwright.sync_api import Error as PlaywrightError

from errors import CrawlError

LOGIN_WALL_TEXT = ('로그인 후 이용하시기 바랍니다', '로그인을 해주세요')
SESSION_MISSING = '로그인이 필요한 작품입니다(성인 작품 등). 저장된 로그인이 없습니다. crawler 폴더에서 .venv/bin/python login.py 로 로그인한 뒤 서버를 다시 시작하세요.'
SESSION_EXPIRED = '저장된 로그인이 만료되었습니다. crawler 폴더에서 .venv/bin/python login.py 로 다시 로그인한 뒤 서버를 다시 시작하세요.'
LOGIN_REQUIRED = SESSION_MISSING
LOGIN_UNSUPPORTED = '로그인이 필요한 페이지입니다. 이 사이트에는 저장된 로그인을 쓰지 않습니다.'

def access_wall(sign):
    return CrawlError('access_denied', f'인증 요구 또는 접근 제한 페이지로 보입니다. (징후: {sign})')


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
