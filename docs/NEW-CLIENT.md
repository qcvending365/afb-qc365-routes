# Reuse the app for another business

Everything specific to a business is in one folder: `clients/<client-id>/`. The code in `src/` is shared and contains no AFB names, routes or rules.

## What's in a client config

`clients/afb/config.json`:

| Section | Controls |
| --- | --- |
| `clientId` | Must match the folder name. Also namespaces all browser storage. |
| `brand` | Name, app title, tagline, logo file, colors (`primary`, `onPrimary`, `accent`), locale |
| `owner` | Owner's name and title shown in the owner view and brief |
| `checklists` | Named checklists. Items can set `"requiresPhoto": true`. |
| `routes` | Routes, drivers and stops (address, contact, phone, window, `due` time, which checklist) |
| `reminderRules` | Validation and reminder rules (see below) |
| `demoSeed` | Sample visits loaded each day in demo mode |
| `demo`, `demoNotice` | Shows the "device-local demo" banner |

### Reminder rule types

| `type` | Kind | Settings | Message placeholders |
| --- | --- | --- | --- |
| `requirePhoto` | Blocks completion | `when`: `always` or `onIssue` | none |
| `requireNote` | Blocks completion | `when`: `onIssue` | none |
| `stopOverdue` | Reminder | `graceMinutes` | `{stop} {route} {due}` |
| `routeIncompleteAfter` | Reminder | `time` (HH:MM) | `{route} {remaining} {total} {time}` |
| `followUpAfterIssue` | Reminder | `days` | `{stop} {route} {date} {issues}` |
| `draftNotSubmitted` | Reminder | `minutes` | `{stop} {route} {minutes}` |

Reminders take `audience` (`["driver"]`, `["owner"]` or both) and `severity` (`warning` or `info`). Every visit also requires each checklist item to be answered. That check is built in.

## Add a client

```bash
cp -r clients/afb clients/newco
```

1. Edit `clients/newco/config.json`: set `"clientId": "newco"`, then update brand, owner, routes, checklists and rules.
2. Replace the logo file.
3. Check and preview it:
   ```bash
   node scripts/validate.mjs newco
   ```
   ```bash
   node scripts/build.mjs newco && node scripts/serve.mjs dist
   ```

The validator catches common mistakes: typos in ids, unknown checklist names, bad times, button colors with too little contrast to read (below 4.5:1), and anything that looks like a password or key.

## Keep each client separate

- **Builds:** `build.mjs` copies only one client's folder into `dist/`. Another client's names, routes or rules never ship in a deployment.
- **Hosting:** deploy each client as its **own site** (its own Netlify/Cloudflare project or Pages repository), under that client's own hosting account where possible. Use a separate build command per site, for example `node scripts/build.mjs newco`.
- **Device data:** browser storage keys and photo databases are named by `clientId` (`routes:afb:v1`, `routes-photos:afb`), so two clients on one phone never mix data.
- **Credentials:** the repo holds **no** credentials, and the validator rejects credential-looking files in `clients/`. In production, each client gets its **own** backend project, its own user accounts, and its own keys, stored in that client's hosting environment settings. See [PRODUCTION.md](PRODUCTION.md).
- **Code updates:** all clients share `src/`. A fix pushed to the repo reaches each client's site when that site next deploys.

If a client needs its code kept private from other clients, fork the repository into that client's own account and pull shared updates from the main repository.
