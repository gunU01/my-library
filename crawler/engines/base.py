class Engine:
    name = ''

    def run(self, page, selector, script, arg=None):
        """Return script(elements, arg), where elements are the matches of `selector` in document order."""
        raise NotImplementedError

    def count(self, page, selector):
        return self.run(page, selector, 'els => els.length')
