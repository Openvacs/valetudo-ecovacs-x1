const MapSegmentationCapability = require("../../../core/capabilities/MapSegmentationCapability");

/**
 * Cleans the selected rooms through robotd: one room is `clean room N`, several are
 * `clean rooms a,b,c`, which robotd visits in its own plan order starting from the dock's room.
 * Segment ids are robotd's room ids: any room (1..253) can be cleaned alone, but `clean rooms`
 * takes only ids 1..63.
 *
 * @extends MapSegmentationCapability<import("../OpenvacsX1ValetudoRobot")>
 */
class OpenvacsMapSegmentationCapability extends MapSegmentationCapability {
    /**
     * @param {Array<import("../../../entities/core/ValetudoMapSegment")>} segments
     * @returns {Promise<void>}
     */
    async executeSegmentAction(segments) {
        const ids = [...new Set(segments.map(s => {
            return String(s.id);
        }))].map(id => {
            const n = /^\d+$/.test(id) ? Number(id) : NaN;
            if (!Number.isInteger(n) || n < 1 || n > 253) {
                throw new Error(`Invalid segment id ${id}`);
            }
            return n;
        });

        if (ids.length === 0) {
            throw new Error("No segments to clean");
        }
        const high = ids.find(n => {
            return n > 63;
        });
        if (ids.length > 1 && high !== undefined) {
            throw new Error(`Room ${high} can only be cleaned on its own`);
        }

        await this.robot.startMotion(ids.length === 1 ? `clean room ${ids[0]}` : `clean rooms ${ids.join(",")}`);
    }

    getProperties() {
        return {
            iterationCount: {
                min: 1,
                max: 1
            },
            customOrderSupport: false
        };
    }
}

module.exports = OpenvacsMapSegmentationCapability;
