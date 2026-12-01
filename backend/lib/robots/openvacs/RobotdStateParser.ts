const ErrorMapper = require("./RobotdErrorMapper.ts");

interface RobotdStatus {
    battery: number | null;
    charging: boolean;
    onCharger: boolean;
    status:
        | "error"
        | "docked"
        | "idle"
        | "returning"
        | "cleaning"
        | "paused"
        | "moving"
        | "manual_control";
    flag: "none" | "segment" | "resumable";
    /**
     * the station action robotd docked for mid-clean ("recharge", "bin full", ...), null when
     * none: the clean carries on by itself once it is done
     */
    service: string | null;
    /** the live map lost track of the robot (lifted and carried) and it is off the dock */
    lost: boolean;
    /** robotd's raw error or hazard string */
    error: string | null;
    /** the same, typed for a ValetudoRobotError (see RobotdErrorMapper) */
    errorDetails: {
        code: string;
        subsystem: string;
        kind: string;
        level: string;
        message: string;
        raw: string;
    } | null;
    coveragePct: number | null;
    /** floor swept this clean, m² */
    areaM2: number | null;
    /** time spent moving this clean, s */
    timeS: number | null;
    pose: { x: number; y: number; th: number } | null;
}

function isPlainObject(value: unknown): boolean {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): boolean {
    return typeof value === "number" && Number.isFinite(value);
}

/** robotd's own words for a lost robot (its clean error), so both map to the same code */
const LOST = "lost: put me on the dock";

class RobotdStateParser {
    static PARSE(state: unknown): RobotdStatus | null {
        if (!isPlainObject(state)) {
            return null;
        }

        const clean = isPlainObject((state as any).clean) ? (state as any).clean : null;
        const motion = isPlainObject((state as any).motion) ? (state as any).motion : null;
        const pose = isPlainObject((state as any).pose) ? (state as any).pose : null;

        const batteryPct = (state as any).battery_pct;
        const charging = (state as any).charging === true;
        const onCharger = (state as any).on_charger === true;
        const map = isPlainObject((state as any).map) ? (state as any).map : null;
        const lost = map !== null && map.lost === true && !onCharger;

        let battery: number | null = null;
        if (isFiniteNumber(batteryPct) && batteryPct >= 0 && batteryPct <= 100) {
            battery = Math.round(batteryPct);
        }

        const cleanState = clean ? clean.state : null;

        let status: RobotdStatus["status"];

        if (cleanState === "error") {
            status = "error";
        } else if (cleanState === "paused") {
            status = "paused";
        } else if (
            cleanState === "undock" ||
            cleanState === "travel" ||
            cleanState === "cover"
        ) {
            status = "cleaning";
        } else if (cleanState === "return" || cleanState === "dock") {
            status = "returning";
        } else if (cleanState === "service") {
            // The clean keeps its motion slot (motion.auto) while it waits on the dock, so this
            // comes before the motion checks or a mid-clean recharge would read as "moving".
            status = "docked";
        } else if (motion && Array.isArray(motion.drive)) {
            status = "manual_control";
        } else if (motion && typeof motion.auto === "string" && motion.auto.length > 0) {
            status = "moving";
        } else if (cleanState === "docked" || onCharger) {
            status = "docked";
        } else {
            status = "idle";
        }

        let flag: RobotdStatus["flag"] = "none";

        // A safety hazard (wheel drop, cliff, tilt...) stops the wheels and pauses the clean,
        // and robotd latches it until `clear`. Show it as an error so the UI and MQTT say what
        // happened; a paused clean stays resumable (start clears the latch, then resumes).
        // robotd latches `stale attitude` at start-up, before the first attitude frame, so every
        // fresh boot would show it until the first Start. Once `hazard_now` (newer robotd) says it
        // is no longer live, the latch means nothing: the next motion command clears it.
        const latched = motion && typeof motion.hazard === "string" && motion.hazard.length > 0 ?
            motion.hazard :
            null;
        const hazard = latched === "stale attitude" && motion.hazard_now === null ? null : latched;
        const hazardStops = hazard !== null && (status === "paused" || status === "idle");

        // A service trip (a recharge, a bin) docks mid-clean and carries on afterwards: docked
        // but resumable, as Valetudo shows a Roborock charging mid-clean.
        const service = cleanState === "service" && typeof clean.service === "string" &&
            clean.service.length > 0 ?
            clean.service :
            null;

        if (status === "paused" || (status === "docked" && cleanState === "service")) {
            flag = "resumable";
        } else if (
            (status === "cleaning" || status === "returning") &&
            clean &&
            isFiniteNumber(clean.room)
        ) {
            flag = "segment";
        }

        let error: string | null = null;
        let errorDetails: RobotdStatus["errorDetails"] = null;

        if (status === "error") {
            error = clean && typeof clean.error === "string" && clean.error.length > 0 ?
                clean.error :
                "unknown error";
            errorDetails = ErrorMapper.FROM_CLEAN_ERROR(error);
        } else if (hazardStops) {
            status = "error";
            error = hazard;
            errorDetails = ErrorMapper.FROM_HAZARD(hazard);
        } else if (lost && (status === "paused" || status === "idle")) {
            // Carried off and left: robotd refuses to clean or resume until it knows where it
            // is, so say so. A clean that is still moving handles being lost itself (it ends
            // in a "lost:" error); a paused one stays resumable once the robot is found again.
            status = "error";
            error = LOST;
            errorDetails = ErrorMapper.FROM_CLEAN_ERROR(LOST);
        }

        const coveragePct = clean && isFiniteNumber(clean.coverage_pct) ?
            clean.coverage_pct :
            null;

        const nonNegative = (v: unknown): number | null => {
            return clean && isFiniteNumber(v) && (v as number) >= 0 ? (v as number) : null;
        };
        const areaM2 = nonNegative(clean?.area_m2);
        const timeS = nonNegative(clean?.time_s);

        const parsedPose = pose &&
            isFiniteNumber(pose.x) &&
            isFiniteNumber(pose.y) &&
            isFiniteNumber(pose.th) ?
            { x: pose.x, y: pose.y, th: pose.th } :
            null;

        return {
            battery: battery,
            charging: charging,
            onCharger: onCharger,
            status: status,
            lost: lost,
            flag: flag,
            service: service,
            error: error,
            errorDetails: errorDetails,
            coveragePct: coveragePct,
            areaM2: areaM2,
            timeS: timeS,
            pose: parsedPose,
        };
    }
}

module.exports = RobotdStateParser;
