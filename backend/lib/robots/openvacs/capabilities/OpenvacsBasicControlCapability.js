const BasicControlCapability = require("../../../core/capabilities/BasicControlCapability");
const { StatusStateAttribute } = require("../../../entities/state/attributes");

/**
 * @extends BasicControlCapability<import("../OpenvacsX1ValetudoRobot")>
 */
class OpenvacsBasicControlCapability extends BasicControlCapability {
    async start() {
        const status = this.robot.state.getFirstMatchingAttributeByConstructor(StatusStateAttribute);

        // A hazard shows a paused clean as an error with the resumable flag.
        const resumable = status && (
            status.value === StatusStateAttribute.VALUE.PAUSED ||
            (status.value === StatusStateAttribute.VALUE.ERROR &&
                status.flag === StatusStateAttribute.FLAG.RESUMABLE)
        );

        if (this.inService(status)) {
            // robotd undocks on its own once the station action is done; it has no early resume.
            throw new Error("Docked mid-clean (charging or servicing): the clean carries on by itself.");
        }

        if (resumable) {
            await this.robot.startMotion("resume");
        } else {
            await this.robot.startMotion("clean all");
        }
    }

    async stop() {
        const status = this.robot.state.getFirstMatchingAttributeByConstructor(StatusStateAttribute);

        // `stop` only halts the wheels; `home` is what ends a clean waiting on the dock.
        if (this.inService(status)) {
            await this.robot.sendCommand("home");
        } else {
            await this.robot.sendCommand("stop");
        }
    }

    /**
     * @param {import("../../../entities/state/attributes/StatusStateAttribute") | undefined | null} status
     * @returns {boolean} docked mid-clean on a service trip (see RobotdStateParser)
     */
    inService(status) {
        return !!status &&
            status.value === StatusStateAttribute.VALUE.DOCKED &&
            status.flag === StatusStateAttribute.FLAG.RESUMABLE;
    }

    async pause() {
        await this.robot.sendCommand("pause");
    }

    async home() {
        await this.robot.startMotion("home");
    }
}

module.exports = OpenvacsBasicControlCapability;
