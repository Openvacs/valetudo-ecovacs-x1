const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { describe, it, before, after } = require("node:test");

const entities = require("../../../../lib/entities");
const OpenvacsX1ValetudoRobot = require("../../../../lib/robots/openvacs/OpenvacsX1ValetudoRobot");
const robots = require("../../../../lib/robots");
const { MapLayer, PointMapEntity } = require("../../../../lib/entities/map");

const stateAttrs = entities.state.attributes;

function makeRobot(implementationSpecificConfig = {}) {
    const raised = [];
    const robot = new OpenvacsX1ValetudoRobot({
        config: {
            get: (key) => {
                return key === "robot" ? { implementationSpecificConfig: implementationSpecificConfig } : undefined;
            }
        },
        valetudoEventStore: { raise: (e) => {
            raised.push(e);
        } }
    });
    const sent = [];
    robot.client = {
        get: async () => {
            return robot.fakeState;
        },
        command: async (line) => {
            sent.push(line);
        }
    };
    return { robot: robot, sent: sent, raised: raised };
}

// 4x4 cells of 25 mm (=> 2x2 Valetudo pixels of 5 cm), origin at (-50, -50) mm so the
// dock (world 0,0) sits at the centre. Top row is the highest world y.
function pgmBuffer() {
    const header = Buffer.from("P5\n# origin_mm -50 -50\n4 4\n255\n", "ascii");
    const data = Buffer.from([
        0, 0, 254, 254,
        0, 0, 254, 254,
        205, 205, 254, 254,
        205, 205, 254, 254
    ]);
    return Buffer.concat([header, data]);
}

function statusAttr(robot) {
    return robot.state.getFirstMatchingAttributeByConstructor(stateAttrs.StatusStateAttribute);
}

function batteryAttr(robot) {
    return robot.state.getFirstMatchingAttributeByConstructor(stateAttrs.BatteryStateAttribute);
}

