# What production needs: sign-in and shared records

The demo is intentionally simple:

| | Demo (today) | Production |
| --- | --- | --- |
| Data | Fictional, in each phone's browser storage | Real records in a shared database |
| Sync | **None.** Each phone has its own copy. | Driver visits appear in the owner view right away |
| Photos | Stored in the phone's browser (IndexedDB) | Uploaded to private file storage |
| Sign-in | **None.** Anyone with the link sees everything. | Drivers and owner sign in, with role-based access |
| Routes and stops | In `config.json` | In the database, editable by the owner (config keeps branding and rules) |
| Stock counts and vendor sync | AFB demo server, JSON file; Nayax export-only, SandStar **simulated** | Same server on a persistent disk or real database; live vendor APIs after official docs and AFB-authorized credentials (see VENDOR-SYNC.md) |
| Admin | One shared `ADMIN_KEY` | Named admin accounts with sign-in |

Do not enter real customer data into the demo. Clearing the browser deletes device-local data, and none of it is backed up.

## 1. Shared records (backend)

You need a hosted database, file storage and an API. Managed options that fit a small business: **Supabase** (Postgres + Auth + Storage), **Firebase** (Firestore + Auth + Storage), or a small API on AFB's own server.

Minimum tables:

- `routes` (id, name, driver_user_id)
- `stops` (id, route_id, name, address, contact, phone, window, due, checklist_id, sort_order)
- `visits` (id, stop_id, date, driver_user_id, status, checks JSON, issue_notes, notes, started_at, completed_at)
- `photos` (id, visit_id, storage_path, alt_text, taken_at)
- `users` (id, name, role: `driver` or `owner`)

The AFB server (`server/`) already keeps stock counts, sync jobs and review items in `data/<client>/db.json` through `server/store.mjs`. For production, swap that module for a database with the same shape, and move checklists and photos to the server the same way.

**Code change:** replace `src/store.js` with a version that reads and writes the backend. The screens call only `load`, `save`, `putPhoto`, `getPhoto`, `deletePhoto` and `clear`. Recommended additions:

- Keep a local queue so drivers can finish a visit without signal and upload it later. Add a service worker for offline loading.
- Upload photos directly to storage using short-lived signed URLs.
- Generate reminders on the server on a schedule (the rules in `src/rules.js` already run in Node) so the owner can receive them by text or email, not only when the app is open.

## 2. Sign-in

- **Drivers:** a magic link or one-time code by text or email works best on phones (no passwords to remember). Each driver sees only their own routes.
- **Owner:** an email sign-in with two-factor authentication. Sees everything for that client.
- Enforce access **on the server** (for example Supabase row-level security or Firebase security rules). Hiding buttons in the app is not security.
- Route links stay the same (`/#/route/north`). If the driver isn't signed in, the app asks them to sign in first and then opens the route.

## 3. Keeping clients separate

- **One backend project per client** (one Supabase or Firebase project for AFB, another for the next business). Separate projects mean separate user accounts, data, storage buckets, keys and billing. A bug or a leaked key in one client can't expose another.
- Store each client's keys only in that client's hosting environment variables (Netlify/Cloudflare/GitHub "Secrets"). Never put them in `clients/*/config.json`: config is public once deployed. The build can inject the **public** project URL and anon key at build time. Keep service keys server-side only.
- Use separate domains or subdomains per client (`routes.afb.example`, `visits.newco.example`).

## 4. Before go-live checklist

- [ ] HTTPS on a domain AFB controls
- [ ] Sign-in works for each role, and access rules are tested (a driver cannot open another route's data)
- [ ] Photo uploads tested on a real iPhone (Safari) and Android phone (Chrome), on cellular data
- [ ] Backups enabled on the database and photo storage
- [ ] Photo retention period decided (for example, delete after 12 months)
- [ ] Privacy notice for drivers and customers, if required where AFB operates
- [ ] VoiceOver and TalkBack pass using [ACCESSIBILITY.md](ACCESSIBILITY.md)
- [ ] Error monitoring (for example Sentry) and uptime check
- [ ] Demo banner off (`"demo": false`) and `demoSeed` removed
- [ ] Vendor connectors switched from `sample` to `export` or `live` (live only with official docs and AFB-authorized credentials); export column names confirmed against real files
- [ ] Driver API calls require sign-in (today `/api/visits` is open for the demo)
