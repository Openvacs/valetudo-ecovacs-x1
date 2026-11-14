const fs = require("fs") as typeof import("fs");
const Logger = require("../../Logger") as { warn(...a: unknown[]): void };

interface McudStatus {
    battery: number;
    onCharger: boolean;
}

interface McudStatusSink {
    handleMcudStatus(s: McudStatus): void;
}

interface McudLinkOptions {
    robot: McudStatusSink;
    path: string;
    pollIntervalMs?: number;
}

/**
 * Reads battery and charger state from the status file written by the openvacs `mcud` daemon
 * (/run/mcud.status). Used when the robot runs openvacs, where no stock ROS graph exists.
 * Written in TypeScript; Node 26 strips the types at load time.
 */
class EcovacsMcudLink {
    private readonly robot: McudStatusSink;
    private readonly path: string;
    private readonly pollIntervalMs: number;
    private timer: NodeJS.Timeout | null = null;

    constructor(options: McudLinkOptions) {
        this.robot = options.robot;
        this.path = options.path;
        this.pollIntervalMs = options.pollIntervalMs ?? 5000;
    }

    start(): void {
        this.poll();
        this.timer = setInterval(() => {
            this.poll();
        }, this.pollIntervalMs);
        this.timer.unref();
    }

    stop(): void {
        if (this.timer) {
            clearInterval(this.timer);
            this.timer = null;
        }
    }

    poll(): void {
        fs.readFile(this.path, "utf8", (err, text) => {
            if (err) {
                return; // mcud not up yet; keep the last state
            }
            const s = EcovacsMcudLink.PARSE(text);
            if (s) {
                try {
                    this.robot.handleMcudStatus(s);
                } catch (e) {
                    Logger.warn("mcud status handling failed", e);
                }
            }
        });
    }

    /** @returns null until a valid battery value has been seen */
    static PARSE(text: string): McudStatus | null {
        const kv: Record<string, number> = {};
        for (const line of text.split("\n")) {
            const m = /^([a-z_]+) (\d+)$/.exec(line);
            if (m) {
                kv[m[1]] = parseInt(m[2], 10);
            }
        }
        if (kv.battery_pct === undefined || kv.battery_pct > 100) {
            return null;
        }
        return {
            battery: kv.battery_pct,
            onCharger: (kv.on_charger ?? 0) !== 0
        };
    }
}

module.exports = EcovacsMcudLink;
