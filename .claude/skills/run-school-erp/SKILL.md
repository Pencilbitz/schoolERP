---
name: run-school-erp
description: Build, run and drive the School ERP app locally — start the Next.js dev server, sign in as a seeded role or tenant, screenshot a page, click through a real flow, fill forms, upload files, and probe routes for rendered-vs-denied. Use when asked to run, start, launch, open, screenshot, or confirm a change works in the real app rather than in tests.
---

# Running School ERP

A multi-tenant Next.js 16 / React 19 / Supabase ERP (494 page routes). Every
interesting screen sits behind a Supabase session **and** a per-page permission
grant, so neither `curl` nor `npm run dev` plus a human eye is a workable agent
path — and a refused page answers **200**, not a redirect, so status codes lie.

Drive it with the driver that ships beside this file:

```
.claude/skills/run-school-erp/driver.mjs
```

It signs in for real, installs the session cookie `@supabase/ssr` would have
written, pins the tenant, and then either drives headless Google Chrome over the
DevTools Protocol (screenshots, clicks, typing, uploads) or fetches routes
directly and reports whether they **rendered** or were **denied**. Zero npm
dependencies beyond `@supabase/supabase-js`, which the app already ships. There
is no Playwright and no `chromium-cli` here; Chrome is spoken to over a raw
WebSocket.

**The web app lives in `school-erp/`.** Run every `npm`, `node scripts/…` and
`supabase` command from there, and `.env.local` belongs in `school-erp/`. The
driver stays at the repo root's `.claude/skills/run-school-erp/driver.mjs` and
finds `school-erp/` (its `.env.local`, its `node_modules`, its dev server) by
itself. The phone app is `school-erp-app/`.

All paths below are relative to `school-erp/`. The checkout has lived in a
folder with a space in its name (`…/Deepak Personal/…`), so never assume a path
is free of spaces — see gotcha 12.

## Prerequisites

Already satisfied in this checkout — verify rather than assume:

```bash
node -v                                        # v26.3.0 here
ls -d "/Applications/Google Chrome.app"        # the driver's browser
ls .env.local                                  # Supabase URL + anon + service keys
```

`.env.local` points at a **live Supabase project** (there is no local Supabase
in this setup). There is no `timeout` binary on this macOS box; use the Bash
tool's own timeout instead of wrapping driver runs in `timeout`.

## Which tenant — read this before trusting a screenshot

**Two schools, since the 2026-11-20 purge.** There were twenty-one, and this
section used to be a warning about telling them apart. DEMO01, DEV, TEST, GREEN,
OAK, ERP, NORTH, ZZT1, ZZT2, ZZOUTBOX and DEMOSCH02–10 are **deleted**, along
with the four `*@demo.school` logins that reached DEMO01 and 224 other fixture
accounts. What is left:

| code | what it is |
| --- | --- |
| **DEMO** | the school the user works in — every hand-built fixture is here |
| **DEMOSCH01** | "Demo School 1" — two academic years of bulk dummy data, 714 students |

`admin@gmail.com` / `Admin@123` is an admin of **both**, so the chooser shows two
doors and every tenant role below is that one account:

| `login` | account | lands in |
| --- | --- | --- |
| `admin` `demo` | admin@gmail.com | **DEMO — "Demo"** |
| `teacher` | demo@gmail.com | DEMO |
| `demosch01` | admin@gmail.com | **DEMOSCH01 — "Demo School 1"** |
| `frontdesk` `accounts` | *@demosch01.school | DEMOSCH01 |
| `super` | deepakvj1810@gmail.com | the platform console, `/master/*` |
| `parent` | adm0001f@demo.parent.local | **DEMO, the family shell** `/parent/*` |

