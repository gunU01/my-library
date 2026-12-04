import logging
from urllib.parse import urldefrag, urljoin, urlsplit

MAX_INTRO_CHARS = 20_000
TEXTS = '''(els, own) => els.map(el => (own ? el.textContent : el.innerText || el.textContent || '').trim()).filter(Boolean)'''
log = logging.getLogger('crawler')


def origin(url):
    p = urlsplit(url)
    return p.scheme, p.hostname, p.port or 443


class Adapter:
    name = ''
    signatures = ()  # selectors that mark the work page of this profile
    link_selector = ''
    content_selector = ''
    link_pattern = ''  # JavaScript regular expression for the path of an episode link
    link_keys = ()  # query parameters an episode link must carry
    link_script = ''  # elements -> [{title, link, cid, order?}]
    link_arg = None
    content_script = '''els => els.map(el => el.innerText.trim()).filter(Boolean)'''
    # work info: field -> (selector, read textContent instead of the rendered text)
    info_selectors = {}
    cautious = False

    def content_path(self, url):
        """True when the address has the shape of an episode page."""
        raise NotImplementedError

    def redirected(self, address, current):
        """True when a visit to an episode page ended somewhere that is not one."""
        return self.content_path(address) and not self.content_path(current)

    def select(self, rows, page_url):
        return rows

    def accept(self, row, link):
        """The episode for a same-origin, allowed link, or None."""
        raise NotImplementedError

    def identity(self, episode):
        return (episode['link'],)

    def episodes(self, page, engine, valid):
        data = engine.run(page, self.link_selector, self.link_script, self.link_arg)
        seen, episodes = set(), []
        for row in self.select(data, page.url):
            href = (row.get('link') or '').strip()
            if not href or href.startswith('#') or not (row.get('cid') or '').strip():
                continue
            try:
                link = urldefrag(urljoin(page.url, href))[0]
                if origin(link) != origin(page.url) or not self.content_path(link) or link == urldefrag(page.url)[0]:
                    continue
                valid(link)
            except Exception:  # a malformed or disallowed address is just not an episode
                continue
            episode = self.accept(row, link)
            if episode is None or seen.intersection(self.identity(episode)):
                continue
            seen.update(self.identity(episode))
            episodes.append(episode)
            log.debug('회차 발견: %s', episode['title'])
        log.info('DOM 링크 %d개 / 유효 회차 %d개', len(data), len(episodes))
        return episodes

    def info(self, page, engine):
        """The work's summary, keywords, title and genres. Whatever the page lacks is empty."""
        def texts(field):
            selector, own = self.info_selectors.get(field, (None, False))
            return engine.run(page, selector, TEXTS, own) if selector else []
        squash = lambda text: ' '.join(text.split())
        keywords = list(dict.fromkeys(squash(k) for k in texts('keywords') if k.strip()))
        genres = list(dict.fromkeys(squash(g)[:30] for g in texts('genres') if g.strip()))[:10]
        title = texts('title')
        return {'intro': '\n'.join(texts('intro'))[:MAX_INTRO_CHARS], 'keywords': ', '.join(keywords),
                'title': squash(title[0] if title else '')[:300], 'genres': genres}

    def content(self, page, engine):
        return '\n'.join(engine.run(page, self.content_selector, self.content_script))