describe("OpenvacsX1ValetudoRobot", () => {
    let dir;

    before(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), "openvacs-test-"));
    });

    after(() => {
        fs.rmSync(dir, { recursive: true, force: true });
    });

    it("is registered and never auto-detected", () => {
        assert.strictEqual(robots.OpenvacsX1ValetudoRobot, OpenvacsX1ValetudoRobot);
        assert.strictEqual(OpenvacsX1ValetudoRobot.IMPLEMENTATION_AUTO_DETECTION_HANDLER(), false);
    });

    it("uses default paths and honours implementationSpecificConfig", () => {
        const a = makeRobot().robot;
        assert.strictEqual(a.socketPath, "/run/robotd.sock");
        assert.strictEqual(a.mapPath, "/tmp/live.pgm");
        const b = makeRobot({ socketPath: "/tmp/r.sock", mapPath: "/tmp/m.pgm", cellMm: 50 }).robot;
        assert.strictEqual(b.socketPath, "/tmp/r.sock");
        assert.strictEqual(b.mapPath, "/tmp/m.pgm");
        assert.strictEqual(b.cellMm, 50);
    });

    it("falls back to the default state poll interval for bad values", () => {
        assert.strictEqual(makeRobot({ statePollIntervalMs: 0 }).robot.statePollIntervalMs, 2000);
        assert.strictEqual(makeRobot({ statePollIntervalMs: "fast" }).robot.statePollIntervalMs, 2000);
        assert.strictEqual(makeRobot({ statePollIntervalMs: 5000 }).robot.statePollIntervalMs, 5000);
    });

    it("registers basic control", () => {
        const { robot } = makeRobot();
        assert.ok(robot.hasCapability("BasicControlCapability"));
    });

    it("maps a docked, charging state to status and battery attributes", async () => {
        const { robot } = makeRobot();
        let updates = 0;
        robot.onStateAttributesUpdated(() => {
            updates++;
        });
        robot.fakeState = { battery_pct: 63, on_charger: true, charging: true, clean: { state: "docked" } };
        await robot.pollState();
        assert.strictEqual(statusAttr(robot).value, "docked");
        assert.strictEqual(batteryAttr(robot).level, 63);
        assert.strictEqual(batteryAttr(robot).flag, stateAttrs.BatteryStateAttribute.FLAG.CHARGING);
        assert.strictEqual(updates, 1);
    });

    it("reports charged when full on the dock and discharging off it", () => {
        const { robot } = makeRobot();
        robot.parseAndUpdateState({ battery_pct: 100, on_charger: true, charging: false });
        assert.strictEqual(batteryAttr(robot).flag, stateAttrs.BatteryStateAttribute.FLAG.CHARGED);
        robot.parseAndUpdateState({ battery_pct: 100, on_charger: false, charging: false });
        assert.strictEqual(batteryAttr(robot).flag, stateAttrs.BatteryStateAttribute.FLAG.DISCHARGING);
    });

    it("keeps the last battery level when robotd reports none", () => {
        const { robot } = makeRobot();
        robot.parseAndUpdateState({ battery_pct: 40 });
        robot.parseAndUpdateState({ battery_pct: null, clean: { state: "idle" } });
        assert.strictEqual(batteryAttr(robot).level, 40);
    });

    it("carries the segment flag and the error message", () => {
        const { robot } = makeRobot();
        robot.parseAndUpdateState({ clean: { state: "cover", room: 2 } });
        assert.strictEqual(statusAttr(robot).value, "cleaning");
        assert.strictEqual(statusAttr(robot).flag, "segment");
        robot.parseAndUpdateState({ clean: { state: "error", error: "stuck" } });
        assert.strictEqual(statusAttr(robot).value, "error");
        assert.strictEqual(statusAttr(robot).error.vendorErrorCode, "stuck");
        assert.strictEqual(statusAttr(robot).error.subsystem, "navigation");
        assert.match(statusAttr(robot).error.message, /Free the robot/);
    });

    it("types a dock failure as a dock error", () => {
        const { robot } = makeRobot();
        const raw = "dock: NoSignal: reversed 55 of 500 mm in 1.5 s, retries 0, ir 00/00, on_charger false";
        robot.parseAndUpdateState({ clean: { state: "error", error: raw } });
        const error = statusAttr(robot).error;
        assert.strictEqual(error.subsystem, entities.core.ValetudoRobotError.SUBSYSTEM.DOCK);
        assert.strictEqual(error.severity.kind, entities.core.ValetudoRobotError.SEVERITY_KIND.TRANSIENT);
        assert.strictEqual(error.severity.level, entities.core.ValetudoRobotError.SEVERITY_LEVEL.ERROR);
        assert.strictEqual(error.vendorErrorCode, raw);
        assert.match(error.message, /dock's signal/);
    });

    it("shows a hazard on a paused clean as a resumable error, and start resumes", async () => {
        const { robot, sent } = makeRobot();
        robot.parseAndUpdateState({ clean: { state: "paused" }, motion: { hazard: "wheel drop" } });
        assert.strictEqual(statusAttr(robot).value, "error");
        assert.strictEqual(statusAttr(robot).flag, "resumable");
        assert.strictEqual(statusAttr(robot).error.subsystem, "motors");
        assert.strictEqual(statusAttr(robot).error.vendorErrorCode, "wheel drop");
        await robot.capabilities.BasicControlCapability.start();
        assert.deepStrictEqual(sent, ["clear", "resume"]);
        robot.parseAndUpdateState({ clean: { state: "paused" }, motion: { hazard: null } });
        assert.strictEqual(statusAttr(robot).value, "paused");
        assert.strictEqual(statusAttr(robot).error, undefined);
    });

    it("a clean error without the resumable flag starts a new clean", async () => {
        const { robot, sent } = makeRobot();
        robot.parseAndUpdateState({ clean: { state: "error", error: "lost: put me on the dock" } });
        await robot.capabilities.BasicControlCapability.start();
        assert.deepStrictEqual(sent, ["clear", "clean all"]);
    });

    it("ignores a state that is not an object", () => {
        const { robot } = makeRobot();
        robot.parseAndUpdateState({ clean: { state: "docked" } });
        robot.parseAndUpdateState("garbage");
        assert.strictEqual(statusAttr(robot).value, "docked");
    });

    it("propagates robotd errors from pollState", async () => {
        const { robot } = makeRobot();
        robot.client.get = async () => {
            throw new Error("robotd: closed without a reply");
        };
        await assert.rejects(robot.pollState(), /closed without a reply/);
    });

    it("starts, resumes when paused, stops, pauses and homes", async () => {
        const { robot, sent } = makeRobot();
        const ctl = robot.capabilities.BasicControlCapability;
        robot.parseAndUpdateState({ clean: { state: "docked" } });
        await ctl.start();
        robot.parseAndUpdateState({ clean: { state: "paused" } });
        await ctl.start();
        await ctl.stop();
        await ctl.pause();
        await ctl.home();
        assert.deepStrictEqual(sent, ["clear", "clean all", "clear", "resume", "stop", "pause", "clear", "home"]);
    });

    it("docked mid-clean for a recharge: start explains, stop ends the clean", async () => {
        const { robot, sent } = makeRobot();
        const ctl = robot.capabilities.BasicControlCapability;
        robot.parseAndUpdateState({ clean: { state: "service", service: "recharge" } });
        assert.strictEqual(statusAttr(robot).value, "docked");
        assert.strictEqual(statusAttr(robot).flag, "resumable");
        await assert.rejects(ctl.start(), /carries on by itself/);
        await ctl.stop();
        assert.deepStrictEqual(sent, ["home"]);
    });

    it("tells the UI why a clean is docked mid-way, and only then", () => {
        const { robot } = makeRobot();
        robot.parseAndUpdateState({ clean: { state: "service", service: "recharge" } });
        assert.deepStrictEqual(statusAttr(robot).metaData, { service: "recharge" });
        robot.parseAndUpdateState({ on_charger: true, clean: { state: "idle" } });
        assert.deepStrictEqual(statusAttr(robot).metaData, {});
    });

    it("surfaces a refused command", async () => {
        const { robot } = makeRobot();
        robot.client.command = async (line) => {
            throw new Error(`robotd: ${line}: not cleaning`);
        };
        await assert.rejects(robot.capabilities.BasicControlCapability.pause(), /pause: not cleaning/);
    });

    it("still sends a start when robotd refuses the clear, and surfaces its refusal", async () => {
        const { robot } = makeRobot();
        const sent = [];
        robot.client.command = async (line) => {
            sent.push(line);
            throw new Error(`robotd: ${line}: hazard: cliff`);
        };
        await assert.rejects(robot.capabilities.BasicControlCapability.start(), /clean all: hazard: cliff/);
        assert.deepStrictEqual(sent, ["clear", "clean all"]);
    });

    it("locates by sending locate alone, never a clear or a motion", async () => {
        const { robot, sent } = makeRobot();
        await robot.capabilities.LocateCapability.locate();
        assert.deepStrictEqual(sent, ["locate"]);
        robot.client.command = async (line) => {
            throw new Error(`robotd: ${line}: voice off (no prompts installed)`);
        };
        await assert.rejects(robot.capabilities.LocateCapability.locate(), /voice off/);
    });

    it("adds the station triggers only with stationTriggers: true", () => {
        const names = ["AutoEmptyDockManualTriggerCapability", "MopDockCleanManualTriggerCapability", "MopDockDryManualTriggerCapability"];
        for (const cfg of [{}, { stationTriggers: "yes" }, { stationTriggers: false }]) {
            const { robot } = makeRobot(cfg);
            for (const n of names) {
                assert.strictEqual(robot.hasCapability(n), false, `${n} with ${JSON.stringify(cfg)}`);
            }
        }
        const { robot } = makeRobot({ stationTriggers: true });
        for (const n of names) {
            assert.ok(robot.hasCapability(n), n);
        }
    });

    it("sends station requests alone, never a clear or a motion", async () => {
        const { robot, sent } = makeRobot({ stationTriggers: true });
        await robot.capabilities.AutoEmptyDockManualTriggerCapability.triggerAutoEmpty();
        await robot.capabilities.MopDockCleanManualTriggerCapability.startCleaning();
        await robot.capabilities.MopDockCleanManualTriggerCapability.stopCleaning();
        await robot.capabilities.MopDockDryManualTriggerCapability.startDrying();
        assert.deepStrictEqual(sent, ["station collect", "station wash", "station wash-stop", "station dry"]);
        await assert.rejects(robot.capabilities.MopDockDryManualTriggerCapability.stopDrying(), /cannot stop mop drying/);
        assert.strictEqual(sent.length, 4);
        robot.client.command = async (line) => {
            throw new Error(`robotd: ${line}: station disabled (run with --station)`);
        };
        await assert.rejects(robot.capabilities.AutoEmptyDockManualTriggerCapability.triggerAutoEmpty(), /station disabled/);
    });

    it("reports the clean's time and area as current statistics", async () => {
        const { robot } = makeRobot();
        const stats = robot.capabilities.CurrentStatisticsCapability;
        assert.deepStrictEqual(await stats.getStatistics(), []);
        robot.parseAndUpdateState({ clean: { state: "cover", time_s: 754, area_m2: 12.34 } });
        const points = await stats.getStatistics();
        assert.deepStrictEqual(points.map(p => {
            return [p.type, p.value];
        }), [["time", 754], ["area", 123400]]);
        robot.parseAndUpdateState({ clean: { state: "docked" } }); // an older robotd: no fields
        assert.deepStrictEqual(await stats.getStatistics(), []);
        assert.deepStrictEqual(stats.getProperties().availableStatistics, ["time", "area"]);
    });

    it("builds the map from the live PGM with dock and robot", async () => {
        const mapPath = path.join(dir, "live.pgm");
        fs.writeFileSync(mapPath, pgmBuffer());
        const { robot } = makeRobot({ mapPath: mapPath });
        let mapUpdates = 0;
        robot.onMapUpdated(() => {
            mapUpdates++;
        });
        // Robot 50 mm right of and 50 mm above the dock, facing world +y (screen up).
        robot.parseAndUpdateState({ pose: { x: 50, y: 50, th: Math.PI / 2 } });

        const map = await robot.executeMapPoll();
        assert.strictEqual(robot.state.map, map);
        assert.strictEqual(mapUpdates, 1);
        assert.strictEqual(map.pixelSize, 5);
        assert.deepStrictEqual(map.size, { x: 10, y: 10 });

        const wall = map.layers.find(l => {
            return l.type === MapLayer.TYPE.WALL;
        });
        const floor = map.layers.find(l => {
            return l.type === MapLayer.TYPE.FLOOR;
        });
        assert.deepStrictEqual(wall.compressedPixels, [0, 0, 1]);
        assert.deepStrictEqual(floor.compressedPixels, [1, 0, 1, 1, 1, 1]);

        const charger = map.entities.find(e => {
            return e.type === PointMapEntity.TYPE.CHARGER_LOCATION;
        });
        const bot = map.entities.find(e => {
            return e.type === PointMapEntity.TYPE.ROBOT_POSITION;
        });
        assert.deepStrictEqual(charger.points, [5, 5]);
        assert.deepStrictEqual(bot.points, [10, 0]);
        assert.strictEqual(bot.metaData.angle, 0);
    });

    it("omits the robot when there is no pose", () => {
        const { PARSE } = require("../../../../lib/robots/openvacs/RobotdPgm.ts");
        const map = OpenvacsX1ValetudoRobot.BUILD_MAP(PARSE(pgmBuffer()), null, 25);
        assert.deepStrictEqual(map.entities.map(e => {
            return e.type;
        }), [PointMapEntity.TYPE.CHARGER_LOCATION]);
    });

    it("rejects a missing map file so pollMap backs off", async () => {
        const { robot } = makeRobot({ mapPath: path.join(dir, "nope.pgm") });
        await assert.rejects(robot.executeMapPoll(), /ENOENT/);
    });

    it("converts headings to Valetudo angles", () => {
        const a = OpenvacsX1ValetudoRobot.HEADING_TO_ANGLE;
        assert.strictEqual(a(Math.PI / 2), 0);    // world +y: screen up
        assert.strictEqual(a(0), 90);             // world +x: screen right
        assert.strictEqual(a(-Math.PI / 2), 180); // world -y: screen down
        assert.strictEqual(a(Math.PI), 270);      // world -x: screen left
    });

    // Room ids on the live map's grid: the right column's top half is room 2, its bottom
    // half room 3; room 5 sits only on wall and unknown, so it gets no segment.
    function roomsBuffer() {
        const header = Buffer.from("P5\n# origin_mm -50 -50\n4 4\n255\n", "ascii");
        return Buffer.concat([header, Buffer.from([
            5, 5, 2, 2,
            5, 5, 2, 2,
            5, 0, 3, 3,
            0, 0, 3, 3
        ])]);
    }

    function layersOf(map, type) {
        return map.layers.filter(l => {
            return l.type === type;
        });
    }

    it("defaults the rooms path and registers map segmentation", () => {
        const { robot } = makeRobot();
        assert.strictEqual(robot.roomsPath, "/tmp/rooms.pgm");
        assert.strictEqual(makeRobot({ roomsPath: "/tmp/r.pgm" }).robot.roomsPath, "/tmp/r.pgm");
        assert.ok(robot.hasCapability("MapSegmentationCapability"));
    });

    it("splits the floor into segments from the rooms file", async () => {
        const mapPath = path.join(dir, "live-seg.pgm");
        const roomsPath = path.join(dir, "rooms.pgm");
        fs.writeFileSync(mapPath, pgmBuffer());
        fs.writeFileSync(roomsPath, roomsBuffer());
        const { robot } = makeRobot({ mapPath: mapPath, roomsPath: roomsPath });

        const map = await robot.executeMapPoll();

        assert.deepStrictEqual(layersOf(map, MapLayer.TYPE.FLOOR), []);
        const segments = layersOf(map, MapLayer.TYPE.SEGMENT);
        assert.deepStrictEqual(segments.map(s => {
            return [s.metaData.segmentId, s.metaData.name, s.compressedPixels];
        }), [
            ["2", "Room 2", [1, 0, 1]],
            ["3", "Room 3", [1, 1, 1]]
        ]);
        assert.deepStrictEqual(map.getSegments().map(s => {
            return s.id;
        }), ["2", "3"]);
    });

    it("has no segments when the rooms file is missing or bad", async () => {
        const mapPath = path.join(dir, "live-noseg.pgm");
        const badPath = path.join(dir, "bad-rooms.pgm");
        fs.writeFileSync(mapPath, pgmBuffer());
        fs.writeFileSync(badPath, Buffer.from("not a pgm"));

        for (const roomsPath of [path.join(dir, "none.pgm"), badPath]) {
            const { robot } = makeRobot({ mapPath: mapPath, roomsPath: roomsPath });
            const map = await robot.executeMapPoll();
            assert.deepStrictEqual(layersOf(map, MapLayer.TYPE.SEGMENT), []);
            assert.deepStrictEqual(layersOf(map, MapLayer.TYPE.FLOOR)[0].compressedPixels, [1, 0, 1, 1, 1, 1]);
        }
    });

    it("cleans one room or several through robotd", async () => {
        const { robot, sent } = makeRobot();
        const seg = robot.capabilities.MapSegmentationCapability;
        await seg.executeSegmentAction([{ id: "2" }]);
        await seg.executeSegmentAction([{ id: "3" }, { id: "2" }, { id: "3" }]);
        await seg.executeSegmentAction([{ id: "200" }]);
        assert.deepStrictEqual(sent, ["clear", "clean room 2", "clear", "clean rooms 3,2", "clear", "clean room 200"]);
        assert.deepStrictEqual(seg.getProperties(), { iterationCount: { min: 1, max: 1 }, customOrderSupport: false });
    });

    it("rejects bad segment ids without sending anything", async () => {
        const { robot, sent } = makeRobot();
        const seg = robot.capabilities.MapSegmentationCapability;
        for (const id of ["0", "254", "x", "2.5", "-1"]) {
            await assert.rejects(seg.executeSegmentAction([{ id: "2" }, { id: id }]), /Invalid segment id/);
        }
        await assert.rejects(seg.executeSegmentAction([]), /No segments to clean/);
        await assert.rejects(seg.executeSegmentAction([{ id: "2" }, { id: "64" }]), /Room 64 can only be cleaned on its own/);
        assert.deepStrictEqual(sent, []);
    });
});
