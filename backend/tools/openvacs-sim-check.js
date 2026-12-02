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
 * Locate must reach robotd: accepted, or refused with "voice off" in the sim (no prompts).
 *
 * SCENARIO (with --check; default basic) adds what Valetudo must show for a fault, injected
 * through DIR/sim.ctl, so DIR must be the sim's own directory (from Windows,
 * \\wsl.localhost\DISTRO\tmp\...):
 *   lift      wheel drop mid-clean: error wheel_drop (motors), resumable, Start refused while
 *             lifted; set down, Start resumes the clean
 *   lost      two-room world (SIM_WORLD=two-rooms), ROBOTD_ARGS="--lost-call": lifted and set down in ground the map never
 *             saw: once Start has cleared the wheel drop, error lost (navigation), resumable,
 *             Start refused; put on the dock, Home docks it with no error
 *   recharge  two-room world, ROBOTD_ARGS="--recharge-resume 60",
 *             SIMBRIDGE_ARGS="--charge-rate 1" (slow enough to see it docked): a low battery mid-clean shows docked/resumable
 *             with Start refused, then cleaning again
 * Start the sim for the scenario with openvacs robotd/scripts/sim-e2e.sh (SIM_TCP when Valetudo
 * runs outside WSL), its output in DIR/sim.log for `lost`.
 */
const fs = require("node:fs");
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

