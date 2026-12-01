/* eslint-disable no-console -- a command-line dev tool: its output is the point */
/*
 * Drive Valetudo's openvacs robot against robotd running on the simulator
 * (openvacs robotd/scripts/sim-e2e.sh): state, map, room segments, then a room clean,
 * printing what Valetudo shows. Dev tool, not part of the build; nothing touches a real robot.
 *
 *   node tools/openvacs-sim-check.js [--check] SOCKET DIR [ROOM] [SECS]
 *
 * SOCKET is robotd's socket path, or tcp:HOST:PORT when it is forwarded (e.g. from WSL, see
 * SIM_TCP in sim-e2e.sh). DIR holds live.pgm and rooms.pgm. ROOM (default 1) is cleaned for
 * SECS (default 240), then the robot is sent home.
 * --check makes it a regression check: the robot must start on the dock with room segments,
 * be seen cleaning with a cleaned time and area, and be back on the dock charging within
 * DOCK_SECS (default 300) of `home`; it prints PASS or the failed stage and exits 0 or 1.
 */
const net = require("node:net");
const path = require("node:path");

const argv = process.argv.slice(2);
const check = argv[0] === "--check";
const [socketArg, dir, roomArg = "1", secsArg = "240"] = check ? argv.slice(1) : argv;
if (!socketArg || !dir) {
    console.error("usage: node tools/openvacs-sim-check.js [--check] SOCKET DIR [ROOM] [SECS]");
    process.exit(2);
}
const secs = Number(secsArg);
if (!Number.isFinite(secs) || secs < 0) {
    console.error(`SECS must be a number of seconds, not ${secsArg}`);
    process.exit(2);
}
const dockSecs = Number(process.env.DOCK_SECS ?? 300);
if (!Number.isFinite(dockSecs) || dockSecs < 0) {
    console.error(`DOCK_SECS must be a number of seconds, not ${process.env.DOCK_SECS}`);
    process.exit(2);
}

const tcp = /^tcp:(.+):(\d+)$/.exec(socketArg);
if (tcp) {
    const orig = net.createConnection;
    net.createConnection = (a, ...rest) => {
        return a === socketArg ? orig({ host: tcp[1], port: Number(tcp[2]) }, ...rest) : orig(a, ...rest);
    };
}

const entities = require("../lib/entities");
const OpenvacsX1ValetudoRobot = require("../lib/robots/openvacs/OpenvacsX1ValetudoRobot");

const sleep = (ms) => {
    return new Promise(r => {
        return setTimeout(r, ms);
    });
};

async function main() {
    const robot = new OpenvacsX1ValetudoRobot({
        config: {
            get: (key) => {
                return key === "robot" ? {
                    implementationSpecificConfig: {
                        socketPath: socketArg,
                        mapPath: path.join(dir, "live.pgm"),
                        roomsPath: path.join(dir, "rooms.pgm")
                    }
                } : undefined;
            }
        },
        valetudoEventStore: { raise: () => {} }
    });
    const attrs = entities.state.attributes;
    const status = () => {
        return robot.state.getFirstMatchingAttributeByConstructor(attrs.StatusStateAttribute);
    };
    const onDock = () => {
        const bat = robot.state.getFirstMatchingAttributeByConstructor(attrs.BatteryStateAttribute);
        const st = status();
        return bat && bat.flag !== attrs.BatteryStateAttribute.FLAG.DISCHARGING &&
            st && st.value !== attrs.StatusStateAttribute.VALUE.CLEANING &&
            st.value !== attrs.StatusStateAttribute.VALUE.RETURNING;
    };
    const fail = (stage, why) => {
        console.log(`FAIL ${stage}: ${why}`);
        clearTimeout(robot.mapPollTimeout);
        process.exit(1);
    };
    const poll = async () => {
        await robot.pollState();
        await robot.executeMapPoll();
        stats = await robot.capabilities.CurrentStatisticsCapability.getStatistics();
        if (check && status()?.error) {
            fail("error", status().error.message);
        }
    };
    let stats = [];
    const show = (label) => {
        const st = robot.state.getFirstMatchingAttributeByConstructor(attrs.StatusStateAttribute);
        const bat = robot.state.getFirstMatchingAttributeByConstructor(attrs.BatteryStateAttribute);
        const map = robot.state.map ?? { layers: [], entities: [] };
        const segs = map.layers.filter(l => {
            return l.type === "segment";
        });
        const robotEnt = map.entities.find(e => {
            return e.type === "robot_position";
        });
        console.log(JSON.stringify({
            t: label,
            status: st && `${st.value}${st.flag && st.flag !== "none" ? "/" + st.flag : ""}`,
            error: st?.error?.message,
            battery: bat && `${bat.level}% ${bat.flag}`,
            stats: stats.map(p => {
                return `${p.type}=${p.value}`;
            }).join(" "),
            segments: segs.map(s => {
                return `${s.metaData.segmentId}:${s.metaData.area}`;
            }).join(" "),
            robot: robotEnt && robotEnt.points.join(","),
            floor: map.layers.filter(l => {
                return l.type === "floor";
            }).map(l => {
                return l.metaData.area;
            }).join(" ")
        }));
    };

    await poll();
    show("start");
    if (check) {
        if (!onDock()) {
            fail("start", "not on the dock");
        }
        if (!(robot.state.map?.layers ?? []).some(l => {
            return l.type === "segment" && String(l.metaData.segmentId) === roomArg;
        })) {
            fail("start", `no segment ${roomArg} on the map`);
        }
    }

    await robot.capabilities.MapSegmentationCapability.executeSegmentAction([{ id: roomArg }]);
    let cleaned = false;
    const end = Date.now() + secs * 1000;
    while (Date.now() < end) {
        await sleep(check ? 5000 : 15000);
        await poll();
        cleaned = cleaned || status()?.value === attrs.StatusStateAttribute.VALUE.CLEANING;
        show(`${Math.round(secs - (end - Date.now()) / 1000)}s`);
    }
    if (check && !cleaned) {
        fail("clean", `never cleaning in ${secs} s`);
    }
    if (check && !["time", "area"].every(t => {
        return stats.some(p => {
            return p.type === t && p.value > 0;
        });
    })) {
        fail("stats", `no cleaned time and area: ${JSON.stringify(stats)}`);
    }
    await robot.capabilities.BasicControlCapability.home().catch(e => {
        if (check) {
            fail("home", e.message);
        }
        console.log("home:", e.message);
    });
    if (check) {
        const t0 = Date.now();
        await poll();
        while (!onDock()) {
            if (Date.now() - t0 > dockSecs * 1000) {
                fail("dock", `not back on the dock in ${dockSecs} s`);
            }
            await sleep(5000);
            await poll();
        }
        show("docked");
        console.log("PASS");
    }
    clearTimeout(robot.mapPollTimeout);
}

main().then(() => {
    process.exit(0);
}, e => {
    console.error(e);
    process.exit(1);
});
