# AFB Routes

A mobile-first web app for route visits:

- **Drivers** open a direct route link on their phone (Safari on iPhone, Chrome on Android), go through each stop's checklist, take or upload photos, and mark the visit complete.
- **Machine stops** (sample: one pool-area cooler) show the last known stock for each slot with its time and source. The driver enters quantity added and the verified final count. The AFB server saves the counts, then syncs each slot to the vendor that owns its inventory record (Nayax or SandStar), or produces a copy-ready update for entry in the vendor app.
- **The owner (Mr. Brown)** gets a separate owner view with a plain-text brief (what was stocked, what synced, who needs to act), an optional **Read brief aloud** button, reminders, issues, photos, and copyable driver links.
- **Admin** (`#/admin`) maps machines and slots to vendor IDs and SKUs, imports vendor export files, and works the sync and review queue.

Plain HTML, CSS and JavaScript plus a small Node.js server. There are **no packages to install**, **no Claude account or API key** is needed, and **no real vendor system is contacted**: Nayax runs on export-file imports and SandStar sync is **simulated** with sample data. See [docs/VENDOR-SYNC.md](docs/VENDOR-SYNC.md).

**To share it without anyone installing anything**, put it online: [docs/DEPLOY.md](docs/DEPLOY.md) (Render, about 15 minutes). Then everyone just opens a link, and can add it to their home screen like an app.

> **Demo status:** all names, addresses, machines, SKUs and vendor IDs are fictional. Checklists and photos are saved **on the device only**. Stock counts and sync status are saved **on the AFB server**, so they show up in the owner view on any phone. SandStar sync is **simulated** and labeled that way on every screen. See [docs/PRODUCTION.md](docs/PRODUCTION.md) for what shared records and sign-in require.

## Run it locally

You need [Node.js](https://nodejs.org) 18 or newer. Nothing else.

```bash
npm start
```

That builds the AFB client into `dist/` and starts the AFB server (app + vendor connectors). The terminal lists each connector's mode. It prints addresses such as:

```
On this computer:  http://localhost:8080/
On your phone:     http://192.168.1.23:8080/   (same Wi-Fi)
```

### Open it on your phone (same Wi-Fi)

1. Connect your phone to the **same Wi-Fi network** as the computer running `npm start`.
2. On the phone, type the **"On your phone"** address into Safari or Chrome, for example `http://192.168.1.23:8080/`.
3. For the owner view, add `#/owner` to the end: `http://192.168.1.23:8080/#/owner`.
4. For a driver link, open the owner view and use **Copy Charlotte City link**, or type `http://192.168.1.23:8080/#/route/charlotte`.

If the phone can't connect:

- **Mac:** System Settings → Network → Firewall. Allow incoming connections for `node`, or turn the firewall off during the demo.
- **Windows:** when Windows asks whether to allow Node.js, choose **Private networks**. You can also allow port 8080 in Windows Defender Firewall.
- Guest Wi-Fi and some office networks block phone-to-computer traffic. A phone hotspot works: connect the computer to the phone's hotspot and use the address it prints.
- To use a different port, run `PORT=3000 npm start` (macOS/Linux) or `set PORT=3000 && npm start` (Windows cmd).

The photo button, Read Aloud and storage all work over this plain `http://` local address. Copy and Share use a simpler fallback when the page isn't on `https`.

### Demo tips for breakfast

- `?at=10:30` sets a demo clock so you can show late-stop reminders at any time of day, for example `http://192.168.1.23:8080/?at=10:30#/owner`. The banner shows when the demo clock is on.
- Sample visits fill the owner view right away: Mel's Charlotte Rest Stop supply drop, Roland's two machines (change refilled on one, a card reader that can't be fixed on the other), the West Charlotte High School drink machine (needed stock and low change), and an Ashley Park issue left open from yesterday.
- Checklist answers are **Done**, **Fixed** (note required) or **Can't fix** (note and photo required). Can't fix items stay under **Open issues** in the owner view until someone taps **Mark resolved**.
- **Reset demo data on this device** is at the bottom of the owner view.
- Machine demo: open **Kings Mountain Rest Stop (on site) → Kings Mountain Rest Stop: Drink machine** (`#/route/kings-mountain-rest-stop`), enter counts, complete the visit, then open the owner view. You'll see 2 confirmed (simulated) SandStar syncs, 2 Nayax counts needing manual entry, and 1 unmapped slot needing review.
- On the Admin screen, map slot C1 to SandStar slot `3-1`, save, then **Retry sync for C1**. Demo tools there can simulate an unclear vendor reply or a rejection, and reset the server data.
- Stock counts are shared through the server. Checklists and photos are not shared between phones in the demo.

## Other commands

| Command | What it does |
| --- | --- |
| `npm test` | Checks every client config and runs the rule tests |
| `npm run build` | Builds AFB into `dist/` |
| `node scripts/build.mjs greenleaf` | Builds a different client (example) |
| `npm run start:static` | Runs without the server (no stock sync), like static hosting |

## Project layout

```
clients/afb/config.json   AFB branding, owner name, routes, stops, checklists, reminder rules, demo data
clients/afb/*.svg         AFB logo and sample photo
clients/greenleaf/        A second fictional client, showing how the code is reused
clients/afb/integrations.json  Server-only vendor settings (no secrets)
clients/afb/mappings.json      Machine/slot mapping: AFB IDs, vendor IDs, SKU, inventory owner
clients/afb/sample-data/       Fictional vendor sample files and export CSVs
server/                   AFB server: API, store, sync engine
  connectors/nayax.mjs    Nayax connector      (separately configured)
  connectors/sandstar.mjs SandStar connector   (separately configured)
data/<client>/            Server records (git-ignored)
src/                      The app (shared by every client)
  app.js                  Screens, photo handling, Read Aloud
  rules.js                Checklist validation and reminder rules
  brief.js                Plain-text owner brief
  store.js                Device-local storage (checklists, photos)
  stock.js, admin.js      Machine stock check-in, sync status, admin screen
scripts/                  build, validate, local server (no dependencies)
tests/                    Rule tests (node --test)
docs/                     Deploy, production, new client, accessibility testing
```

## More docs

- [docs/DEPLOY.md](docs/DEPLOY.md): put it online (no downloads for anyone) and publish updates from this repo
- [docs/VENDOR-SYNC.md](docs/VENDOR-SYNC.md): Nayax and SandStar connectors, mappings, sync statuses, export imports, turning on live APIs
- [docs/NEW-CLIENT.md](docs/NEW-CLIENT.md): reuse the app for another business, and keep each client's data and credentials separate
- [docs/PRODUCTION.md](docs/PRODUCTION.md): what production needs for sign-in and shared records
- [docs/ACCESSIBILITY.md](docs/ACCESSIBILITY.md): VoiceOver and TalkBack test script
