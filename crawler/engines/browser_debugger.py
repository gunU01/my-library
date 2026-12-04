"""Query through the browser's debugging protocol, only for hosts the user owns or is permitted to read.

Elements are found with DOM.querySelectorAll from the document, so shadow roots and frames are never entered.
The session belongs to the crawler's own browser: no debugging port is opened."""
from playwright.sync_api import Error as PlaywrightError

from engines.base import Engine, EngineError


class BrowserDebuggerEngine(Engine):
    name = 'browser_debugger'

    def run(self, page, selector, script, arg=None):
        try:
            session = page.context.new_cdp_session(page)
            try:
                document = session.send('Runtime.evaluate', {'expression': 'document'})['result']['objectId']
                root = session.send('DOM.getDocument', {'depth': 0})['root']['nodeId']
                found = session.send('DOM.querySelectorAll', {'nodeId': root, 'selector': selector})['nodeIds']
                elements = [{'objectId': session.send('DOM.resolveNode', {'nodeId': node})['object']['objectId']} for node in found]
                answer = session.send('Runtime.callFunctionOn', {
                    'objectId': document, 'returnByValue': True, 'arguments': [{'value': arg}, *elements],
                    'functionDeclaration': f'function (arg, ...elements) {{ return ({script})(elements, arg); }}'})
            finally:
                session.detach()
        except PlaywrightError as exc:
            raise EngineError(str(exc).splitlines()[0]) from exc
        if 'exceptionDetails' in answer:
            raise EngineError('추출 스크립트가 실패했습니다.')
        return answer['result'].get('value')