**`login parent` works now** — this file used to say a parent session could not
be minted and sent you to the sign-in form with `Parent@12345`. That password
works on nothing: portal logins are keyed on the PHONE NUMBER since 0316
(`<number>@demo.parent.local`) and were re-minted without it, so the form route
just fails. `mintSession` is `generateLink`, which sets no password and mails
nothing, and it works for any account that exists — there was never a reason for
the exception. The account above is the one family already holding a
`device_tokens` row, so it is the one to drive for anything about notifications.
It also has a password now (`ParentTest@2026`, set 2026-12-09) for the places
that cannot mint a session, which are the sign-in form and the phone app. See
"A PARENT on the sign-in form" below.

`login` prints the tenant it pinned, so the run says which school it is in —
verified after the purge:

```
ok  login admin      ->  admin <admin@gmail.com>  [DEMO — Demo]  (2033ms)
ok  login teacher    ->  teacher <demo@gmail.com>  [DEMO — Demo]  (558ms)
ok  login demosch01  ->  demosch01 <admin@gmail.com>  [DEMOSCH01 — Demo School 1]  (963ms)
ok  login super      ->  super <deepakvj1810@gmail.com>  (231ms)
```

A shot from the wrong tenant proves the layout renders and nothing else, and a
fixture seeded through it is invisible on the screen somebody is looking at.
**Default to `login admin`**, which is now DEMO. Override the school per run —
the only other code that resolves is DEMOSCH01:

```
login admin DEMOSCH01
```

The `admin@gmail.com` entries sign in with a password and fall back to a
service-role magic link if it is ever rotated; the seeded staff accounts carry
no password at all and are always minted, as `super` has always been. Nothing is
emailed. The pin itself is an `activate_membership` call — see gotcha 13 for why
it is needed at all.

## Find the server — never assume the port

The driver now does this for you. With no `--base` it finds the `next-server`
whose **cwd is this checkout** and announces it:

```
--  http://localhost:3000  (next-server (v16.3.5), pid 72805, cwd is this checkout)
```

That matters because the ports move between sessions (:3000, :3001 and :3105
have all been this app) and the others are often a *different* Next project on
this machine — right now **:3001 is `visionbitz_crm_web`**. Pointed at a
stranger's server, every authenticated probe answers 307 or 500, which reads
exactly like a broken session. If it prints `no next-server found for this
checkout`, start one:

```bash
npx next dev -p 3105 > /tmp/dev.log 2>&1 &
```

Next 16 daemonises `next dev` — the launcher prints Ready and exits, so the pid
you backgrounded is not the server. Find the real one with
`lsof -nP -iTCP:3105 -sTCP:LISTEN -t` and kill only that, only if you started
it. Next 16 also refuses a second `next dev` for the same directory and names
the pid already holding it; that pid may belong to another session's work.

## Run (agent path)

Commands go in on stdin, one per line. Exit code is non-zero if any failed, so a
heredoc is also a smoke test.

```bash
node .claude/skills/run-school-erp/driver.mjs <<'EOF'
login demo
goto /dashboard
wait main 120000
sleep 4000
eval JSON.stringify({title:document.title, h1:document.querySelector('h1')?.innerText})
shot demo-dashboard
EOF
```

Verified output:

```
--  http://localhost:3000  (next-server (v16.3.5), pid 72805, cwd is this checkout)
ok  login demo  ->  demo <admin@gmail.com>  [DEMO — Demo]  (1446ms)
ok  goto /dashboard  ->  http://localhost:3000/dashboard  (4270ms)
ok  wait main 120000  ->  found  (114ms)
ok  sleep 4000  ->  slept 4000ms  (4001ms)
ok  eval …  ->  {"title":"My Dashboard · SchoolDemo","h1":"Good evening, Administrator! 👋"}
ok  shot demo-dashboard  ->  /var/folders/…/T/erp-shots/demo-dashboard.png  (914ms)
```

The `sleep 4000` is not padding — dashboard tiles animate in, and a shot taken
too early is a blank KPI band.

### Commands

