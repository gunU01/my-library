"""A cautious reader for pages that match no profile. When anything is ambiguous it reads nothing."""
import re
from urllib.parse import urldefrag, urljoin, urlsplit

from adapters.base import Adapter, origin

MIN_LINKS = 3
MIN_CHARS = 200
TITLES = '''els => els.map(el => (el.innerText || '').trim()).filter(Boolean)'''


class GenericAdapter(Adapter):
    name = 'generic'
    link_selector = 'a[href]'
    content_selector = 'article, main'
    link_script = '''anchors => anchors.map(a => { const link = a.getAttribute('href');
            return { title: (a.innerText || '').replace(/\\s+/g, ' ').trim(), link, cid: link }; })'''
    info_selectors = {'title': ('h1', False)}
    cautious = True  # every page is checked for a wall before its text is taken

    def __init__(self, shape=None):
        self.shape = shape  # (path before the number, path after it, query) of the episode links

    @property
    def link_pattern(self):
        return '^' + re.escape(self.shape[0]) + r'\d+' + re.escape(self.shape[1]) + '$' if self.shape else '(?!)'

    def number(self, link):
        parsed = urlsplit(link)
        if not self.shape or parsed.query != self.shape[2]:
            return None
        match = re.match(self.link_pattern.replace(r'\d+', r'(\d{1,9})'), parsed.path)
        return int(match.group(1)) if match else None

    def content_path(self, url):
        return self.number(url) is not None

    def redirected(self, address, current):
        return urlsplit(address).path != urlsplit(current).path

    def accept(self, row, link):
        return {'title': row['title'], 'link': link, 'href': row['link'], 'cid': str(self.number(link)),
                'order': self.number(link)}

    def identity(self, episode):
        return (episode['link'], 'id:' + episode['cid'])

    def content(self, page, engine):
        """The text of the only article, else of the only main. None when that does not single out a body."""
        found = engine.run(page, 'article', TITLES) or engine.run(page, 'main', TITLES)
        return found[0] if len(found) == 1 and len(found[0]) >= MIN_CHARS else None


def recognize_generic(page, engine):
    """A GenericAdapter for this work page, or None unless there is one title and one numbered group of links."""
    if len(engine.run(page, 'h1', TITLES)) != 1:
        return None
    groups = {}
    for href in engine.run(page, 'a[href]', "els => els.map(a => a.getAttribute('href'))"):
        try:
            link = urldefrag(urljoin(page.url, href.strip()))[0]
            if origin(link) != origin(page.url):
                continue
        except ValueError:
            continue
        parsed = urlsplit(link)
        for digits in re.finditer(r'\d+', parsed.path):
            shape = (parsed.path[:digits.start()], parsed.path[digits.end():], parsed.query)
            groups.setdefault(shape, set()).add(int(digits.group()))
    found = [shape for shape, numbers in groups.items() if len(numbers) >= MIN_LINKS]
    return GenericAdapter(found[0]) if len(found) == 1 else None
