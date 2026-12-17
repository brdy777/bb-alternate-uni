# Private Writers' Room · Cloudflare Workers + D1 Setup Guide

This runs the entire Breaking Bad AU Writers' Room on **one single private URL** where:
- Visitors must **Sign in with GitHub** and appear on your invite-only allowlist just to read.
- `brdy777` is bootstrapped as **Admin** and can invite, promote, demote, or revoke GitHub accounts live from the in-app **Access** drawer.
- Contributors can pitch riffs (Pilot and all 62 episodes), post sessions, propose recasts/gags/canon decisions, and comment — while only **Editors / Admins** can accept, incorporate, advance episode stages, or lock canon.
- All actions are validated server-side, stored immutably in Cloudflare D1, and automatically committed to your private GitHub repo (`contributions/room/events.json`) so writers never touch Git.

## 1. Create the D1 database and run the schema migration

From the `app/` directory:

```sh
cd app
npx wrangler login
npx wrangler d1 create bb-alternate-uni-room
```

Copy the `database_id` printed by Wrangler into `app/wrangler.toml`, then apply the migration:

```sh
npm run db:migrate:remote
```

## 2. Create a GitHub OAuth App (for Sign in with GitHub)

1. Open GitHub → **Settings → Developer settings → OAuth Apps → New OAuth App**.
2. Set:
   - **Application name:** `Breaking Bad AU Writers' Room`
   - **Homepage URL:** `https://bb-alternate-uni-private-room.<your-subdomain>.workers.dev` (or your custom domain)
   - **Authorization callback URL:** `https://<your-worker-domain>/auth/callback`
3. Copy the **Client ID** and generate a **Client Secret**.

## 3. Configure Worker secrets

```sh
cd app
npx wrangler secret put GITHUB_CLIENT_ID
npx wrangler secret put GITHUB_CLIENT_SECRET
npx wrangler secret put SESSION_SECRET      # any random 32+ char secret
```

## 4. Build assets and deploy

```sh
cd app
npm run deploy
```

## 5. Verify the access gate and prepare private storage

1. Open your deployed Worker URL in an incognito window — verify it shows only the **Sign in with GitHub** gate (no episode/lore content).
2. Sign in as `@brdy777` — verify you land directly in the compact Writers' Room with your **admin** badge and the **Access** button in the topbar.
3. **Before inviting writers or enabling Git sync**, decide whether to run the public Pilot and private room separately or migrate the whole project. The destination repository must be private. For a separate private repository, set `GITHUB_REPO` and `GITHUB_BRANCH` in `app/wrangler.toml` and run `npm run deploy` again before setting the sync secret. To migrate the existing repository, go to **Settings → Danger Zone → Change repository visibility → Make private**, disable public GitHub Pages (**Settings → Pages**), stop the public import workflow, and unpublish the temporary hosted Pilot site. These changes are a separate maintainer decision, not an automatic part of deployment.
4. Verify the sync destination is private, then configure a fine-grained token with Contents: Read & Write access to that destination:

   ```sh
   cd app
   npx wrangler secret put GITHUB_SYNC_TOKEN
   ```

   The private Worker refuses to export events to a public or unverifiable repository. While sync is disabled or unavailable, events remain pending in D1. Keep the database backed up and inspect pending sync in the Access drawer; a Git commit alone does not guarantee a fresh UI deployment.
5. Verify a test contributor can pitch, cannot make editor decisions, and loses access after revocation. Confirm the saved test event appears in the private repository, not the public Pilot feed.
