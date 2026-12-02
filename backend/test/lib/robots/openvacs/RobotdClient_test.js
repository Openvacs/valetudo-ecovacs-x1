const assert = require("node:assert");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const RobotdClient = require("../../../../lib/robots/openvacs/RobotdClient.ts");
const { describe, it, before, after } = require("node:test");

// A fake robotd: answers each connection's first line from a table and records what it got.
// On Windows a named pipe stands in for the Unix socket; net treats both the same.
function sockPathIn(dir) {
    if (process.platform === "win32") {
        return "\\\\.\\pipe\\robotd-test-" + path.basename(dir);
    }
    return path.join(dir, "robotd.sock");
}

const REPLIES = {
    "get": JSON.stringify({ battery_pct: 80, clean: { state: "idle" } }) + "\n",
    "clean all": "ok\n",
    "pause": "err not cleaning\n",
    "stop": "err\n",
    "eof": "",
    "nonl": "ok",
    "hang": null
};

describe("RobotdClient", () => {
    let dir;
    let sockPath;
    let server;
    const got = [];

    before(async () => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), "robotd-test-"));
        sockPath = sockPathIn(dir);
        server = net.createServer((c) => {
            let buf = "";
            c.setEncoding("utf8");
            c.on("data", (d) => {
                buf += d;
                const nl = buf.indexOf("\n");
                if (nl < 0) {
                    return;
                }
                const line = buf.slice(0, nl);
                got.push(line);
                const r = line in REPLIES ? REPLIES[line] : "what\n";
                if (r !== null) {
                    c.end(r);
                }
            });
            c.on("error", () => {});
        });
        await new Promise((r) => {
            server.listen(sockPath, r);
        });
    });

    after(async () => {
        await new Promise((r) => {
            server.close(r);
        });
        fs.rmSync(dir, { recursive: true, force: true });
    });

    it("connects over TCP for a tcp:HOST:PORT socket path", async () => {
        const tcpServer = net.createServer(server.listeners("connection")[0]);
        await new Promise((r) => {
            tcpServer.listen(0, "127.0.0.1", r);
        });
        try {
            const c = new RobotdClient({ socketPath: `tcp:127.0.0.1:${tcpServer.address().port}` });
            await c.command("clean all");
            assert.strictEqual(got.at(-1), "clean all");
        } finally {
            await new Promise((r) => {
                tcpServer.close(r);
            });
        }
    });

    it("refuses a tcp socket path with a bad port", () => {
        assert.throws(() => new RobotdClient({ socketPath: "tcp:127.0.0.1:0" }), /bad port/);
        assert.throws(() => new RobotdClient({ socketPath: "tcp:127.0.0.1:99999" }), /bad port/);
    });

    it("gets the state JSON", async () => {
        const c = new RobotdClient({ socketPath: sockPath });
        assert.deepStrictEqual(await c.get(), { battery_pct: 80, clean: { state: "idle" } });
        assert.strictEqual(got.at(-1), "get");
    });

    it("resolves a command answered ok", async () => {
        const c = new RobotdClient({ socketPath: sockPath });
        await c.command("clean all");
        assert.strictEqual(got.at(-1), "clean all");
    });

    it("accepts a reply closed without a newline", async () => {
        const c = new RobotdClient({ socketPath: sockPath });
        await c.command("nonl");
    });

    it("rejects a command answered err with the reason", async () => {
        const c = new RobotdClient({ socketPath: sockPath });
        await assert.rejects(c.command("pause"), /pause: not cleaning/);
    });

    it("rejects a bare err", async () => {
        const c = new RobotdClient({ socketPath: sockPath });
        await assert.rejects(c.command("stop"), /stop: error/);
    });

    it("rejects an unexpected reply", async () => {
        const c = new RobotdClient({ socketPath: sockPath });
        await assert.rejects(c.command("other"), /unexpected reply "what"/);
    });

    it("rejects bad state JSON", async () => {
        const c = new RobotdClient({ socketPath: sockPath });
        c.request = () => {
            return Promise.resolve("{not json");
        };
        await assert.rejects(c.get(), /bad state JSON/);
    });

    it("times out when robotd does not answer", async () => {
        const c = new RobotdClient({ socketPath: sockPath, timeoutMs: 100 });
        await assert.rejects(c.request("hang"), /no reply to "hang" within 100 ms/);
    });

    it("rejects a connection closed without a reply", async () => {
        const c = new RobotdClient({ socketPath: sockPath });
        await assert.rejects(c.request("eof"), /closed without a reply/);
    });

    it("rejects when the socket is missing", async () => {
        const c = new RobotdClient({ socketPath: sockPathIn(dir + "-none") });
        await assert.rejects(c.get(), /ENOENT|ECONNREFUSED/);
    });

    it("refuses multi-line requests", async () => {
        const c = new RobotdClient({ socketPath: sockPath });
        await assert.rejects(c.request("stop\nclean all"), /single line/);
    });
});
