# PropShelf

Plan the props you want to buy for next year's xLights holiday light show and track them until they're bought.

- **A shelf per holiday.** Christmas and Halloween to start. Add your own categories and give each one a theme: snowy pine, fog and embers, 4th of July fireworks, Valentine's, or plain night.
- **Animated previews.** Import a prop's `.xmodel` (or a `.zip` of them) to see its real node layout animate, with every submodel cycled and selectable. Props without a model get a simple stand-in shape.
- **Fill in from a link.** Paste a product page and PropShelf reads the name, vendor, price, pixel count, stock status, photo and size, and downloads the xmodel when the store links one. Each filled field says where it came from so you know what to double-check.
- **Pixel costs.** Enter what 100ct and 50ct strands (or any size) cost and where you buy them. PropShelf works out the cheapest mix of whole strands for each prop, so nothing gets cut, and adds it to what you still have to spend.
- **Price watch.** Links are re-checked daily, and price drops and sold-out props are flagged.
- **Sign-in required.** A first-run admin account, optional extra users, and optional single sign-on.
- **One-click updates** from the app for the standard install, with an automatic rollback if an update won't start.

## Install

### Standard install (Linux with systemd: a VM, a Proxmox LXC, a small server)

Needs Node.js 22.13 or newer. The installer can install Node 22 for you on Debian or Ubuntu:

```sh
curl -fsSL https://raw.githubusercontent.com/ShowPilotFPP/PropShelf/main/install.sh | sudo INSTALL_NODE=yes bash
```

Then open `http://<machine>:3000` and create your admin account. That first screen only appears while no account exists.

- Settings: `/etc/propshelf.env` (see [.env.example](.env.example)), then `sudo systemctl restart propshelf`
- Data and database backups: `/opt/propshelf/data`
- Logs: `journalctl -u propshelf -f`

Running the installer again upgrades to the latest release and keeps your data.

### Docker

```sh
curl -fsSLO https://raw.githubusercontent.com/ShowPilotFPP/PropShelf/main/docker-compose.yml
docker compose up -d
```

Data lives in `./data`. To set options, copy [.env.example](.env.example) to `.env` next to the compose file.

### Windows (or macOS)

