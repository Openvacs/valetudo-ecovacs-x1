const CurrentStatisticsCapability = require("../../../core/capabilities/CurrentStatisticsCapability");
const ValetudoDataPoint = require("../../../entities/core/ValetudoDataPoint");

/**
 * The current (or last) clean's moving time and swept floor, from robotd's status
 * (`clean.time_s`, `clean.area_m2`) as of the last state poll.
 *
 * @extends CurrentStatisticsCapability<import("../OpenvacsX1ValetudoRobot")>
 */
class OpenvacsCurrentStatisticsCapability extends CurrentStatisticsCapability {
    /**
     * @returns {Promise<Array<ValetudoDataPoint>>}
     */
    async getStatistics() {
        const status = this.robot.lastStatus;
        const points = [];

        if (status && status.timeS !== null) {
            points.push(new ValetudoDataPoint({
                type: ValetudoDataPoint.TYPES.TIME,
                value: status.timeS
            }));
        }
        if (status && status.areaM2 !== null) {
            points.push(new ValetudoDataPoint({
                type: ValetudoDataPoint.TYPES.AREA,
                value: Math.round(status.areaM2 * 10000) // m² to cm²
            }));
        }

        return points;
    }

    getProperties() {
        return {
            availableStatistics: [
                ValetudoDataPoint.TYPES.TIME,
                ValetudoDataPoint.TYPES.AREA
            ]
        };
    }
}

module.exports = OpenvacsCurrentStatisticsCapability;
