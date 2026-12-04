"""Site profiles. They hold selectors and link rules, and never import the crawler."""
from adapters.generic import GenericAdapter, recognize_generic
from adapters.primary import PrimaryAdapter
from adapters.novel import NovelAdapter

PRIMARY = PrimaryAdapter()
PROFILES = (PRIMARY, NovelAdapter())
BY_NAME = {adapter.name: adapter for adapter in (*PROFILES, GenericAdapter())}