The installer above is for Linux. On Windows, the easiest route is [Docker Desktop](https://www.docker.com/products/docker-desktop/) with the Docker steps above. To run it without Docker, install [Git](https://git-scm.com/download/win) and [Node.js](https://nodejs.org/) 22.13 or newer, then in PowerShell:

```powershell
git clone https://github.com/ShowPilotFPP/PropShelf.git
cd PropShelf
npm install
npm run build
npm start
```

Open **http://localhost:3000** and create your admin account. PropShelf runs while that PowerShell window is open; press **Ctrl+C** to stop it. Your data is kept in the `data` folder inside `PropShelf`.

Use `npm start`, not `npm run dev`: dev mode (port 5173) is for working on PropShelf's code.

Tips for Windows:

- Use a **normal** PowerShell for these steps, not an administrator one. An administrator PowerShell starts in `C:\Windows\System32`, so the clone would land in a system folder. If that happened, clone again from `C:\` (`git clone https://github.com/ShowPilotFPP/PropShelf.git C:\PropShelf`).
- If `npm` says **"running scripts is disabled on this system"**, PowerShell is blocking npm's script. Either allow scripts for your account once with `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` (answer **Y**), or type `npm.cmd` instead of `npm` (for example `npm.cmd install`). Command Prompt doesn't have this problem.

#### Run it as a Windows service with NSSM (optional)

To have PropShelf start with Windows and keep running without a PowerShell window, use [NSSM](https://nssm.cc/download). Download it, or install it with `choco install nssm`, and put `nssm.exe` on your PATH. Then, after the steps above (stop any copy running with `npm start` first), open **PowerShell as administrator** in the `PropShelf` folder:

```powershell
New-Item -ItemType Directory -Force data | Out-Null
nssm install PropShelf (Get-Command node).Source "$PWD\dist\server\index.cjs"
nssm set PropShelf AppDirectory "$PWD"
nssm set PropShelf AppStdout "$PWD\data\propshelf.log"
nssm set PropShelf AppStderr "$PWD\data\propshelf.log"
nssm start PropShelf
```

PropShelf now runs in the background at **http://localhost:3000** and starts with Windows. To change a setting from [.env.example](.env.example), use `nssm set PropShelf AppEnvironmentExtra PORT=8080 PRICE_CHECK_HOURS=12` (list every setting you want in one command), then `nssm restart PropShelf`. To remove the service: `nssm stop PropShelf` and `nssm remove PropShelf confirm`.

Running as a service doesn't make the in-app updater work: on Windows you still update by hand, as described under [Updating](#updating).

## Putting it on the internet

PropShelf has its own sign-in, but always serve it over **HTTPS** through a reverse proxy, such as Caddy, Nginx Proxy Manager, Traefik or a Cloudflare Tunnel. Sign-in cookies are marked secure when the request arrives over HTTPS.

Example with Caddy:

```
props.example.com {
    reverse_proxy 127.0.0.1:3000
}
```

#### Behind IIS (Windows)

IIS can proxy PropShelf using two free Microsoft add-ons: **URL Rewrite** and **Application Request Routing (ARR)**. Install both from [iis.net](https://www.iis.net/downloads/microsoft/url-rewrite) ([ARR](https://www.iis.net/downloads/microsoft/application-request-routing)), then reopen IIS Manager. PropShelf should already be running on the same machine at `http://localhost:3000` (see [Windows](#windows-or-macos); the NSSM service works well for this).

1. **Turn on proxying and allow the headers PropShelf needs.** In an administrator PowerShell:

   ```powershell
   $appcmd = "$env:windir\system32\inetsrv\appcmd.exe"
   & $appcmd set config -section:system.webServer/proxy /enabled:"True" /includePortInXForwardedFor:"False" /commit:apphost
   & $appcmd set config -section:system.webServer/rewrite/allowedServerVariables /+"[name='HTTP_X_FORWARDED_HOST']" /commit:apphost
   & $appcmd set config -section:system.webServer/rewrite/allowedServerVariables /+"[name='HTTP_X_FORWARDED_PROTO']" /commit:apphost
   ```

   The same settings are in IIS Manager: click the server, open **Application Request Routing Cache → Server Proxy Settings**, tick **Enable proxy** and untick **Include TCP port from client IP**; then open **URL Rewrite → View Server Variables** and add the two names.

2. **Create the site.** Make an empty folder such as `C:\inetpub\propshelf` and copy [deploy/iis/web.config](deploy/iis/web.config) into it. In IIS Manager, **Sites → Add Website**: point it at that folder and add a binding for your host name, for example `props.example.com`. For HTTPS, add an `https` binding with a certificate; [win-acme](https://www.win-acme.com/) can get a free Let's Encrypt one.

3. Open your address. If IIS shows **HTTP Error 500.50 (URL Rewrite Module Error)**, the two server variables from step 1 aren't allowed yet. If IIS shows **502.3**, PropShelf isn't running on port 3000. If saving in PropShelf says **Cross-site request blocked**, set `PUBLIC_URL` to your address and restart PropShelf.

The `web.config` sends every request to `127.0.0.1:3000` and tells PropShelf the address the browser used and whether the visit was HTTPS, so sign-in cookies are marked secure. Because IIS runs on the same machine, the default `TRUST_PROXY` already trusts it.

If the proxy runs on another machine, set `TRUST_PROXY` to its address so PropShelf sees real visitor addresses (used for sign-in lockouts) and knows the request was HTTPS.

If signing up or saving says **Cross-site request blocked**, your proxy is changing the address PropShelf sees. Set `PUBLIC_URL` to the address you open PropShelf at (for example `PUBLIC_URL=https://props.example.com`) and restart. The error message shows both addresses, and the server log has the same line.

What's in place:

- Passwords are hashed with scrypt. Sessions are random tokens, stored hashed, in `HttpOnly`, `SameSite=Lax` cookies that last 30 days.
- After 5 wrong passwords a username is locked for 15 minutes; 20 misses from one address locks that address.
- Writes from other sites are refused (the `Origin` header is checked). A strict Content-Security-Policy and other security headers are set.
- "Fill in from a link" refuses links to your local network, so the server can't be used to reach other machines on your LAN. Set `ALLOW_PRIVATE_URLS=true` if you need it.
- Admins manage people, settings and updates. Editors can only change the list.

### Single sign-on (optional)

Any OpenID Connect provider works: Authentik, Authelia, Keycloak, Zitadel, Google and others. Register `https://<your-host>/api/auth/oidc/callback` as the redirect URL, then set `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` and `OIDC_ALLOWED_USERS` in your settings. A "Sign in with…" button appears on the sign-in page.

## Updating

- **Standard install:** admins see a notice when a new release is out. Open **Account & settings → Updates → Update now**. PropShelf downloads the release, verifies its checksum, backs up the database to `data/backups`, switches over and restarts. If the new version exits within its first minute, it switches back to the previous one by itself. To roll back by hand: `sudo /opt/propshelf/current/bin/rollback.sh`.
- **Docker** (including Docker Desktop on Windows and macOS): in the folder with `docker-compose.yml`, run

  ```sh
  docker compose pull     # download the new version
  docker compose up -d    # restart PropShelf on it
  ```

  Your data stays in `./data`. To update automatically, turn on the optional Watchtower service in `docker-compose.yml`.

- **Windows / macOS without Docker:** the in-app updater only works with the Linux install, so update from the terminal (PowerShell on Windows):

  1. Stop PropShelf with **Ctrl+C** in its window.
  2. In the `PropShelf` folder run:

     ```powershell
     git pull          # download the newest code
     npm install       # fetch any new or updated libraries
     npm run build     # build the app
     npm start         # run the new version
     ```

  3. Refresh **http://localhost:3000**.

  Your props, accounts and settings live in the `data` folder, which updates never touch; any database changes a new version needs happen by themselves on start. For a backup, copy the `data` folder before updating.

  **Running as an NSSM service?** Use an administrator PowerShell, run `nssm stop PropShelf` instead of Ctrl+C in step 1, and `nssm start PropShelf` instead of `npm start` in step 2. Stop the service before building, or Windows may refuse to replace files that are in use.

  To go back to an earlier version, stop PropShelf and run `git checkout v0.1.2` (the version you want), then `npm install`, `npm run build` and `npm start`. To return to the latest, run `git checkout main` and update as above.

## How "fill in from a link" works

In order:

1. **Shopify stores:** the product's public `.json` gives the name, vendor, options and prices. If options have their own pixel counts ("50 pixels" / "100 pixels"), you pick which one you're buying.
2. **Structured data** that stores publish for search engines (JSON-LD), then page tags (Open Graph, `product:price`), then common store markup.
3. **Page text:** pixel and node counts ("450 nodes", "Pixel count: 100"), sizes and spec tables.
4. **Options:** when a product comes in options (color, size, material…), the editor asks which one you're buying and fills in that option's price, stock and photo. If the description lists node counts per size ("24": 50 nodes, 36": 75 nodes"), the pixel count follows your pick too. Works with WooCommerce and Shopify stores.
5. **Model links:** links to `.xmodel` files, zips that mention models, or "Download xModel" buttons. If the product page has none but the store has an "xLights Models" page, PropShelf searches that page for files matching the prop's name, size and node count, and loads the best match after you pick your options. You can always choose a different file from the list.
6. **Optional AI fallback:** if you set `ANTHROPIC_API_KEY`, pages that still miss the name, price or pixel count are sent to Claude to fill the gaps. Those fields are marked "AI guess".

Some stores block automated requests. Those links fill in what they can and you finish the rest by hand. Product pages sometimes list a size that leaves out toppers or add-ons; when an xmodel is loaded, its own dimensions are shown with the model.

## About xmodel files

Both xLights export formats are supported: the older `<custommodel>` files and the newer `<models><model DisplayAs="Custom">` exports with compressed node lists. Only custom models can be previewed for now; other model types (arches, matrices, trees made from xLights' built-in shapes) show the stand-in shape.

Newer xLights exports can carry your layout settings: local file paths (for singing-face images), controller names and ports. **PropShelf keeps only node positions, submodels and dimensions.** Nothing else from the file is stored or shown.

## Development

```sh
npm install
npm run dev        # API on :3000 and the web app on :5173 with hot reload
npm test           # parser, lookup, pixel planning and API tests
npm run build      # production build into dist/
```

The server is Express with Node's built-in SQLite, and the web app is React + Vite + Tailwind. `npm run build` bundles the server and its dependencies into a single file, so a release needs only Node to run.

### Releasing

Bump `version` in `package.json` (for example with `npm version patch --no-git-tag-version`) and merge it. Then either:

- on GitHub: **Releases → Draft a new release**, type the new tag (`v` + the version, e.g. `v0.1.1`), choose **Create new tag on publish**, and publish; or
- from a clone: `git tag v0.1.1 && git push origin v0.1.1`.

The Release workflow runs the tests, attaches `propshelf-<version>.tar.gz` and its `.sha256` to a GitHub release (which the in-app updater installs), and publishes the Docker image to `ghcr.io/showpilotfpp/propshelf`.

## License

[MIT](LICENSE)
