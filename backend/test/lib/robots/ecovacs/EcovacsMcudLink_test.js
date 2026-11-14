const assert = require("node:assert");
const EcovacsMcudLink = require("../../../../lib/robots/ecovacs/EcovacsMcudLink.ts");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { describe, it } = require("node:test");

describe("EcovacsMcudLink.PARSE", () => {
    it("reads battery and charger from the status text", () => {
        const s = EcovacsMcudLink.PARSE("uptime_s 5\nha_sent 3\nbattery_pct 69\non_charger 1\ncharging 0\nCC n=2 last=4500\n");
        assert.deepStrictEqual(s, { battery: 69, onCharger: true });
    });

    it("treats a missing on_charger as not charging", () => {
        assert.deepStrictEqual(EcovacsMcudLink.PARSE("battery_pct 12\n"), { battery: 12, onCharger: false });
    });

    it("returns null without a valid battery value", () => {
        assert.strictEqual(EcovacsMcudLink.PARSE("uptime_s 5\n"), null);
        assert.strictEqual(EcovacsMcudLink.PARSE("battery_pct 250\n"), null);
    });
});

describe("EcovacsMcudLink.poll", () => {
    it("hands a parsed status file to the robot", async () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mcud-"));
        const file = path.join(dir, "mcud.status");
        fs.writeFileSync(file, "battery_pct 24\non_charger 0\n");
        const seen = [];
        const link = new EcovacsMcudLink({ robot: { handleMcudStatus: (s) => seen.push(s) }, path: file });
        link.poll();
        await new Promise((resolve) => setTimeout(resolve, 100));
        fs.rmSync(dir, { recursive: true });
        assert.deepStrictEqual(seen, [{ battery: 24, onCharger: false }]);
    });

    it("ignores a missing file", async () => {
        const seen = [];
        const link = new EcovacsMcudLink({ robot: { handleMcudStatus: (s) => seen.push(s) }, path: "/nonexistent/mcud.status" });
        link.poll();
        await new Promise((resolve) => setTimeout(resolve, 50));
        assert.deepStrictEqual(seen, []);
    });
});
