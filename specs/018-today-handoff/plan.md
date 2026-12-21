# 018 Implementation plan

- Add a pure metadata projection and bounded URL builder to lib.js.
- Wire a Mac-only action into workScreen, and bump the service worker version.
- Pass a versioned payload to the installed TODAY app through a local macOS URL handler. No HTTP request carries the payload.
- TODAY validates and previews the import. Map stable IDs to local records, add missing chapters, and keep existing release dates and states. The editor URL points back to the source.
- Repositories remain separate. Verify sender output against synthetic data and run TODAY's macOS WebKit tests. Publishing remains a separate action.

Stored data: no change to My Library's schema or backups. No CSP widening or new dependency.