| command | what it does |
| --- | --- |
| `login [role] [SCHOOL]` | sign in, pin the tenant, install the cookie |
| `grant [names…]` | grant browser permissions for the app's origin (default `notifications`) |
| `goto <path>` | navigate, wait for `readyState complete` |
| `wait <selector> [ms]` | poll until it exists (default 30000) |
| `waiturl <substring> [ms]` | poll until `location.href` contains it |
| `waittext <words…>` | poll until body text contains it — **no timeout arg** |
| `shot [name]` | full-page PNG into `--shots`, prints the path |
| `shotview [name]` | PNG of the **viewport only** — shows what falls below the fold |
| `viewport <W>x<H>` | resize the window the page measures; set it before `goto` |
| `fits` | does the document fit the window? names what overflows if not |
| `click <selector>` | real CDP mouse click at the element's centre |
| `clickjs <selector>` | `el.click()` instead — the complementary path (gotcha 6) |
| `clicktext <text>` | click by visible text — **exact match wins** |
| `clickin <scope> <text>` | same, scoped to a selector |
| `clickrow <rowText> <label>` | click a control **inside the row naming that record** |
| `type <selector> <text>` | CDP `insertText` — **replaces** the field (gotcha 2) |
| `keys <selector> <digits>` | real key events — the only thing a date/time field takes |
| `upload <selector> <abs path>` | put a real file on an `<input type=file>` |
| `submit [selector]` | `requestSubmit()` — filter forms need this |
| `press <Enter\|Tab\|Escape>` | key to the focused element |
| `text [selector]` | innerText, first 1500 chars |
| `eval <expression>` | evaluate JS in the page, print JSON |
| `url` / `console` | current href / drained page console + exceptions |
| `probe <path>` | **browserless** fetch: rendered / denied / poisoned |
| `sleep <ms>` / `quit` | |

Flags: `--base` (default: auto-detected), `--shots` (default `$TMPDIR/erp-shots`
— outside the repo, since `scratch/` here is tracked), `--chrome <path>`,
`--headed`.

**Quoting.** A selector containing a space must be quoted, or it is cut in half
and the rest is typed as text — silently, reporting `ok`:

```
text "table thead tr"
clickrow "Diya Pillai" "Open Diya Pillai"
type "[role=dialog] textarea" Some text
```

`#` only starts a comment at the start of a line or surrounded by whitespace, so
`click #id` and a hex colour inside an `eval` both survive now. Literal text
containing ` # ` is still eaten.

### Check a permission change without a browser

`probe` is the fast path — seconds, no Chrome — and the only one that reports a
refusal honestly:

```bash
node .claude/skills/run-school-erp/driver.mjs <<'EOF'
login teacher
probe /fees/collect
probe /attendance
login super
probe /master
EOF
```

```
ok  probe /fees/collect  ->  200 denied   6915ms 108545b    # same status as a pass!
ok  probe /attendance    ->  200 rendered 3742ms  81249b
ok  login super          ->  super <deepakvj1810@gmail.com>
ok  probe /master        ->  200 rendered 9605ms 230260b
```

`probe` fails the run on a 5xx or on any of five poison strings that past render
crashes left in the body (`is not a function`, `not a Zod schema`,
`client-reference`, `Cannot read properties of undefined`, `Functions cannot be
passed`). A `denied` verdict is reported, not failed.

### A real flow, end to end

Click through to **one named record** — verified:

```bash
node .claude/skills/run-school-erp/driver.mjs <<'EOF'
login demo
goto /students
wait table 180000
clickrow "Diya Pillai" "Open Diya Pillai"
waiturl /students/ 300000
waittext Admission
eval JSON.stringify({url:location.pathname})
shot demo-student-detail
EOF
```

```
ok  clickrow "Diya Pillai" "Open Diya Pillai"  ->  Open Diya Pillai in row: DP Diya Pillai Adm No: DMS0002 …
ok  waiturl /students/ 300000  ->  http://localhost:3000/students/451820c1-…  (22097ms)
```

`clickrow` prints the row it acted on, and **refuses rather than guessing** when
more than one row matches — which is the whole point:

