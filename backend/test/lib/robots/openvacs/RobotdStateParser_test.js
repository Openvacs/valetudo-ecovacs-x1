const assert = require("node:assert");
const RobotdStateParser = require("../../../../lib/robots/openvacs/RobotdStateParser.ts");
const { test } = require("node:test");

test("non-object input returns null", () => {
    assert.strictEqual(RobotdStateParser.PARSE(null), null);
    assert.strictEqual(RobotdStateParser.PARSE(undefined), null);
    assert.strictEqual(RobotdStateParser.PARSE("state"), null);
    assert.strictEqual(RobotdStateParser.PARSE(42), null);
    assert.strictEqual(RobotdStateParser.PARSE([]), null);
});

test("empty object produces idle status with defaults", () => {
    const status = RobotdStateParser.PARSE({});

    assert.deepStrictEqual(status, {
        battery: null,
        charging: false,
        onCharger: false,
        status: "idle",
        flag: "none",
        service: null,
        lost: false,
        error: null,
        errorDetails: null,
        coveragePct: null,
        areaM2: null,
        timeS: null,
        pose: null,
    });
});

test("battery is rounded and range-checked", () => {
    assert.strictEqual(RobotdStateParser.PARSE({ battery_pct: 50.4 }).battery, 50);
    assert.strictEqual(RobotdStateParser.PARSE({ battery_pct: 50.5 }).battery, 51);
    assert.strictEqual(RobotdStateParser.PARSE({ battery_pct: 0 }).battery, 0);
    assert.strictEqual(RobotdStateParser.PARSE({ battery_pct: 100 }).battery, 100);
    assert.strictEqual(RobotdStateParser.PARSE({ battery_pct: 99.999 }).battery, 100);

    assert.strictEqual(RobotdStateParser.PARSE({ battery_pct: null }).battery, null);
    assert.strictEqual(RobotdStateParser.PARSE({ battery_pct: undefined }).battery, null);
    assert.strictEqual(RobotdStateParser.PARSE({ battery_pct: NaN }).battery, null);
    assert.strictEqual(RobotdStateParser.PARSE({ battery_pct: Infinity }).battery, null);
    assert.strictEqual(RobotdStateParser.PARSE({ battery_pct: -1 }).battery, null);
    assert.strictEqual(RobotdStateParser.PARSE({ battery_pct: 101 }).battery, null);
    assert.strictEqual(RobotdStateParser.PARSE({ battery_pct: "50" }).battery, null);
});

test("charging and onCharger are strict booleans", () => {
    const status = RobotdStateParser.PARSE({
        charging: true,
        on_charger: true,
    });

    assert.strictEqual(status.charging, true);
    assert.strictEqual(status.onCharger, true);

    const status2 = RobotdStateParser.PARSE({
        charging: false,
        on_charger: false,
    });

    assert.strictEqual(status2.charging, false);
    assert.strictEqual(status2.onCharger, false);

    const status3 = RobotdStateParser.PARSE({
        charging: null,
        on_charger: null,
    });

    assert.strictEqual(status3.charging, false);
    assert.strictEqual(status3.onCharger, false);
});

test("clean error status", () => {
    const status = RobotdStateParser.PARSE({
        clean: {
            state: "error",
            error: "obstacle detected",
        },
    });

    assert.strictEqual(status.status, "error");
    assert.strictEqual(status.error, "obstacle detected");
    assert.strictEqual(status.flag, "none");
});

test("clean error status with missing error", () => {
    const status = RobotdStateParser.PARSE({
        clean: {
            state: "error",
        },
    });

    assert.strictEqual(status.status, "error");
    assert.strictEqual(status.error, "unknown error");
});

test("clean error status with null error", () => {
    const status = RobotdStateParser.PARSE({
        clean: {
            state: "error",
            error: null,
        },
    });

    assert.strictEqual(status.status, "error");
    assert.strictEqual(status.error, "unknown error");
});

test("paused status sets resumable flag", () => {
    const status = RobotdStateParser.PARSE({
        clean: {
            state: "paused",
            room: 3,
        },
    });

    assert.strictEqual(status.status, "paused");
    assert.strictEqual(status.flag, "resumable");
});

