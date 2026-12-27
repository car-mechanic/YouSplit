# YouSplit

🇩🇪 **Deutsche Version: [README.de.md](README.de.md)**

Track shared expenses and see at a glance who owes whom how much.

## What is it about?

The idea behind YouSplit is simple: you want to **see without much effort
who spends how much on groceries each month** and **how high the shared
expenses are**.

You don't need a user account or a cloud service. Create a list, share the
link with your flatmates or family, and everyone adds their expenses there.
YouSplit works out who still owes money to whom.

## The easiest way: upload your bank statement once a month

Typing in every expense by hand is tedious. This is faster:

1. **Each person uploads their bank statement once a month** (as a PDF from
   online banking).
2. **YouSplit detects grocery purchases automatically** and ticks them for you.
3. **Take a quick look:** Is everything right? If a purchase is missing, tick
   it. If one doesn't belong, untick it.
4. Select who paid and click **"Buchungen anlegen"** (create bookings). Done.
5. **Delete the bank statement afterwards.** YouSplit doesn't keep the PDF
   anyway. Only the ticked purchases are saved, with date, amount and shop.

**Why this is safe:** YouSplit runs on your own device or server. Your bank
statement is processed there and is never sent anywhere else. Your sensitive
banking data does not end up with any third party.

Good to know:

- It works with PDFs where you can select the text, the way online banking
  provides them. Scanned paper statements don't work.
- The parser is built for German bank statement formats. Sparkasse support
  follows the documented layout and has not been tested with a real statement
  yet, so check the preview.
- Expenses that are already in the list are recognized and not ticked twice.
- Drugstores such as dm or Rossmann count as groceries, because people often
  buy food there too.

### Which shops are recognized

The shops are listed in
[`backend/food_merchants.txt`](backend/food_merchants.txt). I put this list
together by hand. It focuses on **well-known supermarkets, discounters,
bakeries and butchers from Germany and Europe**, plus large chains from other
countries.

Owner-run markets that only appear under their company name (for example
"Mueller e.K." or "Schmidt oHG") are detected by a heuristic. It needs a
legal form (e.K., OHG, KG) plus a grocery word such as "Lebensmittel" or
"SB-Markt", and an owner name in front of the legal form. A plain "Markt" or a
missing owner name is not enough. DIY, electronics, furniture, car-related
businesses, restaurants and similar trades are excluded.

The list is certainly not complete. If your shop is missing, you can simply
add it yourself. The format is explained at the top of the file.

### Remembering merchants

You can also teach a list a merchant in the bank statement preview. For an
unrecognized or wrongly classified booking, choose "Remember merchant",
confirm or edit the suggested keyword, and pick a category or "Not
groceries". Only groceries are ticked automatically next time. Everyone with
the list link can see the remembered merchants. The rule applies to that list only, takes precedence over the
built-in list and the heuristic, and matches whole words only. The preview is
reclassified immediately. Under "Remembered merchants" you can view and
delete the rules.

## Features

- Lists without user accounts, shared by link
- In Home Assistant: pick HA users as people; their lists show up on all their devices and refresh live
- Expenses with payer, category and date
- Bank statement import: groceries are preselected, other expenses can be added with their own category
- Flexible cost splitting: equally, by percentage, by amount or by shares
- Settle-up: who has to pay whom how much
- Statistics by category and person
- Foreign currencies, automatically converted to euros
- Falling snow that piles up on the cards, with a switch next to the dark mode button

## Your data

**Everything you enter stays on the device that runs YouSplit.** There is no
cloud, no advertising and no analytics.

