const BasicControlCapability = require("../../../core/capabilities/BasicControlCapability");
const { StatusStateAttribute } = require("../../../entities/state/attributes");

/**
 * @extends BasicControlCapability<import("../OpenvacsX1ValetudoRobot")>
 */
class OpenvacsBasicControlCapability extends BasicControlCapability {
    async start() {
        const status = this.robot.state.getFirstMatchingAttributeByConstructor(StatusStateAttribute);

        if (status && status.value === StatusStateAttribute.VALUE.PAUSED) {
            await this.robot.startMotion("resume");
        } else {
            await this.robot.startMotion("clean all");
        }
    }

    async stop() {
        await this.robot.sendCommand("stop");
    }

    async pause() {
        await this.robot.sendCommand("pause");
    }

    async home() {
        await this.robot.startMotion("home");
    }
}

module.exports = OpenvacsBasicControlCapability;
