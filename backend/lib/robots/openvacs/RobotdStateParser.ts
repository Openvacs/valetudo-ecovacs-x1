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
    error: string | null;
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
        } else if (motion && Array.isArray(motion.drive)) {
            status = "manual_control";
        } else if (motion && typeof motion.auto === "string" && motion.auto.length > 0) {
            status = "moving";
        } else if (
            cleanState === "service" ||
            cleanState === "docked" ||
            onCharger
        ) {
            status = "docked";
        } else {
            status = "idle";
        }

        let flag: RobotdStatus["flag"] = "none";

        if (status === "paused") {
            flag = "resumable";
        } else if (
            (status === "cleaning" || status === "returning") &&
            clean &&
            isFiniteNumber(clean.room)
        ) {
            flag = "segment";
        }

        const error = status === "error"
            ? (clean && typeof clean.error === "string" ? clean.error : "unknown error")
            : null;

        const coveragePct = clean && isFiniteNumber(clean.coverage_pct)
            ? clean.coverage_pct
            : null;

        const nonNegative = (v: unknown): number | null => {
            return clean && isFiniteNumber(v) && (v as number) >= 0 ? (v as number) : null;
        };
        const areaM2 = nonNegative(clean?.area_m2);
        const timeS = nonNegative(clean?.time_s);

        const parsedPose = pose &&
            isFiniteNumber(pose.x) &&
            isFiniteNumber(pose.y) &&
            isFiniteNumber(pose.th)
            ? { x: pose.x, y: pose.y, th: pose.th }
            : null;

        return {
            battery,
            charging,
            onCharger,
            status,
            flag,
            error,
            coveragePct,
            areaM2,
            timeS,
            pose: parsedPose,
        };
    }
}

module.exports = RobotdStateParser;
