const net = require("net") as typeof import("net");

interface RobotdClientOptions {
    socketPath: string;
    timeoutMs?: number;
}

/**
 * Talks to the openvacs `robotd` daemon over its Unix socket (default /run/robotd.sock).
 * One request per connection: write one line, read one reply line.
 * `get` returns the JSON state; any other line is a command answered with `ok` or `err REASON`.
 * A socketPath of the form `tcp:HOST:PORT` connects over TCP instead, for a robotd whose socket
 * is forwarded (the simulator's SIM_TCP, e.g. a dev Valetudo on Windows against the sim in WSL).
 */
class RobotdClient {
    readonly socketPath: string;
    readonly timeoutMs: number;
    private readonly tcp: { host: string; port: number } | null;

    constructor(options: RobotdClientOptions) {
        this.socketPath = options.socketPath;
        this.timeoutMs = options.timeoutMs ?? 3000;
        const m = /^tcp:(.+):(\d{1,5})$/.exec(this.socketPath);
        this.tcp = m ? { host: m[1].replace(/^\[(.*)\]$/, "$1"), port: Number(m[2]) } : null;
        if (this.tcp && (this.tcp.port < 1 || this.tcp.port > 65535)) {
            throw new Error(`robotd: bad port in socketPath "${this.socketPath}"`);
        }
    }

    /** Sends one line and resolves with the first reply line (without the newline). */
    request(line: string): Promise<string> {
        if (line.includes("\n") || line.includes("\r")) {
            return Promise.reject(new Error("robotd: request must be a single line"));
        }

        return new Promise((resolve, reject) => {
            let buf = "";
            let done = false;
            const sock = this.tcp ? net.createConnection(this.tcp) : net.createConnection(this.socketPath);

            const finish = (err: Error | null, value?: string) => {
                if (done) {
                    return;
                }
                done = true;
                clearTimeout(timer);
                sock.destroy();
                if (err) {
                    reject(err);
                } else {
                    resolve(value as string);
                }
            };

            const timer = setTimeout(() => {
                finish(new Error(`robotd: no reply to "${line}" within ${this.timeoutMs} ms`));
            }, this.timeoutMs);

            sock.setEncoding("utf8");
            sock.on("connect", () => {
                sock.write(line + "\n");
            });
            sock.on("data", (chunk: string) => {
                buf += chunk;
                const nl = buf.indexOf("\n");
                if (nl >= 0) {
                    finish(null, buf.slice(0, nl));
                }
            });
            sock.on("end", () => {
                if (buf.length > 0) {
                    finish(null, buf);
                } else {
                    finish(new Error(`robotd: connection closed without a reply to "${line}"`));
                }
            });
            sock.on("error", (e: Error) => {
                finish(e);
            });
        });
    }

    /** Fetches the state object. */
    async get(): Promise<unknown> {
        const text = await this.request("get");
        try {
            return JSON.parse(text);
        } catch (e) {
            throw new Error(`robotd: bad state JSON: ${(e as Error).message}`);
        }
    }

    /** Sends a command; resolves on `ok`, rejects with the reason on `err REASON`. */
    async command(line: string): Promise<void> {
        const reply = (await this.request(line)).trim();
        if (reply === "ok") {
            return;
        }
        if (reply === "err" || reply.startsWith("err ")) {
            throw new Error(`robotd: ${line}: ${reply.slice(3).trim() || "error"}`);
        }
        throw new Error(`robotd: ${line}: unexpected reply "${reply}"`);
    }
}

module.exports = RobotdClient;
