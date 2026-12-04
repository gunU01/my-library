"""Site profiles. They hold selectors and link rules, and never import the crawler."""
from adapters.joara import JoaraAdapter

JOARA = JoaraAdapter()
PROFILES = (JOARA,)
BY_NAME = {adapter.name: adapter for adapter in PROFILES}
