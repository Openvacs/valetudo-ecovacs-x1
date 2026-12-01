const LocateCapability = require("../../../core/capabilities/LocateCapability");

/**
 * robotd's `locate` plays the "I'm over here!" prompt. It never moves the robot, and robotd
 * refuses it when no voice prompts are installed.
 *
 * @extends LocateCapability<import("../OpenvacsX1ValetudoRobot")>
 */
class OpenvacsLocateCapability extends LocateCapability {
    async locate() {
        await this.robot.sendCommand("locate");
    }
}

module.exports = OpenvacsLocateCapability;
