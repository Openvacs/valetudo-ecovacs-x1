const capabilities = require("./capabilities");
const entities = require("../../entities");
const fs = require("node:fs");
const Logger = require("../../Logger");
const RobotdClient = require("./RobotdClient.ts");
const RobotdPgm = require("./RobotdPgm.ts");
const RobotdStateParser = require("./RobotdStateParser.ts");
const ValetudoRobot = require("../../core/ValetudoRobot");
const { MapLayer, PointMapEntity, ValetudoMap } = require("../../entities/map");

const stateAttrs = entities.state.attributes;

const DEFAULTS = Object.freeze({
    socketPath: "/run/robotd.sock",
    mapPath: "/tmp/live.pgm",
    statePollIntervalMs: 2000,
    cellMm: 25
});

/**
 * Ecovacs X1 running the openvacs firmware: state, map and control all go through
 * robotd's Unix socket (one request per connection) and the live map PGM it writes.
 *
 * Never auto-detected: select it with robot.implementation = "OpenvacsX1ValetudoRobot".
 * implementationSpecificConfig keys: socketPath, mapPath, statePollIntervalMs, cellMm.
 * mapPath must match robotd's --map-out (default /tmp/live.pgm, as uarttap/opdock.sh uses).
 */
class OpenvacsX1ValetudoRobot extends ValetudoRobot {
    /**
     * @param {object} options
     * @param {import("../../Configuration")} options.config
     * @param {import("../../ValetudoEventStore")} options.valetudoEventStore
     */
    constructor(options) {
        super(options);

        const robotConfig = this.config.get("robot");
        const implConfig = (robotConfig && robotConfig.implementationSpecificConfig) ?? {};

        this.socketPath = implConfig.socketPath ?? DEFAULTS.socketPath;
        this.mapPath = implConfig.mapPath ?? DEFAULTS.mapPath;
        // A zero, negative or non-numeric interval would hammer robotd: fall back to the default.
        const interval = implConfig.statePollIntervalMs;
        this.statePollIntervalMs = Number.isFinite(interval) && interval >= 500 ? interval : DEFAULTS.statePollIntervalMs;
        this.cellMm = implConfig.cellMm ?? DEFAULTS.cellMm;

        this.client = new RobotdClient({ socketPath: this.socketPath });

        /** @type {{pose: {x: number, y: number, th: number} | null} | null} last parsed robotd status */
        this.lastStatus = null;
        this.statePollInterval = undefined;

        this.registerCapability(new capabilities.OpenvacsBasicControlCapability({ robot: this }));
    }

    getManufacturer() {
        return "Ecovacs";
    }

    getModelName() {
        return "X1 (openvacs)";
    }

    static IMPLEMENTATION_AUTO_DETECTION_HANDLER() {
        return false;
    }

    startup() {
        Logger.info(`openvacs: robotd at ${this.socketPath}, live map at ${this.mapPath}`);

        this.statePollInterval = setInterval(() => {
            this.pollState().catch(err => {
                Logger.debug("openvacs: state poll failed", err);
            });
        }, this.statePollIntervalMs);

        this.pollMap();
    }

    async shutdown() {
        clearInterval(this.statePollInterval);
        this.statePollInterval = undefined;
        clearTimeout(this.mapPollTimeout);
        this.mapPollTimeout = undefined;

        await super.shutdown();
    }

    /**
     * @param {string} line a robotd command, e.g. "clean all"
     * @returns {Promise<void>}
     */
    async sendCommand(line) {
        await this.client.command(line);
    }

    async pollState() {
        const data = await this.client.get();

        this.parseAndUpdateState(data);

        return this.state;
    }

