// Minimal fake Arma Reforger RCON server (BattlEye RCon protocol over UDP) for local testing.
// Mimics what a real Reforger 1.9 server does:
// - A command gets an empty acknowledgement as its reply. The output follows as server messages:
//   "Processing Command: <command>", then the output (or "missing permission '<name>'").
// - Command sequence numbers must start at 0 in each session and go up by one. A command with any other
//   sequence number is acknowledged but not executed.
//
// Env:
//   RCON_PORT              port to listen on (default 19999)
//   RCON_PASSWORD          expected password (default "test")
//   FAKE_PLAYERS           comma-separated player names (default "Rook,Falcon,Nomad")
//   FAKE_PLAYERS_FILE      file with comma-separated player names, reread on every #players, to simulate
//                          players joining and leaving. Overrides FAKE_PLAYERS while the file exists.
//   FAKE_PERMISSION_DENIED "1" to answer #players with "missing permission 'players'" (command not whitelisted)

const dgram = require("dgram");
const crypto = require("crypto");
const fs = require("fs");

const port = Number(process.env.RCON_PORT || 19999);
const password = process.env.RCON_PASSWORD || "test";
const defaultNames = process.env.FAKE_PLAYERS ?? "Rook,Falcon,Nomad";
const playersFile = process.env.FAKE_PLAYERS_FILE;
const permissionDenied = process.env.FAKE_PERMISSION_DENIED === "1";

function currentPlayers() {
    const names = playersFile && fs.existsSync(playersFile) ? fs.readFileSync(playersFile, "utf8") : defaultNames;
    return names.split(",").map(n => n.trim()).filter(n => n).map((name, i) => ({
        number: i + 1,
        uid: uidFor(name),
        name
    }));
}

// Same name gives the same UID, like a real player's identity
function uidFor(name) {
    const hex = crypto.createHash("md5").update(name).digest("hex");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

const CRC_TABLE = new Uint32Array(256).map((_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++)
        c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
});

function crc32(data) {
    let crc = 0xFFFFFFFF;
    for (const byte of data)
        crc = CRC_TABLE[(crc ^ byte) & 0xFF] ^ (crc >>> 8);
    return (crc ^ 0xFFFFFFFF) >>> 0;
}

function buildPacket(payload) {
    const body = Buffer.concat([Buffer.from([0xFF]), payload]);
    const header = Buffer.alloc(6);
    header.write("BE", 0, "ascii");
    header.writeUInt32LE(crc32(body), 2);
    return Buffer.concat([header, body]);
}

function parsePacket(msg) {
    if (msg.length < 8 || msg[0] !== 0x42 || msg[1] !== 0x45 || msg[6] !== 0xFF)
        return undefined;
    const body = msg.subarray(6);
    return msg.readUInt32LE(2) === crc32(body) ? body.subarray(1) : undefined;
}

function playersOutput() {
    const lines = ["Players on server: [Player#] ; [Player UID] ; [Player Name]"];
    for (const p of currentPlayers())
        lines.push(`${p.number} ; ${p.uid} ; ${p.name}`);
    return lines.join("\n");
}

const socket = dgram.createSocket("udp4");
const clients = new Map(); // "ip:port" -> { rinfo, id, serverSeq, expectedSeq }
let nextClientId = 0;

function send(rinfo, payload) {
    socket.send(buildPacket(payload), rinfo.port, rinfo.address);
}

function sendServerMessage(client, text) {
    const seq = client.serverSeq;
    client.serverSeq = (seq + 1) % 256;
    send(client.rinfo, Buffer.concat([Buffer.from([0x02, seq]), Buffer.from(text, "utf8")]));
}

socket.on("message", (msg, rinfo) => {
    const key = `${rinfo.address}:${rinfo.port}`;
    const payload = parsePacket(msg);
    if (!payload) {
        console.log(`[${key}] invalid packet ignored`);
        return;
    }

    const type = payload[0];
    if (type === 0x00) {
        const ok = payload.subarray(1).toString("utf8") === password;
        send(rinfo, Buffer.from([0x00, ok ? 0x01 : 0x00]));
        if (!ok) {
            console.log(`[${key}] login rejected`);
            return;
        }
        const client = { rinfo, id: nextClientId++, serverSeq: 0, expectedSeq: 0 };
        clients.set(key, client);
        console.log(`[${key}] login accepted as client #${client.id}`);
        sendServerMessage(client, `Logged In! Client ID: #${client.id}`);
    } else if (type === 0x01) {
        const client = clients.get(key);
        if (!client)
            return; // not logged in
        const seq = payload[1];
        const command = payload.subarray(2).toString("utf8");
        send(rinfo, Buffer.from([0x01, seq])); // reply is always an empty acknowledgement
        if (seq !== client.expectedSeq) {
            console.log(`[${key}] '${command}' with seq ${seq} ignored, expected ${client.expectedSeq}`);
            return;
        }
        client.expectedSeq = (seq + 1) % 256;
        if (command === "")
            return;

        console.log(`[${key}] ${command}`);
        sendServerMessage(client, `Processing Command: ${command}`);
        if (command !== "#players")
            sendServerMessage(client, "Unknown command");
        else if (permissionDenied)
            sendServerMessage(client, "missing permission 'players'");
        else
            sendServerMessage(client, playersOutput());
    }
    // type 0x02 from a client is the acknowledgement of a server message, nothing to do
});

socket.bind(port, () => {
    console.log(`Fake RCON server listening on UDP ${port}, players: ${currentPlayers().map(p => p.name).join(", ") || "(none)"}` +
        (permissionDenied ? ", permission denied" : ""));
});
