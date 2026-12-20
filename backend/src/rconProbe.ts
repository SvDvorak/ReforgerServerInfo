// Diagnostic tool: opens its own RCON session, sends a command and prints every packet in both
// directions, so you can see exactly how the server answers. Doesn't touch the running backend.
//
// Usage (uses the same GAME_SERVER_HOST / RCON_PORT / RCON_PASSWORD env as the backend):
//   node dist/rconProbe.js ["#players"] [repeat=2] [listenSeconds=15]
// In docker, on the machine running the site:
//   docker compose -f docker-compose.prod.yml run --rm reforger-info-backend node dist/rconProbe.js "#players"

import dgram from "dgram";
import { buildPacket, parsePacket } from "./rconClient";

const host = process.env.GAME_SERVER_HOST || "";
const port = Number(process.env.RCON_PORT || 19999);
const password = process.env.RCON_PASSWORD || "";
const command = process.argv[2] ?? "#players";
const repeat = Number(process.argv[3] ?? 2);
const listenSeconds = Number(process.argv[4] ?? 15);

const TYPES: { [type: number]: string } = { 0: "login", 1: "command", 2: "server message" };
const start = Date.now();
const socket = dgram.createSocket("udp4");
let seq = 0;

function log(text: string): void {
    console.log(`[${((Date.now() - start) / 1000).toFixed(2).padStart(6)} s] ${text}`);
}

function describe(payload: Buffer): string {
    const type = payload[0];
    const name = TYPES[type] ?? `unknown type 0x${type.toString(16)}`;
    if (type === 0x00)
        return payload.length === 2
            ? `${name} result=${payload[1] === 1 ? "OK" : "REJECTED"}`
            : `${name} (${payload.length - 1} bytes of password)`;
    const seqNo = payload[1];
    const data = payload.subarray(2);
    const multi = type === 0x01 && data.length >= 3 && data[0] === 0x00
        ? ` multi-packet part ${data[2] + 1}/${data[1]}` : "";
    return `${name} seq=${seqNo}${multi} ${data.length} bytes: ${JSON.stringify(data.toString("utf8"))}`;
}

function send(payload: Buffer): void {
    log(`--> ${describe(payload)}`);
    socket.send(buildPacket(payload));
}

function sendCommand(): void {
    send(Buffer.concat([Buffer.from([0x01, seq]), Buffer.from(command, "utf8")]));
    seq = (seq + 1) % 256;
}

socket.on("message", message => {
    const payload = parsePacket(message);
    if (!payload) {
        log(`<-- invalid packet (${message.length} bytes): ${message.toString("hex")}`);
        return;
    }
    log(`<-- ${describe(payload)}`);

    if (payload[0] === 0x00 && payload[1] === 0x01) {
        for (let i = 0; i < repeat; i++)
            setTimeout(sendCommand, i * 3000);
    } else if (payload[0] === 0x00) {
        log("Login rejected, check RCON_PASSWORD");
        finish();
    } else if (payload[0] === 0x02) {
        send(Buffer.from([0x02, payload[1]]));
    }
});

socket.on("error", error => {
    log(`socket error: ${error.message}`);
});

function finish(): void {
    log("Done");
    socket.close();
    process.exit(0);
}

if (!password) {
    console.error("RCON_PASSWORD is not set");
    process.exit(1);
}

socket.connect(port, host, () => {
    log(`Connected UDP socket to ${host}:${port}, logging in. Listening for ${listenSeconds} s.`);
    socket.send(buildPacket(Buffer.concat([Buffer.from([0x00]), Buffer.from(password, "utf8")])));
    log("--> login (password hidden)");
    setTimeout(finish, listenSeconds * 1000);
});
