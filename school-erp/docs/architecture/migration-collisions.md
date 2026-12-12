# Migration version collisions

`supabase_migrations.schema_migrations` is keyed on the **version** — the digits
before the first underscore — not on the filename. Two files that share a
version can therefore never both be recorded: `db push` applies one, writes the
version, and skips its twin **silently and permanently**, reporting success
every time.

Thirty-nine versions in this repository are claimed twice. They are frozen in
`KNOWN_COLLISIONS` in `scripts/ci/migration-integrity.mjs`, which now **fails**
on a fortieth.

## The one that really never ran

`0250_portal_has_no_accounts.sql` collided with
`0250_portal_full_application.sql` and lost. Verified 2026-11-25 against the
linked database:

| What 0250 drops | State today |
| --- | --- |
| `admission_portal_credentials`, `admission_portal_sessions` | **still present** |
| `portal_sign_in`, `portal_sign_out`, `portal_apply` | **still present** |
| `portal_issue_credential`, `portal_issue_credential_raw` | **still present** |
| `portal_my_application` | **still present** |
| `admission_settings.portal_login_days` | **still present** |

Nothing recreates any of them in a later migration, so this is not a
drop-and-recreate that landed out of order — the removal simply never happened.
G12's "objects a migration drops are still there" line had been reporting the
symptom for months without anyone joining it to the collision.

The migration is correct and still wanted. It removes a second credential store
that sat parallel to the real one in `guardian_accounts`, holding passcodes for
applicants who are not yet anybody's parent — and 0247 already replaced the only
two things that passcode was for: `portal_applications_by_phone` to read a
stage, and `portal_update_enquiry` to finish a form, both keyed on the reference
and the phone, with no account.

**It must not simply be applied now.** The application still calls every name in
that table — `portal_sign_in` ×3, `portal_issue_credential` ×4,
`portal_my_application` ×2, and so on through `src/`. Running the drops would
take the admission portal's sign-in and credential paths out from under the code
that calls them.

What is owed, in order:

1. Remove the application's use of those eight names, replacing them with the
   0247 functions.
2. Then re-issue the drops **in a new migration with its own version**. Do not
   edit `0250_portal_has_no_accounts.sql`: its version is recorded against its
   twin, so nothing would ever run it.

Until then, several of those functions are `SECURITY DEFINER` and executable by
`anon` — they are the public admission portal's own surface, which is by design
(G32 classifies 21 such functions as `portal`), but they are a surface that was
supposed to have been removed.

## Why the thirty-nine are not renumbered

Renumbering looks like the obvious fix and is not available, because **the CLI
compares versions numerically**. Measured 2026-11-25:

- There is no version between `0074` and `0075`, so a twin cannot be slotted in
  beside its sibling.
- A five-character version does not work. `00741` reads as **741**, which sorts
  after `0601`; renaming the 39 twins that way moved them all to the end of the
  run and misaligned the local/remote merge — `supabase migration list` went
  from 620 entries to 1036, with **429 stamps orphaned**. Reverted.
- A free trailing slot (whatever `ls supabase/migrations/ | tail -1` gives) is a
  valid version but replays the twin *after*
  everything it was written before, which is a correctness risk for any twin
  whose statements depend on ordering.

So the collisions stay, and the guard's job is to stop the next one rather than
to unpick these.

## What the ledger looks like now

Reconciled on 2026-11-25. Forty-two single-file versions that had been applied
by hand (the house convention is `supabase db query --remote -f <file>`, not
`db push`) were stamped with
`supabase migration repair --status applied <version> --remote`:

```
pending: 89  ->  45          orphaned stamps: 0
```

Every one of the 45 still pending is either one of the 39 frozen collisions or a
migration from the session in progress. `0190_store_parent_shop.sql` is stamped
deliberately although its tables are absent: the parent shop was never built and
nothing references `store_catalogue`, so stamping it stops `db push` creating two
unused tables. That decision is recorded in the `SUPERSEDED` map in
`scripts/ci/migration-integrity.mjs`, which prints it on every run rather than
hiding it.

## Writing a migration

1. Take the next free number — `ls supabase/migrations/ | tail -1`.
2. Run `npm run ci:migrations` before you commit. It fails on a version that is
   claimed twice and is not on the frozen list.
3. Apply it with `npx supabase db query --remote -f supabase/migrations/<file>`.
4. Stamp it: `npx supabase migration repair --status applied <version> --remote`,
   so the ledger keeps matching the database and `db push` stays a no-op.

   Supabase CLI 3.x: `--remote` replaces `--linked` (deprecated, gone in v4),
   and every command defaults to the LOCAL database without it — a repair
   without `--remote` stamps nothing on production. A statement against
   production also asks for confirmation; pass `--read-only` for a query that
   only reads.
