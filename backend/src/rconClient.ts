import dgram from "dgram";

// Client for the BattlEye RCon protocol (UDP), which Arma Reforger uses for RCON.
// Packet: 'B' 'E' | CRC32 (little endian) of everything after it | 0xFF | type | payload
//   type 0x00 login:          client -> password,          server -> 0x01 ok / 0x00 rejected
//   type 0x01 command:        client -> seq + command,     server -> seq (acknowledgement)
//   type 0x02 server message: server -> seq + message,     client must ack with seq
// The server drops clients that send nothing for 45 s, so we send an empty command as keep-alive.
//
// Reforger specifics:
// - A command's reply is an empty acknowledgement. The output arrives afterwards as server messages:
//   first "Processing Command: #players", then the output itself, or an error like "missing permission 'kick'".
// - Command sequence numbers start at 0 in every session. A command with an unexpected sequence number
//   is acknowledged but not executed, so connect() resets the counter.

const KEEP_ALIVE_MS = 30_000;

// The server answered but refused the command (e.g. "missing permission 'kick'"). The session itself is fine.
export class RconRefusedError extends Error { }

interface Waiter<T> {
    resolve: (value: T) => void;
    reject: (error: Error) => void;
    timer: NodeJS.Timeout;
}

interface OutputWaiter extends Waiter<string> {
    isOutput: (message: string) => boolean;
}

export class RconClient {
    private socket?: dgram.Socket;
    private loggedIn = false;
    private seq = 0;
    private loginWaiter?: Waiter<boolean>;
    private ackWaiters = new Map<number, Waiter<void>>();
    private outputWaiters: OutputWaiter[] = [];
    private keepAliveTimer?: NodeJS.Timeout;
    private lastSent = 0;

    constructor(
        private host: string,
        private port: number,
        private password: string,
        private timeoutMs = 5000) { }

    get isLoggedIn(): boolean {
        return this.loggedIn;
    }

    async connect(): Promise<void> {
        this.close();
        this.seq = 0;

        const socket = dgram.createSocket("udp4");
        this.socket = socket;
        socket.on("message", message => this.onMessage(message));
        socket.on("error", error => this.failAll(error));

        await new Promise<void>((resolve, reject) =>
            socket.connect(this.port, this.host, (error?: Error) => error ? reject(error) : resolve()));

        const accepted = await new Promise<boolean>((resolve, reject) => {
            const timer = setTimeout(() => {
                this.loginWaiter = undefined;
                reject(new Error(`No login response from ${this.host}:${this.port}`));
            }, this.timeoutMs);
            this.loginWaiter = { resolve, reject, timer };
            this.send(Buffer.concat([Buffer.from([0x00]), Buffer.from(this.password, "utf8")]));
        });

        if (!accepted) {
            this.close();
            throw new Error("RCON login rejected, check RCON_PASSWORD");
        }

        this.loggedIn = true;
        this.keepAliveTimer = setInterval(() => this.keepAlive(), 5000);
    }

    // Sends a command and resolves with the first server message that isOutput accepts.
    // Rejects on timeout, if the server refuses the command, or if the connection fails.
    async commandOutput(command: string, isOutput: (message: string) => boolean): Promise<string> {
        let waiter!: OutputWaiter;
        const output = new Promise<string>((resolve, reject) => {
            const timer = setTimeout(() => {
                this.removeOutputWaiter(waiter);
                reject(new Error(`No output for '${command}'`));
            }, this.timeoutMs);
            waiter = { isOutput, resolve, reject, timer };
            this.outputWaiters.push(waiter);
        });
        output.catch(() => { /* handled by the caller awaiting it below */ });

        try {
            await this.command(command);
        } catch (error) {
            clearTimeout(waiter.timer);
            this.removeOutputWaiter(waiter);
            throw error;
        }
        return output;
    }

    close(): void {
        this.loggedIn = false;
        clearInterval(this.keepAliveTimer);
        this.keepAliveTimer = undefined;
        this.failAll(new Error("Connection closed"));
        if (this.socket) {
            this.socket.removeAllListeners();
            this.socket.on("error", () => { });
            try { this.socket.close(); } catch { /* already closed */ }
            this.socket = undefined;
        }
    }

