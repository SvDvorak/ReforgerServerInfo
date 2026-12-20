import express from "express";
import { RconClient } from "./rconClient";
import { ServerMonitor } from "./serverMonitor";
import { GameInfoClient } from "./gameInfoClient";

// RCON and the gameinfo service both run on the game server
const gameServerHost = process.env.GAME_SERVER_HOST || "";
const rconPort = Number(process.env.RCON_PORT || 19999);
const rconPassword = process.env.RCON_PASSWORD || "";
const gameInfoUrl = `http://${gameServerHost}:${Number(process.env.GAMEINFO_PORT || 8099)}/info`;
const pollIntervalSeconds = Number(process.env.POLL_INTERVAL_SECONDS || 10);
const port = 3000;

if (!gameServerHost || !rconPassword) {
    console.error("GAME_SERVER_HOST and RCON_PASSWORD must be set");
    process.exit(1);
}

const monitor = new ServerMonitor(
    new RconClient(gameServerHost, rconPort, rconPassword),
    new GameInfoClient(gameInfoUrl),
    pollIntervalSeconds * 1000);

const app = express();
app.get("/api/status", (_req, res) => {
    res.json(monitor.status);
});

app.listen(port, () => {
    console.log(`Listening on port ${port}, polling RCON at ${gameServerHost}:${rconPort} and ${gameInfoUrl} every ${pollIntervalSeconds} s`);
    monitor.start();
});