Only for expenses in a foreign currency does YouSplit fetch the current
exchange rate from [Frankfurter](https://www.frankfurter.app). Only the
currency code is sent (for example "USD"), no amounts and no names.

### Who can open a list

**The link is the key.** Anyone who has the link to a list can view, change and
delete it. Only share it with people who are supposed to take part.

This is a deliberate decision, because YouSplit works without accounts:

- **No PIN and no read-only links.** Everyone who takes part adds expenses, and
  a PIN would usually be passed on together with the link.
- **No rate limiting against guessing.** The link contains a random UUID
  (version 4, 122 random bits). Guessing one is not realistic even without a
  limit. A limit does not help against a leaked link either.
- **A link cannot be revoked.** If it reaches the wrong people, the only remedy
  is to create a new list and delete the old one.

**If YouSplit is reachable from the internet, put a login in front of it**, for
example Cloudflare Access on the tunnel's hostname. Everyone who opens a share
link then has to pass that login. Without it, anyone can also create lists on
your server. Do not open the add-on's port 8099 to the internet, for example
through port forwarding in the router.

## Installation

### In Home Assistant (add-on)

1. In Home Assistant: *Settings → Add-ons → Add-on Store → ⋮ → Repositories*
2. Add this address: `https://github.com/car-mechanic/YouSplit`
3. Install and start **YouSplit**
4. Click **"Open web UI"**. YouSplit opens inside Home Assistant.
5. Optional: turn on **"Show in sidebar"** on the add-on page.

Share links need to work without a Home Assistant login. That is why port
8099 stays reachable in your home network as well. Enter the address for share
links as `public_url` in the add-on configuration, so "copy link" hands out that
address. For access from outside, see
[Who can open a list](#who-can-open-a-list).

Your data is automatically included in Home Assistant backups.
More details: [`yousplit/DOCS.md`](yousplit/DOCS.md) (German)

### As a single Docker container (without Home Assistant)

One container includes everything: database and user interface.

```bash
docker run -d --init --name yousplit -p 8099:8099 \
  -v yousplit-data:/data --restart unless-stopped \
  ghcr.io/car-mechanic/yousplit-addon-amd64
```

- On a Raspberry Pi 4 or 5, use `aarch64` instead of `amd64`.
- Then open `http://<device-ip>:8099` in your browser.
- Your data is stored in the Docker volume `yousplit-data`.
- Please keep `--init`. Without it, the database is not shut down cleanly
  when the container stops.

Prefer to build it yourself?

```bash
docker build -f Dockerfile.addon -t yousplit .
```

### For development (Docker Compose)

Frontend, backend and database run in separate containers. Code changes show
up immediately.

```bash
docker compose up --build
```

- User interface: http://localhost:5173
- API documentation: http://localhost:8000/docs

If a frontend on another host or port calls the API directly, list its origin in
`CORS_ORIGINS` (comma-separated, default `http://localhost:5173`, `*` is not
allowed).

### On a server (Docker Compose, production)

`docker-compose.prod.yml` runs the built frontend and the backend in one
container. The database is not published on the host, and its credentials come
from `.env`.

```bash
cp .env.example .env      # then set POSTGRES_PASSWORD
docker compose -p yousplit-prod -f docker-compose.prod.yml up -d --build
```

Keep `-p yousplit-prod` in every production command. Without it, a
`COMPOSE_PROJECT_NAME` in your shell or `.env` makes both setups share one
database volume.

YouSplit is then available at http://localhost:8000 (port: `APP_PORT`). If you
use the Cloudflare tunnel, point its public hostname to `http://app:8000`.

The production setup has its own, initially empty database. To take over data
from the development setup, run this block before the first start (Bash, not
PowerShell). It only imports into a production database without YouSplit data:

```bash
docker compose -p yousplit-prod -f docker-compose.prod.yml up -d --wait db &&
docker compose -p yousplit-prod -f docker-compose.prod.yml exec -T db psql -q -U yousplit -d yousplit -c 'DO $$BEGIN IF to_regclass($t$public.shared_lists$t$) IS NOT NULL THEN RAISE EXCEPTION $t$Stopped, nothing was changed: the production database already contains YouSplit data.$t$; END IF; END$$' &&
docker compose -f docker-compose.yml --profile tunnel stop backend frontend cloudflared &&
docker compose -f docker-compose.yml up -d --wait db &&
docker compose -f docker-compose.yml exec -T db pg_dump -U yousplit --no-owner yousplit > backup.sql &&
grep -q "CREATE TABLE public.shared_lists" backup.sql &&
docker compose -p yousplit-prod -f docker-compose.prod.yml exec -T db psql -q -U yousplit -d yousplit -v ON_ERROR_STOP=1 --single-transaction -c "DROP SCHEMA public CASCADE" -c "CREATE SCHEMA public" -f - < backup.sql &&
docker compose -p yousplit-prod -f docker-compose.prod.yml up -d --build
```

- The first two commands check the production database. If it already contains
  YouSplit tables, the block stops there and changes nothing, so running it again
  later cannot delete newer entries.
- The third command stops the old app and its Cloudflare tunnel. Otherwise entries
  made after the dump are lost, port 8000 is taken, and both tunnels share one
  token.
- Each command only runs if the previous one succeeded. A failed or empty dump
  never reaches the production database, and a failed import is rolled back.
  In both cases, fix the cause and run the block again. If only the last command
  failed, the data is already imported: repeat just that command.
- If you already started production, its tables exist even without entries. To
  import anyway, first run
  `docker compose -p yousplit-prod -f docker-compose.prod.yml down -v`. This deletes
  **all** production entries for good.
- If you changed `POSTGRES_USER` or `POSTGRES_DB` in `.env`, adjust both
  `psql` lines.
- The old data stays in the volume of the development setup. Check the result,
  then stop the old database with `docker compose -f docker-compose.yml stop db`
  and delete `backup.sql`, which contains all entries in plain text.

## Tech stack

React + TypeScript (Vite, Tailwind) · FastAPI · PostgreSQL

## License

[GNU AGPL-3.0](LICENSE). You may use, modify and share YouSplit freely. If you
offer a modified version as an online service, you must publish your modified
source code as well.

Note: the user interface is currently available in German only.
