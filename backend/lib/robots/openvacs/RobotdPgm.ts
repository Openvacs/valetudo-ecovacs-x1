interface Pgm {
    width: number;
    height: number;
    originMm: { x: number; y: number };
    data: Uint8Array;
}

interface Layers {
    pixelSizeCm: number;
    widthPx: number;
    heightPx: number;
    floor: number[];
    wall: number[];
    originMm: { x: number; y: number };
    topMm: number;
    pxMm: number;
}

class RobotdPgm {
    static PARSE(buf: Uint8Array): Pgm {
        if (!buf || buf.length < 4) {
            throw new Error("Invalid PGM: buffer is too short");
        }

        if (buf[0] !== 80 || buf[1] !== 53 || buf[2] !== 10) {
            throw new Error("Invalid PGM: expected magic P5\\n");
        }

        const decoder = new TextDecoder("ascii");

        function readLine(pos: number): { line: string; next: number } {
            const nl = buf.indexOf(10, pos);
            if (nl === -1) {
                throw new Error("Invalid PGM: missing newline in header");
            }

            const line = decoder.decode(buf.slice(pos, nl));
            return { line, next: nl + 1 };
        }

        let pos = 3;

        const originLine = readLine(pos);
        pos = originLine.next;

        if (!originLine.line.startsWith("# origin_mm ")) {
            throw new Error("Invalid PGM: missing or garbled origin comment");
        }

        const originMatch = originLine.line.match(
            /^# origin_mm (-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?)$/
        );

        if (!originMatch) {
            throw new Error("Invalid PGM: missing or garbled origin comment");
        }

        const originX = Number(originMatch[1]);
        const originY = Number(originMatch[2]);

        if (!Number.isFinite(originX) || !Number.isFinite(originY)) {
            throw new Error("Invalid PGM: origin values are not finite numbers");
        }

        const sizeLine = readLine(pos);
        pos = sizeLine.next;

        const sizeMatch = sizeLine.line.match(/^(\d+) (\d+)$/);
        if (!sizeMatch) {
            throw new Error("Invalid PGM: bad size line");
        }

        const width = Number(sizeMatch[1]);
        const height = Number(sizeMatch[2]);

        if (!Number.isInteger(width) || width < 1 || width > 10000) {
            throw new Error("Invalid PGM: bad width");
        }

        if (!Number.isInteger(height) || height < 1 || height > 10000) {
            throw new Error("Invalid PGM: bad height");
        }

        const maxvalLine = readLine(pos);
        pos = maxvalLine.next;

        if (maxvalLine.line !== "255") {
            throw new Error("Invalid PGM: maxval must be 255");
        }

        const totalPixels = width * height;

        if (buf.length - pos < totalPixels) {
            throw new Error("Invalid PGM: fewer than W*H data bytes");
        }

        return {
            width,
            height,
            originMm: { x: originX, y: originY },
            data: buf.slice(pos, pos + totalPixels),
        };
    }

    static TO_LAYERS(pgm: Pgm, resMm: number = 25): Layers {
        if (!Number.isFinite(resMm) || resMm <= 0) {
            throw new Error("Invalid resMm: must be a positive number");
        }

        let k = 0;

        for (let candidate = 1; candidate <= 10; candidate++) {
            const rem = (candidate * resMm) % 10;
            if (rem < 1e-9 || 10 - rem < 1e-9) {
                k = candidate;
                break;
            }
        }

        if (k === 0) {
            throw new Error("Invalid resMm: no k <= 10 makes k*resMm a multiple of 10mm");
        }

        const pxMm = k * resMm;
        const pixelSizeCm = pxMm / 10;

        const widthPx = Math.ceil(pgm.width / k);
        const heightPx = Math.ceil(pgm.height / k);

        const floor: number[] = [];
        const wall: number[] = [];

        for (let py = 0; py < heightPx; py++) {
            for (let px = 0; px < widthPx; px++) {
                let hasWall = false;
                let hasFloor = false;

                const yStart = py * k;
                const xStart = px * k;

                const yEnd = Math.min(pgm.height, yStart + k);
                const xEnd = Math.min(pgm.width, xStart + k);

                for (let y = yStart; y < yEnd; y++) {
                    for (let x = xStart; x < xEnd; x++) {
                        const value = pgm.data[y * pgm.width + x];

                        if (value === 0) {
                            hasWall = true;
                        } else if (value === 254) {
                            hasFloor = true;
                        }
                    }
                }

                if (hasWall) {
                    wall.push(px, py);
                } else if (hasFloor) {
                    floor.push(px, py);
                }
            }
        }

        return {
            pixelSizeCm,
            widthPx,
            heightPx,
            floor,
            wall,
            originMm: pgm.originMm,
            topMm: pgm.originMm.y + pgm.height * resMm,
            pxMm,
        };
    }

    static WORLD_TO_PX(layers: Layers, xMm: number, yMm: number): [number, number] {
        const px = (xMm - layers.originMm.x) / layers.pxMm;
        const py = (layers.topMm - yMm) / layers.pxMm;

        return [px, py];
    }
}

module.exports = RobotdPgm;
