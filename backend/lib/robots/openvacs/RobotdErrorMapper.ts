/**
 * Turns robotd's error strings (`clean.error`) and safety hazards (`motion.hazard`) into the
 * fields of a ValetudoRobotError. Pure: no Valetudo imports, so it can be tested on its own.
 * The values are the strings of ValetudoRobotError's SEVERITY_KIND, SEVERITY_LEVEL and SUBSYSTEM.
 */
interface RobotdError {
    /** stable code for automations, e.g. "dock_no_signal" */
    code: string;
    subsystem: "core" | "power" | "sensors" | "motors" | "navigation" | "dock" | "unknown";
    kind: "transient" | "permanent" | "unknown";
    level: "info" | "warning" | "error" | "unknown";
    /** what to tell the user */
    message: string;
    /** robotd's own string, kept as the vendor error code */
    raw: string;
}

/** `dock::Fail` variants, as robotd prints them in "dock: <Fail>: <detail>". */
const DOCK_FAILS: Record<string, [string, string]> = {
    NoSignal: ["dock_no_signal", "Can't find the dock's signal. Check that nothing blocks the dock, then send the robot home."],
    Lost: ["dock_lost", "Lost the dock's signal while docking. Check that nothing blocks the dock, then send the robot home."],
    Overrun: ["dock_overrun", "Drove past the charging contacts while docking. Check that the dock sits flat against the wall."],
    Timeout: ["dock_timeout", "Docking took too long. Check the area around the dock, then send the robot home."],
    LeftCharger: ["dock_left_charger", "Slipped off the charging contacts. Check that the dock sits flat against the wall."],
};

class RobotdErrorMapper {
    /**
     * @param raw robotd's `clean.error`
     */
    static FROM_CLEAN_ERROR(raw: string): RobotdError {
        const dock = /^dock: (\w+)/.exec(raw);
        if (dock) {
            const known = DOCK_FAILS[dock[1]];
            return {
                code: known ? known[0] : "dock_failed",
                subsystem: "dock",
                kind: "transient",
                level: "error",
                message: known ? known[1] : "Docking failed. Check the area around the dock, then send the robot home.",
                raw: raw,
            };
        }
        if (raw.startsWith("lost:")) {
            return {
                code: "lost",
                subsystem: "navigation",
                kind: "transient",
                level: "error",
                message: "The robot lost track of where it is. Put it on the dock.",
                raw: raw,
            };
        }
        if (raw.startsWith("return:") && raw.includes("no progress")) {
            return {
                code: "return_stalled",
                subsystem: "navigation",
                kind: "transient",
                level: "error",
                message: "Stopped making progress towards the dock. Free the robot or put it on the dock.",
                raw: raw,
            };
        }
        if (raw.includes("stuck")) {
            return {
                code: "stuck",
                subsystem: "navigation",
                kind: "transient",
                level: "error",
                message: "Stuck and can't find a way on. Free the robot, then start it again.",
                raw: raw,
            };
        }
        return {
            code: "unknown",
            subsystem: "unknown",
            kind: "unknown",
            level: "error",
            message: raw.length > 0 ? raw : "Unknown error",
            raw: raw,
        };
    }

    /**
     * @param hazard robotd's `motion.hazard` (see `hazard_name` in robotd's motion.rs)
     */
    static FROM_HAZARD(hazard: string): RobotdError {
        const sensor = (code: string, message: string): RobotdError => {
            return { code: code, subsystem: "sensors", kind: "transient", level: "error", message: message, raw: hazard };
        };

        if (hazard === "wheel drop") {
            return {
                code: "wheel_drop",
                subsystem: "motors",
                kind: "transient",
                level: "error",
                message: "A wheel lost contact with the floor. Put the robot back on the floor.",
                raw: hazard,
            };
        }
        if (hazard === "cliff") {
            return sensor("cliff", "A cliff sensor triggered. Move the robot away from the edge or wipe the cliff sensors.");
        }
        if (hazard === "bump") {
            return sensor("bumper", "The bumper is stuck pressed. Free the bumper.");
        }
        if (hazard.startsWith("tilt")) {
            return sensor("tilted", "The robot is tilted. Put it on a flat floor.");
        }
        if (hazard === "stale attitude") {
            return {
                code: "tilt_sensor_silent",
                subsystem: "sensors",
                kind: "unknown",
                level: "error",
                message: "The tilt sensor stopped reporting, so the robot won't move.",
                raw: hazard,
            };
        }
        const sw = /^switch ([0-9a-f]+)$/.exec(hazard);
        if (sw) {
            return sensor(`switch_${sw[1]}`, `Safety switch ${sw[1]} triggered.`);
        }
        return {
            code: "hazard",
            subsystem: "unknown",
            kind: "unknown",
            level: "error",
            message: `Safety stop: ${hazard}`,
            raw: hazard,
        };
    }
}

module.exports = RobotdErrorMapper;
