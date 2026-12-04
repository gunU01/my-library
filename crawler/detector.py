"""Choose a site profile by how many of its signatures the page has. The domain plays no part."""
import logging

from adapters import PROFILES
from engines import LOCATOR

THRESHOLD = 0.7
log = logging.getLogger('crawler')


class Tie(ValueError):
    pass


def match_share(page, engine, adapter):
    return sum(engine.count(page, selector) > 0 for selector in adapter.signatures) / len(adapter.signatures)


def detect_site(page, engine=LOCATOR, profiles=PROFILES):
    """The profile with the highest share at or above THRESHOLD, or None. Two equal best shares raise Tie."""
    found = sorted(((match_share(page, engine, adapter), adapter) for adapter in profiles), key=lambda x: -x[0])
    found = [(share, adapter) for share, adapter in found if share >= THRESHOLD]
    if not found:
        return None
    if len(found) > 1 and found[0][0] == found[1][0]:
        raise Tie(f'{found[0][1].name}, {found[1][1].name}')
    log.debug('판별: %s (%d%%)', found[0][1].name, round(found[0][0] * 100))
    return found[0][1]
