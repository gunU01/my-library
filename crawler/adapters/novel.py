import re
from urllib.parse import urljoin, urlsplit

from adapters.base import Adapter

WORK_PATH = re.compile(r'^/novel/([^/]+)/?$')
EPISODE_PATH = re.compile(r'^/novel/([^/]+)/[^/]+$')


class NovelAdapter(Adapter):
    name = 'novel'
    signatures = ('section.novel-detail', '.nd-info h1', 'ul.novel-eps', 'li[data-episode-id]')
    link_selector = 'ul.novel-eps li[data-episode-id] a.novel-ep-link[href]'
    content_selector = 'article.novel-viewer'
    link_pattern = r'^/novel/[^/]+/[^/]+$'
    link_script = '''anchors => anchors.map(anchor => {
            const item = anchor.closest('li[data-episode-id]');
            return { title: (anchor.innerText || anchor.textContent || '').replace(/\\s+/g, ' ').trim(),
                link: anchor.getAttribute('href'), cid: item.getAttribute('data-episode-id'),
                order: anchor.closest('[data-ep]')?.getAttribute('data-ep') ?? null };
        })'''
    info_selectors = {'title': ('.nd-info h1', True)}

    def content_path(self, url):
        return bool(EPISODE_PATH.match(urlsplit(url).path))

    def select(self, rows, page_url):
        """Keep the links of one work: the one in the page address, else the one of the first episode link."""
        def work(address):
            match = EPISODE_PATH.match(urlsplit(address).path)
            return match.group(1) if match else None
        own = WORK_PATH.match(urlsplit(page_url).path)
        wanted = own.group(1) if own else None
        kept = []
        for row in rows:
            try:
                found = work(urljoin(page_url, (row.get('link') or '').strip()))
            except ValueError:
                continue
            wanted = wanted or found
            if found and found == wanted:
                kept.append(row)
        return kept

    def accept(self, row, link):
        order = (row.get('order') or '').strip()
        return {'title': row['title'], 'link': link, 'href': row['link'], 'cid': row['cid'].strip(),
                'order': int(order) if order.isdecimal() and len(order) < 10 else None}

    def identity(self, episode):
        return (episode['link'], 'id:' + episode['cid'])