```
ERR clickrow "Grade 1" Open  ->  12 controls in 12 different rows match — narrow the row text
```

Use it instead of hand-rolling a parent walk. See gotcha 5.

### Filling a form

Dates and times take **real key events only**. `type` reports `ok` and does
nothing — this pair is from one run:

```
ok  type [id=zzfrom] 2026-10-20  ->    (7ms)        # ← typed nothing
ok  keys [id=zzfrom] 20102026    ->  2026-10-20     # ← digits, as the field DISPLAYS
```

Digits only, in the order the field shows (dd mm yyyy), not ISO. React generates
ids like `_R_lpn5esnebnbiitmlb_-form-item`, so tag the field first:
`eval document.querySelectorAll('input[type=date]')[0].id='zzfrom'`.

Files go on with `upload`, which fires the page's own change handler the way a
file picker would (a synthesised `File` in a `DataTransfer` does not reach
React). Absolute paths only — verified on `/attendance/bulk-upload`:

```
ok  upload [id=zzfile] /tmp/…/zz-attendance.csv  ->  1 file(s): zz-attendance.csv 52b
ok  eval …body.innerText.includes('zz-attendance.csv')  ->  {"after":true}
```

### Verifying push notifications

Headless Chrome denies notifications by default, so `grant` is the first line —
without it `syncPushRegistration` returns `not-granted` and does nothing at all,
which looks identical to a broken registration.

```bash
node .claude/skills/run-school-erp/driver.mjs <<'EOF'
login parent
grant notifications
goto /parent/profile
wait main 300000
sleep 75000
console
EOF
```

**That `sleep` is not padding — it is the whole trick.** The first
`getToken()` on a fresh browser profile mints a Firebase installation and
registers the subscription with FCM before it answers, and it took **over 12
seconds and under 75** here. At 12s the trace simply stops with no error and no
row, which reads exactly like a hang; at 75s the token arrives and
`device_tokens` gains its `platform = 'web'` row. Every driver run gets a fresh
profile, so this cost is paid every time.

Confirm it landed by reading the table rather than the screen — the panel's
"This device is set up to receive notifications" line reflects
`Notification.permission` alone, so it says yes while the registration is still
in flight or has failed:

```sql
select platform, audience, last_seen from device_tokens order by last_seen desc;
```

Expect **two** web rows per visit in dev: React's strict mode double-invokes the
effect, so `PushSync` registers twice. Production mounts it once.

## Run (human path)

Open the detected port — `http://localhost:3000/login` — in a real browser. The
form is **two fields**; the school-code box is gone and the identifier box is
not `type=email`:

```
input[name=identifier]   autocomplete=username, placeholder "you@school.edu"
input[name=password]     autocomplete=current-password
```

Sign in as `admin@gmail.com` / `Admin@123`. That account is an admin of both
surviving schools, so the sign-in lands on the **chooser** rather than straight
on a dashboard — pick DEMO or Demo School 1.

**A PARENT on the sign-in form.** On the web, use `login parent` (above), which
mints a session without a password. The phone app has no way to mint one, so it
needs a parent account that has a password. `Parent@12345` is **dead**: it
answers "Incorrect password" for `fam006m@` and every other
`<family>@demo.parent.local` login (re-checked 2026-12-09). Use:

| account | password | who |
| --- | --- | --- |
| `adm0001f@demo.parent.local` | `ParentTest@2026` | Deepak Agarwal, father of Nitya Agarwal (UKG), DEMO |

That password was set on 2026-12-09 with the Supabase admin API
(`auth.admin.updateUserById`, service key from `.env.local`). If it stops
working, set it again the same way. Ask first: that changes an account in
the live database. A sign-in code is no use here: the app's codes come from the
school's own server by SMS or email, and a `.parent.local` address receives
neither.