    /**
     * @param {any} data robotd `get` reply
     */
    parseAndUpdateState(data) {
        const status = RobotdStateParser.PARSE(data);
        if (status === null) {
            return;
        }
        this.lastStatus = status;

        this.state.upsertFirstMatchingAttribute(new stateAttrs.StatusStateAttribute({
            value: status.status,
            flag: status.flag,
            error: status.error === null ? undefined : new entities.core.ValetudoRobotError({
                severity: {
                    kind: entities.core.ValetudoRobotError.SEVERITY_KIND.UNKNOWN,
                    level: entities.core.ValetudoRobotError.SEVERITY_LEVEL.ERROR
                },
                subsystem: entities.core.ValetudoRobotError.SUBSYSTEM.UNKNOWN,
                message: status.error,
                vendorErrorCode: status.error
            })
        }));

        if (status.battery !== null) {
            let flag = stateAttrs.BatteryStateAttribute.FLAG.DISCHARGING;
            if (status.charging) {
                flag = stateAttrs.BatteryStateAttribute.FLAG.CHARGING;
            } else if (status.onCharger && status.battery >= 100) {
                flag = stateAttrs.BatteryStateAttribute.FLAG.CHARGED;
            }

            this.state.upsertFirstMatchingAttribute(new stateAttrs.BatteryStateAttribute({
                level: status.battery,
                flag: flag
            }));
        }

        this.emitStateAttributesUpdated();
    }

    async executeMapPoll() {
        const buf = await fs.promises.readFile(this.mapPath);

        this.state.map = OpenvacsX1ValetudoRobot.BUILD_MAP(
            RobotdPgm.PARSE(buf),
            this.lastStatus?.pose ?? null,
            this.cellMm
        );
        this.emitMapUpdated();

        return this.state.map;
    }

    /**
     * @param {{width: number, height: number, originMm: {x: number, y: number}, data: Uint8Array}} pgm
     * @param {{x: number, y: number, th: number} | null} pose world pose in mm and radians
     * @param {number} cellMm
     * @returns {import("../../entities/map/ValetudoMap")}
     */
    static BUILD_MAP(pgm, pose, cellMm) {
        const layers = RobotdPgm.TO_LAYERS(pgm, cellMm);
        const pixelSize = layers.pixelSizeCm;

        /**
         * @param {number} x world mm
         * @param {number} y world mm
         * @returns {Array<number>} Valetudo map coordinates in cm
         */
        const toPoints = (x, y) => {
            const [px, py] = RobotdPgm.WORLD_TO_PX(layers, x, y);
            return [Math.round(px * pixelSize), Math.round(py * pixelSize)];
        };

        const mapLayers = [];
        if (layers.floor.length > 0) {
            mapLayers.push(new MapLayer({ type: MapLayer.TYPE.FLOOR, pixels: layers.floor }));
        }
        if (layers.wall.length > 0) {
            mapLayers.push(new MapLayer({ type: MapLayer.TYPE.WALL, pixels: layers.wall }));
        }

        // robotd keeps the dock at the world origin.
        const mapEntities = [
            new PointMapEntity({ type: PointMapEntity.TYPE.CHARGER_LOCATION, points: toPoints(0, 0) })
        ];
        if (pose) {
            mapEntities.push(new PointMapEntity({
                type: PointMapEntity.TYPE.ROBOT_POSITION,
                points: toPoints(pose.x, pose.y),
                metaData: { angle: OpenvacsX1ValetudoRobot.HEADING_TO_ANGLE(pose.th) }
            }));
        }

        return new ValetudoMap({
            size: { x: layers.widthPx * pixelSize, y: layers.heightPx * pixelSize },
            pixelSize: pixelSize,
            layers: mapLayers,
            entities: mapEntities
        });
    }

    /**
     * robotd heading is counter-clockwise from world +x with y up; Valetudo wants degrees
     * clockwise from screen-up (same conversion as DreameMapParser.CONVERT_ANGLE_TO_VALETUDO).
     *
     * @param {number} th radians
     * @returns {number}
     */
    static HEADING_TO_ANGLE(th) {
        return ((Math.round(90 - th * 180 / Math.PI)) % 360 + 360) % 360;
    }
}

module.exports = OpenvacsX1ValetudoRobot;
