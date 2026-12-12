# SchoolRadar

EduOrbiq Tech's school platform: the web ERP and its phone app, in one
repository because they share one database and change together.

| Folder | What it is | Stack | Live |
|---|---|---|---|
| [`school-erp/`](school-erp/) | **School ERP**: the web platform for school admins, staff, parents and students, plus the APIs the app calls | Next.js, Supabase | www.schoolradar.in (Vercel project `school-radar`, Root Directory `school-erp`) |
| [`school-erp-app/`](school-erp-app/) | **School ERP app**: staff and parents on Android and iOS, a client of `school-erp/`'s APIs | Flutter | Play Store, built by `.github/workflows/mobile-release.yml` |

The CRM and its app live in a separate repository, **`eduorbiq-crm`** (folders
`crm/` and `crm-app/`), with their own database. On this computer both repos sit
in one common folder:

```
C:\Users\penci\cc\eduorbiq-tech\
├── SchoolRadar\     this repo: school-erp\ + school-erp-app\
└── eduorbiq-crm\    crm\ + crm-app\
```

## Running

```bash
cd school-erp     && npm install && npm run dev   # web ERP
cd school-erp-app && flutter run                  # phone app (needs the ERP running)
```

## Keys: each folder keeps its own

Nothing secret is committed. The root `.gitignore` refuses `.env*`, `*.pem`,
`*.jks`, keystores and `key.properties` everywhere.

| Folder | Local file (never committed) | What goes in it |
|---|---|---|
| `school-erp/` | `.env.local` | Supabase URL, anon and service-role keys, Firebase web-push keys, the dispatch secrets. Names in [`school-erp/.env.example`](school-erp/.env.example); production values live in Vercel. |
| `school-erp/supabase/` | `.temp/` | The Supabase CLI's link to the production project (`supabase link`). |
| `school-erp-app/` | `.env.json` (optional) | Overrides for the compiled-in defaults, passed with `flutter run --dart-define-from-file=.env.json`: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `PORTAL_URL`, `FIREBASE_API_KEY`, `FIREBASE_APP_ID`, `FIREBASE_PROJECT_ID`, `FIREBASE_SENDER_ID`, `SENTRY_DSN`, `SENTRY_ENVIRONMENT`. Leave out any key you don't override: an empty value replaces the default. |
| `school-erp-app/android/` | `key.properties` + the upload keystore | Release signing. CI writes it from GitHub secrets and deletes it after the build. |

## Deploying

- **Web:** every push to `main` deploys `school-erp/` to Vercel. The commit
  author must be EduOrbiq Tech, or Vercel blocks the deploy.
- **App:** run the *mobile release* workflow, or push a `mobile-v*` tag.
- **Scheduled sweeps:** `dispatch-sweep.yml` and `outbox-drain.yml` call the
  live site with the secrets stored in GitHub.