```bash
node .claude/skills/run-school-erp/driver.mjs <<'EOF'
goto /login
wait input[name=identifier] 180000
type input[name=identifier] adm0001f@demo.parent.local
type input[name=password] ParentTest@2026
clicktext "Sign in"
waiturl /parent 300000
sleep 3000
shot demo-parent-home
EOF
```

## Running the phone app (`school-erp-app/`)

The driver above is web-only. To run the Flutter app:

- **Use the Android emulator** (`flutter emulators --launch Pixel_8_API_36`,
  then `flutter run -d emulator-5554`), and drive it with `adb shell input
  tap|text|keyevent` and `adb exec-out screencap -p`. The iOS simulator runs
  fine, but nothing on this Mac can tap it: there is no `idb`, `axe` or
  `cliclick`, and a headless boot has no Simulator window to script.
- **Sign in:** staff with `admin@gmail.com` / `Admin@123`; a parent with the
  account in the table above. The avatar menu's **Add account** keeps both
  signed in, and switching between them needs no password.
- **Taps hit the wrong control.** The soft keyboard moves the sign-in form
  up, so a tap at a remembered coordinate lands on "Forgot password?" or on a
  sheet's button. Read each element's position with `adb shell uiautomator
  dump` before tapping it. Every row and button is exposed by its label in
  `content-desc`. `keyevent 111` does not reliably close the keyboard.

### Judging a screen that is supposed to fit

Chrome starts at 1440x900, the size at which almost anything fits — so a
screenshot there says nothing about a laptop. The signed-out screens are `h-dvh`
and size their type and artwork off `dvh`, so they must be looked at short as
well as tall:

```bash
node .claude/skills/run-school-erp/driver.mjs <<'EOF'
viewport 1280x620
goto /login
wait form 180000
eval document.querySelectorAll('.auth-rise').forEach(e=>e.classList.remove('auth-rise'))
fits
shotview login-short
EOF
```

`fits` prints `{"verdict":"fits","overflowY":0,…}` or names the elements hanging
past the bottom. The `auth-rise` line strips the entrance animation — gotcha 11.

## Gotchas

1. **200 does not mean rendered.** `requirePage()` redirects a refused user, but
   `(dashboard)/loading.tsx` has already opened a Suspense boundary, so Next
   falls back to a `<meta http-equiv="refresh">` inside a **200 with no
   `Location` header**. `export const metadata` is emitted on the refused
   response too, so probing for the page `<title>` also false-passes. Use
   `probe`'s verdict, which reads the body for `denied=<page_key>`.

2. **`type` replaces the field, and cannot reach every field.** It is CDP
   `insertText`, so typing three lines with `press Enter` between them leaves
   only the last. For multi-line text the native value setter DOES work on a
   controlled `<textarea>` (it does not on an `<input>`):
   `eval (()=>{const t=document.querySelector('textarea');const s=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set;s.call(t,"a\nb");t.dispatchEvent(new Event('input',{bubbles:true}));return 1})()`.
   For dates and times, `keys`.

3. **Navigation is a blocking transition.** `router.push` and `<Link>` clicks do
   not change `location.href` until the server has produced the RSC payload — in
   dev that is a Turbopack compile of the destination. A click that "did
   nothing" is almost always this. Use `waiturl`, generously: `/students/<id>`
   took **22s** on a warm server in this session.

4. **A write needs waiting for, or it is aborted.** A Next server action is a
   `fetch` from the page, so a script that ends — or navigates — shortly after
   clicking Save **kills the request in flight** while the action still runs
   server-side. Every command still reports `ok`. That symptom was once believed
   and reported as a persistence bug in `ArrangeableDashboard`; there was no
   such bug. Always `waittext` on the toast's own words rather than `sleep`,
   because that also asserts the outcome. The tell in the server log is
   `⨯ Error: aborted` beside the action's own success line.

