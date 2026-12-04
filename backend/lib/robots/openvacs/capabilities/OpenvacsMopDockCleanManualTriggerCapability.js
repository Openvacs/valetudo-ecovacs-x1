const MopDockCleanManualTriggerCapability = require("../../../core/capabilities/MopDockCleanManualTriggerCapability");

/**
 * robotd forwards these to the Omni station over UDP and refuses them unless robotd runs with --station (and the request is in --station-allow); the robot does not move.
 *
 * @extends MopDockCleanManualTriggerCapability<import("../OpenvacsX1ValetudoRobot")>
 */
class OpenvacsMopDockCleanManualTriggerCapability extends MopDockCleanManualTriggerCapability {
    async startCleaning() {
        await this.robot.sendCommand("station wash");
    }

    async stopCleaning() {
        await this.robot.sendCommand("station wash-stop");
    }
}

module.exports = OpenvacsMopDockCleanManualTriggerCapability;
