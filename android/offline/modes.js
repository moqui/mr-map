// Drive, walk and bike routes over the Overture street tiles along a trip (streetStream.corridor pieces).
// Car rules follow Organic Maps' car model (libs/routing_common/car_model.cpp, libs/routing/index_graph.cpp):
// class speeds, speed limits, one-way and access rules, turn restrictions (prohibited_transitions) and turn
// costs. A car never uses footways, paths, steps, cycleways or bridleways. Bikes follow the bicycle model:
// no motorways, slow on footways and steps. Walks use the pedestrian rules of the walking sections.
window.modeRouter = (() => {
    const carSpeeds = {motorway: 110, trunk: 85, primary: 65, secondary: 55, tertiary: 45, unclassified: 35,
        residential: 28, living_street: 10, service: 15, unknown: 30, track: 5};
    const carLinks = {motorway: 60, trunk: 50, primary: 40, secondary: 35, tertiary: 30};
    // Bike speeds, km/h, on a paved way (the journey check against Valhalla's bicycle model, 18 km/h on paved ways):
    // the time a rider takes. A busy road is no slower to ride, only less pleasant: that is a cost (bikeCost), not a time.
    const bikeSpeeds = {cycleway: 18, residential: 17, living_street: 12, unclassified: 17, tertiary: 17, secondary: 17,
        primary: 17, trunk: 15, service: 15, track: 12, path: 14, footway: 6, pedestrian: 6, bridleway: 8, unknown: 14};
    // How much a rider avoids a way (Organic Maps bicycle model, Valhalla use_roads): busy roads cost more than their
    // time, a way signed for bikes costs its time. The route stays the fastest one a rider would choose.
    const bikeCost = {trunk: 1.8, primary: 1.35, secondary: 1.15, tertiary: 1.05};
    // Unpaved surfaces are slower on a bike (Valhalla: gravel 7, dirt 11 km/h).
    const bikeSurface = {gravel: 8, fine_gravel: 12, compacted: 14, dirt: 10, ground: 10, earth: 10, grass: 7, sand: 5, mud: 5, pebblestone: 7, unpaved: 10};
    // No steps on a bike: a rider cannot ride them (the journey check sent a bike up a flight of steps).
    const vehicles = new Set(["vehicle", "motor_vehicle", "car", "motorcar"]);
    const parse = v => { if (typeof v !== "string") return v; try { return JSON.parse(v); } catch (_) { return undefined; } };
    const modes = ["drive", "walk", "bike"];
    // A car and a bike against Overture's vehicle rules (height, width, length, weight, axles): a rule such as
    // "denied when height greater than 16 ft" (a low bridge) binds trucks, not a car. Lengths in metres, weight in t.
    const sizes = {drive: {height: 1.8, width: 2.1, length: 5.2, weight: 2.6, axle_count: 2}, bike: {height: 1.8, width: .8, length: 2, weight: .15, axle_count: 2}};
    const units = {in: .0254, ft: .3048, yd: .9144, mi: 1609.344, cm: .01, m: 1, km: 1000, oz: 2.835e-5, lb: 4.536e-4, st: 6.35e-3, lt: 1.016, g: 1e-6, kg: .001, t: 1};
    function fits(vehicle, mode) {
        const own = sizes[mode];
        if (!own) return false;
        return vehicle.every(c => {
            const mine = own[c?.dimension], v = +c?.value * (c?.dimension === "axle_count" ? 1 : units[c?.unit] ?? 1);
            if (!Number.isFinite(mine) || !Number.isFinite(v)) return false;
            return {greater_than: mine > v, greater_than_equal: mine >= v, equal: mine === v, less_than: mine < v, less_than_equal: mine <= v}[c.comparison] ?? false;
        });
    }
    // Allowed directions as bits (1 forward, 2 backward), and whether only destination traffic may use it.
    function access(props, mode) {
        const rules = parse(props.access_restrictions) || [], cls = props.class || "unknown";
        if (mode === "walk") {
            const walk = window.areaDownload.directions({class: cls, access_restrictions: rules, road_flags: parse(props.road_flags)});
            return {mask: walk, destination: false};
        }
        if (!(mode === "drive" ? carSpeeds : bikeSpeeds)[cls]) return {mask: 0, destination: false};
        let mask = 3, destination = false;
        for (const r of rules) {
            const when = r.when || {}, used = when.mode || [];
            const applies = !used.length || (mode === "drive" ? used.some(m => vehicles.has(m)) : used.includes("bicycle") || used.includes("vehicle"));
            if (!applies || r.access_type !== "denied" || when.during || r.between) continue;
            // A size rule binds only vehicles of that size; a "recognized" rule (permit holders, staff) binds them only.
            if (Array.isArray(when.vehicle) && when.vehicle.length && !fits(when.vehicle, mode)) continue;
            if (when.recognized?.length) continue;
            if (when.using?.some(u => ["at_destination", "as_customer", "to_deliver"].includes(u))) { destination = true; continue; }
            mask &= when.heading === "forward" ? 2 : when.heading === "backward" ? 1 : 0;
        }
        return {mask, destination};
    }
    // The highest speed of a mode, km/h. No edge is faster, so distance / this speed never overestimates the time
    // left: the A* heuristic stays admissible (the route found is the fastest one).
    const topSpeeds = {drive: 130, bike: 18, walk: 5.5};
    // Travel speed in km/h: a whole-segment speed limit for cars, else the class speed.
    function speed(props, mode) {
        const cls = props.class || "unknown";
        if (mode === "walk") return Math.min(topSpeeds.walk, window.areaDownload.walkSpeeds[cls] || 4.5);
        if (mode === "bike") {
            // A footway or path signed for bicycles is ridden like a cycleway (Overture access: bicycle allowed or
            // designated); else a rider walks it.
            const rules = parse(props.access_restrictions) || [];
            const signed = rules.some(r => ["allowed", "designated"].includes(r?.access_type) && (r.when?.mode || []).includes("bicycle") && !r.when?.during);
            let v = signed && ["footway", "pedestrian", "path", "bridleway"].includes(cls) ? (rules.some(r => r?.access_type === "designated" && (r.when?.mode || []).includes("bicycle")) ? 18 : 15) : bikeSpeeds[cls] || 12;
            const surface = (parse(props.road_surface) || []).map(r => String(r?.value || r || "")).find(Boolean);
            if (surface && bikeSurface[surface]) v = Math.min(v, bikeSurface[surface]);
            return v;
        }
        const link = String(props.subclass || "") === "link" && carLinks[cls];
        let v = link || carSpeeds[cls] || 30;
        for (const s of parse(props.speed_limits) || []) {
            const m = s.max_speed;
            if (s.between || s.when?.heading || !m || !Number.isFinite(+m.value)) continue;
            v = Math.min(v * 1.3, +m.value * (m.unit === "mph" ? 1.609 : 1) * .9);
        }
        return Math.min(topSpeeds.drive, Math.max(5, v));
    }
    // Whether a car speed came from a posted limit (then town and country speeds are already in it).
    const posted = props => (parse(props.speed_limits) || []).some(s => !s.between && !s.when?.heading && Number.isFinite(+s.max_speed?.value));
    // Class speeds in towns, km/h, for a road with no posted limit: a road with a junction every 150 m or less is in a
    // town (Valhalla does the same from road density). Motorways and links keep their speed.
    const townSpeeds = {trunk: 60, primary: 50, secondary: 45, tertiary: 40, unclassified: 30};
    // How a road ranks at a junction: 0 motorway to 5 a minor street. A link ranks as a secondary road.
    const ranks = {motorway: 0, trunk: 1, primary: 2, secondary: 3, tertiary: 4};
    const rankOf = e => e.link ? 3 : ranks[e.cls] ?? 5;
    // What a driver sees and avoids on a way: the posted limit, a ramp, a toll, an unpaved surface and the lanes.
    // Overture gives limits, links and surfaces. Tolls and lanes are used where a source has them, never guessed.
    function facts(props) {
        let limit = null;
        for (const s of parse(props.speed_limits) || []) {
            const m = s.max_speed;
            if (s.between || s.when || !m || !Number.isFinite(+m.value)) continue;
            limit = {value: +m.value, unit: m.unit === "mph" ? "mph" : "km/h"};
        }
        const flags = JSON.stringify(parse(props.road_flags) || []) + JSON.stringify(parse(props.access_restrictions) || []);
        const surface = (parse(props.road_surface) || []).map(r => r?.value || r).join(" ");
        // Lanes: OpenStreetMap turn:lanes ("left|through|through;right"), per direction where tagged, or an array of
        // lanes [{turns: [...]}] from a source that has them. Which lanes to use is chosen per turn (drive.js).
        const lanes = laneList(props["turn:lanes"] ?? props.turn_lanes ?? props.lanes),
            lanesForward = laneList(props["turn:lanes:forward"] ?? props.turn_lanes_forward),
            lanesBackward = laneList(props["turn:lanes:backward"] ?? props.turn_lanes_backward);
        return {limit, lanesForward, lanesBackward, link: String(props.subclass || "") === "link" || /is_link/.test(flags), toll: /toll/i.test(flags) || props.toll === true,
            unpaved: props.class === "track" || /unpaved|gravel|dirt|ground|sand|grass/i.test(surface), lanes,
            highway: props.class === "motorway" || (props.class === "trunk" && String(props.subclass || "") !== "link")};
    }
    // Road numbers and signs: Overture `routes` (ref and network: "I-15", "US-89", "A4") and `destinations` (the signs
    // at a decision: to which segment, with route refs and place names), and an exit number where a source has one
    // (OpenStreetMap junction:ref or exit_ref; Overture's labels have no exit numbers).
    function routeRef(r) {
        const ref = String(r?.ref || "").trim(), net = String(r?.network || "");
        if (!ref || ref.length > 12) return "";
        if (/^US:I(:|$)/.test(net)) return "I-" + ref.replace(/^I[- ]?/i, "");
        if (/^US:US(:|$)/.test(net)) return "US-" + ref.replace(/^US[- ]?/i, "");
        const state = /^US:([A-Z]{2})(:|$)/.exec(net);
        if (state && /^\d+[A-Z]?$/.test(ref)) return state[1] + "-" + ref;
        // A bare number elsewhere says nothing to a driver: keep it only with a class letter from its network.
        if (/^\d+$/.test(ref)) { const k = /:([A-Z]{1,2})$/.exec(net); return k ? k[1] + " " + ref : ""; }
        return ref;
    }
    // "I 15 North" → "I-15 North"; "US 89" → "US-89".
    const signRef = v => String(v || "").trim().replace(/^(I|US|SR|[A-Z]{2}) (\d)/, "$1-$2").slice(0, 40);
    function signs(props) {
        const refs = [...new Set((parse(props.routes) || []).map(routeRef).filter(Boolean))].slice(0, 3);
        const dest = (parse(props.destinations) || []).filter(d => d?.to_segment_id && Array.isArray(d.labels)).map(d => ({
            to: d.to_segment_id, heading: d.when?.heading || "",
            refs: d.labels.filter(l => l?.type === "route_ref").map(l => signRef(l.value)).filter(Boolean),
            toward: d.labels.filter(l => l?.type === "toward_route_ref").map(l => signRef(l.value)).filter(Boolean),
            places: d.labels.filter(l => l?.type === "unknown" || l?.type === "street").map(l => String(l.value || "").trim().slice(0, 40)).filter(Boolean),
            exit: d.labels.filter(l => /exit|junction/i.test(l?.type || "")).map(l => String(l.value || "").trim()).find(Boolean) || ""}));
        const exit = String(props["junction:ref"] ?? props.junction_ref ?? props.exit_ref ?? "").trim().slice(0, 8);
        return {refs, dest, exitRef: exit};
    }
    // A lane list from turn:lanes text or a JSON array: [{turns: ["left"]}, {turns: ["through", "right"]}]; a lane
    // with no arrows ("" or "none") has turns []. Anything else is no lane data.
    function laneList(v) {
        if (v == null || v === "") return null;
        let list = typeof v === "string" && /^[a-z_;| ]*\|[a-z_;| ]*$|^[a-z_;]+$/i.test(v.trim()) ? v.split("|") : parse(v);
        if (!Array.isArray(list) || !list.length || list.length > 12) return null;
        const turns = t => String(t || "").split(";").map(w => w.trim().toLowerCase()).filter(w => w && w !== "none");
        list = list.map(l => typeof l === "string" ? {turns: turns(l)} :
            l && typeof l === "object" ? {turns: (Array.isArray(l.turns) ? l.turns : Array.isArray(l.directions) ? l.directions : []).flatMap(turns)} : null);
        return list.every(Boolean) && list.some(l => l.turns.length) ? list : null;
    }
    // One graph for all three modes from the tile pieces. `project(lat, lon)` gives the map's local metres.
    // What a piece's attributes give its edges, once per tile feature (the pieces of a feature share its attributes, and
    // streetStream.trip builds the graph several times): access per mode, speeds, turn bans and the driver's facts.
    const allDerived = new WeakMap(), carDerived = new WeakMap(), shut = {mask: 0, destination: false};
    function derive(props, only) {
        const derived = only === modes ? allDerived : carDerived;
        if (derived.has(props)) return derived.get(props);
        const rules = Object.fromEntries(modes.map(m => [m, only.includes(m) ? access(props, m) : shut]));
        let info = null;
        if (modes.some(m => rules[m].mask)) {
            const bans = [];
            for (const t of parse(props.prohibited_transitions) || []) {
                const seq = t.sequence || [], when = t.when || {};
                if (seq.length !== 1 || !seq[0].segment_id || (when.mode?.length && !when.mode.some(m => vehicles.has(m))) || when.during) continue;
                bans.push([props.id + "|" + (when.heading === "backward" ? 2 : when.heading === "forward" ? 1 : 3), seq[0].segment_id]);
            }
            const name = parse(props.names)?.primary || props["@name"] || props.class || "";
            info = {bans, speeds: Object.fromEntries(only.map(m => [m, speed(props, m)])),
                edge: {name, seg: props.id || "", cls: props.class || "unknown", rules, posted: posted(props), ...facts(props), ...signs(props)}};
        }
        derived.set(props, info);
        return info;
    }
    // Each node keeps its tile-grid key and its place in degrees; `border` holds the nodes where a road leaves the
    // tiles read so far (a tile-edge key that only one piece uses), for the tile choice in streetStream.trip.
    // `only`: the modes the graph is for; a drive's graph (["drive"]) skips the rules and speeds of the others.
    function build(pieces, project, only = modes) {
        const uses = new Map(), pieceUses = new Map();
        for (const p of pieces) p.keys.forEach((k, i) => uses.set(k, (uses.get(k) || 0) + (i === 0 || i === p.keys.length - 1 ? 2 : 1)));
        for (const p of pieces) for (const k of [p.keys[0], p.keys.at(-1)]) if (k.startsWith("e:")) pieceUses.set(k, (pieceUses.get(k) || 0) + 1);
        const nodes = new Map(), points = [], keys = [], places = [];
        const node = (key, xy, deg) => { if (!nodes.has(key)) { nodes.set(key, points.length); points.push(xy); keys.push(key); places.push(deg); } return nodes.get(key); };
        const edges = [], banned = new Map();
        for (const p of pieces) {
            const props = p.props, info = derive(props, only);
            if (!info) continue;
            // The projected points, kept on the piece while its points stay the same (trip builds several times).
            if (p.xyFor !== project || p.xy?.length !== p.coords.length) { p.xy = p.coords.map(([lon, lat]) => project(lat, lon)); p.xyFor = project; }
            const xy = p.xy;
            for (const [key, seg] of info.bans) {
                if (!banned.has(key)) banned.set(key, new Set());
                banned.get(key).add(seg);
            }
            let from = 0;
            for (let i = 1; i < p.keys.length; i++) {
                if (uses.get(p.keys[i]) < 2 && i < p.keys.length - 1) continue;
                const shape = xy.slice(from, i + 1);
                let length = 0;
                for (let j = 1; j < shape.length; j++) length += Math.hypot(shape[j][0] - shape[j - 1][0], shape[j][1] - shape[j - 1][1]);
                if (length > 0) edges.push({a: node(p.keys[from], xy[from], p.coords[from]), b: node(p.keys[i], xy[i], p.coords[i]), shape, length,
                    ...info.edge, speeds: {...info.speeds}});
                from = i;
            }
        }
        // The car's ways at each node, for the junction delays.
        const at = points.map(() => []);
        for (const e of edges) if (e.rules.drive.mask) { at[e.a].push(e); at[e.b].push(e); }
        // Town speeds: the junctions along each Overture segment, per length.
        const spans = new Map();
        for (const e of edges) { const s = spans.get(e.seg) || {length: 0, n: 0}; s.length += e.length; s.n++; spans.set(e.seg, s); }
        for (const e of edges) {
            const town = townSpeeds[e.cls], s = spans.get(e.seg);
            if (town && !e.posted && !e.link && s.n >= 3 && s.length / s.n <= 150) e.speeds.drive = Math.min(e.speeds.drive, town);
        }
        const border = new Set();
        for (const [k, n] of pieceUses) if (n === 1 && nodes.has(k)) border.add(nodes.get(k));
        // The fastest way of each mode in this graph, for the A* heuristic (traffic only makes ways slower).
        const top = Object.fromEntries(only.map(m => [m, edges.reduce((v, e) => e.rules[m].mask ? Math.max(v, e.speeds[m]) : v, 1)]));
        return {edges, points, banned, keys, places, at, border, top};
    }
    function heading(a, b) { return Math.atan2(b[1] - a[1], b[0] - a[0]); }
    // The last two points of a way in travel order and the first two: a directed way of the graph has its edge and
    // direction, a leg or a partial way has its own shape.
    function lastTwo(x) {
        const s = x.shape || x.edge.shape;
        return x.shape || x.forward ? [s[Math.max(0, s.length - 2)], s.at(-1)] : [s[Math.min(1, s.length - 1)], s[0]];
    }
    function firstTwo(x) {
        const s = x.shape || x.edge.shape;
        return x.shape || x.forward ? [s[0], s[Math.min(1, s.length - 1)]] : [s.at(-1), s[Math.max(0, s.length - 2)]];
    }
    // The heading a way ends with and starts with; a directed way of the graph keeps them (a long search asks often).
    const endsAt = x => { if (x.out !== undefined) return x.out; const [a, b] = lastTwo(x), v = heading(a, b); if (!x.shape) x.out = v; return v; };
    const startsAt = x => { if (x.into !== undefined) return x.into; const [a, b] = firstTwo(x), v = heading(a, b); if (!x.shape) x.into = v; return v; };
    function angle(prev, next) {
        let d = startsAt(next) - endsAt(prev);
        if (d > Math.PI) d -= 2 * Math.PI; else if (d <= -Math.PI) d += 2 * Math.PI;
        return d * 180 / Math.PI;
    }
    // The closest point of a usable edge: the edge, its segment index, the fraction and the gap in metres.
    function snap(graph, mode, pin, limit, root = null) {
        const parts = root === null ? null : components(graph, mode);
        let best = null;
        const px = pin[0], py = pin[1];
        for (const e of graph.edges) {
            if (!e.rules[mode].mask) continue;
            // An edge farther than its own length and the best gap cannot be closer.
            const s = e.shape[0], reach = e.length + (best ? best.gap : limit);
            if (Math.abs(s[0] - px) > reach || Math.abs(s[1] - py) > reach) continue;
            if (parts && parts.of(e) !== root) continue;
            for (let i = 1; i < e.shape.length; i++) {
                const a = e.shape[i - 1], b = e.shape[i], dx = b[0] - a[0], dy = b[1] - a[1], q = dx * dx + dy * dy;
                if (!q) continue;
                const t = Math.max(0, Math.min(1, ((pin[0] - a[0]) * dx + (pin[1] - a[1]) * dy) / q));
                const point = [a[0] + t * dx, a[1] + t * dy], gap = Math.hypot(pin[0] - point[0], pin[1] - point[1]);
                if (gap < limit && (!best || gap < best.gap)) best = {e, i, t, point, gap};
            }
        }
        return best;
    }
    // The connected parts of a mode's network (undirected), each with its length in metres. Street tiles hold many
    // fragments that join nothing: a lone sidewalk, a parking aisle, a driveway.
    function components(graph, mode) {
        graph.parts ??= {};
        if (graph.parts[mode]) return graph.parts[mode];
        const parent = graph.points.map((_, i) => i);
        const find = i => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
        const used = graph.edges.filter(e => e.rules[mode].mask);
        for (const e of used) parent[find(e.a)] = find(e.b);
        const size = new Map();
        let main = null;
        for (const e of used) {
            const r = find(e.a), s = (size.get(r) || 0) + e.length;
            size.set(r, s);
            if (main === null || s > size.get(main)) main = r;
        }
        return graph.parts[mode] = {of: e => find(e.a), size: r => size.get(r) || 0, main};
    }
    // The start and end on one connected network. When the closest ways are on two parts that do not meet, both
    // ends move to the larger part, then to the main network, so a pin beside a fragment still gets a route.
    function ends(graph, mode, from, to, limit) {
        const start = snap(graph, mode, from, limit), end = snap(graph, mode, to, limit);
        if (!start || !end) return [start, end];
        const parts = components(graph, mode), a = parts.of(start.e), b = parts.of(end.e);
        if (a === b) return [start, end];
        for (const root of new Set([parts.size(a) >= parts.size(b) ? a : b, parts.main])) {
            const s = parts.of(start.e) === root ? start : snap(graph, mode, from, limit, root);
            const e = parts.of(end.e) === root ? end : snap(graph, mode, to, limit, root);
            if (s && e) return [s, e];
        }
        return [start, end];
    }
    // Split the shape of an edge at a snapped point: the part before and the part after it.
    function split(s) {
        const before = [...s.e.shape.slice(0, s.i), s.point], after = [s.point, ...s.e.shape.slice(s.i)];
        const len = shape => shape.reduce((m, p, j) => j ? m + Math.hypot(p[0] - shape[j - 1][0], p[1] - shape[j - 1][1]) : 0, 0);
        return {before, after, lb: len(before), la: len(after)};
    }
    // A turn's cost in seconds for a car: a left turn waits longer than a right turn.
    // A U-turn is a last resort: ten minutes, so a route around the block always wins.
    function turnCost(mode, a, b) {
        if (mode !== "drive") return 0;
        const t = angle(a, b);
        if (Math.abs(t) > 155) return 600;
        return Math.abs(t) > 50 ? (t > 0 ? 3 : 7) : 0;
    }
    // The expected wait at a junction, in seconds, for a car going from edge `a` to edge `b` at `node`. Overture has
    // no traffic signals or stop signs, so the wait comes from the classes of the roads that meet, as Valhalla costs
    // intersections with no signal tag: two main roads that cross are most often signalled (8 s on average, red or
    // green), a minor road that meets a main road has a stop or a signal (8 s in, 3 s out), and minor streets that
    // cross have stop or yield signs (3 s). A motorway and its ramps have no at-grade junctions. The second node of a
    // divided crossing (an edge under 30 m between two junctions) adds nothing.
    function junction(graph, mode, a, b, node) {
        if (mode !== "drive" || !graph.at || !a || !b) return 0;
        const list = graph.at[node];
        if (!list || list.length < 3 || a.length < 30) return 0;
        if (a.cls === "motorway" || b.cls === "motorway" || (a.link && b.link)) return 0;
        let cross = 5;
        for (const e of list) if (e !== a && e !== b && e.seg !== a.seg && e.seg !== b.seg) cross = Math.min(cross, rankOf(e));
        const from = rankOf(a), to = rankOf(b), mine = Math.min(from, to);
        if (cross >= 5) return mine <= 3 ? 0 : 1;
        if (cross <= 3) return from <= 3 && to > 3 ? 3 : 8;
        return mine <= 3 ? 1 : 3;
    }
    // km/h on an edge now: the road speed, or the traffic speed when it is slower.
    function edgeSpeed(e, mode, opts) {
        const free = e.speeds[mode], now = mode === "drive" ? opts.traffic?.get(e.seg) : null;
        return Number.isFinite(now) && now > 0 ? Math.min(free, Math.max(3, now)) : free;
    }
    const avoided = (e, avoid) => !!avoid && ((avoid.highways && e.highway) || (avoid.tolls && e.toll) || (avoid.unpaved && e.unpaved));
    // Edge-based A* on travel time (search). A state is a directed edge, so turn restrictions, turn costs and junction
    // waits apply.
    // Options: avoid {highways, tolls, unpaved}; heading, the car's direction in the local grid (radians), so a start
    // against it costs a U-turn and the closest ways in the car's direction are tried; penalty, a Map of edge to a
    // factor (for alternatives); traffic, a Map of Overture segment ID to the speed now in km/h.
    function route(graph, mode, from, to, opts = {}) {
        const began = (globalThis.performance || Date).now();
        const found = routeOnce(graph, mode, from, to, opts);
        if (found) found.ms = Math.round((globalThis.performance || Date).now() - began);
        return found;
    }
    function routeOnce(graph, mode, from, to, opts) {
        const limit = opts.limit ?? (mode === "drive" ? 250 : 175);
        const [start, end] = ends(graph, mode, from, to, limit);
        if (!start || !end) return null;
        const root = components(graph, mode).of(end.e);
        // A moving car can be on either carriageway or a ramp: start from the closest ways and let the heading choose.
        const moving = mode === "drive" && Number.isFinite(opts.heading);
        // Only ways within 20 m: a parallel carriageway or a ramp, never a cross street the car has already passed.
        const startsWith = moving ? [start, ...nearby(graph, mode, from, Math.min(limit, 20), start.e, root)] : [start];
        const first = search(graph, mode, startsWith, end, opts);
        if (first) return first;
        // A one-way way or a fragment can make the closest way unreachable. Try the next closest ways at each end.
        const starts = [start, ...nearby(graph, mode, from, limit, start.e, root)];
        const finishes = [end, ...nearby(graph, mode, to, limit, end.e, root)];
        for (const s of starts) for (const e of finishes) {
            if (s === start && e === end) continue;
            const found = search(graph, mode, [s], e, opts);
            if (found) return found;
        }
        return null;
    }
    // Up to `count` routes: the fastest, then routes found with the edges of the routes so far made slower, kept when
    // they take at most 40 % longer and share less than 70 % of their length with every route already kept.
    // An avoid option is dropped (and the result says so) when no route exists with it.
    function routes(graph, mode, from, to, opts = {}, count = 3) {
        let used = opts, best = opts.found || route(graph, mode, from, to, used), relaxed = false;
        if (!best && opts.avoid && Object.values(opts.avoid).some(Boolean)) { used = {...opts, avoid: null}; best = route(graph, mode, from, to, used); relaxed = !!best; }
        // A pin far from any road (a field, a parking lot): the route ends at the closest road, up to 2 km away.
        if (!best && used.limit === undefined) { used = {...used, limit: 2000}; best = route(graph, mode, from, to, used); }
        if (!best) return [];
        best.relaxed = relaxed;
        best.used = used;
        const kept = [best], penalty = new Map();
        for (let tries = 0; kept.length < count && tries < count + 1; tries++) {
            slower(kept, penalty);
            keep(kept, route(graph, mode, from, to, {...used, penalty}));
        }
        return kept.sort((a, b) => a.seconds - b.seconds);
    }
    const slower = (kept, penalty) => { for (const r of kept) for (const part of r.parts) if (part.edge) penalty.set(part.edge, (penalty.get(part.edge) || 1) * 1.7); };
    function keep(kept, next) {
        const best = kept[0];
        if (!next || next.seconds > best.seconds * 1.4) return;
        const edges = new Set(next.parts.map(p => p.edge));
        const distinct = kept.every(r => r.parts.reduce((m, p) => m + (edges.has(p.edge) ? p.length : 0), 0) < .7 * Math.min(next.metres, r.metres));
        if (distinct) { next.relaxed = best.relaxed; kept.push(next); }
    }
    // The other routes for a route that routes() found and that is on the screen now: the same as routes() with a `count`
    // of 3, without the first search again, and in parts of about 10 ms so that the map and the buttons go on.
    // `live` ends it when the trip is not wanted any more. On a 74 km drive the other routes held the screen for seconds.
    async function alternatives(graph, mode, from, to, first, live = () => true, count = 3) {
        const kept = [first], penalty = new Map(), used = first.used || {}, clock = globalThis.performance || Date;
        const [start, end] = ends(graph, mode, from, to, used.limit ?? (mode === "drive" ? 250 : 175));
        for (let tries = 0; start && end && kept.length < count && tries < count + 1; tries++) {
            slower(kept, penalty);
            const work = searching(graph, mode, [start], end, {...used, penalty});
            let step, since = clock.now();
            while (!(step = work.next()).done) if (clock.now() - since > 10) {
                await new Promise(done => setTimeout(done, 0));
                if (!live()) return null;
                since = clock.now();
            }
            keep(kept, step.value);
            await new Promise(done => setTimeout(done, 0));
            if (!live()) return null;
        }
        return kept.sort((a, b) => a.seconds - b.seconds);
    }
    // Drive time in seconds from one point to many (no turn rules): a node Dijkstra, then the part of each target's
    // edge. A target off the network, or out of reach, gets null.
    function times(graph, mode, from, targets, opts = {}) {
        // Both ends snap to the main connected network, as route() does: the closest way to a place is often a lone
        // parking aisle or driveway that joins nothing, and no time reaches it.
        const limit = opts.limit ?? 250, parts = components(graph, mode), root = parts.main;
        const near = p => { const s = snap(graph, mode, p, limit); return !s || root === null || parts.of(s.e) === root ? s : snap(graph, mode, p, limit, root) || s; };
        const start = near(from);
        if (!start) return targets.map(() => null);
        const out = new Map();
        for (const e of graph.edges) {
            const m = e.rules[mode].mask, t = e.length / (edgeSpeed(e, mode, opts) / 3.6);
            if (m & 1) { if (!out.has(e.a)) out.set(e.a, []); out.get(e.a).push([e.b, t, e]); }
            if (m & 2) { if (!out.has(e.b)) out.set(e.b, []); out.get(e.b).push([e.a, t, e]); }
        }
        const S = split(start), v = edgeSpeed(start.e, mode, opts) / 3.6, best = new Map(), by = new Map(), heap = [];
        const push = (c, n) => { heap.push([c, n]); for (let i = heap.length - 1; i > 0;) { const j = (i - 1) >> 1; if (heap[j][0] <= heap[i][0]) break; [heap[i], heap[j]] = [heap[j], heap[i]]; i = j; } };
        const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; for (let i = 0;;) { const l = 2 * i + 1, r = l + 1; let m = i;
            if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[i], heap[m]] = [heap[m], heap[i]]; i = m; } } return top; };
        const mask = start.e.rules[mode].mask;
        by.set(start.e.a, start.e); by.set(start.e.b, start.e);
        if (mask & 1) { best.set(start.e.b, S.la / v); push(S.la / v, start.e.b); }
        if (mask & 2) { const c = S.lb / v; if (c < (best.get(start.e.a) ?? Infinity)) { best.set(start.e.a, c); push(c, start.e.a); } }
        const cap = opts.maxSeconds ?? 3600;
        while (heap.length) {
            const [c, n] = pop();
            if (c > (best.get(n) ?? Infinity) || c > cap) continue;
            const came = by.get(n);
            for (const [m, t, e] of out.get(n) || []) {
                // The wait at the junction and a mean turn (5 s) onto another street, as in a route.
                const k = c + t + junction(graph, mode, came, e, n) + (mode === "drive" && came && came.name !== e.name ? 5 : 0);
                if (k < (best.get(m) ?? Infinity)) { best.set(m, k); by.set(m, e); push(k, m); }
            }
        }
        return targets.map(p => {
            const s = near(p);
            if (!s) return null;
            if (s.e === start.e) return Math.abs(split(s).lb - S.lb) / v;
            const T = split(s), w = edgeSpeed(s.e, mode, opts) / 3.6, m = s.e.rules[mode].mask;
            const via = Math.min(m & 1 ? (best.get(s.e.a) ?? Infinity) + T.lb / w : Infinity, m & 2 ? (best.get(s.e.b) ?? Infinity) + T.la / w : Infinity);
            return Number.isFinite(via) ? via + s.gap / 8 : null;
        });
    }
    // The tile choice of streetStream.trip: a node A* from `from` to `to` over the ways read so far, with no turn costs
    // or waits, so its times are never more than a route's. It answers the time of the best way it found to the end
    // (Infinity with none) and the border nodes (graph.border: a road leaves the tiles read there) it reached with
    // f = time so far + straight distance at top speed under that time. Past such a node a faster route may exist,
    // so the tiles beyond it are read next. The time to beat is `opts.bound` (a route on these ways, with its turns
    // and junction waits); with none, a node within 300 m of the end counts as the end, plus the rest at 5 m/s.
    function frontier(graph, mode, from, to, opts = {}) {
        // Start on the largest network part near the point: the closest way is often a lone parking aisle.
        const parts = components(graph, mode);
        let start = null;
        const lim = opts.limit ?? 250;
        for (const e of graph.edges) {
            if (!e.rules[mode].mask) continue;
            // A quick test first: an edge whose box is farther than the limit cannot be the start.
            e.box ??= e.shape.reduce((b, [x, y]) => [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)], [Infinity, Infinity, -Infinity, -Infinity]);
            if (from[0] < e.box[0] - lim || from[0] > e.box[2] + lim || from[1] < e.box[1] - lim || from[1] > e.box[3] + lim) continue;
            const s = snap({edges: [e]}, mode, from, lim);
            if (s && (!start || parts.size(parts.of(e)) > parts.size(parts.of(start.e)) * 1.01 ||
                (parts.of(e) === parts.of(start.e) && s.gap < start.gap))) start = s;
        }
        if (!start) return {seconds: Infinity, open: [], visited: 0};
        const out = directed(graph, mode), points = graph.points, top = Math.min(topSpeeds[mode], graph.top?.[mode] || topSpeeds[mode]) / 3.6;
        const h = node => Math.hypot(points[node][0] - to[0], points[node][1] - to[1]) / top;
        const g = new Float64Array(points.length).fill(Infinity), heap = [], open = [];
        // `opts.bound`: the time of a real route (with turns and waits) found on these ways; nothing slower is open.
        // `opts.slack`: how much longer a real route is than the way found here; then the first end reached sets the bound.
        let best = opts.bound ?? Infinity, end = Infinity, visited = 0;
        const push = (c, node) => {
            heap.push([c + h(node), c, node]);
            for (let i = heap.length - 1; i > 0;) { const j = (i - 1) >> 1; if (heap[j][0] <= heap[i][0]) break; [heap[i], heap[j]] = [heap[j], heap[i]]; i = j; }
        };
        const pop = () => {
            const first = heap[0], last = heap.pop();
            if (heap.length) { heap[0] = last; for (let i = 0;;) { const l = 2 * i + 1, r = l + 1; let m = i;
                if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
                if (m === i) break; [heap[i], heap[m]] = [heap[m], heap[i]]; i = m; } }
            return first;
        };
        const S = split(start), v = edgeSpeed(start.e, mode, opts) / 3.6, mask = start.e.rules[mode].mask;
        if (mask & 1) { g[start.e.b] = S.la / v; push(S.la / v, start.e.b); }
        if (mask & 2 && S.lb / v < g[start.e.a]) { g[start.e.a] = S.lb / v; push(S.lb / v, start.e.a); }
        const reached = [];
        while (heap.length) {
            const [f, c, node] = pop();
            if (c > g[node]) continue;
            if (f >= best) break;
            visited++;
            const left = Math.hypot(points[node][0] - to[0], points[node][1] - to[1]);
            if (left <= 300) { end = Math.min(end, c + left / 5); if (opts.bound === undefined) best = Math.min(best, end * (opts.slack || 1)); }
            if (graph.border?.has(node)) reached.push({node, f});
            for (const d of out.get(node) || []) {
                const t = c + d.edge.length / (edgeSpeed(d.edge, mode, opts) / 3.6);
                if (t < g[d.to]) { g[d.to] = t; push(t, d.to); }
            }
        }
        for (const r of reached) if (r.f < best) open.push(r);
        return {seconds: best, end, open, visited};
    }
    // The closest points of up to two other usable edges of one network part, closest first.
    function nearby(graph, mode, pin, limit, skip, root) {
        const parts = components(graph, mode), found = [];
        for (const e of graph.edges) {
            if (e === skip || !e.rules[mode].mask || parts.of(e) !== root) continue;
            const s = snap({edges: [e]}, mode, pin, limit);
            if (s) found.push(s);
        }
        return found.sort((x, y) => x.gap - y.gap).slice(0, 2);
    }
    // The directed ways of a mode, built once per graph: from each node, the ways a traveller may take.
    function directed(graph, mode) {
        graph.directed ??= {};
        if (graph.directed[mode]) return graph.directed[mode];
        const out = new Map(), list = [];
        const add = (edge, forward) => {
            const d = {edge, forward, from: forward ? edge.a : edge.b, to: forward ? edge.b : edge.a, length: edge.length, id: list.length};
            list.push(d);
            if (!out.has(d.from)) out.set(d.from, []);
            out.get(d.from).push(d);
        };
        for (const e of graph.edges) { const m = e.rules[mode].mask; if (m & 1) add(e, true); if (m & 2) add(e, false); }
        out.count = list.length;
        return graph.directed[mode] = out;
    }
    // The points of a directed way in travel order.
    const shapeOf = d => d.shape || (d.forward ? d.edge.shape : d.edge.shape.slice().reverse());
    // Edge-based A* from snapped points to another, on travel time. The heuristic is the straight distance to the end
    // at the mode's top speed (topSpeeds): it never overestimates, so the route is the same as Dijkstra's, but the
    // search visits only the nodes that can lead to a faster route. `opts.heuristic === false` runs plain Dijkstra.
    function search(graph, mode, starts, end, opts = {}) {
        const work = searching(graph, mode, starts, end, opts);
        for (;;) { const step = work.next(); if (step.done) return step.value; }
    }
    // The same search in parts of 400 ways, so a caller can give the screen its turn between them (alternatives).
    function* searching(graph, mode, starts, end, opts = {}) {
        const out = directed(graph, mode);
        const factor = e => (opts.penalty?.get(e) || 1) * (mode === "bike" && !e.link ? bikeCost[e.cls] || 1 : 1);
        const speedOf = e => edgeSpeed(e, mode, opts) / 3.6;
        const realOf = d => d.edge.length / speedOf(d.edge) * (d.edge.rules[mode].destination ? 5 : 1);
        const top = Math.min(topSpeeds[mode], graph.top?.[mode] || topSpeeds[mode]) / 3.6, goal = end.point, points = graph.points;
        const h = opts.heuristic === false ? () => 0 : node => Math.hypot(points[node][0] - goal[0], points[node][1] - goal[1]) / top;
        const T = split(end);
        // Costs by the number of the directed way; the few starts have their own numbers after them.
        const total = graph.directed[mode].count, costs = new Float64Array(total + 16).fill(Infinity), prev = new Array(total + 16), heap = [];
        let visited = 0;
        // Heap of [f, g, directed way]: f = g + h(to).
        const push = (g, d) => {
            heap.push([g + h(d.to), g, d]);
            for (let i = heap.length - 1; i > 0;) { const j = (i - 1) >> 1; if (heap[j][0] <= heap[i][0]) break; [heap[i], heap[j]] = [heap[j], heap[i]]; i = j; }
        };
        const pop = () => {
            const top = heap[0], last = heap.pop();
            if (heap.length) { heap[0] = last; for (let i = 0;;) { const l = 2 * i + 1, r = l + 1; let m = i;
                if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
                if (m === i) break; [heap[i], heap[m]] = [heap[m], heap[i]]; i = m; } }
            return top;
        };
        // The car's heading: a start against it is a U-turn; a closer way in the car's direction wins over a far one.
        const against = shape => {
            if (!Number.isFinite(opts.heading) || shape.length < 2) return 0;
            const a = heading(shape[0], shape[1]), d = Math.abs(Math.atan2(Math.sin(a - opts.heading), Math.cos(a - opts.heading))) * 180 / Math.PI;
            return d > 110 ? 3600 : d > 60 ? 20 : 0;
        };
        // The cost of going from one way to the next at a node: the turn and the expected wait at the junction.
        const transition = (d, n, node) => turnCost(mode, d, n) + junction(graph, mode, d.edge, n.edge, node);
        let finish = null, seedId = total;
        const mEnd = end.e.rules[mode].mask;
        for (const start of starts) {
            const S = split(start), m0 = start.e.rules[mode].mask, extra = starts.length > 1 ? start.gap / 4 : 0;
            // Same edge: go straight along it when the direction allows.
            if (start.e === end.e) {
                const forward = start.i + start.t <= end.i + end.t;
                if (m0 & (forward ? 1 : 2)) {
                    const a = Math.min(start.i + start.t, end.i + end.t), b = Math.max(start.i + start.t, end.i + end.t);
                    const shape = [forward ? start.point : end.point, ...start.e.shape.slice(Math.ceil(a), Math.floor(b) + 1), forward ? end.point : start.point];
                    const line = forward ? shape : shape.slice().reverse();
                    const length = Math.abs(S.lb - T.lb), time = length / speedOf(start.e), cost = time + extra + against(line);
                    if (!finish || cost < finish.cost) finish = {cost, direct: {shape: line, length, name: start.e.name, time, edge: start.e}, start};
                }
            }
            const seeds = [];
            if (m0 & 1) seeds.push({to: start.e.b, shape: S.after, length: S.la, edge: start.e, forward: true});
            if (m0 & 2) seeds.push({to: start.e.a, shape: S.before.slice().reverse(), length: S.lb, edge: start.e, forward: false});
            for (const s of seeds) {
                const real = s.length / speedOf(s.edge), d = {...s, id: seedId++, real, start};
                const cost = real + extra + against(s.shape);
                costs[d.id] = cost; prev[d.id] = null; push(cost, d);
            }
        }
        while (heap.length) {
            const [f, cost, d] = pop();
            if (cost > costs[d.id]) continue;
            if (finish && f >= finish.cost) break;
            if (++visited % 400 === 0) yield;
            // Reaching the end edge: finish along it to the snapped point.
            if (d.to === (mEnd & 1 ? end.e.a : -1) || d.to === (mEnd & 2 ? end.e.b : -1)) {
                const forward = d.to === end.e.a;
                const tail = forward ? T.before : T.after.slice().reverse(), length = forward ? T.lb : T.la;
                const wait = transition(d, {edge: end.e, shape: tail}, d.to);
                const total = cost + wait + length / speedOf(end.e);
                if (!finish || total < finish.cost) finish = {cost: total, d, tail, length, wait};
            }
            const ways = out.get(d.to);
            if (!ways) continue;
            const ban = mode === "drive" && graph.banned.size ? graph.banned.get(d.edge.seg + "|" + (d.forward ? 1 : 2)) || graph.banned.get(d.edge.seg + "|3") : null;
            for (const n of ways) {
                // Without the wait at the junction it is already too late: no need to work the wait out.
                const least = cost + realOf(n) * factor(n.edge);
                if (least >= costs[n.id]) continue;
                if (opts.avoid && avoided(n.edge, opts.avoid) && n.edge !== end.e) continue;
                if (mode === "drive" && (n.edge === d.edge || (ban && ban.has(n.edge.seg) && n.edge.seg !== d.edge.seg))) continue;
                const next = least + transition(d, n, d.to);
                if (next < costs[n.id] && !(finish && next + h(n.to) >= finish.cost)) { costs[n.id] = next; prev[n.id] = d; push(next, n); }
            }
        }
        if (!finish) return null;
        if (finish.direct) return Object.assign(result(mode, [finish.direct], finish.start, end), {visited});
        // The legs from the end back to the start, each with the wait before it (turn and junction).
        const legs = [{shape: finish.tail, length: finish.length, name: end.e.name, time: finish.length / speedOf(end.e), edge: end.e, wait: finish.wait,
            fork: mode === "drive" ? fork(finish.d, {edge: end.e, from: finish.d.to, shape: finish.tail}) : null}];
        let first = null;
        for (let d = finish.d; d; d = prev[d.id]) {
            const p = prev[d.id];
            legs.push({shape: shapeOf(d), length: d.length, name: d.edge.name, time: d.real ?? realOf(d), edge: d.edge, wait: p ? transition(p, d, d.from) : 0,
                fork: p && mode === "drive" ? fork(p, d) : null});
            first = d;
        }
        legs.reverse();
        return Object.assign(result(mode, legs, first.start, end), {visited});
        // A fork: the car goes on at a small angle while another way also goes on ahead (a motorway split, an exit
        // ramp, a slip lane). It is said as "keep left" or "keep right", or as an exit when the road it leaves goes on.
        function fork(p, d) {
            const mine = angle(p, d), same = (x, y) => x.name === y.name && x.cls === y.cls && !!x.link === !!y.link;
            // Going on along the same road past an exit or a slip lane is no fork.
            if (Math.abs(mine) >= 45 || same(p.edge, d.edge)) return null;
            let other = null;
            for (const n of out.get(d.from) || []) {
                if (n.edge === d.edge || n.edge === p.edge || avoided(n.edge, opts.avoid)) continue;
                const t = angle(p, n);
                if (Math.abs(t) < 45 && (!other || Math.abs(t) < Math.abs(other.t))) other = {t, n};
            }
            // The main road going on from a ramp's end, a ramp that only splits off a road of the same class: no fork.
            if (!other || (other.n.edge.link && !d.edge.link && d.edge.cls === p.edge.cls)) return null;
            const cue = mine > other.t ? "slightRight" : "slightLeft";
            const leaves = p.edge.highway && (other.n.edge.name === p.edge.name || other.n.edge.seg === p.edge.seg) && d.edge.name !== p.edge.name;
            return {cue, exit: leaves};
        }
    }
    // Names that are only a road class, never spoken or shown as a street.
    const generic = /^(footway|path|pedestrian|residential|unclassified|tertiary|secondary|primary|trunk|motorway|cycleway|track|bridleway|service|living_street|unknown)$/i;
    // The lanes of an edge in the direction the route drives it: turn:lanes:forward or :backward, else turn:lanes on
    // a one-way road (OpenStreetMap tags the lanes of a two-way road per direction).
    function laneOf(e, shape) {
        if (!e || !shape?.length) return null;
        const a = e.shape[0], z = e.shape.at(-1), p = shape[0], q = shape.at(-1);
        const forward = Math.hypot(p[0] - a[0], p[1] - a[1]) + Math.hypot(q[0] - z[0], q[1] - z[1]) <=
            Math.hypot(p[0] - z[0], p[1] - z[1]) + Math.hypot(q[0] - a[0], q[1] - a[1]);
        const mask = e.rules?.drive?.mask;
        return (forward ? e.lanesForward : e.lanesBackward) || (e.lanes && mask === (forward ? 1 : 2) ? e.lanes : null);
    }
    // The signs of a drive step (Google Maps: "Take exit 341 toward Ogden", "Merge onto I-15 North"): the sign on the
    // road before the decision that points to the road taken, the number of the road it leads onto, and its direction.
    function signSteps(steps, legs, line, pointAt) {
        const starts = [];
        for (let i = 0, o = 0; i < legs.length; o += legs[i].length, i++) starts.push(o);
        const cardinal = (ref, offset) => {
            // US route numbers are signed with a direction: odd numbers north or south, even ones east or west.
            const m = /^(I|US|[A-Z]{2})-(\d+)/.exec(ref);
            if (!m) return "";
            const a = pointAt(offset), b = pointAt(offset + 1500), dx = b[0] - a[0], dy = b[1] - a[1];
            if (Math.hypot(dx, dy) < 200) return "";
            const odd = +m[2] % 2 === 1;
            return odd ? (dy < 0 ? "North" : "South") : (dx > 0 ? "East" : "West");
        };
        for (const s of steps) {
            const i = starts.findIndex(o => Math.abs(o - s.offset) < 3);
            if (i <= 0) continue;
            const pre = legs[i - 1].edge, next = legs[i].edge;
            if (!pre || !next) continue;
            const sign = (pre.dest || []).find(d => d.to === next.seg);
            // The road the step leads onto: past the ramp for an exit or a merge.
            let j = i;
            while ((s.exit || s.merge || next.link) && legs[j]?.edge?.link && j < legs.length - 1) j++;
            const road = legs[j]?.edge || next, base = road.refs?.[0] || "";
            let ref = "";
            if (base) {
                const signed = [...(sign?.refs || []), ...(sign?.toward || [])].find(r => r.startsWith(base + " "));
                const dir = signed ? "" : cardinal(base, starts[j] ?? s.offset);
                ref = signed || (dir ? base + " " + dir : base);
            }
            if (ref) s.ref = ref;
            if (s.exit) {
                const exitNo = sign?.exit || next.exitRef || "";
                if (exitNo) s.exitNo = exitNo;
                const toward = [...new Set([...(sign?.refs || []), ...(sign?.places || [])])].slice(0, 2);
                if (!toward.length && ref) toward.push(ref);
                if (toward.length) s.toward = toward.join(", ");
                s.label = exitNo ? "Take exit " + exitNo : s.label;
            }
        }
    }
    function result(mode, legs, start, end) {
        const line = [];
        for (const l of legs) for (const p of l.shape) { const q = line.at(-1); if (!q || q[0] !== p[0] || q[1] !== p[1]) line.push(p); }
        const metres = legs.reduce((m, l) => m + l.length, 0);
        let seconds = 0, free = 0, offset = 0, traffic = false;
        const parts = [];
        for (const [i, l] of legs.entries()) {
            const e = l.edge, base = e ? l.length / (e.speeds[mode] / 3.6) * (e.rules[mode].destination ? 5 : 1) : l.time;
            const turn = !i ? 0 : l.wait ?? turnCost(mode, {shape: legs[i - 1].shape}, {shape: l.shape});
            seconds += l.time + turn; free += base + turn;
            if (l.time > base * 1.05) traffic = true;
            parts.push({offset, length: l.length, edge: e, seg: e?.seg || "", name: l.name, cls: e?.cls || "unknown", link: !!e?.link,
                highway: !!e?.highway, limit: e?.limit || null, lanes: laneOf(e, l.shape), toll: !!e?.toll, unpaved: !!e?.unpaved,
                speed: l.length / Math.max(.1, l.time) * 3.6, free: e ? e.speeds[mode] : null});
            offset += l.length;
        }
        let steps = window.walkGuide.maneuvers(legs.filter(l => l.shape.length > 1).map(l => ({shape: l.shape, name: l.name, cost: l.length})));
        // Forks found by the search (search: fork) get a step where the turn shape alone made none.
        for (let i = 0, o = 0; i < legs.length; o += legs[i].length, i++) {
            const f = legs[i].fork;
            if (!f) continue;
            let s = steps.find(x => Math.abs(x.offset - o) < 3);
            if (!s) { s = {point: legs[i].shape[0], name: legs[i].name, metres: 0, offset: o, cue: f.cue, label: ""}; steps.push(s); }
            s.cue = f.cue; s.fork = true; if (f.exit) s.forkExit = true;
        }
        steps.sort((x, y) => x.offset - y.offset);
        for (let i = 1; i < steps.length; i++) steps[i - 1].metres = steps[i].offset - steps[i - 1].offset;
        if (steps.length) steps.at(-1).metres = metres - steps.at(-1).offset;
        if (steps[0]) steps[0].label = {drive: "Start driving", bike: "Start cycling", walk: "Start walking"}[mode];
        const pointAt = d => {
            let along = 0;
            for (let i = 1; i < line.length; i++) {
                const len = Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]);
                if (along + len >= d) { const t = len ? (d - along) / len : 0; return [line[i - 1][0] + t * (line[i][0] - line[i - 1][0]), line[i - 1][1] + t * (line[i][1] - line[i - 1][1])]; }
                along += len;
            }
            return line.at(-1);
        };
        // The turn in degrees from the road `back` metres before `from` to the road `on` metres after `to` (right is positive).
        const at0 = o => parts.find(p => o >= p.offset && o < p.offset + p.length);
        const bend = (from, to, back = 35, on = 35) => {
            const a = pointAt(Math.max(0, from - back)), b = pointAt(from), c = pointAt(to), e = pointAt(Math.min(metres, to + on));
            const d = heading(c, e) - heading(a, b);
            return Math.atan2(Math.sin(d), Math.cos(d)) * 180 / Math.PI;
        };
        if (mode === "drive") {
            // One junction, one instruction: "keep right, keep left, turn left" within 30 m (a divided road, a slip lane) is
            // the one real turn. Two real turns (a jog across a street) stay two.
            const out = [];
            for (let i = 0; i < steps.length;) {
                let j = i;
                while (i && j + 1 < steps.length && steps[j + 1].offset - steps[j].offset < 30) j++;
                const group = steps.slice(i, j + 1), real = group.filter(s => s.cue === "left" || s.cue === "right");
                if (group.length > 1 && real.length <= 1 && !group.some(s => s.forkExit || at0(s.offset + 1)?.highway || at0(s.offset - 1)?.highway)) {
                    const d = bend(group[0].offset, group.at(-1).offset), name = group.at(-1).name;
                    if (Math.abs(d) >= 25 && Math.abs(d) < 155) {
                        const s = real[0] || group[0], sharp = Math.abs(d) > 50;
                        out.push({...s, name, cue: sharp ? d > 0 ? "right" : "left" : d > 0 ? "slightRight" : "slightLeft", label: sharp ? d > 0 ? "Turn right" : "Turn left" : "", fork: !sharp && group.some(s => s.fork)});
                    } else if (Math.abs(d) >= 155) out.push(...group);
                } else out.push(...group);
                i = j + 1;
            }
            steps = out;
            // "Keep right" for a square turn (the first metres of the new road leave at a small angle): it is a turn.
            for (const s of steps) {
                if (!s.offset || (s.cue !== "slightRight" && s.cue !== "slightLeft")) continue;
                const d = bend(s.offset, s.offset);
                if (Math.abs(d) < 60 || Math.abs(d) > 150 || at0(s.offset - 1)?.highway) continue;
                s.cue = d > 0 ? "right" : "left"; s.label = d > 0 ? "Turn right" : "Turn left"; s.fork = s.forkExit = false;
            }
            for (let i = 1; i < steps.length; i++) steps[i - 1].metres = steps[i].offset - steps[i - 1].offset;
            if (steps.length) steps.at(-1).metres = metres - steps.at(-1).offset;
        }
        const at = o => parts.find(p => o >= p.offset && o < p.offset + p.length) || parts.at(-1);
        for (const s of steps) {
            const after = at(s.offset + 1), before = s.offset > 1 ? at(s.offset - 1) : null;
            s.road = after?.cls; s.highway = !!after?.highway;
            if (mode === "drive" && ((before?.highway && after?.link) || s.forkExit)) { s.exit = true; s.label = s.cue === "slightLeft" || s.cue === "left" ? "Take the exit on the left" : "Take the exit"; }
            else if (mode === "drive" && before?.link && after?.highway) { s.merge = true; s.label = "Merge"; }
            else if (mode === "drive" && (s.cue === "slightLeft" || s.cue === "slightRight")) s.label = s.cue === "slightLeft" ? "Keep left" : "Keep right";
            if (generic.test(s.name || "")) s.name = "";
        }
        // A "turn" that the road's own shape makes (a kink where tile pieces join, a short jog) is no turn: compare the
        // direction 40 m before and 40 m after it on the route, and keep only real turns.
        steps = steps.filter((s, i) => {
            if (!i || mode !== "drive" || s.exit || s.merge || s.fork || s.offset < 40 || s.offset > metres - 40) return true;
            const a = pointAt(s.offset - 40), b = pointAt(s.offset), c = pointAt(s.offset + 40);
            const d = heading(b, c) - heading(a, b), turn = Math.abs(Math.atan2(Math.sin(d), Math.cos(d))) * 180 / Math.PI;
            if (turn >= 25) return true;
            steps[i - 1].metres += s.metres;
            return false;
        });
        // A bike ride: no cue for a street that only changes its name, nor for a second turn onto the same street
        // within 40 m (the journey check heard 50 cues on 3 km). The first step and the turns stay.
        if (mode === "bike") steps = steps.filter((st, i) => {
            const prev = steps.slice(0, i).reverse().find(x => !x.dropped);
            const drop = i > 0 && (st.cue === "straight" || (prev && st.name && st.name === prev.name && st.offset - prev.offset < 40));
            if (drop) { st.dropped = true; if (prev) prev.metres += st.metres; }
            return !drop;
        });
        if (mode === "drive") signSteps(steps, legs, line, pointAt);
        // "via": the named road with the most length on the route.
        const named = new Map();
        for (const p of parts) if (p.name && !generic.test(p.name)) named.set(p.name, (named.get(p.name) || 0) + p.length);
        const via = [...named].sort((a, b) => b[1] - a[1])[0]?.[0] || "";
        return {mode, line, metres, segments: mode === "drive" ? parts.filter(p => p.edge && p.length > 0).map(p => p.edge) : [], seconds, freeSeconds: free, traffic, parts, via, tolls: parts.some(p => p.toll), unpaved: parts.some(p => p.unpaved),
            highways: parts.some(p => p.highway), steps, startGap: start.gap, endGap: end.gap, incomplete: false};
    }
    return {laneList, build, route, routes, alternatives, times, frontier, access, speed, junction, carSpeeds, bikeSpeeds, topSpeeds, generic};
})();
