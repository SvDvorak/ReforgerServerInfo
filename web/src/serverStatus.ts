// Mirrors ServerStatus in backend/src/serverMonitor.ts
export interface GameInfo {
    name: string | null;
    version: string | null;
    address: string | null;
    maxPlayers: number | null;
}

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
    // Everyone who played in the last 24 hours, online players first
    players: PublicPlayer[];
    lastUpdated: string | null;
    lastSeenOnline: string | null;
}
