// Info about the game server, from the gameinfo service that runs next to it (see gameinfo/)
export interface GameInfo {
    name: string | null;
    version: string | null;
    // Internet address and port players connect to, e.g. "203.0.113.10:2001"
    address: string | null;
    maxPlayers: number | null;
}

export class GameInfoClient {
    constructor(private url: string, private timeoutMs = 5000) { }

    async fetch(): Promise<GameInfo> {
        const response = await fetch(this.url, { signal: AbortSignal.timeout(this.timeoutMs) });
        if (!response.ok)
            throw new Error(`HTTP ${response.status} from ${this.url}`);
        const data = await response.json() as Partial<GameInfo>;
        // Pick the fields explicitly so nothing else the service might add gets passed on to the site
        return { name: data.name ?? null, version: data.version ?? null, address: data.address ?? null, maxPlayers: data.maxPlayers ?? null };
    }
}
