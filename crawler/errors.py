"""The error every part of the crawler raises."""


class CrawlError(Exception):
    def __init__(self, code, message, rows=None, transient=False, retry_after=None):
        super().__init__(message)
        self.code = code
        self.transient = transient
        self.retry_after = retry_after  # seconds the site asked us to wait, or None
        self.rows = rows or []
