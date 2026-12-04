"""Log in to primary by hand once. The cookies are saved for the collector (data/session.json, git-ignored).

    .venv/bin/python login.py

Chrome opens as a normal window, not driven by automation, because primary reloads pages in an
automated browser. Log in and open any adult work to confirm it shows, then press Enter in the terminal.
The password is typed only into primary's own page; this script never sees it.
"""
import json
import os
import socket
import subprocess
import sys
import tempfile
from pathlib import Path

from playwright.sync_api import sync_playwright

from crawler import SESSION_FILE

START = 'https://www.example.org/'
CHROME = os.getenv('CRAWLER_CHROME') or '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
PROFILE = SESSION_FILE.parent / 'chrome-profile'  # Chrome allows the debugging port only with its own profile folder.


def free_port():
    with socket.socket() as s:
        s.bind(('127.0.0.1', 0))
        return s.getsockname()[1]


def save_login(state):
    """Replace the session file with one that is owner-only from the moment it exists."""
    handle, temporary = tempfile.mkstemp(dir=SESSION_FILE.parent, suffix='.tmp')  # created 0o600
    try:
        with os.fdopen(handle, 'w', encoding='utf-8') as file:
            json.dump(state, file)
        os.replace(temporary, SESSION_FILE)
    finally:
        Path(temporary).unlink(missing_ok=True)


def main():
    SESSION_FILE.parent.mkdir(parents=True, exist_ok=True)
    port = free_port()
    chrome = subprocess.Popen([CHROME, f'--remote-debugging-port={port}', f'--user-data-dir={PROFILE}',
                               '--no-first-run', '--no-default-browser-check', START])
    print('Log in in the Chrome window. Chrome is not touched until you press Enter here.')
    try:
        input('Press Enter after you are logged in (the adult work opens): ')
        with sync_playwright() as pw:
            browser = pw.chromium.connect_over_cdp(f'http://127.0.0.1:{port}')
            state = browser.contexts[0].storage_state()
            browser.close()
        save_login(state)
        print('Saved', len(state['cookies']), 'cookies to', SESSION_FILE)
    finally:
        chrome.terminate()


if __name__ == '__main__':
    sys.exit(main())
