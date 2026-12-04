const MopDockDryManualTriggerCapability = require("../../../core/capabilities/MopDockDryManualTriggerCapability");

/**
 * robotd forwards these to the Omni station over UDP and refuses them unless robotd runs with --station (and the request is in --station-allow); the robot does not move.
 *
 * @extends MopDockDryManualTriggerCapability<import("../OpenvacsX1ValetudoRobot")>
 */
class OpenvacsMopDockDryManualTriggerCapability extends MopDockDryManualTriggerCapability {
    async startDrying() {
        await this.robot.sendCommand("station dry");
    }

    async stopDrying() {
        throw new Error("robotd cannot stop mop drying; it stops by itself");
    }
}

module.exports = OpenvacsMopDockDryManualTriggerCapability;
