# Next steps (2026-12-25)

## Done in the last session
- Open issues #1 (Alembic migrations), #2, #3, #5 and #9; #4 is documented; #8 stories 1, 2, 4 and 5.
- Statement import: Sparkasse parser and more German merchants for the categories.
- Last full test run: backend 234/234, frontend 185/185, lint and build passed.

## Waiting for the owner
1. #8 story 3 (detect rent, electricity and subscriptions): creating the `category_merchants.*` files was blocked by the permission check. Needs approval.
2. #6 and Sparkasse: no real statement was available. Test the import with real files; never commit them.
3. The merchant list is incomplete, mainly for independent REWE operators.

## Before updating Home Assistant
1. Create a backup: the database migrates at startup. This was never tested with real data.
2. Raise `version` in `yousplit/config.yaml` (now 1.6.2). Without a new version, Home Assistant offers no update.
3. A push to `main` builds the add-on image and uses GitHub Actions minutes. If the build failed because of the quota, start the workflow again later.

## Other setups
- Development: run `docker compose up --build` once.
- Production: set `POSTGRES_PASSWORD`; the tunnel target is `http://app:8000`.

## Next work
- Repeat the security review of the whole app (access between users and groups, ingress headers, import limits, money rounding). It was interrupted by a restart, so there are no findings yet.
