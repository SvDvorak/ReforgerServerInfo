import http from "node:http";
import { readGameInfo } from "./gameInfo";

const configFile = process.env.CONFIG_FILE || "/configs/docker_generated.json";
const logsDir = process.env.LOGS_DIR || "/logs";
const port = Number(process.env.PORT || 8099);

const server = http.createServer(async (req, res) => {
    if (req.method !== "GET" || req.url !== "/info") {
        res.writeHead(404).end();
        return;
    }
    try {
        const info = await readGameInfo(configFile, logsDir);
        res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(info));
    } catch (error) {
        console.log(`Reading game info failed: ${(error as Error).message}`);
        res.writeHead(500).end();
    }
});

server.listen(port, () => {
    console.log(`Listening on port ${port}, reading ${configFile} and the newest console.log in ${logsDir}`);
});
