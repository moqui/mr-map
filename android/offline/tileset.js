// The tiles the drawn map reads (glmap.js), all in one schema (OpenMapTiles layers), from the first source that has them:
//   1. the browsing cache on the device;
//   2. OpenFreeMap (free, open vector tiles of OpenStreetMap, no key), when Stream map is on;
//   3. the downloaded Overture tiles of an installed region, or the open walking map, turned into the same layers here.
// So a downloaded area draws with the same style and no network. Only the tile's name leaves the phone.
window.mapTiles = (() => {
    "use strict";
    const HOST = "https://tiles.openfreemap.org/";
    const EXTENT = 4096;
    const lon = (x, n) => x / n * 360 - 180;
    const lat = (y, n) => Math.atan(Math.sinh(Math.PI * (1 - 2 * y / n))) * 180 / Math.PI;
    const tileX = (v, n) => (v + 180) / 360 * n;
    const tileY = (v, n) => (1 - Math.asinh(Math.tan(Math.max(-85.0511, Math.min(85.0511, v)) * Math.PI / 180)) / Math.PI) * n / 2;

    // ---- A small vector tile writer (Mapbox Vector Tile 2.1) ----
    class Writer {
        constructor() { this.b = []; }
        varint(v) { while (v > 127) { this.b.push(v % 128 | 128); v = Math.floor(v / 128); } this.b.push(v); }
        tag(field, type) { this.varint(field * 8 + type); }
        bytes(field, data) { this.tag(field, 2); this.varint(data.length); for (let i = 0; i < data.length; i++) this.b.push(data[i]); }
        string(field, s) { this.bytes(field, new TextEncoder().encode(s)); }
    }
    const zig = v => v < 0 ? -v * 2 - 1 : v * 2;
    function geometry(type, rings) {
        const out = new Writer();
        let cx = 0, cy = 0;
        if (type === 1) {
            out.varint(1 | rings.length << 3);
            for (const [[x, y]] of rings) { out.varint(zig(x - cx)); out.varint(zig(y - cy)); cx = x; cy = y; }
            return out.b;
        }
        for (const ring of rings) {
            const n = type === 3 ? ring.length - (ring[0][0] === ring.at(-1)[0] && ring[0][1] === ring.at(-1)[1] ? 1 : 0) : ring.length;
            if (n < (type === 3 ? 3 : 2)) continue;
            out.varint(1 | 1 << 3); out.varint(zig(ring[0][0] - cx)); out.varint(zig(ring[0][1] - cy)); [cx, cy] = ring[0];
            out.varint(2 | (n - 1) << 3);
            for (let i = 1; i < n; i++) { out.varint(zig(ring[i][0] - cx)); out.varint(zig(ring[i][1] - cy)); [cx, cy] = ring[i]; }
            if (type === 3) out.varint(7 | 1 << 3);
        }
        return out.b;
    }
    // layers: {name: [{type, rings, properties}]}
    function encode(layers) {
        const tile = new Writer();
        for (const [name, features] of Object.entries(layers)) {
            if (!features.length) continue;
            const layer = new Writer(), keys = new Map(), values = new Map();
            layer.tag(15, 0); layer.varint(2); layer.string(1, name);
            for (const f of features) {
                const geo = geometry(f.type, f.rings);
                if (!geo.length) continue;
                const tags = new Writer();
                for (const [k, v] of Object.entries(f.properties)) {
                    if (v === undefined || v === null || v === "") continue;
                    if (!keys.has(k)) keys.set(k, keys.size);
                    const id = typeof v + v;
                    if (!values.has(id)) values.set(id, [values.size, v]);
                    tags.varint(keys.get(k)); tags.varint(values.get(id)[0]);
                }
                const feature = new Writer();
                feature.bytes(2, tags.b); feature.tag(3, 0); feature.varint(f.type); feature.bytes(4, geo);
                layer.bytes(2, feature.b);
            }
            for (const k of keys.keys()) layer.string(3, k);
            for (const [, v] of values.values()) {
                const value = new Writer();
                if (typeof v === "string") value.string(1, v);
                else if (typeof v === "boolean") { value.tag(7, 0); value.varint(v ? 1 : 0); }
                else if (Number.isInteger(v) && v >= 0) { value.tag(5, 0); value.varint(v); }
                else { value.tag(3, 1); value.b.push(...new Uint8Array(new Float64Array([v]).buffer)); }
                layer.bytes(4, value.b);
            }
            layer.tag(5, 0); layer.varint(EXTENT);
            tile.bytes(3, layer.b);
        }
        return new Uint8Array(tile.b);
    }
    // Every tile starts with a land square: the ground under it is the sea, or the small world overview.
    const LAND = encode({earth: [{type: 3, rings: [[[-64, -64], [EXTENT + 64, -64], [EXTENT + 64, EXTENT + 64], [-64, EXTENT + 64]]], properties: {}}]});
    function join(...parts) {
        const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
        let at = 0;
        for (const p of parts) { out.set(p, at); at += p.length; }
        return out;
    }

    // ---- Overture attributes as OpenMapTiles classes ----
    const parse = v => { if (typeof v !== "string") return v; try { return JSON.parse(v); } catch (_) { return null; } };
    const roadClass = {motorway: "motorway", trunk: "trunk", primary: "primary", secondary: "secondary", tertiary: "tertiary",
        residential: "minor", unclassified: "minor", living_street: "minor", unknown: "minor", service: "service", track: "track",
        path: "path", footway: "path", steps: "path", cycleway: "path", bridleway: "path", pedestrian: "path"};
    const network = (ref, net) => /^US:I/.test(net || "") ? "us-interstate" : /^US:US/.test(net || "") ? "us-highway" : /^US:/.test(net || "") ? "us-state" : "road";
    const landClass = {park: "park", garden: "park", grass: "grass", forest: "wood", wood: "wood", golf_course: "grass", pitch: "pitch", playground: "park",
        cemetery: "cemetery", school: "school", university: "school", college: "school", hospital: "hospital", residential: "residential", retail: "commercial",
        commercial: "commercial", industrial: "industrial", military: "military", recreation_ground: "park", dog_park: "park", nature_reserve: "park", state_park: "park",
        meadow: "grass", farmland: "farmland", beach: "sand", sand: "sand", glacier: "ice"};
    // Overture place categories as [OpenMapTiles poi class]. The words are parts of the basic category.
    const poiClass = [[/restaurant|diner|pizzeria|food_court|steakhouse/, "restaurant"], [/fast_food|food_truck/, "fast_food"], [/cafe|coffee|tea_room/, "cafe"], [/^bar$|pub|brewery|nightlife/, "bar"],
        [/bakery/, "bakery"], [/ice_cream|dessert/, "ice_cream"], [/grocery|supermarket|convenience/, "grocery"], [/hotel|motel|lodging|hostel|resort|inn$/, "lodging"],
        [/gas_station|fuel/, "fuel"], [/charging/, "charging_station"], [/parking/, "parking"], [/bank|credit_union|atm/, "bank"], [/pharmacy|drug/, "pharmacy"], [/hospital|emergency/, "hospital"],
        [/doctor|clinic|dentist|medical/, "doctors"], [/^park$|garden|trail|nature|playground/, "park"], [/museum|gallery/, "museum"], [/theat|cinema|movie/, "theatre"], [/library/, "library"],
        [/college|university/, "college"], [/school|education/, "school"], [/church|mosque|temple|synagogue|religious|worship/, "place_of_worship"], [/post_office/, "post"], [/police/, "police"],
        [/airport/, "airport"], [/train|bus_|transit|metro|station/, "bus"], [/stadium|arena|sport|gym|fitness/, "stadium"], [/government|town_hall|courthouse|city_hall/, "town_hall"], [/shop|store|mall|dealer|market/, "shop"]];
    const classOf = category => poiClass.find(([re]) => re.test(category))?.[1] || null;

    // Clip a line (a list of parts) or a polygon ring to the tile with a small margin.
    const MIN = -128, MAX = EXTENT + 128;
    function clipLine(points) {
        const parts = [];
        let run = null;
        for (let i = 1; i < points.length; i++) {
            const [ax, ay] = points[i - 1], [bx, by] = points[i], dx = bx - ax, dy = by - ay;
            let t0 = 0, t1 = 1;
            const cut = (p, q) => { if (p === 0) return q >= 0; const r = q / p; if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r; } else { if (r < t0) return false; if (r < t1) t1 = r; } return true; };
            if (!(cut(-dx, ax - MIN) && cut(dx, MAX - ax) && cut(-dy, ay - MIN) && cut(dy, MAX - ay))) { run = null; continue; }
            if (!run || t0 > 0) { run = [[ax + t0 * dx, ay + t0 * dy]]; parts.push(run); }
            run.push([ax + t1 * dx, ay + t1 * dy]);
            if (t1 < 1) run = null;
        }
        return parts.map(p => p.map(q => q.map(Math.round)));
    }
    function clipRing(ring) {
        for (const [axis, limit, sign] of [[0, MIN, 1], [0, MAX, -1], [1, MIN, 1], [1, MAX, -1]]) {
            const out = [], inside = p => sign * (p[axis] - limit) >= 0;
            for (let i = 0; i < ring.length; i++) {
                const a = ring[(i + ring.length - 1) % ring.length], b = ring[i];
                if (inside(a) !== inside(b)) { const t = (limit - a[axis]) / (b[axis] - a[axis]); out.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]); }
                if (inside(b)) out.push(b);
            }
            ring = out;
            if (ring.length < 3) return null;
        }
        return ring.map(p => p.map(Math.round));
    }
    const fresh = () => ({landcover: [], landuse: [], park: [], water: [], waterway: [], transportation: [], transportation_name: [], building: [], poi: []});
    const area = ring => { let s = 0; for (let i = 0; i < ring.length; i++) { const [x, y] = ring[i], [u, v] = ring[(i + 1) % ring.length]; s += x * v - u * y; } return s; };
    // A polygon: the first ring outside (clockwise on the screen), the others holes.
    function polygon(rings) {
        const out = [];
        for (const [i, ring] of rings.entries()) {
            const c = clipRing(ring);
            if (!c) { if (!i) return null; continue; }
            if ((area(c) > 0) !== (i === 0)) c.reverse();
            out.push(c);
        }
        return out.length ? out : null;
    }
    function road(out, cls, name, ref, net, props, parts) {
        const kind = roadClass[cls];
        if (!kind || !parts.length) return;
        out.transportation.push({type: 2, rings: parts, properties: {class: kind, subclass: cls, ...props}});
        if (name || ref) out.transportation_name.push({type: 2, rings: parts, properties: {class: kind, name, "name:latin": name, ref, network: ref ? net : undefined, ref_length: ref ? ref.length : undefined}});
    }
    // One display tile from the stored Overture tiles. `read(theme, z, x, y)` answers the stored bytes or null.
    async function overture(z, x, y, read) {
        const out = fresh(), bz = Math.min(z, 13);
        const base = z >= 6 ? await read("base", bz, x >> (z - bz), y >> (z - bz)) : null, streets = z >= 4 ? await read("transportation", z, x, y) : null;
        const places = z === 14 ? await read("places", 14, x, y) : null;
        if (!base && !streets) return null;
        if (base?.byteLength) {
            const layers = vectorMaps.decode(base), k = 2 ** (z - bz), ox = (x - (x >> (z - bz)) * k), oy = (y - (y >> (z - bz)) * k);
            for (const name of ["land_cover", "land_use", "land", "water"]) {
                const layer = layers[name];
                for (let i = 0; i < (layer?.length || 0); i++) {
                    const f = layer.feature(i), p = f.properties, s = EXTENT / f.extent * k;
                    if (f.type === 1) continue;
                    const sub = p.subtype, cls = p.class || sub;
                    const kind = name === "water" ? "water" : name === "land_cover" ? {forest: "wood", grass: "grass", shrub: "grass", snow: "ice", barren: null, crop: "farmland", wetland: "wetland", urban: null}[sub] : landClass[cls];
                    if (!kind || (name === "land" && !/^(wood|forest|grass|sand|beach|glacier)$/.test(cls))) continue;
                    if (name === "water" && f.type === 2 && !/^(river|stream|canal|ditch|drain)$/.test(cls || "")) continue;
                    const rings = f.loadGeometry().map(r => r.map(q => [q.x * s - ox * EXTENT, q.y * s - oy * EXTENT]));
                    if (f.type === 2) {
                        const parts = rings.flatMap(clipLine);
                        if (parts.length) out.waterway.push({type: 2, rings: parts, properties: {class: cls, name: p["@name"], "name:latin": p["@name"], intermittent: p.is_intermittent ? 1 : 0}});
                        continue;
                    }
                    const rs = polygon(rings);
                    if (!rs) continue;
                    if (name === "water") out.water.push({type: 3, rings: rs, properties: {class: cls === "swimming_pool" ? "swimming_pool" : "lake"}});
                    else if (/^(wood|grass|sand|ice|farmland|wetland)$/.test(kind)) out.landcover.push({type: 3, rings: rs, properties: {class: kind}});
                    else if (kind === "park") out.park.push({type: 3, rings: rs, properties: {class: "park"}});
                    else out.landuse.push({type: 3, rings: rs, properties: {class: kind}});
                }
            }
        }
        if (streets?.byteLength) {
            const layer = vectorMaps.decode(streets).segment;
            for (let i = 0; i < (layer?.length || 0); i++) {
                const f = layer.feature(i), p = f.properties, s = EXTENT / f.extent;
                if (f.type !== 2) continue;
                const parts = f.loadGeometry().flatMap(r => clipLine(r.map(q => [q.x * s, q.y * s])));
                if (p.subtype === "rail" || /gauge|rail|tram|subway/.test(p.class || "")) { if (parts.length) out.transportation.push({type: 2, rings: parts, properties: {class: "rail"}}); continue; }
                if (p.subtype === "water") continue;
                // Generalized lines have no class at regional zooms.
                const route = parse(p.routes)?.find(r => r?.ref), flags = String(p.road_flags || ""), one = /"denied"/.test(String(p.access_restrictions || "")) && /"backward"/.test(String(p.access_restrictions || ""));
                road(out, p.class || (z < 14 ? "tertiary" : "residential"), p["@name"], route?.ref, network(route?.ref, route?.network),
                    {ramp: /is_link/.test(flags) || p.subclass === "link" ? 1 : 0, brunnel: /is_bridge/.test(flags) ? "bridge" : /is_tunnel/.test(flags) ? "tunnel" : undefined, oneway: one ? 1 : 0}, parts);
            }
        }
        if (places?.byteLength) {
            const layer = vectorMaps.decode(places).place, list = [];
            for (let i = 0; i < (layer?.length || 0); i++) {
                const f = layer.feature(i), p = f.properties, cls = classOf(p.basic_category || "");
                if (!cls || !p["@name"] || p.operating_status === "permanently_closed" || !(p.confidence > .6)) continue;
                const pt = f.loadGeometry()[0]?.[0], s = EXTENT / f.extent;
                if (pt) list.push({at: [Math.round(pt.x * s), Math.round(pt.y * s)], confidence: p.confidence, properties: {name: p["@name"], "name:latin": p["@name"], class: cls, subclass: p.basic_category}});
            }
            pois(out, list);
        }
        return encode(out);
    }
    // Rank the places of a cell, best first, as the OpenMapTiles `rank` does: rank 1 shows at a wider view.
    function pois(out, list) {
        const cells = new Map();
        for (const p of list.sort((a, b) => b.confidence - a.confidence)) {
            const cell = (p.at[0] >> 9) + ":" + (p.at[1] >> 9), n = (cells.get(cell) || 0) + 1;
            cells.set(cell, n);
            if (n > 30) continue;
            out.poi.push({type: 1, rings: [[p.at]], properties: {...p.properties, rank: n}});
        }
    }
    // One display tile from an open walking map (a JSON file with streets, land and places in local metres).
    function local(z, x, y, pack, degrees) {
        if (!pack || z < 9) return null;
        const n = 2 ** z, out = fresh(), size = 111320 * 360 / n;
        const at = p => { const [la, lo] = degrees(p); return [(tileX(lo, n) - x) * EXTENT, (tileY(la, n) - y) * EXTENT]; };
        const [w, s, e, north] = pack.region?.bounds || [11.245, 43.765, 11.265, 43.78];
        if (tileX(e, n) < x || tileX(w, n) > x + 1 || tileY(s, n) < y || tileY(north, n) > y + 1) return null;
        const near = box => { if (!box) return true; const [l, t] = at([box[0], box[1]]), [r, b] = at([box[2], box[3]]); return r >= MIN && l <= MAX && b >= MIN && t <= MAX; };
        for (const shape of pack.land || []) {
            if (!near(shape.box)) continue;
            const kind = shape[0], rs = polygon(shape.slice(1).map(r => r.map(at)));
            if (!rs) continue;
            if (kind === "water") out.water.push({type: 3, rings: rs, properties: {class: "lake"}});
            else if (kind === "building") { if (z >= 13) out.building.push({type: 3, rings: rs, properties: {}}); }
            else if (kind === "square") out.landuse.push({type: 3, rings: rs, properties: {class: "commercial"}});
            else out.park.push({type: 3, rings: rs, properties: {class: "park"}});
        }
        for (const [kind, name, path, ...rest] of pack.waterways || []) {
            const parts = clipLine(path.map(at));
            if (parts.length) out.waterway.push({type: 2, rings: parts, properties: {class: String(kind).replace("seasonal ", ""), name, "name:latin": name, intermittent: /seasonal/.test(kind) ? 1 : 0}});
        }
        for (const r of pack.roads || []) {
            if (!near(r.box) || (z < 12 && !/^(motorway|trunk|primary|secondary)$/.test(r[0]))) continue;
            road(out, r[0], r[1], null, null, {}, clipLine(r[2].map(at)));
        }
        if (z === 14) {
            const list = [];
            for (const [name, kind, px, py] of pack.places || []) {
                if (kind === "Address") continue;
                const cls = classOf(String(kind || "").replaceAll(" ", "_")), [u, v] = at([px, py]);
                if (cls && u >= 0 && v >= 0 && u < EXTENT && v < EXTENT) list.push({at: [Math.round(u), Math.round(v)], confidence: 1, properties: {name, "name:latin": name, class: cls, subclass: kind}});
            }
            pois(out, list);
        }
        return size && encode(out);
    }

    // ---- Reading ----
    const inflate = async bytes => bytes[0] === 0x1f && bytes[1] === 0x8b ?
        new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer()) : bytes;
    function body(answer) {
        if (answer.bytes) return new Uint8Array(answer.bytes);
        if (answer.bodyBase64) { const s = atob(answer.bodyBase64), out = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i); return out; }
        return new TextEncoder().encode(answer.body || "");
    }
    // The current tile set of OpenFreeMap: a dated path, asked once a day.
    let version = null;
    async function current(read) {
        const kept = (() => { try { return JSON.parse(localStorage.getItem("map.tiles.version") || "null"); } catch (_) { return null; } })();
        if (kept && Date.now() - kept.at < 86400000) return kept.path;
        version ??= (async () => {
            const answer = await read(HOST + "planet");
            if (answer.status !== 200) throw Error("Map tiles unavailable");
            const path = /planet\/[0-9a-z_]+/i.exec(new TextDecoder().decode(await inflate(body(answer))))?.[0];
            if (!path) throw Error("Map tiles unavailable");
            try { localStorage.setItem("map.tiles.version", JSON.stringify({path, at: Date.now()})); } catch (_) {}
            return path;
        })().catch(error => { version = null; if (kept) return kept.path; throw error; });
        return version;
    }
    // ports: {read(url, start, end), online(), pack(), degrees}. `load` answers the bytes of one tile, never an error: a
    // tile nobody has is an empty answer, and `missing` says so (the caller asks again when the network is back).
    function create(ports) {
        const missing = new Set(), waiting = [];
        let active = 0;
        // The newest wish first: that is the map on the screen. A read for later (`quiet`) waits behind all of them.
        const turn = quiet => active < (quiet ? 3 : 6) ? (active++, Promise.resolve()) : new Promise(r => quiet ? waiting.unshift(r) : waiting.push(r));
        const done = () => { const next = waiting.pop(); if (next) next(); else active--; };
        async function network(key, z, x, y, signal, quiet) {
            await turn(quiet);
            try {
                if (signal?.aborted) return null;
                const path = await current(ports.read);
                const answer = await ports.read(HOST + path + "/" + z + "/" + x + "/" + y + ".pbf", undefined, undefined, signal);
                if (answer.status !== 200 && answer.status !== 204) return null;
                const bytes = await inflate(body(answer));
                streetStream.save(key, bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)).catch(() => {});
                return bytes;
            } finally { done(); }
        }
        async function load(z, x, y, signal, quiet = false) {
            const key = "omt/" + z + "/" + x + "/" + y, id = z + "/" + x + "/" + y;
            let bytes = null;
            try { const kept = await streetStream.stored(key); if (kept?.bytes) bytes = new Uint8Array(kept.bytes); } catch (_) {}
            if (!bytes && ports.online() && ports.read) {
                let timer;
                const limit = new Promise(r => { timer = setTimeout(() => r(null), window.mapTileLimit || 9000); });
                try { bytes = await Promise.race([network(key, z, x, y, signal, quiet), limit]); } catch (_) {} finally { clearTimeout(timer); }
            }
            if (!bytes) {
                try {
                    bytes = await overture(z, x, y, async (theme, tz, tx, ty) => (await streetStream.stored([areaDownload.release, theme, tz, tx, ty].join("/")))?.bytes || null);
                } catch (_) {}
                // One source for a tile: a second copy of a layer would hide the first.
                if (!bytes) bytes = local(z, x, y, ports.pack(), ports.degrees());
            }
            if (!bytes) { missing.add(id); ports.onMissing?.({z, x, y}, signal?.aborted); return new ArrayBuffer(0); }
            missing.delete(id);
            return join(LAND, bytes).buffer;
        }
        // The named places of the map itself (parks, peaks, stations, lakes) in z14 tiles around a point, for the
        // search: the place tiles hold businesses and miss many of these. `each(rows)` gets [name, kind, lat, lon].
        async function names([west, south, east, north], each, live = () => true, plain = {}) {
            const n = 16384, list = [];
            for (let x = Math.floor(tileX(west, n)); x <= Math.floor(tileX(east, n)); x++) for (let y = Math.floor(tileY(north, n)); y <= Math.floor(tileY(south, n)); y++) list.push([x, y]);
            if (list.length > 36) return false;
            const cx = (tileX(west, n) + tileX(east, n)) / 2, cy = (tileY(north, n) + tileY(south, n)) / 2;
            list.sort((a, b) => Math.hypot(a[0] + .5 - cx, a[1] + .5 - cy) - Math.hypot(b[0] + .5 - cx, b[1] + .5 - cy));
            await Promise.all(Array.from({length: Math.min(6, list.length)}, async () => {
                while (list.length && live()) {
                    const [x, y] = list.shift(), bytes = await load(14, x, y, undefined, true);
                    if (!bytes.byteLength || !live()) continue;
                    const layers = vectorMaps.decode(bytes), rows = [];
                    for (const id of ["poi", "park", "mountain_peak", "water_name", "aerodrome_label"]) {
                        const layer = layers[id];
                        for (let i = 0; i < (layer?.length || 0); i++) {
                            const f = layer.feature(i), p = f.properties, name = p["name:latin"] || p.name || plain[p.class];
                            if (!name || f.type !== 1) continue;
                            const q = f.loadGeometry()[0][0];
                            rows.push([name, id === "park" ? "park" : id === "mountain_peak" ? "peak" : id === "aerodrome_label" ? "airport" : String(p.subclass || p.class || "place").replaceAll("_", " "),
                                lat(y + q.y / f.extent, n), lon(x + q.x / f.extent, n)]);
                        }
                    }
                    if (rows.length) each(rows);
                }
            }));
            return true;
        }
        // The town around a point, for the next zoom out: kept on the phone, so each tile is read from the network once.
        async function warm(la, lo) {
            for (const [z, near] of [[13, 1], [12, 1], [11, 0], [10, 0]]) {
                const n = 2 ** z, cx = Math.floor(tileX(lo, n)), cy = Math.floor(tileY(la, n)), list = [];
                for (let x = cx - near; x <= cx + near; x++) for (let y = cy - near; y <= cy + near; y++) if (y >= 0 && y < n) list.push([(x + n) % n, y]);
                await Promise.all(list.map(([x, y]) => load(z, x, y, undefined, true)));
            }
        }
        return {load, missing, names, warm};
    }
    // Is one of these points ([lat, lon]) in a missing tile of this zoom?
    function holeAt(missing, zoom, points) {
        const z = Math.max(0, Math.min(14, Math.floor(zoom))), n = 2 ** z;
        return points.some(([la, lo]) => missing.has(z + "/" + (Math.floor(tileX(lo, n)) + n) % n + "/" + Math.floor(tileY(la, n))));
    }
    return {create, encode, overture, local, clipLine, clipRing, classOf, holeAt, LAND};
})();
