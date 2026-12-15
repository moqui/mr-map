// Heights, contour lines and elevation profiles from the elevation grids of the open walking sections
// and of downloaded catalog regions.
window.terrain = (() => {
    const NODATA = -32768;
    let grids = [], contourCache = null;
    function decode(dem) {
        const raw = Uint8Array.from(atob(dem.data), c => c.charCodeAt(0));
        return {...dem, values: new Int16Array(raw.buffer, 0, dem.width * dem.height)};
    }
    // `pack.dems` (joined sections) or `pack.dem` (one section).
    function set(pack) {
        contourCache = null;
        grids = [];
        for (const dem of pack?.dems || (pack?.dem ? [pack.dem] : [])) {
            try { grids.push(decode(dem)); } catch (_) { console.warn("Skipped an unreadable elevation grid"); }
        }
    }
    // Regional GLO-30 tiles stay as downloaded. The tiles in use are decoded and kept in memory (at most 16, about 32 MB).
    let source = null, view = null, viewCache = null;
    const regional = new Map(), LIMIT = 16;
    function useSource(read) { source = read; regional.clear(); view = null; viewCache = null; }
    function cellsIn([w, s, e, n]) {
        const out = [];
        for (let lat = Math.floor(s); lat < n; lat++) for (let lon = Math.floor(w); lon < e; lon++)
            out.push({lat, lon, cell: (lat < 0 ? "S" : "N") + Math.abs(lat) + (lon < 0 ? "W" : "E") + Math.abs(lon)});
        return out;
    }
    // Decode the stored tiles that touch `bounds` (west, south, east, north). Answers the grids, at most LIMIT.
    async function load(bounds) {
        if (!source || !window.demReader) return [];
        const out = [];
        for (const {cell} of cellsIn(bounds)) {
            const record = await source("dem/" + cell + "/h").catch(() => null), h = record?.header;
            if (!h || h.sea) continue;
            const [w, s, e, n] = bounds, across = Math.ceil(h.width / h.tileWidth);
            const x0 = Math.max(0, Math.floor((w - h.west) / h.dx)), x1 = Math.min(h.width, Math.ceil((e - h.west) / h.dx));
            const y0 = Math.max(0, Math.floor((h.north - n) / h.dy)), y1 = Math.min(h.height, Math.ceil((h.north - s) / h.dy));
            for (let ty = Math.floor(y0 / h.tileHeight); ty * h.tileHeight < y1; ty++)
                for (let tx = Math.floor(x0 / h.tileWidth); tx * h.tileWidth < x1; tx++) {
                    if (out.length >= LIMIT) return out;
                    const key = "dem/" + cell + "/" + (ty * across + tx);
                    let g = regional.get(key);
                    if (g) { regional.delete(key); regional.set(key, g); out.push(g); continue; }
                    const item = await source(key).catch(() => null);
                    if (!item?.bytes?.byteLength) continue;
                    try {
                        const cells = await demReader.decode(h, new Uint8Array(item.bytes));
                        const t = demReader.tileBounds(h, ty * across + tx), values = new Int16Array(t.width * t.height);
                        for (let y = 0; y < t.height; y++) for (let x = 0; x < t.width; x++) {
                            const v = cells[y * h.tileWidth + x];
                            values[y * t.width + x] = Number.isFinite(v) && v > -1000 && v < 9000 ? Math.round(v) : NODATA;
                        }
                        g = {bounds: t.bounds, width: t.width, height: t.height, values, key};
                    } catch (_) { console.warn("Skipped an unreadable elevation tile"); continue; }
                    regional.set(key, g);
                    while (regional.size > LIMIT) regional.delete(regional.keys().next().value);
                    out.push(g);
                }
        }
        return out;
    }
    // Prepare contours for the view. A crop around the view, at most about 400 000 cells, is redrawn only when the view leaves it.
    async function prepareView([w, s, e, n]) {
        if (view && w >= view.bounds[0] && s >= view.bounds[1] && e <= view.bounds[2] && n <= view.bounds[3]) return false;
        const dx = (e - w) / 2, dy = (n - s) / 2, wide = [w - dx, s - dy, e + dx, n + dy];
        const found = await load(wide), crops = [];
        if (found.length) {
            // One mosaic over the tiles, so that contour lines continue across tile edges.
            const g0 = found[0], cw = (g0.bounds[2] - g0.bounds[0]) / g0.width, ch = (g0.bounds[3] - g0.bounds[1]) / g0.height;
            const box = [Math.max(wide[0], Math.min(...found.map(g => g.bounds[0]))), Math.max(wide[1], Math.min(...found.map(g => g.bounds[1]))),
                Math.min(wide[2], Math.max(...found.map(g => g.bounds[2]))), Math.min(wide[3], Math.max(...found.map(g => g.bounds[3])))];
            const cols = Math.ceil((box[2] - box[0]) / cw), rows = Math.ceil((box[3] - box[1]) / ch);
            const step = Math.max(1, Math.ceil(Math.sqrt(cols * rows / 400000)));
            const width = Math.floor(cols / step), height = Math.floor(rows / step);
            if (width >= 2 && height >= 2) {
                const values = new Int16Array(width * height).fill(NODATA);
                for (let y = 0; y < height; y++) {
                    const lat = box[3] - (y * step + .5) * ch;
                    for (let x = 0; x < width; x++) {
                        const lon = box[0] + (x * step + .5) * cw;
                        for (const g of found) {
                            const [gw, gs, ge, gn] = g.bounds;
                            if (lon < gw || lon >= ge || lat <= gs || lat > gn) continue;
                            const gx = Math.min(g.width - 1, Math.floor((lon - gw) / (ge - gw) * g.width));
                            const gy = Math.min(g.height - 1, Math.floor((gn - lat) / (gn - gs) * g.height));
                            values[y * width + x] = g.values[gy * g.width + gx];
                            break;
                        }
                    }
                }
                crops.push({bounds: [box[0], box[3] - height * step * ch, box[0] + width * step * cw, box[3]], width, height, values});
            }
        }
        view = {bounds: wide, grids: crops};
        viewCache = null;
        return true;
    }
    const ready = () => grids.length > 0 || regional.size > 0;
    // Bilinear height in metres, or null outside every grid or next to a missing cell.
    function height(lat, lon) {
        for (const g of [...grids, ...regional.values()]) {
            const [w, s, e, n] = g.bounds;
            if (lon < w || lon > e || lat < s || lat > n) continue;
            const fx = (lon - w) / (e - w) * g.width - .5, fy = (n - lat) / (n - s) * g.height - .5;
            const x = Math.max(0, Math.min(g.width - 2, Math.floor(fx))), y = Math.max(0, Math.min(g.height - 2, Math.floor(fy)));
            const tx = Math.max(0, Math.min(1, fx - x)), ty = Math.max(0, Math.min(1, fy - y));
            const v = [g.values[y * g.width + x], g.values[y * g.width + x + 1], g.values[(y + 1) * g.width + x], g.values[(y + 1) * g.width + x + 1]];
            if (v.some(h => h === NODATA)) return null;
            return (v[0] * (1 - tx) + v[1] * tx) * (1 - ty) + (v[2] * (1 - tx) + v[3] * tx) * ty;
        }
        return null;
    }
    // Contour segments at `interval` metres by marching squares, in the local metres of `project(lat, lon)`.
    function contours(interval, project) {
        if (contourCache?.interval === interval) return contourCache.lines;
        contourCache = {interval, lines: march(grids, interval, project)};
        return contourCache.lines;
    }
    // Contours of the regional crop around the view.
    function viewContours(interval, project) {
        if (!view) return [];
        if (viewCache?.interval !== interval) viewCache = {interval, lines: march(view.grids, interval, project)};
        return viewCache.lines;
    }
    function march(list, interval, project) {
        const lines = [];
        for (const g of list) {
            const [w, s, e, n] = g.bounds, cw = (e - w) / g.width, ch = (n - s) / g.height;
            const at = (x, y) => g.values[y * g.width + x];
            const place = (x, y) => project(n - (y + .5) * ch, w + (x + .5) * cw);
            for (let y = 0; y < g.height - 1; y++) for (let x = 0; x < g.width - 1; x++) {
                const c = [at(x, y), at(x + 1, y), at(x + 1, y + 1), at(x, y + 1)];
                if (c.some(v => v === NODATA)) continue;
                const lo = Math.min(...c), hi = Math.max(...c);
                for (let level = Math.ceil(lo / interval) * interval; level <= hi; level += interval) {
                    if (level === lo && level === hi) continue;
                    const corners = [[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1]], cuts = [];
                    for (let i = 0; i < 4; i++) {
                        const a = c[i], b = c[(i + 1) % 4];
                        if ((a < level) === (b < level)) continue;
                        const t = (level - a) / (b - a), [ax, ay] = corners[i], [bx, by] = corners[(i + 1) % 4];
                        cuts.push(place(ax + t * (bx - ax), ay + t * (by - ay)));
                    }
                    for (let i = 0; i + 1 < cuts.length; i += 2) lines.push({level, line: [cuts[i], cuts[i + 1]]});
                }
            }
        }
        return lines;
    }
    // An SVG elevation profile in `element` from [distance, height] pairs.
    function drawProfile(element, profile) {
        if (!element || !profile?.length) return;
        const known = profile.filter(([, h]) => Number.isFinite(h));
        if (known.length < 2) return;
        const total = profile.at(-1)[0] || 1, low = Math.min(...known.map(p => p[1])), high = Math.max(...known.map(p => p[1]));
        const span = Math.max(20, high - low), W = 320, H = 90;
        const path = known.map(([d, h], i) => (i ? "L" : "M") + (d / total * W).toFixed(1) + " " + (H - 8 - (h - low) / span * (H - 20)).toFixed(1)).join(" ");
        element.innerHTML = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Elevation profile from ' + Math.round(low) +
            ' m to ' + Math.round(high) + ' m" style="width:100%;height:auto"><path d="' + path + ' L' + W + ' ' + H + ' L0 ' + H +
            ' Z" fill="#d9e8d2"/><path d="' + path + '" fill="none" stroke="#3d6b35" stroke-width="2"/>' +
            '<text x="4" y="12" font-size="11" fill="#33413a">' + Math.round(high) + ' m</text>' +
            '<text x="4" y="' + (H - 2) + '" font-size="11" fill="#33413a">' + Math.round(low) + ' m</text></svg>';
    }
    const regionalView = () => !!view?.grids.length;
    return {set, ready, height, contours, drawProfile, useSource, load, prepareView, viewContours, regionalView};
})();
