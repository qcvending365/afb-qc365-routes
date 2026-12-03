# Deploy to AFB-controlled hosting

The build output (`dist/`) is a folder of static files. Any host that serves files over **HTTPS** works. No server code, database, Claude account or API key is needed for the demo.

Every option below deploys from this Git repository. **Put the repository in an account AFB owns** (for example an AFB GitHub organization) so AFB controls both the code and the hosting.

Build settings are the same for every host:

| Setting | Value |
| --- | --- |
| Build command | `node scripts/build.mjs afb` |
| Output / publish directory | `dist` |
| Node version | 18 or newer |

Driver links use the form `https://YOUR-DOMAIN/#/route/north`. Because they use `#`, no server rewrite rules are needed.

## Option A: GitHub Pages (free, included)

The workflow file `.github/workflows/deploy-pages.yml` is already in the repo.

1. Create a repository under AFB's GitHub account and push this code to its `main` branch:
   ```bash
   git remote add origin https://github.com/AFB-ORG/afb-routes.git
   ```
   ```bash
   git push -u origin main
   ```
2. On GitHub, open the repository, then **Settings → Pages → Build and deployment → Source: GitHub Actions**.
3. Open the **Actions** tab and wait for "Deploy to GitHub Pages" to finish. The site address appears in the run summary, for example `https://afb-org.github.io/afb-routes/`.
4. Optional custom domain such as `routes.afb.example`: Settings → Pages → Custom domain, then add the DNS record GitHub shows.

To build a different client on this repository, set the repository variable `CLIENT` (Settings → Secrets and variables → Actions → Variables).

## Option B: Netlify or Cloudflare Pages

1. Sign in with an AFB-owned account and choose **Import from Git**. Pick this repository.
2. Enter the build command and output directory from the table above. `netlify.toml` already contains them for Netlify.
3. Deploy. Add AFB's custom domain in the host's domain settings.

## Option C: AFB's own web server

```bash
npm run build
```
```bash
rsync -av --delete dist/ user@afb-server:/var/www/afb-routes/
```

Any web server works (nginx, Apache, IIS, S3 + CloudFront). It must serve `.webmanifest` and `.js` with correct MIME types and use HTTPS.

## Publish an update

1. Change the code or `clients/afb/config.json` (for example, add a stop or a checklist item).
2. Check it:
   ```bash
   npm test
   ```
   ```bash
   npm start
   ```
3. Commit and push:
   ```bash
   git add -A
   ```
   ```bash
   git commit -m "Add Elm Street stop to North Route"
   ```
   ```bash
   git push
   ```
4. Options A and B redeploy automatically on every push to `main`. For option C, run the build and rsync commands again.

Each deploy writes `version.txt` (client, commit, build time). Open `https://YOUR-DOMAIN/version.txt` to confirm which version is live.

To undo a bad update, revert the commit (`git revert <commit>`) and push. Netlify and Cloudflare also let you roll back to an earlier deploy in their dashboard.

Phones load the new version on the next page load. The app has no offline cache that could keep an old copy.

## Why HTTPS matters

The demo works over plain `http://` on your Wi-Fi. On the public internet, use HTTPS (all options above provide it). It protects the data, and it enables the clipboard, the Share sheet and "Add to Home Screen".
