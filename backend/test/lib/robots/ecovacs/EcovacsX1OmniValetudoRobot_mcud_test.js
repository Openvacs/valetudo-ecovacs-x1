const assert = require("node:assert");
const EcovacsX1OmniValetudoRobot = require("../../../../lib/robots/ecovacs/EcovacsX1OmniValetudoRobot");
const stateAttrs = require("../../../../lib/entities/state/attributes");
const { describe, it } = require("node:test");

function handle(status) {
    const attrs = [];
    const fake = {
        state: { upsertFirstMatchingAttribute: (a) => attrs.push(a) },
        updateStatus: () => {
            fake.updated = true;
        },
        updated: false
    };
    EcovacsX1OmniValetudoRobot.prototype.handleMcudStatus.call(fake, status);
    return { attr: attrs[0], updated: fake.updated };
}

describe("EcovacsX1OmniValetudoRobot.handleMcudStatus", () => {
    const FLAG = stateAttrs.BatteryStateAttribute.FLAG;

    it("reports discharging off the dock", () => {
        const r = handle({ battery: 24, onCharger: false });
        assert.strictEqual(r.attr.level, 24);
        assert.strictEqual(r.attr.flag, FLAG.DISCHARGING);
        assert.ok(r.updated);
    });

    it("reports charging on the dock", () => {
        assert.strictEqual(handle({ battery: 17, onCharger: true }).attr.flag, FLAG.CHARGING);
    });

    it("reports charged at 100% on the dock", () => {
        assert.strictEqual(handle({ battery: 100, onCharger: true }).attr.flag, FLAG.CHARGED);
    });
});
