"""DOM query engines: they locate elements and run an extraction script on them."""
import os

from engines.base import EngineError  # noqa: F401  (part of this package's interface)
from engines.browser_debugger import BrowserDebuggerEngine
from engines.locator import LocatorEngine

LOCATOR = LocatorEngine()
DEBUGGER = BrowserDebuggerEngine()


def engine_for(host, allowed):
    """The debugging-protocol engine for a host in CRAWLER_DEBUGGER_HOSTS that is also allowed, else the locator one."""
    listed = {h.strip().lower() for h in os.getenv('CRAWLER_DEBUGGER_HOSTS', '').split(',') if h.strip()}
    return DEBUGGER if host in listed and host in allowed else LOCATOR
