const assert = require("node:assert");
const { describe, it } = require("node:test");

const OpenvacsX1ValetudoRobot = require("../../../lib/robots/openvacs/OpenvacsX1ValetudoRobot");
const StatusStateMqttHandle = require("../../../lib/mqtt/status/StatusStateMqttHandle");

// What MQTT (and through it Home Assistant) publishes for robotd's states, run through the
// real StatusStateMqttHandle getters. Only the controller and the parent topic are faked.

function makeRobot() {
    const robot = new OpenvacsX1ValetudoRobot({
        config: {
            get: (key) => {
                return key === "robot" ? { implementationSpecificConfig: {} } : undefined;
            }
        },
        valetudoEventStore: { raise: () => {} }
    });
    robot.client = { get: async () => {
        return {};
    }, command: async () => {} };
    return robot;
}

/**
 * The published value of each status property, plus the HA vacuum state posted on the way.
 *
 * @param {object} robotdStatus robotd `get` reply
 */
async function publish(robotdStatus) {
    const robot = makeRobot();
    robot.parseAndUpdateState(robotdStatus);
    const hass = {};
    const controller = {
        withHass: () => {},
        hassAnchorProvider: {
            getAnchor: () => {
                return { post: async (v) => {
                    hass.vacuumState = v;
                } };
            },
            getTopicReference: () => {
                return { post: async () => {} };
            }
        }
    };
    const handle = new StatusStateMqttHandle({
        parent: { getBaseTopic: () => {
            return "valetudo/robot";
        } },
        controller: controller,
        robot: robot
    });
    const out = {};
    for (const child of handle.children) {
        out[child.topicName] = await child.getter();
    }
    return { ...out, hass: hass.vacuumState };
}

describe("openvacs status over MQTT and Home Assistant", () => {
    it("a robot left lost off the dock publishes a navigation error", async () => {
        const p = await publish({
            on_charger: false,
            map: { lost: true },
            clean: { state: "idle" },
            motion: { hazard: null, hazard_now: null }
        });
        assert.strictEqual(p.status, "error");
        assert.strictEqual(p.hass, "error");
        assert.strictEqual(p.error.subsystem, "navigation");
        assert.ok(p.error.message.length > 0);
        assert.strictEqual(p.error_description, p.error.message);
    });

    it("a wheel drop on a paused clean publishes a motors error and stays resumable", async () => {
        const p = await publish({
            on_charger: false,
            clean: { state: "paused", room: 1 },
            motion: { hazard: "wheel drop", hazard_now: "wheel drop" }
        });
        assert.strictEqual(p.status, "error");
        assert.strictEqual(p.hass, "error");
        assert.strictEqual(p.flag, "resumable");
        assert.strictEqual(p.error.subsystem, "motors");
        assert.strictEqual(p.error_description, p.error.message);
    });

    it("a mid-clean recharge publishes docked and resumable, with no error", async () => {
        const p = await publish({
            on_charger: true,
            charging: true,
            clean: { state: "service", service: "recharge", room: 1 },
            motion: { auto: "clean cover", hazard: null, hazard_now: null }
        });
        assert.strictEqual(p.status, "docked");
        assert.strictEqual(p.hass, "docked");
        assert.strictEqual(p.flag, "resumable");
        assert.strictEqual(p.error_description, "No error");
        assert.strictEqual(p.error.subsystem, "none");
    });

    it("the start-up stale attitude latch publishes no error", async () => {
        const p = await publish({
            on_charger: true,
            clean: { state: "idle" },
            motion: { hazard: "stale attitude", hazard_now: null }
        });
        assert.strictEqual(p.status, "docked");
        assert.strictEqual(p.error_description, "No error");
    });
});
