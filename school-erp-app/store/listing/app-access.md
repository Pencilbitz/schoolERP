# App access — what the reviewer is given

**Play Console → Policy → App content → App access.**

Everything in the app is behind a sign-in, so "All functionality is available
without special access" is the wrong answer and gets the review stuck on the
login screen. Choose **"All or some functionality is restricted"** and add the
instruction below as a single entry.

## Instruction entry

| Field | Value |
| --- | --- |
| Name | `Parent and staff app — demo mode` |
| Username | *(leave blank)* |
| Password | *(leave blank)* |
| Any other instructions | the text below |

```
This app is used by parents and staff of a school that subscribes to SchoolRadar; accounts are issued by the school and cannot be self-registered.

No credentials are needed to review it. On the sign-in screen, tap "Explore with demo data". A workspace chooser appears with two sample accounts:

  • Priya Sharma (Parent) — fees, attendance, results, transport, chat, notices, calendar, forms, leave, library, documents, help desk
  • Sunita Nair (Staff) — mark attendance, marks entry, approvals, fee counter, front desk, directories, library, transport, payroll, admission, communication

Both run on built-in sample data, with no live school records and no real payment. To switch between them, tap the account chip at the top right of the home screen.

A real login can also be used if you prefer:
  email: adm0001f@demo.parent.local
  password: Parent@12345
That is a demonstration tenant with fictitious pupils. Online fee payment there opens the gateway in TEST mode; no money moves.
```

## Why the demo path is the one named first

A reviewer signing in with the demo tenant sees the same screens but needs
network reachability to a Mumbai database. "Explore with demo data" renders
every screen from fixtures compiled into the app, so a flaky review device
cannot produce a false "app does not load" rejection.

## Before you submit

- [ ] Open the app on a clean install and confirm **Explore with demo data**
      is still on the sign-in screen and still reaches both workspaces.
- [ ] Confirm `adm0001f@demo.parent.local` still signs in with that password —
      it is a fixture account and a database reseed can change it.