5. **Never find a row by walking up parents.** `tbody` is three or four levels
   up from any cell and its `innerText` contains *every* row's text, so a parent
   walk matches the first control in the table and silently acts on the wrong
   record. It once sent an already-approved fee campaign to 16 real parents
   while apparently testing a different draft. Use `clickrow`, or scope with
   `closest('tr')` — never a parent walk.

6. **The two click paths are complementary, not ranked.** Radix triggers listen
   on pointer/mouse-down, so `el.click()` reports success and changes nothing —
   that needs `click`. But a plain shadcn `<Button onClick>` has gone the other
   way: a CDP `click` reported `ok -> Download` four times over, element
   hit-tested, not disabled, and nothing happened — that needed `clickjs`. When
   a click reports ok and the app is silent, re-fire with the other one *before*
   debugging the handler.

7. **`clicktext` matches an element's whole text, and the sidebar steals short
   labels.** `clicktext Health` opened the sidebar's "Health & Medical" flyout
   over the student page's `Health` tab. Exact match now wins; when still
   ambiguous use `clickin [role=tablist] Health`. A `cmdk` row renders name and
   subtitle in one node (`"Aadhya NairADM00071 · Grade 3 — B"`), so the name
   alone never matches — and an em dash in a label defeats it outright. Tag the
   node and click the tag:
   `eval document.querySelectorAll('[role=option]')[2].setAttribute('data-drive','x')` then `click [data-drive=x]`.

8. **Tabs are URL state.** `StudentRecordTabs` pushes `?tab=<value>` and waits
   for the server, so a tab click behaves like gotcha 3 and `data-state` stays
   on the old tab for seconds. Navigate straight to `/students/<id>?tab=health`.
   All 8 `[role=tabpanel]` nodes stay mounted with one un-hidden, so
   `text [role=tabpanel]` returns the *default* tab's content regardless — read
   `[role=tabpanel]:not([hidden])`.

9. **A cold route blocks CDP itself.** On a first visit `goto` returns (the
   shell is complete) and then `wait`/`eval` fail with **`Runtime.evaluate timed
   out`** — Turbopack is holding the main thread, not a broken driver and not a
   broken page. `/exams/new` did exactly this, then answered `200 rendered` in
   **1047ms** through `probe` and drove fine on the next run. `probe` lies the
   same way in reverse: it reports `SERVER ERROR` on a route that is merely
   compiling, and the failure follows whichever route is cold, not whichever you
   changed. **Re-probe the same path**: genuinely broken fails twice, cold
   answers in ~2s the second time. Never revert on one red probe.

10. **Chrome takes its time, and strays break the next run.** First `goto` after
    a cold start has taken ~50s — the browser launch, not the page. The driver
    cleans up on SIGINT/SIGTERM, but a `kill -9` or a harness timeout strands
    one. Sweep by profile-dir name:
    `pkill -f "erp-driver-" && rm -rf "$TMPDIR"/erp-driver-*`

11. **Pages paint blank if you shoot them too early.** The sign-in screen's
    elements arrive on an `auth-rise` animation starting at `opacity: 0`;
    dashboard KPI tiles animate in; design-gallery thumbnails render late. Strip
    the class (above) or `sleep` before `shot`.

12. **The repo path contains a space.** `new URL('../../', import.meta.url).pathname`
    yields `…/Deepak%20Personal/…` and every `readFileSync` against it misses —
    which reads as a broken import, not a path bug. Always `fileURLToPath()`.
    `scripts/ci/smoke-authenticated.mjs`, `audit-coverage.mjs`,
    `biometric-attendance.mjs` and `seed-biometric-demo.mjs` are still unfixed.

13. **A fresh session does not know its school.** Since migration 0343 the
    active tenant is keyed on the access token's `session_id`, and a new session
    has no `session_identity` row — so the app falls back to
    `profiles.school_id`. `login demo`/`dev` call `activate_membership` to pin
    it. Without that the session can land in a school with no academic session,
    where `/attendance` says "Create an academic session first" and everything
    looks empty — which reads exactly like a broken tenant.

