const AutoEmptyDockManualTriggerCapability = require("../../../core/capabilities/AutoEmptyDockManualTriggerCapability");

/**
 * robotd forwards these to the Omni station over UDP and refuses them unless robotd runs with --station (and the request is in --station-allow); the robot does not move.
 *
 * @extends AutoEmptyDockManualTriggerCapability<import("../OpenvacsX1ValetudoRobot")>
 */
class OpenvacsAutoEmptyDockManualTriggerCapability extends AutoEmptyDockManualTriggerCapability {
    async triggerAutoEmpty() {
        await this.robot.sendCommand("station collect");
    }
}

module.exports = OpenvacsAutoEmptyDockManualTriggerCapability;
