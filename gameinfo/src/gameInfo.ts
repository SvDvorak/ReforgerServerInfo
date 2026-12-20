import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";

export interface GameInfo {
    name: string | null;
    version: string | null;
    // Internet address and port the server registered with, e.g. "203.0.113.10:2001"
    address: string | null;
    maxPlayers: number | null;
}

// INIT         : Creating game instance(ArmaReforgerScripted), version 1.9.0.42 built 2026-11-12 19:48:40 UTC.
const VERSION_PATTERN = /Creating game instance\(.*?\), version (\S+)/;
// BACKEND      : Server registered with address: 203.0.113.10:2001
const ADDRESS_PATTERN = /Server registered with address: (\S+)/;

// The config holds passwords too, so only these fields are taken from it
export function readConfig(configFile: string): { name: string | null; maxPlayers: number | null } {
    const game = JSON.parse(fs.readFileSync(configFile, "utf8"))?.game;
    return {
        name: typeof game?.name === "string" ? game.name : null,
        maxPlayers: typeof game?.maxPlayers === "number" ? game.maxPlayers : null
    };
}

// The server makes a new folder per start, e.g. logs_2026-12-19_01-40-54, so the last one by name is the current run
export function newestConsoleLog(logsDir: string): string | null {
    const folders = fs.readdirSync(logsDir, { withFileTypes: true })
        .filter(entry => entry.isDirectory() && entry.name.startsWith("logs_"))
        .map(entry => entry.name)
        .sort();
    for (const folder of folders.reverse()) {
        const file = path.join(logsDir, folder, "console.log");
        if (fs.existsSync(file))
            return file;
    }
    return null;
}

// Both lines come early in the log, so reading stops as soon as they're found
export async function readLogInfo(logFile: string): Promise<{ version: string | null; address: string | null }> {
    let version: string | null = null;
    let address: string | null = null;
    const stream = fs.createReadStream(logFile, "utf8");
    const lines = readline.createInterface({ input: stream, crlfDelay: Infinity });
    try {
        for await (const line of lines) {
            version ??= VERSION_PATTERN.exec(line)?.[1] ?? null;
            address ??= ADDRESS_PATTERN.exec(line)?.[1] ?? null;
            if (version && address)
                break;
        }
    } finally {
        lines.close();
        stream.destroy();
    }
    return { version, address };
}

export async function readGameInfo(configFile: string, logsDir: string): Promise<GameInfo> {
    const { name, maxPlayers } = readConfig(configFile);
    const logFile = newestConsoleLog(logsDir);
    const { version, address } = logFile ? await readLogInfo(logFile) : { version: null, address: null };
    return { name, version, address, maxPlayers };
}
