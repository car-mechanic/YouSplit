# Next steps (2026-12-27)

## Done in the last session
- Open issues #1 (Alembic migrations), #2, #3, #5 and #9; #4 is documented; #8 stories 1, 2, 4 and 5.
- Statement import: Sparkasse parser and more German merchants for the categories.
- Snowfall, on by default, with a switch next to the dark mode button.
- Release 1.7.0 of the add-on (contents: `yousplit/CHANGELOG.md`).
- Release 1.7.1 prepared: limits for the PDF import and request sizes, amount parsing, exchange rate lookup. Not published until `main` is pushed.
- Last full test run: backend 256 (1 skipped on Windows), frontend 228/228, lint and build passed.

## Waiting for the owner
1. #8 story 3 (detect rent, electricity and subscriptions): creating the `category_merchants.*` files was blocked by the permission check. Needs approval.
2. #6 and Sparkasse: no real statement was available. Test the import with real files; never commit them.
3. The merchant list is incomplete, mainly for independent REWE operators.

## Before updating Home Assistant
1. Create a backup: the database migrates at startup. This was never tested with real data.
2. Install the latest version (1.7.1). For later releases, raise `version` in `yousplit/config.yaml` again. Without a new version, Home Assistant offers no update.
3. A push to `main` builds the add-on image and uses GitHub Actions minutes. If the build failed because of the quota, start the workflow again later.

## Other setups
- Development: run `docker compose up --build` once.
- Production: set `POSTGRES_PASSWORD`; the tunnel target is `http://app:8000`.

## Next work
- Security review done. Some findings are fixed in 1.7.1, the rest is tracked privately.
