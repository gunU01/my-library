from playwright.sync_api import Error as PlaywrightError


class EngineError(PlaywrightError):
    """A query engine failed. The same engine may be asked again; another one is never tried instead."""


class Engine:
    name = ''

    def run(self, page, selector, script, arg=None):
        """Return script(elements, arg), where elements are the matches of `selector` in document order."""
        raise NotImplementedError

    def count(self, page, selector):
        return self.run(page, selector, 'els => els.length')