test("cleaning states produce cleaning status", () => {
    for (const state of ["undock", "travel", "cover"]) {
        const status = RobotdStateParser.PARSE({
            clean: {
                state: state,
                room: 2,
                coverage_pct: 42.5,
            },
        });

        assert.strictEqual(status.status, "cleaning");
        assert.strictEqual(status.flag, "segment");
        assert.strictEqual(status.coveragePct, 42.5);
    }
});

test("cleaning without room does not set segment flag", () => {
    const status = RobotdStateParser.PARSE({
        clean: {
            state: "travel",
            room: null,
        },
    });

    assert.strictEqual(status.status, "cleaning");
    assert.strictEqual(status.flag, "none");
});

test("returning states produce returning status", () => {
    for (const state of ["return", "dock"]) {
        const status = RobotdStateParser.PARSE({
            clean: {
                state: state,
                room: 1,
            },
        });

        assert.strictEqual(status.status, "returning");
        assert.strictEqual(status.flag, "segment");
    }
});

test("manual control from motion.drive", () => {
    const status = RobotdStateParser.PARSE({
        motion: {
            drive: [10, -10],
        },
    });

    assert.strictEqual(status.status, "manual_control");
    assert.strictEqual(status.flag, "none");
});

test("manual control from empty motion.drive array", () => {
    const status = RobotdStateParser.PARSE({
        motion: {
            drive: [],
        },
    });

    assert.strictEqual(status.status, "manual_control");
});

test("manual control overrides docked clean state", () => {
    const status = RobotdStateParser.PARSE({
        clean: {
            state: "docked",
        },
        motion: {
            drive: [0, 0],
        },
    });

    assert.strictEqual(status.status, "manual_control");
});

test("moving from motion.auto", () => {
    const status = RobotdStateParser.PARSE({
        motion: {
            auto: "undock",
        },
    });

    assert.strictEqual(status.status, "moving");
    assert.strictEqual(status.flag, "none");
});

test("empty motion.auto does not produce moving", () => {
    const status = RobotdStateParser.PARSE({
        motion: {
            auto: "",
        },
    });

    assert.strictEqual(status.status, "idle");
});

test("motion.auto null does not produce moving", () => {
    const status = RobotdStateParser.PARSE({
        motion: {
            auto: null,
        },
    });

    assert.strictEqual(status.status, "idle");
});

test("docked status from clean.state service", () => {
    const status = RobotdStateParser.PARSE({
        clean: {
            state: "service",
        },
    });

    assert.strictEqual(status.status, "docked");
    assert.strictEqual(status.flag, "resumable");
});

test("docked status from clean.state docked", () => {
    const status = RobotdStateParser.PARSE({
        clean: {
            state: "docked",
        },
    });

    assert.strictEqual(status.status, "docked");
    assert.strictEqual(status.flag, "none");
});

test("docked status from on_charger true", () => {
    const status = RobotdStateParser.PARSE({
        on_charger: true,
    });

    assert.strictEqual(status.status, "docked");
    assert.strictEqual(status.flag, "none");
});

test("idle status when no matching rule", () => {
    const status = RobotdStateParser.PARSE({
        clean: {
            state: "idle",
        },
    });

    assert.strictEqual(status.status, "idle");
    assert.strictEqual(status.flag, "none");
});

test("coveragePct is parsed when finite", () => {
    const status = RobotdStateParser.PARSE({
        clean: {
            state: "travel",
            coverage_pct: 73.2,
        },
    });

    assert.strictEqual(status.coveragePct, 73.2);
});

test("coveragePct is null when missing or non-finite", () => {
    assert.strictEqual(
        RobotdStateParser.PARSE({
            clean: {
                state: "travel",
            },
        }).coveragePct,
        null
    );

    assert.strictEqual(
        RobotdStateParser.PARSE({
            clean: {
                state: "travel",
                coverage_pct: NaN,
            },
        }).coveragePct,
        null
    );

    assert.strictEqual(
        RobotdStateParser.PARSE({
            clean: {
                state: "travel",
                coverage_pct: Infinity,
            },
        }).coveragePct,
        null
    );
});

