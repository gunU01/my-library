"""Site profiles. They hold selectors and link rules, and never import the crawler."""
from adapters.generic import GenericAdapter, recognize_generic
from adapters.joara import JoaraAdapter
from adapters.novel import NovelAdapter

JOARA = JoaraAdapter()
PROFILES = (JOARA, NovelAdapter())
BY_NAME = {adapter.name: adapter for adapter in (*PROFILES, GenericAdapter())}
