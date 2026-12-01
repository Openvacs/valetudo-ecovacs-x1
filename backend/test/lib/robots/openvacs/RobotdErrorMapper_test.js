const assert = require("node:assert");
const RobotdErrorMapper = require("../../../../lib/robots/openvacs/RobotdErrorMapper.ts");
const ValetudoRobotError = require("../../../../lib/entities/core/ValetudoRobotError");
const { test } = require("node:test");

const KINDS = Object.values(ValetudoRobotError.SEVERITY_KIND);
const LEVELS = Object.values(ValetudoRobotError.SEVERITY_LEVEL);
const SUBSYSTEMS = Object.values(ValetudoRobotError.SUBSYSTEM);

function assertValid(e, raw) {
    assert.ok(KINDS.includes(e.kind), e.kind);
    assert.ok(LEVELS.includes(e.level), e.level);
    assert.ok(SUBSYSTEMS.includes(e.subsystem), e.subsystem);
    assert.ok(e.message.length > 0);
    assert.strictEqual(e.raw, raw);
}

test("dock failures map to the dock subsystem by variant", () => {
    const cases = {
        "dock: NoSignal: reversed 55 of 500 mm in 1.5 s, retries 0, ir 00/00, on_charger false": "dock_no_signal",
        "dock: Lost: ir lost at 120 mm": "dock_lost",
        "dock: Overrun: 40 mm past": "dock_overrun",
        "dock: Timeout: 90 s": "dock_timeout",
        "dock: LeftCharger: contacts open": "dock_left_charger",
        "dock: Wobble: future variant": "dock_failed",
    };
    for (const [raw, code] of Object.entries(cases)) {
        const e = RobotdErrorMapper.FROM_CLEAN_ERROR(raw);
        assert.strictEqual(e.code, code, raw);
        assert.strictEqual(e.subsystem, ValetudoRobotError.SUBSYSTEM.DOCK);
        assert.strictEqual(e.kind, ValetudoRobotError.SEVERITY_KIND.TRANSIENT);
        assert.strictEqual(e.level, ValetudoRobotError.SEVERITY_LEVEL.ERROR);
        assertValid(e, raw);
    }
});

test("lost, return stall and stuck map to navigation", () => {
    const cases = {
        "lost: put me on the dock": "lost",
        "return: stuck, no progress to the dock": "return_stalled",
        "return: no route; stuck, please help": "stuck",
        "travel: too many replans; stuck, please help": "stuck",
    };
    for (const [raw, code] of Object.entries(cases)) {
        const e = RobotdErrorMapper.FROM_CLEAN_ERROR(raw);
        assert.strictEqual(e.code, code, raw);
        assert.strictEqual(e.subsystem, ValetudoRobotError.SUBSYSTEM.NAVIGATION);
        assertValid(e, raw);
    }
});

test("unknown clean errors keep robotd's text", () => {
    const e = RobotdErrorMapper.FROM_CLEAN_ERROR("obstacle detected");
    assert.strictEqual(e.code, "unknown");
    assert.strictEqual(e.subsystem, ValetudoRobotError.SUBSYSTEM.UNKNOWN);
    assert.strictEqual(e.message, "obstacle detected");
    assertValid(e, "obstacle detected");
});

test("hazards map by name", () => {
    const cases = {
        "wheel drop": ["wheel_drop", ValetudoRobotError.SUBSYSTEM.MOTORS],
        "cliff": ["cliff", ValetudoRobotError.SUBSYSTEM.SENSORS],
        "bump": ["bumper", ValetudoRobotError.SUBSYSTEM.SENSORS],
        "tilt roll 12 pitch -3": ["tilted", ValetudoRobotError.SUBSYSTEM.SENSORS],
        "stale attitude": ["tilt_sensor_silent", ValetudoRobotError.SUBSYSTEM.SENSORS],
        "switch 0a": ["switch_0a", ValetudoRobotError.SUBSYSTEM.SENSORS],
        "something new": ["hazard", ValetudoRobotError.SUBSYSTEM.UNKNOWN],
    };
    for (const [raw, [code, subsystem]] of Object.entries(cases)) {
        const e = RobotdErrorMapper.FROM_HAZARD(raw);
        assert.strictEqual(e.code, code, raw);
        assert.strictEqual(e.subsystem, subsystem, raw);
        assertValid(e, raw);
    }
});
