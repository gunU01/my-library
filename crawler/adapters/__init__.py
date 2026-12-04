"""Site profiles. They hold selectors and link rules, and never import the crawler."""
from adapters.primary import PrimaryAdapter

PRIMARY = PrimaryAdapter()
PROFILES = (PRIMARY,)
BY_NAME = {adapter.name: adapter for adapter in PROFILES}