    // Sends a command and resolves when the server acknowledges it
    private command(command: string): Promise<void> {
        if (!this.socket || !this.loggedIn)
            return Promise.reject(new Error("Not logged in"));

        const seq = this.seq;
        this.seq = (this.seq + 1) % 256;

        return new Promise<void>((resolve, reject) => {
            const timer = setTimeout(() => {
                this.ackWaiters.delete(seq);
                reject(new Error(`Command '${command}' timed out`));
            }, this.timeoutMs);
            this.ackWaiters.set(seq, { resolve, reject, timer });
            this.send(Buffer.concat([Buffer.from([0x01, seq]), Buffer.from(command, "utf8")]));
        });
    }

    private keepAlive(): void {
        if (this.loggedIn && Date.now() - this.lastSent >= KEEP_ALIVE_MS)
            this.command("").catch(() => { /* a failed poll will notice and reconnect */ });
    }

    private failAll(error: Error): void {
        const waiters: Waiter<never>[] = [...this.ackWaiters.values(), ...this.outputWaiters];
        if (this.loginWaiter)
            waiters.push(this.loginWaiter);
        for (const waiter of waiters) {
            clearTimeout(waiter.timer);
            waiter.reject(error);
        }
        this.loginWaiter = undefined;
        this.ackWaiters.clear();
        this.outputWaiters = [];
    }

    private removeOutputWaiter(waiter: OutputWaiter): void {
        this.outputWaiters = this.outputWaiters.filter(w => w !== waiter);
    }

    private send(payload: Buffer): void {
        this.socket?.send(buildPacket(payload));
        this.lastSent = Date.now();
    }

    private onMessage(message: Buffer): void {
        const payload = parsePacket(message);
        if (!payload || payload.length < 2)
            return;

        const type = payload[0];
        if (type === 0x00 && this.loginWaiter) {
            clearTimeout(this.loginWaiter.timer);
            this.loginWaiter.resolve(payload[1] === 0x01);
            this.loginWaiter = undefined;
        } else if (type === 0x01) {
            const waiter = this.ackWaiters.get(payload[1]);
            if (waiter) {
                clearTimeout(waiter.timer);
                this.ackWaiters.delete(payload[1]);
                waiter.resolve();
            }
        } else if (type === 0x02) {
            // Server messages must be acknowledged or the server keeps resending them
            this.send(Buffer.from([0x02, payload[1]]));
            this.onServerMessage(payload.subarray(2).toString("utf8"));
        }
    }

    private onServerMessage(message: string): void {
        const refused = message.startsWith("missing permission");
        for (const waiter of [...this.outputWaiters]) {
            if (!refused && !waiter.isOutput(message))
                continue;
            clearTimeout(waiter.timer);
            this.removeOutputWaiter(waiter);
            if (refused)
                waiter.reject(new RconRefusedError(`Server refused command: ${message}`));
            else
                waiter.resolve(message);
        }
    }
}

export function buildPacket(payload: Buffer): Buffer {
    const body = Buffer.concat([Buffer.from([0xFF]), payload]);
    const header = Buffer.alloc(6);
    header.write("BE", 0, "ascii");
    header.writeUInt32LE(crc32(body), 2);
    return Buffer.concat([header, body]);
}

// Returns the payload (type byte onwards) of a valid packet, or undefined
export function parsePacket(message: Buffer): Buffer | undefined {
    if (message.length < 8 || message[0] !== 0x42 || message[1] !== 0x45 || message[6] !== 0xFF)
        return undefined;
    const body = message.subarray(6);
    if (message.readUInt32LE(2) !== crc32(body))
        return undefined;
    return body.subarray(1);
}

const CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++)
            c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
        table[n] = c >>> 0;
    }
    return table;
})();

function crc32(data: Buffer): number {
    let crc = 0xFFFFFFFF;
    for (const byte of data)
        crc = CRC_TABLE[(crc ^ byte) & 0xFF] ^ (crc >>> 8);
    return (crc ^ 0xFFFFFFFF) >>> 0;
}
