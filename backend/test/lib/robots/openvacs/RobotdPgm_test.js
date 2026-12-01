const assert = require("node:assert");
const { test } = require("node:test");

const RobotdPgm = require("../../../../lib/robots/openvacs/RobotdPgm.ts");

function makePgm(originX, originY, width, height, data) {
    const header = `P5\n# origin_mm ${originX} ${originY}\n${width} ${height}\n255\n`;
    return Buffer.concat([Buffer.from(header, "ascii"), Buffer.from(data)]);
}

test("parses a 3x2 grid with negative fractional origin", () => {
    const buf = makePgm(-1250.5, -750, 3, 2, [0, 254, 205, 254, 254, 0]);

    const pgm = RobotdPgm.PARSE(buf);

    assert.strictEqual(pgm.width, 3);
    assert.strictEqual(pgm.height, 2);
    assert.strictEqual(pgm.originMm.x, -1250.5);
    assert.strictEqual(pgm.originMm.y, -750);
    assert.deepStrictEqual(Array.from(pgm.data), [0, 254, 205, 254, 254, 0]);
});

test("throws on wrong magic", () => {
    const buf = Buffer.from("P6\n# origin_mm 0 0\n1 1\n255\n0");

    assert.throws(() => RobotdPgm.PARSE(buf), /expected magic P5\\n/);
});

test("throws on missing origin comment", () => {
    const buf = Buffer.from("P5\n1 1\n255\n0");

    assert.throws(() => RobotdPgm.PARSE(buf), /missing or garbled origin comment/);
});

test("throws on garbled origin comment", () => {
    const buf = Buffer.from("P5\n# origin_mm 0\n1 1\n255\n0");

    assert.throws(() => RobotdPgm.PARSE(buf), /missing or garbled origin comment/);
});

test("throws on bad width", () => {
    const buf = Buffer.from("P5\n# origin_mm 0 0\n0 1\n255\n");

    assert.throws(() => RobotdPgm.PARSE(buf), /bad width/);
});

test("throws on bad height", () => {
    const buf = Buffer.from("P5\n# origin_mm 0 0\n1 0\n255\n");

    assert.throws(() => RobotdPgm.PARSE(buf), /bad height/);
});

test("throws on maxval not 255", () => {
    const buf = Buffer.from("P5\n# origin_mm 0 0\n1 1\n254\n0");

    assert.throws(() => RobotdPgm.PARSE(buf), /maxval must be 255/);
});

test("throws on fewer than W*H data bytes", () => {
    const buf = Buffer.from("P5\n# origin_mm 0 0\n2 2\n255\n0");

    assert.throws(() => RobotdPgm.PARSE(buf), /fewer than W\*H data bytes/);
});

test("aggregates 2x2 blocks with k=2 on a 3x3 grid", () => {
    // 3x3 grid:
    // row 0: 0   254 205
    // row 1: 254 254 254
    // row 2: 254 205 205  (bottom edge blocks are 2x1 and 1x1)
    const data = [
        0, 254, 205,
        254, 254, 254,
        254, 205, 205,
    ];

    const buf = makePgm(0, 0, 3, 3, data);
    const pgm = RobotdPgm.PARSE(buf);
    const layers = RobotdPgm.TO_LAYERS(pgm, 25);

    assert.strictEqual(layers.pixelSizeCm, 5);
    assert.strictEqual(layers.widthPx, 2);
    assert.strictEqual(layers.heightPx, 2);
    assert.strictEqual(layers.pxMm, 50);
    assert.strictEqual(layers.topMm, 75);

    // Block (0,0): contains wall -> wall
    // Block (1,0): floor only (cols 2, rows 0-1) -> floor
    // Block (0,1): floor (row 2 col 0) -> floor; Block (1,1): unknown only -> absent
    assert.deepStrictEqual(layers.wall, [0, 0]);
    assert.deepStrictEqual(layers.floor, [1, 0, 0, 1]);
});

test("wall wins over floor in a mixed block", () => {
    const data = [
        254, 0,
        254, 254,
    ];

    const buf = makePgm(0, 0, 2, 2, data);
    const pgm = RobotdPgm.PARSE(buf);
    const layers = RobotdPgm.TO_LAYERS(pgm, 25);

    assert.deepStrictEqual(layers.wall, [0, 0]);
    assert.deepStrictEqual(layers.floor, []);
});

