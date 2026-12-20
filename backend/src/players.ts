export interface RconPlayer {
    number: number;
    uid: string;
    name: string;
}

// Parses the response of the #players RCON command:
//   Players on server: [Player#] ; [Player UID] ; [Player Name]
//   1 ; 96e969bd-52d7-4587-af01-509cd1b82152 ; SomeName
// Lines that don't match (like the header) are skipped. The name is everything after
// the second separator, so names containing " ; " survive.
export function parsePlayers(response: string): RconPlayer[] {
    const players: RconPlayer[] = [];
    for (const line of response.split(/\r?\n/)) {
        const match = /^\s*(\d+)\s*;\s*([0-9a-fA-F-]+)\s*;\s?(.*?)\s*$/.exec(line);
        if (match)
            players.push({ number: Number(match[1]), uid: match[2], name: match[3] });
    }
    return players;
}
