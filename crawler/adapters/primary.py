from urllib.parse import urlsplit

from adapters.base import Adapter

EPISODE_SELECTOR = '.book-chapter-content .book-episode-box .episode-list'
TITLE_SELECTOR = '.book-subtitle'
LINK_TITLE_SELECTOR = '.chapter-tt'


class PrimaryAdapter(Adapter):
    name = 'primary'
    signatures = ('.book-info .title', '.book-chapter-content', '.book-episode-box', '.episode-list',
                  '.episode-list .episode-items a[data-cid]')
    link_selector = f'{EPISODE_SELECTOR} .episode-items a[href][data-cid]'
    content_selector = '.view-scroll ol.text-wrap.no-print font'
    link_pattern = '^/viewer$'
    link_keys = ('cid', 'bookCode', 'sortno')
    link_script = '''(anchors, [titleSelector, linkTitleSelector]) => anchors.map(anchor => {
            const episode = anchor.closest('.episode-list');
            // Search outward while the box holds only this link, so titles are not shared.
            let box = anchor;
            while (box !== episode && !box.querySelector(titleSelector)
                    && box.parentElement?.querySelectorAll('a[data-cid]').length === 1) box = box.parentElement;
            const title = box.querySelector(titleSelector);
            const own = anchor.querySelector(linkTitleSelector);
            return { title: title?.textContent?.trim() || own?.textContent?.trim() || anchor.textContent?.trim() || '',
                link: anchor.getAttribute('href'), cid: anchor.getAttribute('data-cid') };
        })'''
    link_arg = [TITLE_SELECTOR, LINK_TITLE_SELECTOR]
    content_script = '''els => els.filter(el => !el.parentElement.closest('font')).map(el => el.innerText.trim()).filter(Boolean)'''
    info_selectors = {'intro': ('.book-summary p', False), 'keywords': ('.keyword .inner a[data-id="book-detail-keyword"]', True),
                      'title': ('.book-info .title', True), 'genres': ('.book-info .sort .items > span', True)}

    def content_path(self, url):
        return urlsplit(url).path == '/viewer'

    def accept(self, row, link):
        # Inspect parameter names without decoding or rewriting the original CID.
        keys = {part.partition('=')[0] for part in urlsplit(link).query.split('&') if part.partition('=')[1] and part.partition('=')[2]}
        if not set(self.link_keys) <= keys:
            return None
        return {'title': row['title'], 'link': link, 'href': row['link'], 'cid': row['cid']}
