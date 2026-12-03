# Put the app online (so nobody has to download anything)

Once the app is hosted, Mr. Brown and the drivers just open a link in Safari or Chrome. Nothing to install.

- Drivers: `https://YOUR-SITE/#/route/north`
- Mr. Brown: `https://YOUR-SITE/#/owner`
- Admin: `https://YOUR-SITE/#/admin`
- **App icon on the phone:** open the link, then iPhone **Share → Add to Home Screen**, or Android **⋮ → Add to Home screen**.

Node.js is only needed on the computer or service that runs the server: the hosting company's, not anyone's phone.

The vendor sync features (Nayax, SandStar, stock counts, admin) need the **AFB server** (`server/index.mjs`), so use a host that runs Node.js. Everything stays in a Git repository AFB owns.

## Option A: Render (easiest, free to try)

1. Put this code in a GitHub repository under an **AFB-owned** account:
   ```bash
   git remote add origin https://github.com/AFB-ORG/afb-routes.git
   ```
   ```bash
   git push -u origin main
   ```
2. Sign in at render.com with that GitHub account. Choose **New → Blueprint** and pick the repository. `render.yaml` fills in all the settings.
3. Click **Apply**. In a few minutes you get `https://afb-routes.onrender.com` (or similar).
4. In Render → your service → **Environment**, find the generated **ADMIN_KEY**. Enter it on the Admin screen when asked.
5. Optional: Settings → Custom Domains, for example `routes.afb.example`.

**Free plan:** the site sleeps after about 15 minutes idle (first visit then takes about 30 seconds), and saved records reset when it restarts. That's fine for a demo. For real use, pick a paid plan (about $7/month) and turn on the disk in `render.yaml`, so stock counts and sync records survive restarts.

## Option B: any container host, or AFB's own server

```bash
docker build -t afb-routes .
```
```bash
docker run -p 8080:8080 -v afb-data:/data -e ADMIN_KEY=choose-a-long-key afb-routes
```

Put it behind HTTPS, for example with a host's built-in TLS, Caddy or nginx. Works on Fly.io, Railway, Azure, AWS and others.

Without Docker, on any machine with Node 18+:

```bash
NODE_ENV=production ADMIN_KEY=choose-a-long-key npm start
```

## Settings (environment variables)

| Variable | Purpose |
| --- | --- |
| `CLIENT` | Which client folder to run (default `afb`) |
| `ADMIN_KEY` | Protects the Admin screen. **Required** in production, or admin stays locked. |
| `NODE_ENV` | Set to `production` online |
| `PORT` | Port to listen on (default 8080) |
| `DATA_DIR` | Where AFB's records are stored (default `data/<client>`). Point it at a persistent disk. |
| `AFB_NAYAX_API_TOKEN`, `AFB_SANDSTAR_API_TOKEN` | **Later**, only once live API access is approved. Set them in the host's Environment settings, never in the repository. |

## Static-only hosting (GitHub Pages, Netlify)

`.github/workflows/deploy-pages.yml` and `netlify.toml` still publish the app **without** the server. Driver checklists, photos and the owner brief work (device-local). Machine stock and vendor sync don't: the stop shows a clear "AFB server is not connected" message.

## Publish an update

1. Change code, `clients/afb/config.json`, `integrations.json` or `mappings.json`.
2. Check it:
   ```bash
   npm test
   ```
3. Commit and push:
   ```bash
   git add -A
   ```
   ```bash
   git commit -m "Describe the change"
   ```
   ```bash
   git push
   ```
4. Render (and the Pages/Netlify static options) redeploy automatically on every push to `main`. For Docker or your own server, pull and restart.

Open `https://YOUR-SITE/version.txt` to see which commit is live. To undo, `git revert <commit>` and push, or roll back in the host's dashboard.

Admin edits to mappings are stored on the server (`DATA_DIR/mappings.json`), so a redeploy doesn't overwrite them as long as the disk is persistent. To make an admin edit permanent in the repository, copy that file over `clients/afb/mappings.json` and commit it.
