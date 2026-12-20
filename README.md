# Reforger Server Info

A small, read-only status page for an Arma Reforger dedicated server. Check who's playing without starting the game.

![Screenshot of the status page](docs/screenshot.png)

It shows:
- whether the server is online, and when it was last seen online if it isn't
- server name, game version and max players
- the server's internet address (IP:port), with a button to copy it
- the players online now and how long they've been on, plus everyone who played in the last 24 hours, with time played and when they logged off

There's no login and nothing can be changed from the page. Of the player data, only names leave the backend: player UIDs and IP addresses are never sent to the browser.

Tested with Arma Reforger 1.9.0.42 on the [acemod/arma-reforger](https://github.com/acemod/docker-reforger) Docker image. The game version and address are read from the server's log lines, so a future game update that changes their wording would need a code change.

## Credits

<a href="https://0rwx.com">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/AI-X-dark.svg">
    <img src="docs/AI-X-light.svg" alt="AI:X, AI made" width="80">
  </picture>
</a>

This project was made with [Claude](https://claude.com/claude-code) Opus 5.5.

## How it works

```
 Game server machine                          Site machine (can be the same one)
┌───────────────────────────────┐            ┌────────────────────────────────────┐
│ Reforger container            │  RCON/UDP  │ backend (Node)                     │
│   (acemod/arma-reforger) ◄────┼────────────┼─  polls #players + game info       │
│                               │            │  keeps players in memory           │
│ gameinfo container  ◄─────────┼────────────┼─ serves /api/status                │
│   reads the server's config   │  HTTP/TCP  │                                    │
│   and newest console.log      │            │ web (nginx)                        │
│   (read-only)                 │            │  serves the page, proxies /api/ ◄──┼── reverse proxy / visitors
└───────────────────────────────┘            └────────────────────────────────────┘
```

- **backend** (`backend/`): polls the game server every 10 seconds. The player list comes from RCON (`#players`). The rest comes from the gameinfo service. It keeps current sessions and the last 24 hours of play in memory and serves a filtered `GET /api/status`.
- **gameinfo** (`gameinfo/`): a tiny service that runs next to the Reforger container and mounts its config and log folders read-only. It serves `GET /info` with only `{ name, version, address, maxPlayers }`:
  - name and max players come from `Configs/docker_generated.json` (which also holds passwords, so nothing else is read from it)
  - the game version comes from `Creating game instance(...), version x.y.z.w` in the newest `logs/logs_<date>_<time>/console.log`
  - the address comes from `Server registered with address: <ip>:<port>` in the same log, which is the internet address the server registered with Bohemia's backend
- **web** (`web/`): Vue 3 page, served by nginx, which also proxies `/api/` to the backend. It refreshes every 10 seconds.

Everything is kept in memory, with no database. Restarting the backend clears the session times, the 24-hour list and "last seen online".

## Requirements

- Docker with Docker Compose
- An Arma Reforger server running in Docker with the [acemod/arma-reforger](https://github.com/acemod/docker-reforger) image. The gameinfo service relies on that image's file layout. Other setups work if you point the gameinfo volumes at the server's config file and log folder.
- A reverse proxy in front of the site if you want it public. The copy button only works over https (or on localhost), since browsers only allow clipboard access there.

## Setup

### 1. Get the code

On the machine that will host the site, and on the game server machine if that's a different one:

```sh
git clone https://github.com/SvDvorak/ReforgerServerInfo.git
```

### 2. Enable read-only RCON on the Reforger server

Add these to the Reforger container's environment in its `docker-compose.yml`, and publish the RCON port:

```yaml
    ports:
      - "19999:19999/udp"   # RCON, see "Security and network exposure" below
    environment:
      RCON_PASSWORD: ${RCON_PASSWORD}
      RCON_PERMISSION: "monitor"
      RCON_WHITELIST: "players"
```

- `monitor` is the read-only RCON permission.
- `RCON_WHITELIST: "players"` (without `#`) limits RCON to the `#players` command. Anything else is refused with `missing permission '<command>'`.
- Pick a password here. The same password goes into the site's `.env` in step 4.

Apply it by recreating the container (`docker restart` keeps the old environment, so it won't pick up the change):

```sh
docker compose up -d <reforger service name>
```

This restarts the game server, so everyone on it gets disconnected.

### 3. Add the gameinfo service next to the Reforger server

1. Copy the `gameinfo/` folder from the repository next to the `docker-compose.yml` that runs the Reforger container.
2. Add this service under `services:` in that file (also in [`gameinfo/docker-compose.snippet.yml`](gameinfo/docker-compose.snippet.yml)):
   ```yaml
     reforger-game-info:
       container_name: reforger_game_info
       build: ./gameinfo
       image: reforger_game_info
       restart: unless-stopped
       read_only: true
       ports:
         - "8099:8099/tcp"   # read by the site's backend, see "Security and network exposure" below
       volumes:
         - ./data/configs:/configs:ro
         - ./data/profile/logs:/logs:ro
   ```
   The two volumes must be the same host folders the Reforger container mounts as `/reforger/Configs` and `/home/profile` (here `./data/configs` and `./data/profile`). Adjust them to match your Reforger service.
3. Start it. This leaves the game server running:
   ```sh
   docker compose up -d --build reforger-game-info
   ```
4. Check it:
   ```sh
   curl http://localhost:8099/info
   # {"name":"My Server","version":"1.9.0.42","address":"203.0.113.10:2001","maxPlayers":8}
   ```
   The version and address appear once the game server has finished starting.

### 4. Run the site

On the machine that will host the site:

```sh
cd ReforgerServerInfo
cp .env.example .env
# fill in .env, see Configuration below
docker compose -f docker-compose.prod.yml up -d --build
```

`docker-compose.prod.yml` doesn't publish any ports. It joins an existing external Docker network called `production`, where it expects a reverse proxy (nginx, Traefik, Caddy, a Cloudflare tunnel, ...) to forward requests to the `reforger_info_web` container on port 80. Without that network, `docker compose` stops with "network production declared as external, but could not be found". Before the first start, pick one:
- put your reverse proxy on a network called `production`: `docker network create production`
- change the network name at the bottom of `docker-compose.prod.yml` to your own proxy's network
- no reverse proxy: remove the `networks:` section and add `ports: ["8080:80"]` to `reforger-info-web`, then open the page on port 8080

### Configuration (`.env`)

| Variable | Default | Description |
|---|---|---|
| `GAME_SERVER_HOST` | (required) | IP or host name of the game server machine, where both RCON and the gameinfo service run. If the site runs on the same machine, use that machine's own LAN/private IP: `localhost` won't work, since it points at the backend's own container. |
| `RCON_PORT` | `19999` | Reforger RCON port (UDP) |
| `GAMEINFO_PORT` | `8099` | gameinfo service port (TCP) |
| `RCON_PASSWORD` | (required) | The same password as `RCON_PASSWORD` on the Reforger container |
| `POLL_INTERVAL_SECONDS` | `10` | How often the backend polls the game server |

### Updating

Pull the latest version and rebuild the site:

```sh
git pull
docker compose -f docker-compose.prod.yml up -d --build
```

On the game server, copy the updated `gameinfo/` folder again and run `docker compose up -d --build reforger-game-info`.

The page's script is always called `index_bundle.js`. If a CDN such as Cloudflare caches it, purge that file after updating, or visitors may get the old script with the new backend.

## Security and network exposure

Neither port should be reachable from the internet, only from the site's machine:

- **RCON (19999/UDP) is the one that matters.** It's password-protected, so an open port invites password guessing. Even read-only, it lists players' UIDs.
- **gameinfo (8099/TCP)** only returns what the site shows publicly anyway, but there's no reason to expose it.

How to keep them private depends on where the server runs:
- **Behind a home router:** don't forward the ports.
- **On a VPS or rented server with a public IP:** publish them only on a private interface or VPN address, e.g. `"10.0.0.5:19999:19999/udp"`, or block them in your provider's firewall.

Ports published by Docker bypass `ufw`, so a `ufw deny` rule won't block them.

Other measures:
- RCON uses the read-only `monitor` permission, whitelisted to `#players` only.
- gameinfo mounts the server's files read-only and runs with a read-only filesystem. It runs as root inside its container, so it can read files the game server's container wrote as its own root, including on hosts with Docker user namespace remapping.
- The backend only sends player names, server name, version, address and max players to the browser.

## Local development

```sh
docker compose -f docker-compose.dev.yml up --build
```

Then open http://localhost:8080. This runs the real backend, gameinfo and web containers against:
- a fake RCON server (`backend/dev/fake-rcon-server.js`) that behaves like a real Reforger server, with the players Rook, Falcon and Nomad
- the real gameinfo service, reading the test files in `gameinfo/dev/`

To simulate players joining and leaving, create `backend/dev/players.txt` with comma-separated names, e.g. `Rook,Falcon,Ghost`, and edit it while it runs. The fake server rereads it on every poll. To simulate a missing whitelist entry, add `FAKE_PERMISSION_DENIED=1` to the `fake-gameserver` environment in `docker-compose.dev.yml`.

Each part is a plain npm project (`npm install`, `npm run build`) if you'd rather run them without Docker. They're built and run with Node 24.

## Troubleshooting

**The server shows as offline.** Check the backend's log: `docker logs reforger_info_backend`.
- `RCON login rejected`: the password doesn't match the Reforger container's `RCON_PASSWORD`.
- `missing permission 'players'`: add `players` (without `#`) to `RCON_WHITELIST`.
- `No login response from <host>:<port>`: the backend can't reach the RCON port. Check `GAME_SERVER_HOST`, the published port and any firewall in between.

To see exactly what the server answers, run the RCON probe. It opens its own RCON session and prints every packet:

```sh
docker compose -f docker-compose.prod.yml run --rm reforger-info-backend node dist/rconProbe.js "#players"
```

**No server name, version or address.** Check `curl http://<game server>:8099/info` from the site machine, and the gameinfo log: `docker logs reforger_game_info`. `null` values mean the config file or log lines weren't found. Check the volume paths.

## FAQ

**Can it show more than one server?** No, one game server per installation.

**Can the 24-hour window be changed?** Not by setting. It's `HISTORY_MS` in `backend/src/serverMonitor.ts`.

**Which time zone are times shown in?** The visitor's own, as set in their browser.

**What if a player changes their name?** Players are tracked by their UID, so they stay one entry, shown with the name they used last.

## Project structure

```
backend/     Node + TypeScript + Express: RCON client, player tracking, /api/status
  dev/       fake RCON server for local testing
gameinfo/    Node + TypeScript: serves name, version, address and max players from the server's files
  dev/       test config and log files
web/         Vue 3 + webpack page, served by nginx
docs/        screenshot for this README
docker-compose.dev.yml    local testing with fakes
docker-compose.prod.yml   the site (backend + web)
.env.example              settings for docker-compose.prod.yml
```

## License

[MIT](LICENSE)
