const BasicControlCapability = require("../../../core/capabilities/BasicControlCapability");
const { StatusStateAttribute } = require("../../../entities/state/attributes");

/**
 * @extends BasicControlCapability<import("../OpenvacsX1ValetudoRobot")>
 */
class OpenvacsBasicControlCapability extends BasicControlCapability {
    async start() {
        const status = this.robot.state.getFirstMatchingAttributeByConstructor(StatusStateAttribute);

        if (status && status.value === StatusStateAttribute.VALUE.PAUSED) {
            await this.robot.sendCommand("resume");
        } else {
            await this.robot.sendCommand("clean all");
        }
    }

    async stop() {
        await this.robot.sendCommand("stop");
    }

    async pause() {
        await this.robot.sendCommand("pause");
    }

    async home() {
        await this.robot.sendCommand("home");
    }
}

module.exports = OpenvacsBasicControlCapability;
