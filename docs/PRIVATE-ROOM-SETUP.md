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
npx wrangler secret put GITHUB_SYNC_TOKEN   # fine-grained PAT with Contents: Read & Write on brdy777/bb-alternate-uni
```

## 4. Build assets and deploy

```sh
cd app
npm run deploy
```

## 5. Verify & flip the repository private

1. Open your deployed Worker URL in an incognito window — verify it shows only the **Sign in with GitHub** gate (no episode/lore content).
2. Sign in as `@brdy777` — verify you land directly in the compact Writers' Room with your **admin** badge and the **Access** button in the topbar.
3. Once verified:
   - Go to GitHub → `brdy777/bb-alternate-uni` → **Settings → Danger Zone → Change repository visibility → Make private**.
   - Disable public GitHub Pages (**Settings → Pages**) and unpublish the temporary `bb-alternate-uni-room.mikale-3406.chatgpt.site` worker.