const scenario = process.env.SCENARIO ?? "basic";
if (!["basic", "lift", "lost", "recharge"].includes(scenario) || (!check && scenario !== "basic")) {
    console.error(`SCENARIO ${scenario}: one of basic lift lost recharge, and only with --check`);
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
    // A fault scenario expects errors; anywhere else an error fails the check at once.
    let errorsOk = false;
    const poll = async () => {
        await robot.pollState();
        // robotd rewrites the PGMs while the robot moves, so a read can catch one half written:
        // keep the last map and take the next one.
        await robot.executeMapPoll().catch(e => {
            console.log(`map poll: ${e.message} (kept the last map)`);
        });
        stats = await robot.capabilities.CurrentStatisticsCapability.getStatistics();
        if (check && !errorsOk && status()?.error) {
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
            error: st?.error && `${st.error.subsystem}: ${st.error.message} (${st.error.vendorErrorCode})`,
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

    const hasRoom = () => {
        return (robot.state.map?.layers ?? []).some(l => {
            return l.type === "segment" && String(l.metaData.segmentId) === roomArg;
        });
    };
    await poll();
    // robotd's live map starts empty and fills in as the first scans arrive: give it a minute,
    // as the openvacs sim check does.
    for (let i = 0; check && i < 60 && !hasRoom(); i++) {
        await sleep(1000);
        await poll();
    }
    show("start");
    if (check) {
        if (!onDock()) {
            fail("start", "not on the dock");
        }
        if (!hasRoom()) {
            fail("start", `no segment ${roomArg} on the map`);
        }
    }

    if (check) {
        // The simulator has no voice prompts or speaker, so robotd refuses locate with its own
        // "voice off" reply: that still shows the command made it from Valetudo to robotd.
        const voiceOff = await robot.capabilities.LocateCapability.locate().then(() => {
            return false;
        }, e => {
            if (/voice off/.test(e.message)) {
                return true;
            }
            fail("locate", e.message);
        });
        console.log(voiceOff ? "ok locate: reached robotd (voice off in the sim)" : "ok locate");
    }
    if (scenario !== "basic") {
        await faultScenario(robot, {
            attrs: attrs, status: status, onDock: onDock, fail: fail, poll: poll, show: show,
            setErrorsOk: (v) => {
                errorsOk = v;
            }
        });
        clearTimeout(robot.mapPollTimeout);
        return;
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

/**
 * Inject a fault: simbridge applies DIR/sim.ctl within ~0.1 s and removes it.
 * @param {string} line a sim.ctl command
 * @param {(stage: string, why: string) => void} fail
 */
async function sim(line, fail) {
    const ctl = path.join(dir, "sim.ctl");
    fs.writeFileSync(ctl + ".tmp", line + "\n");
    fs.renameSync(ctl + ".tmp", ctl);
    for (let i = 0; i < 50; i++) {
        if (!fs.existsSync(ctl)) {
            return;
        }
        await sleep(100);
    }
    fail("sim", `${JSON.stringify(line)} not picked up`);
}

/** Placements simbridge logged so far, to see whether a `place` took (not in collision). */
function placed() {
    return fs.readFileSync(path.join(dir, "sim.log"), "utf8").split("\n").filter(l => {
        return l.startsWith("simbridge: placed at");
    }).length;
}

/**
 * Resolves true when the promise resolves, false when it rejects.
 * @param {Promise<any>} promise
 */
function accepted(promise) {
    return promise.then(() => {
        return true;
    }, () => {
        return false;
    });
}

async function faultScenario(robot, { attrs, status, onDock, fail, poll, show, setErrorsOk }) {
    const S = attrs.StatusStateAttribute;
    const control = robot.capabilities.BasicControlCapability;
    const until = async (stage, secs, ok, what) => {
        const end = Date.now() + secs * 1000;
        for (;;) {
            await poll();
            if (ok()) {
                return;
            }
            if (Date.now() > end) {
                show(stage);
                fail(stage, `${what} not seen in ${secs} s`);
            }
            await sleep(1000);
        }
    };
    const isError = (vendor, subsystem) => {
        const st = status();
        return st?.value === S.VALUE.ERROR && st.flag === S.FLAG.RESUMABLE &&
            st.error?.vendorErrorCode === vendor && st.error.subsystem === subsystem;
    };
    const isLost = () => {
        return isError("lost: put me on the dock", "navigation");
    };
    const cleaning = () => {
        return status()?.value === S.VALUE.CLEANING;
    };
    const refused = async (stage) => {
        if (await accepted(control.start())) {
            fail(stage, "Start accepted");
        }
    };
    // settleSecs: just after the robot is set on the dock, robotd briefly refuses `home` while the
    // wheels still read dropped or it relocalises; retry those two refusals, like a person would.
    const docked = async (stage, settleSecs = 0) => {
        const end = Date.now() + settleSecs * 1000;
        for (;;) {
            const err = await control.home().then(() => {
                return null;
            }, e => {
                return e;
            });
            if (err === null) {
                break;
            }
            if (Date.now() >= end || !/hazard: wheel drop|finding my position/.test(err.message)) {
                fail(stage, `Home: ${err.message}`);
            }
            await sleep(1000);
        }
        await until(stage, dockSecs, () => {
            return onDock() && !status()?.error;
        }, "on the dock, charging, no error");
        show(stage);
        console.log(`ok ${stage}: Home, back on the dock charging`);
    };

    if (scenario === "recharge") {
        await robot.capabilities.MapSegmentationCapability.executeSegmentAction([{ id: "1" }, { id: "2" }]);
        await until("clean", 120, cleaning, "cleaning");
        console.log("ok clean: cleaning rooms 1 and 2");
        await sim("battery 15", fail);
        await until("recharge", dockSecs, () => {
            return status()?.value === S.VALUE.DOCKED && status().flag === S.FLAG.RESUMABLE;
        }, "docked/resumable");
        show("recharge");
        await refused("recharge");
        console.log("ok recharge: docked/resumable mid-clean, Start refused");
        await until("carry on", 300, cleaning, "cleaning again");
        console.log("ok carry on: cleaning again after charging");
        await docked("dock");
        console.log("PASS");
        return;
    }

    await robot.capabilities.MapSegmentationCapability.executeSegmentAction([{ id: roomArg }]);
    await until("clean", 120, cleaning, "cleaning");
    console.log(`ok clean: room ${roomArg}`);
    await sleep(scenario === "lost" ? 10000 : 5000);
    setErrorsOk(true);
    await sim("lift", fail);
    await until("lift", 15, () => {
        return isError("wheel drop", "motors");
    }, "error wheel drop (motors), resumable");
    show("lift");
    await refused("lift");
    console.log("ok lift: error wheel_drop (motors), resumable, Start refused");

    if (scenario === "lift") {
        await sim("place", fail);
        let resumed = false;
        for (let i = 0; i < 10 && !resumed; i++) { // the latch clears once the sensor reads clear
            resumed = await accepted(control.start());
            if (!resumed) {
                await sleep(1000);
            }
        }
        if (!resumed) {
            fail("resume", "Start refused after set down");
        }
        setErrorsOk(false);
        await until("resume", 120, cleaning, "cleaning again");
        console.log("ok resume: set down, Start, cleaning again");
        await docked("dock");
        console.log("PASS");
        return;
    }

    // lost: held up, the map loses track of the robot (the wheel drop still shows as the error,
    // so read robotd's own flag), then set it down at the first spot the map never saw that is
    // not in collision.
    await until("lifted lost", 15, () => {
        return robot.lastStatus?.lost === true;
    }, "map lost while lifted");
    let spot = null;
    for (const s of ["place 5200,2400,0", "place 5500,600,90", "place 1000,2600,0"]) {
        const n = placed();
        await sim(s, fail);
        await sleep(500);
        if (placed() > n) {
            spot = s;
            break;
        }
    }
    if (spot === null) {
        fail("lost", "no free spot to set it down");
    }
    // Start clears the wheel-drop latch; the resume behind it is refused while lost.
    for (let i = 0; i < 10 && !isLost(); i++) {
        await refused("lost");
        await sleep(1000);
        await poll();
    }
    await until("lost", 15, isLost, "error lost (navigation), resumable");
    for (let i = 0; i < 10; i++) {
        await sleep(1000);
        await poll();
        if (!isLost()) {
            show("lost");
            fail("lost", "the lost error did not hold");
        }
    }
    show("lost");
    await refused("lost");
    console.log(`ok lost: ${spot}, error lost (navigation), resumable, Start refused`);
    await sim("lift", fail);
    await sleep(1500);
    await sim("place 900,800,0", fail);
    await docked("recover", 20); // docked() requires no error at the end
    console.log("PASS");
}

main().then(() => {
    process.exit(0);
}, e => {
    console.error(e);
    process.exit(1);
});
