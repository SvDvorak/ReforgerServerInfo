import { RconClient, RconRefusedError } from "./rconClient";
import { parsePlayers } from "./players";
import { GameInfo, GameInfoClient } from "./gameInfoClient";

const HISTORY_MS = 24 * 60 * 60 * 1000;

// What the frontend gets to see. Only add fields here that are safe to make public.
export interface PublicPlayer {
    name: string;
    // Length of the current session, null when the player isn't online
    sessionSeconds: number | null;
    // Time played within the last 24 hours, current session included
    playedSeconds: number;
    // null while the player is online
    loggedOffAt: string | null;
}

export interface ServerStatus {
    online: boolean;
    server: GameInfo | null;
    // Everyone who played in the last 24 hours: online players first (latest connection on top), then the rest by
    // when they logged off (latest on top)
    players: PublicPlayer[];
    lastUpdated: string | null;
    lastSeenOnline: string | null;
}

interface Session {
    name: string;
    joinedAt: number;
}

interface PlayerHistory {
    name: string;
    sessions: { start: number; end: number }[];
}

export class ServerMonitor {
    status: ServerStatus = { online: false, server: null, players: [], lastUpdated: null, lastSeenOnline: null };

    // Current players by UID, with when we first saw them. Only as accurate as the backend's uptime.
    private sessions = new Map<string, Session>();
    // Finished sessions of the last 24 hours by UID, kept in memory only
    private history = new Map<string, PlayerHistory>();
    private gameInfoAvailable = true;

    constructor(private rcon: RconClient, private gameInfo: GameInfoClient, private pollIntervalMs: number) { }

    start(): void {
        const loop = async () => {
            await this.poll();
            setTimeout(loop, this.pollIntervalMs);
        };
        loop();
    }

    async poll(): Promise<void> {
        const [online, server] = await Promise.all([this.pollPlayers(), this.pollGameInfo()]);
        const now = Date.now();
        const time = new Date(now).toISOString();
        this.status = {
            online,
            server,
            players: this.players(now),
            lastUpdated: time,
            lastSeenOnline: online ? time : this.status.lastSeenOnline
        };
    }

    // Returns whether the server answered
    private async pollPlayers(): Promise<boolean> {
        try {
            if (!this.rcon.isLoggedIn) {
                await this.rcon.connect();
                console.log("RCON connected");
            }

            const output = await this.rcon.commandOutput("#players", message => message.startsWith("Players on server"));
            this.updateSessions(parsePlayers(output), Date.now());
            return true;
        } catch (error) {
            if (this.status.online || this.status.lastUpdated === null)
                console.log(`Poll failed, showing server as offline: ${(error as Error).message}`);

            // A refused command means the session works but RCON permissions are wrong, reconnecting won't help
            if (!(error instanceof RconRefusedError))
                this.rcon.close();
            this.updateSessions([], Date.now());
            return false;
        }
    }

    // Keeps the last known info when the game server's info service can't be reached
    private async pollGameInfo(): Promise<GameInfo | null> {
        try {
            const info = await this.gameInfo.fetch();
            if (!this.gameInfoAvailable)
                console.log("Game info available again");
            this.gameInfoAvailable = true;
            return info;
        } catch (error) {
            if (this.gameInfoAvailable)
                console.log(`Game info unavailable, showing the last known: ${(error as Error).message}`);
            this.gameInfoAvailable = false;
            return this.status.server;
        }
    }

    private updateSessions(players: { uid: string; name: string }[], now: number): void {
        const sessions = new Map<string, Session>();
        for (const player of players) {
            const existing = this.sessions.get(player.uid);
            if (!existing)
                console.log(`Joined: ${player.name}`);
            sessions.set(player.uid, { name: player.name, joinedAt: existing?.joinedAt ?? now });
        }
        for (const [uid, session] of this.sessions) {
            if (!sessions.has(uid)) {
                console.log(`Left: ${session.name}`);
                const history = this.history.get(uid) ?? { name: session.name, sessions: [] };
                history.name = session.name;
                history.sessions.push({ start: session.joinedAt, end: now });
                this.history.set(uid, history);
            }
        }
        this.sessions = sessions;
    }

    private players(now: number): PublicPlayer[] {
        const cutoff = now - HISTORY_MS;
        for (const [uid, history] of this.history) {
            history.sessions = history.sessions.filter(session => session.end > cutoff);
            if (history.sessions.length === 0)
                this.history.delete(uid);
        }

        const players: (PublicPlayer & { sortTime: number })[] = [];
        for (const uid of new Set([...this.sessions.keys(), ...this.history.keys()])) {
            const current = this.sessions.get(uid);
            const history = this.history.get(uid);
            const sessions = [...(history?.sessions ?? [])];
            if (current)
                sessions.push({ start: current.joinedAt, end: now });

            const playedMs = sessions.reduce((sum, session) => sum + session.end - Math.max(session.start, cutoff), 0);
            const lastOnline = Math.max(...sessions.map(session => session.end));
            players.push({
                name: current?.name ?? history!.name,
                sessionSeconds: current ? Math.floor((now - current.joinedAt) / 1000) : null,
                playedSeconds: Math.floor(playedMs / 1000),
                loggedOffAt: current ? null : new Date(lastOnline).toISOString(),
                sortTime: current ? current.joinedAt : lastOnline
            });
        }

        // Online players first, then latest first: by when they joined if online, by when they left if not
        const isOnline = (player: PublicPlayer) => player.sessionSeconds !== null ? 1 : 0;
        return players
            .sort((a, b) => isOnline(b) - isOnline(a) || b.sortTime - a.sortTime || a.name.localeCompare(b.name))
            .map(({ sortTime, ...player }) => player);
    }
}