test("areaM2 and timeS are parsed when finite and not negative", () => {
    const status = RobotdStateParser.PARSE({
        clean: { state: "cover", area_m2: 12.34, time_s: 600 },
    });
    assert.strictEqual(status.areaM2, 12.34);
    assert.strictEqual(status.timeS, 600);

    for (const bad of [undefined, null, "5", NaN, Infinity, -1]) {
        const s = RobotdStateParser.PARSE({ clean: { state: "cover", area_m2: bad, time_s: bad } });
        assert.strictEqual(s.areaM2, null);
        assert.strictEqual(s.timeS, null);
    }
    assert.strictEqual(RobotdStateParser.PARSE({ area_m2: 3, time_s: 3 }).areaM2, null);
});

test("pose is parsed when x, y, th are finite", () => {
    const status = RobotdStateParser.PARSE({
        pose: {
            x: 100,
            y: 200,
            th: 1.5,
            age_ms: 123,
            matched: true,
        },
    });

    assert.deepStrictEqual(status.pose, {
        x: 100,
        y: 200,
        th: 1.5,
    });
});

test("pose is null when any coordinate is missing or non-finite", () => {
    assert.strictEqual(
        RobotdStateParser.PARSE({
            pose: {
                x: 100,
                y: 200,
            },
        }).pose,
        null
    );

    assert.strictEqual(
        RobotdStateParser.PARSE({
            pose: {
                x: 100,
                y: 200,
                th: NaN,
            },
        }).pose,
        null
    );

    assert.strictEqual(
        RobotdStateParser.PARSE({
            pose: null,
        }).pose,
        null
    );
});

test("unknown fields are ignored", () => {
    const status = RobotdStateParser.PARSE({
        battery_pct: 80,
        clean: {
            state: "travel",
            room: 4,
            coverage_pct: 10,
            reason: "unknown",
        },
        unknown: "ignored",
    });

    assert.strictEqual(status.status, "cleaning");
    assert.strictEqual(status.flag, "segment");
    assert.strictEqual(status.battery, 80);
});

test("clean error carries typed details", () => {
    const status = RobotdStateParser.PARSE({
        clean: { state: "error", error: "lost: put me on the dock" },
        motion: { hazard: "cliff" },
    });

    assert.strictEqual(status.status, "error");
    assert.strictEqual(status.error, "lost: put me on the dock");
    assert.strictEqual(status.errorDetails.code, "lost");
    assert.strictEqual(status.errorDetails.subsystem, "navigation");
});

test("hazard on a paused clean is a resumable error", () => {
    const status = RobotdStateParser.PARSE({
        clean: { state: "paused" },
        motion: { hazard: "wheel drop" },
    });

    assert.strictEqual(status.status, "error");
    assert.strictEqual(status.flag, "resumable");
    assert.strictEqual(status.error, "wheel drop");
    assert.strictEqual(status.errorDetails.code, "wheel_drop");
});

test("latched hazard while idle is an error without a flag", () => {
    const status = RobotdStateParser.PARSE({
        clean: { state: "idle" },
        motion: { hazard: "bump" },
    });

    assert.strictEqual(status.status, "error");
    assert.strictEqual(status.flag, "none");
    assert.strictEqual(status.errorDetails.code, "bumper");
});

test("a start-up stale attitude latch that is no longer live is not an error", () => {
    const status = RobotdStateParser.PARSE({
        clean: { state: "idle" },
        motion: { hazard: "stale attitude", hazard_now: null },
    });

    assert.strictEqual(status.status, "idle");
    assert.strictEqual(status.error, null);
});

test("a live stale attitude, or one from a robotd without hazard_now, is an error", () => {
    for (const motion of [{ hazard: "stale attitude", hazard_now: "stale attitude" }, { hazard: "stale attitude" }]) {
        const status = RobotdStateParser.PARSE({ clean: { state: "idle" }, motion: motion });

        assert.strictEqual(status.status, "error", JSON.stringify(motion));
        assert.strictEqual(status.errorDetails.code, "tilt_sensor_silent");
    }
});

test("other latched hazards stay errors once no longer live", () => {
    const status = RobotdStateParser.PARSE({
        clean: { state: "paused" },
        motion: { hazard: "wheel drop", hazard_now: null },
    });

    assert.strictEqual(status.status, "error");
    assert.strictEqual(status.flag, "resumable");
    assert.strictEqual(status.errorDetails.code, "wheel_drop");
});