test("unknown-only block is absent", () => {
    const data = [
        205, 205,
        205, 205,
    ];

    const buf = makePgm(0, 0, 2, 2, data);
    const pgm = RobotdPgm.PARSE(buf);
    const layers = RobotdPgm.TO_LAYERS(pgm, 25);

    assert.deepStrictEqual(layers.wall, []);
    assert.deepStrictEqual(layers.floor, []);
});

test("resMm 50 uses k=1", () => {
    const data = [0, 254, 205];

    const buf = makePgm(0, 0, 3, 1, data);
    const pgm = RobotdPgm.PARSE(buf);
    const layers = RobotdPgm.TO_LAYERS(pgm, 50);

    assert.strictEqual(layers.pixelSizeCm, 5);
    assert.strictEqual(layers.widthPx, 3);
    assert.strictEqual(layers.heightPx, 1);
    assert.strictEqual(layers.pxMm, 50);
    assert.strictEqual(layers.topMm, 50);

    assert.deepStrictEqual(layers.wall, [0, 0]);
    assert.deepStrictEqual(layers.floor, [1, 0]);
});

test("WORLD_TO_PX maps origin corner and top-left corner", () => {
    const data = [254, 254, 254, 254];

    const buf = makePgm(-100, -100, 2, 2, data);
    const pgm = RobotdPgm.PARSE(buf);
    const layers = RobotdPgm.TO_LAYERS(pgm, 25);

    // originMm = (-100, -100), topMm = -100 + 2*25 = -50, pxMm = 50
    const originPx = RobotdPgm.WORLD_TO_PX(layers, -100, -100);
    assert.strictEqual(originPx[0], 0);
    assert.strictEqual(originPx[1], 1);

    const topLeftPx = RobotdPgm.WORLD_TO_PX(layers, -100, -50);
    assert.strictEqual(topLeftPx[0], 0);
    assert.strictEqual(topLeftPx[1], 0);
});

test("fractional resMm picks k from the float remainder", () => {
    const pgm = RobotdPgm.PARSE(makePgm(0, 0, 4, 4, new Array(16).fill(254)));
    const l = RobotdPgm.TO_LAYERS(pgm, 12.5);
    assert.strictEqual(l.pxMm, 50);
    assert.strictEqual(l.widthPx, 1);
    assert.throws(() => RobotdPgm.TO_LAYERS(pgm, 0.3), /no k/);
    assert.throws(() => RobotdPgm.TO_LAYERS(pgm, 0), /positive/);
});

// Live map: 4x4 cells of 25 mm at origin 0,0 => 2x2 pixels of 50 mm; bottom-left pixel is wall.
function liveLayers() {
    return RobotdPgm.TO_LAYERS(RobotdPgm.PARSE(makePgm(0, 0, 4, 4, [
        254, 254, 254, 254,
        254, 254, 254, 254,
        0, 0, 254, 254,
        0, 0, 254, 254
    ])), 25);
}

test("splits floor into rooms by majority, through world mm", () => {
    // Rooms grid shifted one cell right: its last column falls off the live map.
    const rooms = RobotdPgm.PARSE(makePgm(25, 0, 4, 4, [
        1, 2, 2, 2,
        1, 1, 2, 2,
        1, 0, 0, 0,
        0, 0, 0, 0
    ]));

    const split = RobotdPgm.SPLIT_ROOMS(liveLayers(), rooms, 25);

    // Pixel (0,0): two votes for room 1. Pixel (1,0): three for 2, one for 1.
    // Pixel (0,1) is wall: its room-1 vote is dropped. Pixel (1,1): no votes, stays floor.
    assert.deepStrictEqual(split.segments, [
        { id: 1, pixels: [0, 0] },
        { id: 2, pixels: [1, 0] }
    ]);
    assert.deepStrictEqual(split.floor, [1, 1]);
});

test("breaks room ties to the lower id and ignores non-room values", () => {
    const rooms = RobotdPgm.PARSE(makePgm(0, 50, 2, 2, [
        7, 3,
        254, 255
    ]));

    const split = RobotdPgm.SPLIT_ROOMS(liveLayers(), rooms, 25);

    assert.deepStrictEqual(split.segments, [{ id: 3, pixels: [0, 0] }]);
    assert.deepStrictEqual(split.floor, [1, 0, 1, 1]);
});

test("leaves the floor whole when no room lands on it", () => {
    const rooms = RobotdPgm.PARSE(makePgm(5000, 5000, 1, 1, [4]));
    const layers = liveLayers();

    const split = RobotdPgm.SPLIT_ROOMS(layers, rooms, 25);

    assert.deepStrictEqual(split.segments, []);
    assert.deepStrictEqual(split.floor, layers.floor);
});
