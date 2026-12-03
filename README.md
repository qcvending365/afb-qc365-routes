# AFB Routes

A mobile-first web app for route visits:

- **Drivers** open a direct route link on their phone (Safari on iPhone, Chrome on Android), go through each stop's checklist, take or upload photos, and mark the visit complete.
- **The owner (Mr. Brown)** gets a separate owner view with a plain-text brief, an optional **Read brief aloud** button, reminders, issues, photos, and copyable driver links.

It is plain HTML, CSS and JavaScript. There are **no dependencies to install**, it has **no Claude account or API key requirement**, and it runs on any static web host.

> **Demo status:** all names, addresses and visits are fictional. Visits and photos are saved **on the device only** (browser storage). They do **not** sync between phones, so a driver's visit on one phone will not show up in the owner view on another phone. The app shows this notice on every screen. See [docs/PRODUCTION.md](docs/PRODUCTION.md) for what shared records and sign-in require.

## Run it locally

You need [Node.js](https://nodejs.org) 18 or newer. Nothing else.

```bash
npm start
```

That builds the AFB client into `dist/` and starts a preview server. It prints addresses such as:

```
On this computer:  http://localhost:8080/
On your phone:     http://192.168.1.23:8080/   (same Wi-Fi)
```

### Open it on your phone (same Wi-Fi)

1. Connect your phone to the **same Wi-Fi network** as the computer running `npm start`.
2. On the phone, type the **"On your phone"** address into Safari or Chrome, for example `http://192.168.1.23:8080/`.
3. For the owner view, add `#/owner` to the end: `http://192.168.1.23:8080/#/owner`.
4. For a driver link, open the owner view and use **Copy North Route link**, or type `http://192.168.1.23:8080/#/route/north`.

If the phone can't connect:

- **Mac:** System Settings → Network → Firewall. Allow incoming connections for `node`, or turn the firewall off during the demo.
- **Windows:** when Windows asks whether to allow Node.js, choose **Private networks**. You can also allow port 8080 in Windows Defender Firewall.
- Guest Wi-Fi and some office networks block phone-to-computer traffic. A phone hotspot works: connect the computer to the phone's hotspot and use the address it prints.
- To use a different port, run `PORT=3000 npm start` (macOS/Linux) or `set PORT=3000 && npm start` (Windows cmd).

The photo button, Read Aloud and storage all work over this plain `http://` local address. Copy and Share use a simpler fallback when the page isn't on `https`.

### Demo tips for breakfast

- `?at=10:30` sets a demo clock so you can show late-stop reminders at any time of day, for example `http://192.168.1.23:8080/?at=10:30#/owner`. The banner shows when the demo clock is on.
- The Harbor Bakery and Sunrise Diner visits are pre-filled samples so the owner view has content right away.
- **Reset demo data on this device** is at the bottom of the owner view.
- To show both views together, use one phone, or do the driver flow and the owner view in two tabs on the same phone. Separate phones do not share data in the demo.

## Other commands

| Command | What it does |
| --- | --- |
| `npm test` | Checks every client config and runs the rule tests |
| `npm run build` | Builds AFB into `dist/` |
| `node scripts/build.mjs greenleaf` | Builds a different client (example) |
| `npm run serve` | Serves `dist/` without rebuilding |

## Project layout

```
clients/afb/config.json   AFB branding, owner name, routes, stops, checklists, reminder rules, demo data
clients/afb/*.svg         AFB logo and sample photo
clients/greenleaf/        A second fictional client, showing how the code is reused
src/                      The app (shared by every client)
  app.js                  Screens, photo handling, Read Aloud
  rules.js                Checklist validation and reminder rules
  brief.js                Plain-text owner brief
  store.js                Device-local storage (swap this for production sync)
scripts/                  build, validate, local server (no dependencies)
tests/                    Rule tests (node --test)
docs/                     Deploy, production, new client, accessibility testing
```

## More docs

- [docs/DEPLOY.md](docs/DEPLOY.md): deploy to AFB-controlled hosting, and publish updates from this repo
- [docs/NEW-CLIENT.md](docs/NEW-CLIENT.md): reuse the app for another business, and keep each client's data and credentials separate
- [docs/PRODUCTION.md](docs/PRODUCTION.md): what production needs for sign-in and shared records
- [docs/ACCESSIBILITY.md](docs/ACCESSIBILITY.md): VoiceOver and TalkBack test script
