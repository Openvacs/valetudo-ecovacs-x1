/* eslint-disable no-console -- a command-line dev tool: its output is the point */
/*
 * Drive Valetudo's openvacs robot against robotd running on the simulator
 * (openvacs robotd/scripts/sim-e2e.sh): state, map, room segments, then a room clean,
 * printing what Valetudo shows. Dev tool, not part of the build; nothing touches a real robot.
 *
 *   node tools/openvacs-sim-check.js SOCKET DIR [ROOM] [SECS]
 *
 * SOCKET is robotd's socket path, or tcp:HOST:PORT when it is forwarded (e.g. from WSL).
 * DIR holds live.pgm and rooms.pgm. ROOM (default 1) is cleaned for SECS (default 240).
 */
const net = require("node:net");
const path = require("node:path");

const [socketArg, dir, roomArg = "1", secsArg = "240"] = process.argv.slice(2);
if (!socketArg || !dir) {
    console.error("usage: node tools/openvacs-sim-check.js SOCKET DIR [ROOM] [SECS]");
    process.exit(2);
}
const secs = Number(secsArg);
if (!Number.isFinite(secs) || secs < 0) {
    console.error(`SECS must be a number of seconds, not ${secsArg}`);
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

    await robot.pollState();
    await robot.executeMapPoll();
    show("start");

    await robot.capabilities.MapSegmentationCapability.executeSegmentAction([{ id: roomArg }]);
    const end = Date.now() + secs * 1000;
    while (Date.now() < end) {
        await sleep(15000);
        await robot.pollState();
        await robot.executeMapPoll();
        show(`${Math.round(secs - (end - Date.now()) / 1000)}s`);
    }
    await robot.capabilities.BasicControlCapability.home().catch(e => {
        console.log("home:", e.message);
    });
    clearTimeout(robot.mapPollTimeout);
}

main().then(() => {
    process.exit(0);
}, e => {
    console.error(e);
    process.exit(1);
});
