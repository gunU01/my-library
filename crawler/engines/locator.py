from engines.base import Engine


class LocatorEngine(Engine):
    name = 'locator'

    def run(self, page, selector, script, arg=None):
        return page.locator(selector).evaluate_all(script, arg)