14. **`waittext` has no timeout argument.** It takes the whole rest of the line
    as the text, so `waittext Grade 60000` waits for the literal string
    "Grade 60000" and then times out at the 120s default.

15. **Never edit source during a run.** Fast Refresh remounts the component
    under test and wipes the state you just set up. Peer sessions edit these
    same files, so a mid-run remount may not be your doing. When testing a
    write that lands from outside, wait on the marker that prints when the page
    is **ready** — the last `waittext` before the sleep — not on the sleep's own
    line, which prints *after* it ends.

## Test

Guard scripts, not a conventional suite. Measured this session:

```bash
npm run ci:auth        # exit 0 — G9: PASS
npm run ci:contract    # exit 1 — G5 contract: FAIL — 2 check(s) disagreed
npm run ci:boundaries  # exit 1 — G2: FAIL — 1 error(s), 57 warning(s)
npm run test:unit      # the unit tests
```

**`ci:contract` and `ci:boundaries` are already red at clean HEAD.** Confirmed
by running both in a detached worktree at `ed995428` with `node_modules` and
`.env.local` symlinked in — identical failures. So do not read either as your
diff breaking something. `ci:exams` (G13) and `ci:migrations` (G12) are also
known-red at HEAD.

Check a guard against HEAD with a **worktree, never `git stash`** — stashing
here swallows peer sessions' uncommitted work:

```bash
git worktree add --detach "$TMPDIR/sr-head-check" HEAD
# from school-erp/:
ln -s "$PWD/node_modules" "$TMPDIR/sr-head-check/school-erp/node_modules"
cp .env.local "$TMPDIR/sr-head-check/school-erp/.env.local"
# …run the guard there, then:
rm -f "$TMPDIR/sr-head-check/school-erp/node_modules" "$TMPDIR/sr-head-check/school-erp/.env.local"
git worktree remove --force "$TMPDIR/sr-head-check"
```

`npm run ci:smoke -- http://localhost:3000` (G1) requests every route as all
four roles and reads the bodies. It prints nothing until it finishes, takes 10+
minutes against a cold dev server, and starves the machine — and it is one of
the scripts still broken by the space in the path (gotcha 12). For the handful
of routes you changed, a `probe` list answers the same question in seconds.

## Troubleshooting

| Symptom | Cause / fix |
| --- | --- |
| `Cannot find module '@supabase/supabase-js'` | `school-erp/node_modules` is missing — `npm install` in `school-erp/`; the driver resolves it from there; a script in `/tmp` cannot resolve it — import `node_modules/@supabase/supabase-js/dist/index.mjs` by absolute `file://` URL |
| `no next-server found for this checkout` | nothing is serving this repo — start one, or pass `--base` |
| Every probe says `rendered`, including nonsense paths | you are on another project's server — :3001 is `visionbitz_crm_web` |
| `Runtime.evaluate timed out` | gotcha 9 — the route is compiling; `probe` it, then re-run |
| `probe … -> SERVER ERROR` | gotcha 9 — re-probe before believing it |
| `could not mint a link for …: fetch failed` | Supabase flaking, not a bad key — re-run (3 of 7 runs one afternoon) |
| Driver reports `ok` but the field is empty | a date/time field — use `keys`; or a selector with a space — quote it |
| A click reports `ok` but nothing changed | gotcha 6 (try the other click) or gotcha 3 (you needed `waiturl`) |
| A save "does nothing" | gotcha 4 — the script ended before the action finished |
| Edits never take effect, everything still renders | watcher died at boot: `grep -i watchpack .next/dev/logs/next-development.log` for `EMFILE`. Only a restart fixes it |
| `Another next dev server is already running` | its output names the real pid and port; that pid may be another session's |
| `Chrome never wrote …/DevToolsActivePort` | Chrome could not start — check `--chrome`, sweep strays (gotcha 10) |
| A 10–17s page load | Turbopack compiling that route; production serves it in 1.5–2.5s. Re-probe before blaming a query |
