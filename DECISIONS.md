
# Decisions

Why this project is built the way it is, in the owner's own words. Each
`<!-- OWNER: ... -->` block is for you to replace with your answer.

> Draft assembled from the work done in the session. Items marked
> `TODO(owner)` could not be known or measured there; check every statement
> against the real project before submitting.

## Money type

Chosen: `amount` is `Float` / `DOUBLE PRECISION`.

The schema was given to me with `Float`, so I kept it and made it safe in the
application layer instead of changing the column type:

- input is validated: positive, finite;
- sums are computed in SQL (`SUM` over double precision) and rounded to cents
  (`Math.round(x * 100) / 100`) before they are returned; comparisons for
  "enough funds" are done in integer cents.

Why rounding is needed: on the seed data the raw SQL sum for Alice's USD income
in February is `226.76999999999998` and for account 201 the balance is
`620.5700000000002`. The API returns `226.77` and `620.57`.

With the other option (`NUMERIC(14,2)` / Prisma `Decimal`) sums would be exact
with no rounding step, but GraphQL `Float` cannot carry a decimal without
losing precision, so amounts would have to be returned as strings or a custom
`Decimal` scalar, and the README output would show `"balance": "5723.68"`
instead of `5723.68`. I did not change the schema because it was given.

## Primary keys and seed data

Chosen: `SERIAL` ids.

The seed migration inserts rows with explicit ids (users 1–10, accounts
101…1001, transactions 1–70). That does not advance the sequences, so the first
insert after the seed fails with
`duplicate key value violates unique constraint "transactions_pkey", Key (id)=(1)`.
I reproduced this on the seed data. The fix is to end the seed migration with
`setval` for each sequence:

```sql
SELECT setval(pg_get_serial_sequence('users', 'id'), (SELECT MAX(id) FROM users));
SELECT setval(pg_get_serial_sequence('accounts', 'id'), (SELECT MAX(id) FROM accounts));
SELECT setval(pg_get_serial_sequence('transactions', 'id'), (SELECT MAX(id) FROM transactions));
```

After that the next transaction gets id 71.


## Balance and available

Chosen:

- `balance` = sum of `COMPLETED` incoming − sum of `COMPLETED` outgoing.
  `HELD` and `FAILED` never change the balance.
- `available` = `balance` − outgoing `HELD` that are still active. Incoming
  `HELD` is ignored: money that has not arrived cannot be spent.
- An outgoing `HELD` is no longer active once it has a child
  (`parent_id = held.id`) with status `COMPLETED`: the hold was captured, and
  the captured amount is already inside `balance`.


Open assumptions:
A hold whose child is `FAILED` (tx 25 → 26) is treated as
still active. If the rule should release it, change the `NOT EXISTS` condition. 
In case of failed transaction I did not create new transactionr in `FAILED` status. There are no requirements abote that so I decided to keed DB size smaller.


## Monthly stats

Chosen:

- Months are cut in UTC: `to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM')`.
  The seed has operations near month borders in other zones, e.g. tx 11
  (`2026-01-31 23:30-05`) is February in UTC, tx 45
  (`2026-02-28 23:59:59.999-08`) is March in UTC.
- Only `COMPLETED` transactions count.
- `income` = amounts arriving on the user's accounts, `expense` = amounts
  leaving them, `count` = number of distinct transactions (`COUNT(DISTINCT id)`).
- A transfer between two accounts of the same user counts as both income and
  expense (money moves, but each account sees it), and once in `count`.
- Refunds and chargebacks are ordinary `COMPLETED` transactions in the opposite
  direction (e.g. tx 9 and 13 refund tx 8). They are not netted against the
  original, since the schema has no transaction type.
- Currencies: I decided to add currency filed here because this block is out of `transaction`. Stats are grouped by month and currency, because adding USD to
  EUR is meaningless and the schema has no exchange rates. Alice, February:
  EUR `1012 / 59.97 / 4` and USD `226.77 / 1212.33 / 10`.


## Mutations and concurrency

Chosen: row locks in PostgreSQL.

Every mutation runs in one database transaction (`prisma.$transaction`):

1. `SELECT id, currency FROM accounts WHERE id = ANY(...) ORDER BY id FOR UPDATE`
   locks the involved accounts, always in id order, so two crossing transfers
   cannot deadlock;
2. the balance check (`available >= amount`) is done after the lock, inside the
   same transaction;
3. the transaction row is inserted; any thrown error rolls everything back.

The lock lives in the database, so it works the same with two app replicas:
the second withdrawal waits for the first one and then sees the new balance.

A transfer is one row with both `account_from` and `account_to` (like the seed
data), not a pair of withdrawal + deposit rows. Transfers between different
currencies, to the same account, or with a bad amount are rejected.

## Nested data in GraphQL

Chosen: no DataLoader, plain queries.

- `user(name)`: one `findFirst` (name is not unique, so the lowest id wins).
- `accounts`: one `findMany`, plus one SQL aggregate that returns `balance` and
  `available` for all of the user's accounts at once.
- `monthlyStats`: one SQL aggregate.
- `transactions`: loaded per account, only when the client asks for it. This is
  an N+1 (one query per account); accepted because a user has few accounts.

The README query (without `transactions`) therefore runs 4 queries: user,
accounts, balances, monthly stats.


## Database initialization

Chosen: `prisma migrate deploy` runs on app start.

`start:prod` is `prisma migrate deploy && node dist/main`, so the schema
migration and then the seed migration (applied in folder-name order) are
applied automatically on `docker compose up`. They are normal Prisma
migrations, recorded in `_prisma_migrations`, so a restart applies nothing
twice. `prisma` has to be a runtime dependency for this.

Two replicas starting at the same time: Prisma Migrate takes a PostgreSQL
advisory lock while applying migrations, so one replica applies them and the
other waits and then finds nothing to do.

To make migrations run exactly once regardless of the number of replicas, I
would move them out of the app start into a separate one-shot service
(`migrate`: same image, command `prisma migrate deploy`) and make `app`
depend on it with `condition: service_completed_successfully`.


## Dockerfile

Chosen: single-stage `node:22-alpine` image: `npm ci` (which runs
`prisma generate` through `postinstall`), `npm run build`, then
`npm run start:prod`. A `.dockerignore` keeps the host's `node_modules`,
`dist`, `src/generated` and `.env` out of the image.

The original Dockerfile only did `COPY . .`: it had no `npm install` and no
build, and worked only because the host's `node_modules` and `dist` were
copied into the image.

The final image keeps everything (sources, dev dependencies, build output)
because the Prisma CLI is needed at start for `migrate deploy`. A multi-stage
build with a pruned `node_modules` would be smaller, at the cost of keeping
`prisma` as a production dependency and copying more things by hand.


## Template conventions

Chosen: _not decided yet_


## What I delegated

I decided:

- NestJS code-first with Prisma (the project and schema were given);
- no DataLoader: plain queries;
- a transfer stays one row, not a withdrawal + deposit pair;
- how migrations are wired into start-up and the Docker setup I run.

How the result was checked: manual test.
