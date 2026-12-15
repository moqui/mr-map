// Elevation for a walking section from Copernicus GLO-30 (1° × 1° Cloud Optimized GeoTIFFs on AWS, about 30 m).
// Reads the full-resolution image only: its TIFF tiles that touch the section, in byte ranges of at most 2 MiB.
window.demReader = (() => {
    const host = "https://copernicus-dem-30m.s3.amazonaws.com/";
    const credits = "Elevation: Copernicus DEM GLO-30 · © DLR e.V. 2010–2014 and © Airbus Defence and Space GmbH 2014–2018, " +
        "provided under COPERNICUS by the European Union and ESA. See https://spacedata.copernicus.eu/";
    const NODATA = -32768;
    function name(lat, lon) {
        const ns = (lat < 0 ? "S" : "N") + String(Math.abs(lat)).padStart(2, "0");
        const ew = (lon < 0 ? "W" : "E") + String(Math.abs(lon)).padStart(3, "0");
        const id = "Copernicus_DSM_COG_10_" + ns + "_00_" + ew + "_00_DEM";
        return host + id + "/" + id + ".tif";
    }
    // Bytes [a, b) of a file, in 2 MiB requests. A missing file (open sea) answers null.
    async function bytes(read, url, a, b) {
        const out = new Uint8Array(b - a);
        for (let i = a; i < b; i += 2097152) {
            const r = await read(url, i, Math.min(b, i + 2097152));
            if (r.status === 404 || r.status === 403) return null;
            if (r.status !== 206) throw Error("Elevation source returned " + r.status);
            const data = r.bytes || Uint8Array.from(atob(r.bodyBase64), c => c.charCodeAt(0));
            out.set(data.subarray(0, Math.min(b, i + 2097152) - i), i - a);
        }
        return out;
    }
    // The first image of a little- or big-endian TIFF: its size, tiles and georeference.
    async function header(read, url) {
        let head = await bytes(read, url, 0, 65536);
        if (!head) return null;
        const view = () => new DataView(head.buffer);
        const little = head[0] === 0x49;
        if (view().getUint16(2, little) !== 42) throw Error("Unsupported elevation file");
        const sizes = {1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 11: 4, 12: 8, 16: 8};
        const ifd = view().getUint32(4, little), count = view().getUint16(ifd, little), tags = {};
        for (let i = 0; i < count; i++) {
            const at = ifd + 2 + i * 12, v = view(), tag = v.getUint16(at, little), type = v.getUint16(at + 2, little);
            const n = v.getUint32(at + 4, little), size = (sizes[type] || 1) * n;
            tags[tag] = {type, n, offset: size > 4 ? v.getUint32(at + 8, little) : at + 8};
        }
        async function values(tag) {
            const t = tags[tag];
            if (!t) return null;
            const size = (sizes[t.type] || 1) * t.n;
            let data = head, base = t.offset;
            if (t.offset + size > head.length) { data = await bytes(read, url, t.offset, t.offset + size); base = 0; }
            const v = new DataView(data.buffer, data.byteOffset), out = [];
            for (let i = 0; i < t.n; i++) {
                const p = base + i * sizes[t.type];
                out.push(t.type === 3 ? v.getUint16(p, little) : t.type === 4 || t.type === 16 ? v.getUint32(p, little) :
                    t.type === 12 ? v.getFloat64(p, little) : v.getUint8(p));
            }
            return out;
        }
        const [width] = await values(256), [height] = await values(257);
        const [tileWidth] = await values(322), [tileHeight] = await values(323);
        const compression = (await values(259))?.[0] || 1, predictor = (await values(317))?.[0] || 1;
        const bits = (await values(258))?.[0] || 32, format = (await values(339))?.[0] || 3;
        if (!(bits === 32 && format === 3) || ![1, 8, 32946].includes(compression)) throw Error("Unsupported elevation format");
        const [sx, sy] = await values(33550), tie = await values(33922);
        return {url, width, height, tileWidth, tileHeight, compression, predictor, little,
            offsets: await values(324), counts: await values(325),
            west: tie[3] - tie[0] * sx, north: tie[4] + tie[1] * sy, dx: sx, dy: sy};
    }
    async function inflate(data) {
        const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate"));
        return new Uint8Array(await new Response(stream).arrayBuffer());
    }
    // One TIFF tile as metres, row by row.
    async function tile(read, h, index) {
        return decode(h, await bytes(read, h.url, h.offsets[index], h.offsets[index] + h.counts[index]));
    }
    // The stored bytes of one TIFF tile as metres.
    async function decode(h, raw) {
        const out = new Float32Array(h.tileWidth * h.tileHeight);
        let data = h.compression === 1 ? raw : await inflate(raw);
        const w = h.tileWidth, row = w * 4;
        if (h.predictor === 3) {
            // Floating point predictor: undo byte differencing per row, then gather the shuffled bytes (most significant first).
            const fixed = new Uint8Array(data.length);
            for (let y = 0; y < h.tileHeight; y++) {
                const r = data.subarray(y * row, y * row + row);
                for (let i = 1; i < row; i++) r[i] = (r[i] + r[i - 1]) & 255;
                for (let x = 0; x < w; x++) for (let b = 0; b < 4; b++)
                    fixed[y * row + x * 4 + (h.little ? 3 - b : b)] = r[b * w + x];
            }
            data = fixed;
        }
        const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
        for (let i = 0; i < out.length; i++) out[i] = view.getFloat32(i * 4, h.little);
        if (h.predictor === 2) throw Error("Unsupported elevation predictor");
        return out;
    }
    // A grid of whole metres covering `bounds` (west, south, east, north) at the source's resolution.
    async function grid([west, south, east, north], read, progress = () => {}) {
        // One grid cell per source pixel. GLO-30 pixels widen towards the poles.
        let result = null;
        for (let lat = Math.floor(south); lat < north; lat++) for (let lon = Math.floor(west); lon < east; lon++) {
            const h = await header(read, name(lat, lon));
            progress();
            if (!h) continue;
            if (!result) {
                // Align the grid to source pixel edges, so each cell holds one source pixel.
                const gw = h.west + Math.floor((west - h.west) / h.dx) * h.dx, gn = h.north - Math.floor((h.north - north) / h.dy) * h.dy;
                const width = Math.ceil((east - gw) / h.dx - 1e-9), height = Math.ceil((gn - south) / h.dy - 1e-9);
                if (width * height > 1500000) throw Error("Elevation area too large");
                result = {bounds: [gw, gn - height * h.dy, gw + width * h.dx, gn], width, height,
                    values: new Int16Array(width * height).fill(NODATA)};
            }
            const {bounds: [gw, , , gn], width, height, values} = result;
            const x0 = Math.max(0, Math.floor((Math.max(west, lon) - h.west) / h.dx));
            const x1 = Math.min(h.width, Math.ceil((Math.min(east, lon + 1) - h.west) / h.dx));
            const y0 = Math.max(0, Math.floor((h.north - Math.min(north, lat + 1)) / h.dy));
            const y1 = Math.min(h.height, Math.ceil((h.north - Math.max(south, lat)) / h.dy));
            const across = Math.ceil(h.width / h.tileWidth);
            for (let ty = Math.floor(y0 / h.tileHeight); ty * h.tileHeight < y1; ty++)
                for (let tx = Math.floor(x0 / h.tileWidth); tx * h.tileWidth < x1; tx++) {
                    const cells = await tile(read, h, ty * across + tx);
                    progress();
                    for (let y = Math.max(y0, ty * h.tileHeight); y < Math.min(y1, (ty + 1) * h.tileHeight); y++) {
                        const gy = Math.floor((gn - (h.north - (y + .5) * h.dy)) / h.dy);
                        if (gy < 0 || gy >= height) continue;
                        for (let x = Math.max(x0, tx * h.tileWidth); x < Math.min(x1, (tx + 1) * h.tileWidth); x++) {
                            const gx = Math.floor(((h.west + (x + .5) * h.dx) - gw) / h.dx);
                            if (gx < 0 || gx >= width) continue;
                            const v = cells[(y - ty * h.tileHeight) * h.tileWidth + (x - tx * h.tileWidth)];
                            if (Number.isFinite(v) && v > -1000 && v < 9000) values[gy * width + gx] = Math.round(v);
                        }
                    }
                }
        }
        if (!result) return null;
        // Little-endian Int16, base64, so the section stays one JSON file.
        const raw = new Uint8Array(result.values.buffer);
        let text = "";
        for (let i = 0; i < raw.length; i += 32768) text += String.fromCharCode(...raw.subarray(i, i + 32768));
        return {bounds: result.bounds, width: result.width, height: result.height, data: btoa(text), credits};
    }
    // The source cells (1° × 1°) and TIFF tiles that touch `bounds`, with their exact compressed size.
    // A region keeps these tiles as they are: full GLO-30 resolution, decoded only for the visible area.
    async function plan([west, south, east, north], read, known = async () => null, keep = async () => {}) {
        const headers = [], tiles = [];
        for (let lat = Math.floor(south); lat < north; lat++) for (let lon = Math.floor(west); lon < east; lon++) {
            const cell = (lat < 0 ? "S" : "N") + Math.abs(lat) + (lon < 0 ? "W" : "E") + Math.abs(lon);
            // Only a real header is kept. "No file" is asked again: a refused or failed read must not count as open sea.
            let h = await known(cell);
            if (!h || h.sea) {
                const full = await header(read, name(lat, lon));
                h = full ? {...full, cell} : {cell, sea: true};
                if (full) await keep(cell, h);
            }
            if (h.sea) continue;
            headers.push(h);
            const x0 = Math.max(0, Math.floor((Math.max(west, lon) - h.west) / h.dx));
            const x1 = Math.min(h.width, Math.ceil((Math.min(east, lon + 1) - h.west) / h.dx));
            const y0 = Math.max(0, Math.floor((h.north - Math.min(north, lat + 1)) / h.dy));
            const y1 = Math.min(h.height, Math.ceil((h.north - Math.max(south, lat)) / h.dy));
            const across = Math.ceil(h.width / h.tileWidth);
            for (let ty = Math.floor(y0 / h.tileHeight); ty * h.tileHeight < y1; ty++)
                for (let tx = Math.floor(x0 / h.tileWidth); tx * h.tileWidth < x1; tx++) {
                    const index = ty * across + tx;
                    if (h.counts[index]) tiles.push({key: "dem/" + cell + "/" + index, cell, index, bytes: h.counts[index]});
                }
        }
        return {headers, tiles, bytes: tiles.reduce((n, t) => n + t.bytes, 0)};
    }
    // The bounds of one stored tile, in degrees: west, south, east, north.
    function tileBounds(h, index) {
        const across = Math.ceil(h.width / h.tileWidth), tx = index % across, ty = Math.floor(index / across);
        const w = Math.min(h.tileWidth, h.width - tx * h.tileWidth), hh = Math.min(h.tileHeight, h.height - ty * h.tileHeight);
        const west = h.west + tx * h.tileWidth * h.dx, north = h.north - ty * h.tileHeight * h.dy;
        return {bounds: [west, north - hh * h.dy, west + w * h.dx, north], width: w, height: hh};
    }
    return {grid, name, header, decode, plan, tileBounds, bytes, NODATA, credits};
})();
