# Reforger Server Info

A small, read-only status page for an Arma Reforger dedicated server. Check who's playing without starting the game.

It shows:
- whether the server is online, and when it was last seen online if it isn't
- server name, game version and max players
- the server's internet address (IP:port), with a button to copy it
- the players online now and how long they've been on, plus everyone who played in the last 24 hours, with time played and when they logged off

There's no login and nothing can be changed from the page. Only player names leave the backend; player UIDs and IP addresses are never sent to the browser.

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

### 1. Enable read-only RCON on the Reforger server

Add these to the Reforger container's environment and publish the RCON port:

```yaml
    ports:
      - "19999:19999/udp"   # RCON
    environment:
      RCON_PASSWORD: ${RCON_PASSWORD}
      RCON_PERMISSION: "monitor"
      RCON_WHITELIST: "players"
```

- `monitor` is the read-only RCON permission.
- `RCON_WHITELIST: "players"` (without `#`) limits RCON to the `#players` command. Anything else is refused with `missing permission '<command>'`.
- Keep the RCON port on your local network: don't forward it on your router.

Restart the Reforger container to apply it.

### 2. Add the gameinfo service next to the Reforger server

1. Copy the `gameinfo/` folder next to the `docker-compose.yml` that runs the Reforger container.
2. Add the service from [`gameinfo/docker-compose.snippet.yml`](gameinfo/docker-compose.snippet.yml) under `services:` in that file. Its two volumes must be the same host folders the Reforger container mounts as `/reforger/Configs` and `/home/profile` (the snippet assumes `./data/configs` and `./data/profile`).
3. Start it without touching the game server:
   ```sh
   docker compose up -d --build reforger-game-info
   ```
4. Check it:
   ```sh
   curl http://localhost:8099/info
   # {"name":"My Server","version":"1.9.0.42","address":"203.0.113.10:2001","maxPlayers":8}
   ```
   The version and address appear once the game server has finished starting.

Port 8099 should only be reachable from your local network. Note that ports published by Docker bypass `ufw`, so don't rely on `ufw` to block it: don't forward it on your router.

### 3. Run the site

On the machine that will host the site:

```sh
git clone <this repository> ReforgerServerInfo
cd ReforgerServerInfo
cp .env.example .env
# fill in .env, see below
docker compose -f docker-compose.prod.yml up -d --build
```

`docker-compose.prod.yml` doesn't publish any ports. It joins an existing external Docker network called `production`, where it expects a reverse proxy (nginx, Traefik, Caddy, a Cloudflare tunnel, ...) to forward requests to the `reforger_info_web` container on port 80. Either:
- create the network and put your reverse proxy on it: `docker network create production`, or
- change the network name at the bottom of `docker-compose.prod.yml` to your own proxy's network, or
- remove the `networks:` section and add `ports: ["8080:80"]` to `reforger-info-web` to reach the page directly on port 8080.

### Configuration (`.env`)

| Variable | Default | Description |
|---|---|---|
| `GAME_SERVER_HOST` | (required) | LAN IP or host name of the game server machine, where both RCON and the gameinfo service run |
| `RCON_PORT` | `19999` | Reforger RCON port (UDP) |
| `GAMEINFO_PORT` | `8099` | gameinfo service port (TCP) |
| `RCON_PASSWORD` | (required) | Must match `RCON_PASSWORD` on the Reforger container |
| `POLL_INTERVAL_SECONDS` | `10` | How often the backend polls the game server |

### Updating

Pull the latest version and rebuild:

```sh
git pull
docker compose -f docker-compose.prod.yml up -d --build
```

and on the game server, after updating the `gameinfo/` folder: `docker compose up -d --build reforger-game-info`.

The page's script is always called `index_bundle.js`. If a CDN such as Cloudflare caches it, purge that file after updating, or visitors may get the old script with the new backend.

## Local development

```sh
docker compose -f docker-compose.dev.yml up --build
```

Then open http://localhost:8080. This runs the real backend, gameinfo and web containers against:
- a fake RCON server (`backend/dev/fake-rcon-server.js`) that behaves like a real Reforger server, with the players Rook, Falcon and Nomad
- the real gameinfo service, reading the test files in `gameinfo/dev/`

To simulate players joining and leaving, create `backend/dev/players.txt` with comma-separated names and edit it while it runs. The fake server rereads it on every poll. Set `FAKE_PERMISSION_DENIED=1` on the fake server to simulate a missing whitelist entry.

Each part is a plain npm project (`npm install`, `npm run build`) if you'd rather run them without Docker.

## Troubleshooting

**The server shows as offline.** Check the backend's log: `docker logs reforger_info_backend`.
- `RCON login rejected`: the password doesn't match the Reforger container's `RCON_PASSWORD`.
- `missing permission 'players'`: add `players` (without `#`) to `RCON_WHITELIST`.
- `No login response from <host>:<port>`: the backend can't reach the RCON port. Check `GAME_SERVER_HOST`, the published port and any firewall in between.

To see exactly what the server answers, run the RCON probe. It opens its own RCON session and prints every packet:

```sh
docker compose -f docker-compose.prod.yml run --rm reforger-info-backend node dist/rconProbe.js "#players"
```

**No server name, version or address.** Check `curl http://<game server>:8099/info` from the site machine, and the gameinfo log: `docker logs reforger_game_info`. `null` values mean the config file or log lines weren't found. Check the volume paths in the snippet.

The gameinfo container runs as root inside the container, so it can read files the game server's container wrote as its own root. That includes setups with Docker user namespace remapping. Its mounts and filesystem are read-only.

## Project structure

```
backend/     Node + TypeScript + Express: RCON client, player tracking, /api/status
  dev/       fake RCON server for local testing
gameinfo/    Node + TypeScript: serves name, version, address and max players from the server's files
  dev/       test config and log files
web/         Vue 3 + webpack page, served by nginx
docker-compose.dev.yml    local testing with fakes
docker-compose.prod.yml   the site (backend + web)
.env.example              settings for docker-compose.prod.yml
```