test("hazard does not override cleaning, returning or docked", () => {
    for (const [state, expected] of [["cover", "cleaning"], ["return", "returning"], ["docked", "docked"]]) {
        const status = RobotdStateParser.PARSE({
            clean: { state: state },
            motion: { hazard: "tilt roll 3 pitch 9" },
        });

        assert.strictEqual(status.status, expected, state);
        assert.strictEqual(status.error, null, state);
        assert.strictEqual(status.errorDetails, null, state);
    }
});

test("lost off the dock while idle or paused is a lost error", () => {
    for (const [state, flag] of [["idle", "none"], ["paused", "resumable"]]) {
        const status = RobotdStateParser.PARSE({ clean: { state: state }, map: { lost: true } });

        assert.strictEqual(status.lost, true, state);
        assert.strictEqual(status.status, "error", state);
        assert.strictEqual(status.flag, flag, state);
        assert.strictEqual(status.errorDetails.code, "lost", state);
        assert.strictEqual(status.errorDetails.subsystem, "navigation", state);
    }
});

test("lost does not override a moving clean, the dock or a hazard", () => {
    for (const [state, expected] of [["cover", "cleaning"], ["return", "returning"]]) {
        const status = RobotdStateParser.PARSE({ clean: { state: state }, map: { lost: true } });

        assert.strictEqual(status.status, expected, state);
        assert.strictEqual(status.errorDetails, null, state);
    }

    const docked = RobotdStateParser.PARSE({ clean: { state: "idle" }, map: { lost: true }, on_charger: true });
    assert.strictEqual(docked.lost, false);
    assert.strictEqual(docked.status, "docked");

    const lifted = RobotdStateParser.PARSE({
        clean: { state: "paused" },
        motion: { hazard: "wheel drop" },
        map: { lost: true },
    });
    assert.strictEqual(lifted.errorDetails.code, "wheel_drop");
});

test("map.lost must be true to count", () => {
    for (const lost of [false, 1, "true", null, undefined]) {
        const status = RobotdStateParser.PARSE({ clean: { state: "idle" }, map: { lost: lost } });

        assert.strictEqual(status.lost, false);
        assert.strictEqual(status.status, "idle");
    }
    for (const map of [true, null, [], "lost"]) {
        assert.strictEqual(RobotdStateParser.PARSE({ clean: { state: "idle" }, map: map }).lost, false);
    }
});

test("empty or non-string hazard is ignored", () => {
    for (const hazard of ["", 3, null, undefined]) {
        const status = RobotdStateParser.PARSE({
            clean: { state: "paused" },
            motion: { hazard: hazard },
        });

        assert.strictEqual(status.status, "paused");
        assert.strictEqual(status.errorDetails, null);
    }
});

test("a service trip is docked but resumable, with its reason", () => {
    const status = RobotdStateParser.PARSE({
        charging: true,
        clean: { state: "service", service: "recharge", room: 2 },
    });

    assert.strictEqual(status.status, "docked");
    assert.strictEqual(status.flag, "resumable");
    assert.strictEqual(status.service, "recharge");
});

test("a service trip is docked even though the clean still holds the motion slot", () => {
    // robotd as seen in the sim mid-recharge: the clean keeps motion.auto while on the dock
    const status = RobotdStateParser.PARSE({
        on_charger: true,
        charging: true,
        clean: { state: "service", service: "recharge", room: 1 },
        motion: { enabled: true, hazard: null, drive: null, auto: "clean cover", hazard_now: null },
    });

    assert.strictEqual(status.status, "docked");
    assert.strictEqual(status.flag, "resumable");
    assert.strictEqual(status.service, "recharge");
});

test("a service trip without a reason is still resumable", () => {
    const status = RobotdStateParser.PARSE({ clean: { state: "service", service: null } });

    assert.strictEqual(status.status, "docked");
    assert.strictEqual(status.flag, "resumable");
    assert.strictEqual(status.service, null);
});

test("a plain dock is not resumable and has no service", () => {
    const status = RobotdStateParser.PARSE({ clean: { state: "docked", service: "recharge" } });

    assert.strictEqual(status.status, "docked");
    assert.strictEqual(status.flag, "none");
    assert.strictEqual(status.service, null);
});
