// Drive, walk and bike routes over the Overture street tiles along a trip (streetStream.corridor pieces).
// Car rules follow Organic Maps' car model (libs/routing_common/car_model.cpp, libs/routing/index_graph.cpp):
// class speeds, speed limits, one-way and access rules, turn restrictions (prohibited_transitions) and turn
// costs. A car never uses footways, paths, steps, cycleways or bridleways. Bikes follow the bicycle model:
// no motorways, slow on footways and steps. Walks use the pedestrian rules of the walking sections.
window.modeRouter = (() => {
    const carSpeeds = {motorway: 110, trunk: 85, primary: 65, secondary: 55, tertiary: 45, unclassified: 35,
        residential: 28, living_street: 10, service: 15, unknown: 30, track: 5};
    const carLinks = {motorway: 60, trunk: 50, primary: 40, secondary: 35, tertiary: 30};
    const bikeSpeeds = {cycleway: 18, residential: 16, living_street: 12, unclassified: 15, tertiary: 15, secondary: 14,
        primary: 12, trunk: 8, service: 12, track: 10, path: 12, footway: 6, pedestrian: 6, steps: 2, bridleway: 8, unknown: 12};
    const vehicles = new Set(["vehicle", "motor_vehicle", "car", "motorcar"]);
    const parse = v => { if (typeof v !== "string") return v; try { return JSON.parse(v); } catch (_) { return undefined; } };
    const modes = ["drive", "walk", "bike"];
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
            if (when.using?.some(u => ["at_destination", "as_customer", "to_deliver"].includes(u))) { destination = true; continue; }
            mask &= when.heading === "forward" ? 2 : when.heading === "backward" ? 1 : 0;
        }
        return {mask, destination};
    }
    // Travel speed in km/h: a whole-segment speed limit for cars, else the class speed.
    function speed(props, mode) {
        const cls = props.class || "unknown";
        if (mode === "walk") return window.areaDownload.walkSpeeds[cls] || 4.5;
        if (mode === "bike") return bikeSpeeds[cls] || 12;
        const link = String(props.subclass || "") === "link" && carLinks[cls];
        let v = link || carSpeeds[cls] || 30;
        for (const s of parse(props.speed_limits) || []) {
            const m = s.max_speed;
            if (s.between || s.when?.heading || !m || !Number.isFinite(+m.value)) continue;
            v = Math.min(v * 1.3, +m.value * (m.unit === "mph" ? 1.609 : 1) * .9);
        }
        return Math.max(5, v);
    }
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
    function build(pieces, project) {
        const uses = new Map();
        for (const p of pieces) p.keys.forEach((k, i) => uses.set(k, (uses.get(k) || 0) + (i === 0 || i === p.keys.length - 1 ? 2 : 1)));
        const nodes = new Map(), points = [];
        const node = (key, xy) => { if (!nodes.has(key)) { nodes.set(key, points.length); points.push(xy); } return nodes.get(key); };
        const edges = [], banned = new Map();
        for (const p of pieces) {
            const props = p.props, xy = p.coords.map(([lon, lat]) => project(lat, lon));
            const rules = Object.fromEntries(modes.map(m => [m, access(props, m)]));
            if (!modes.some(m => rules[m].mask)) continue;
            for (const t of parse(props.prohibited_transitions) || []) {
                const seq = t.sequence || [], when = t.when || {};
                if (seq.length !== 1 || !seq[0].segment_id || (when.mode?.length && !when.mode.some(m => vehicles.has(m))) || when.during) continue;
                const key = props.id + "|" + (when.heading === "backward" ? 2 : when.heading === "forward" ? 1 : 3);
                if (!banned.has(key)) banned.set(key, new Set());
                banned.get(key).add(seq[0].segment_id);
            }
            const name = parse(props.names)?.primary || props["@name"] || props.class || "";
            let from = 0;
            for (let i = 1; i < p.keys.length; i++) {
                if (uses.get(p.keys[i]) < 2 && i < p.keys.length - 1) continue;
                const shape = xy.slice(from, i + 1);
                let length = 0;
                for (let j = 1; j < shape.length; j++) length += Math.hypot(shape[j][0] - shape[j - 1][0], shape[j][1] - shape[j - 1][1]);
                if (length > 0) edges.push({a: node(p.keys[from], xy[from]), b: node(p.keys[i], xy[i]), shape, length, name,
                    seg: props.id || "", cls: props.class || "unknown", rules, speeds: Object.fromEntries(modes.map(m => [m, speed(props, m)])),
                    ...facts(props)});
                from = i;
            }
        }
        return {edges, points, banned};
    }
    function heading(a, b) { return Math.atan2(b[1] - a[1], b[0] - a[0]); }
    function angle(prev, next) {
        const p = prev.shape, n = next.shape;
        const d = heading(n[0], n[Math.min(1, n.length - 1)]) - heading(p[Math.max(0, p.length - 2)], p.at(-1));
        return Math.atan2(Math.sin(d), Math.cos(d)) * 180 / Math.PI;
    }
    // The closest point of a usable edge: the edge, its segment index, the fraction and the gap in metres.
    function snap(graph, mode, pin, limit, root = null) {
        const parts = root === null ? null : components(graph, mode);
        let best = null;
        for (const e of graph.edges) {
            if (!e.rules[mode].mask) continue;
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
    // km/h on an edge now: the road speed, or the traffic speed when it is slower.
    function edgeSpeed(e, mode, opts) {
        const free = e.speeds[mode], now = mode === "drive" ? opts.traffic?.get(e.seg) : null;
        return Number.isFinite(now) && now > 0 ? Math.min(free, Math.max(3, now)) : free;
    }
    const avoided = (e, avoid) => !!avoid && ((avoid.highways && e.highway) || (avoid.tolls && e.toll) || (avoid.unpaved && e.unpaved));
    // Edge-based Dijkstra on travel time. A state is a directed edge, so turn restrictions and turn costs apply.
    // Options: avoid {highways, tolls, unpaved}; heading, the car's direction in the local grid (radians), so a start
    // against it costs a U-turn and the closest ways in the car's direction are tried; penalty, a Map of edge to a
    // factor (for alternatives); traffic, a Map of Overture segment ID to the speed now in km/h.
    function route(graph, mode, from, to, opts = {}) {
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
        let used = opts, best = route(graph, mode, from, to, used), relaxed = false;
        if (!best && opts.avoid && Object.values(opts.avoid).some(Boolean)) { used = {...opts, avoid: null}; best = route(graph, mode, from, to, used); relaxed = !!best; }
        // A pin far from any road (a field, a parking lot): the route ends at the closest road, up to 2 km away.
        if (!best && used.limit === undefined) { used = {...used, limit: 2000}; best = route(graph, mode, from, to, used); }
        if (!best) return [];
        best.relaxed = relaxed;
        const kept = [best], penalty = new Map();
        for (let tries = 0; kept.length < count && tries < count + 1; tries++) {
            for (const r of kept) for (const part of r.parts) if (part.edge) penalty.set(part.edge, (penalty.get(part.edge) || 1) * 1.7);
            const next = route(graph, mode, from, to, {...used, penalty});
            if (!next || next.seconds > best.seconds * 1.4) continue;
            const edges = new Set(next.parts.map(p => p.edge));
            const distinct = kept.every(r => r.parts.reduce((m, p) => m + (edges.has(p.edge) ? p.length : 0), 0) < .7 * Math.min(next.metres, r.metres));
            if (distinct) { next.relaxed = relaxed; kept.push(next); }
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
            if (m & 1) { if (!out.has(e.a)) out.set(e.a, []); out.get(e.a).push([e.b, t]); }
            if (m & 2) { if (!out.has(e.b)) out.set(e.b, []); out.get(e.b).push([e.a, t]); }
        }
        const S = split(start), v = edgeSpeed(start.e, mode, opts) / 3.6, best = new Map(), heap = [];
        const push = (c, n) => { heap.push([c, n]); for (let i = heap.length - 1; i > 0;) { const j = (i - 1) >> 1; if (heap[j][0] <= heap[i][0]) break; [heap[i], heap[j]] = [heap[j], heap[i]]; i = j; } };
        const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; for (let i = 0;;) { const l = 2 * i + 1, r = l + 1; let m = i;
            if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[i], heap[m]] = [heap[m], heap[i]]; i = m; } } return top; };
        const mask = start.e.rules[mode].mask;
        if (mask & 1) { best.set(start.e.b, S.la / v); push(S.la / v, start.e.b); }
        if (mask & 2) { const c = S.lb / v; if (c < (best.get(start.e.a) ?? Infinity)) { best.set(start.e.a, c); push(c, start.e.a); } }
        const cap = opts.maxSeconds ?? 3600;
        while (heap.length) {
            const [c, n] = pop();
            if (c > (best.get(n) ?? Infinity) || c > cap) continue;
            for (const [m, t] of out.get(n) || []) if (c + t < (best.get(m) ?? Infinity)) { best.set(m, c + t); push(c + t, m); }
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
    // Edge-based Dijkstra from snapped points to another.
    function search(graph, mode, starts, end, opts = {}) {
        const out = new Map();
        const factor = e => opts.penalty?.get(e) || 1;
        const speedOf = e => edgeSpeed(e, mode, opts) / 3.6;
        function add(edge, forward) {
            const shape = forward ? edge.shape : edge.shape.slice().reverse();
            const real = edge.length / speedOf(edge) * (edge.rules[mode].destination ? 5 : 1);
            const d = {edge, forward, from: forward ? edge.a : edge.b, to: forward ? edge.b : edge.a, shape, length: edge.length, real, time: real * factor(edge)};
            d.id = directed.push(d) - 1;
            if (!out.has(d.from)) out.set(d.from, []);
            out.get(d.from).push(d);
        }
        const directed = [];
        for (const e of graph.edges) {
            if (avoided(e, opts.avoid) && e !== end.e && !starts.some(s => s.e === e)) continue;
            const m = e.rules[mode].mask;
            if (m & 1) add(e, true);
            if (m & 2) add(e, false);
        }
        const T = split(end);
        const best = new Map(), prev = new Map(), heap = [];
        const push = (cost, d) => {
            heap.push([cost, d]);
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
        let finish = null, seedId = -1;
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
                const real = s.length / speedOf(s.edge), d = {...s, id: seedId--, real, time: real, start};
                const cost = real + extra + against(s.shape);
                best.set(d.id, cost); prev.set(d.id, null); push(cost, d);
            }
        }
        while (heap.length) {
            const [cost, d] = pop();
            if (cost > best.get(d.id)) continue;
            if (finish && cost > finish.cost) break;
            // Reaching the end edge: finish along it to the snapped point.
            if (d.to === (mEnd & 1 ? end.e.a : -1) || d.to === (mEnd & 2 ? end.e.b : -1)) {
                const forward = d.to === end.e.a;
                const tail = forward ? T.before : T.after.slice().reverse(), length = forward ? T.lb : T.la;
                const total = cost + turnCost(mode, d, {shape: tail}) + length / speedOf(end.e);
                if (!finish || total < finish.cost) finish = {cost: total, d, tail, length};
            }
            for (const n of out.get(d.to) || []) {
                if (mode === "drive" && d.edge) {
                    const ban = graph.banned.get(d.edge.seg + "|" + (d.forward ? 1 : 2)) || graph.banned.get(d.edge.seg + "|3");
                    if (ban?.has(n.edge.seg) && n.edge.seg !== d.edge.seg) continue;
                    if (n.edge === d.edge) continue;
                }
                const next = cost + turnCost(mode, d, n) + n.time;
                if (next < (best.get(n.id) ?? Infinity)) { best.set(n.id, next); prev.set(n.id, d); push(next, n); }
            }
        }
        if (!finish) return null;
        if (finish.direct) return result(mode, [finish.direct], finish.start, end);
        const legs = [{shape: finish.tail, length: finish.length, name: end.e.name, time: finish.length / speedOf(end.e), edge: end.e}];
        let first = null;
        for (let d = finish.d; d; d = prev.get(d.id)) { legs.push({shape: d.shape, length: d.length, name: d.edge.name, time: d.real, edge: d.edge}); first = d; }
        legs.reverse();
        return result(mode, legs, first.start, end);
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
    function result(mode, legs, start, end) {
        const line = [];
        for (const l of legs) for (const p of l.shape) { const q = line.at(-1); if (!q || q[0] !== p[0] || q[1] !== p[1]) line.push(p); }
        const metres = legs.reduce((m, l) => m + l.length, 0);
        let seconds = 0, free = 0, offset = 0, traffic = false;
        const parts = [];
        for (const [i, l] of legs.entries()) {
            const e = l.edge, base = e ? l.length / (e.speeds[mode] / 3.6) * (e.rules[mode].destination ? 5 : 1) : l.time;
            const turn = i ? turnCost(mode, {shape: legs[i - 1].shape}, {shape: l.shape}) : 0;
            seconds += l.time + turn; free += base + turn;
            if (l.time > base * 1.05) traffic = true;
            parts.push({offset, length: l.length, edge: e, seg: e?.seg || "", name: l.name, cls: e?.cls || "unknown", link: !!e?.link,
                highway: !!e?.highway, limit: e?.limit || null, lanes: laneOf(e, l.shape), toll: !!e?.toll, unpaved: !!e?.unpaved,
                speed: l.length / Math.max(.1, l.time) * 3.6, free: e ? e.speeds[mode] : null});
            offset += l.length;
        }
        let steps = window.walkGuide.maneuvers(legs.filter(l => l.shape.length > 1).map(l => ({shape: l.shape, name: l.name, cost: l.length})));
        if (steps[0]) steps[0].label = {drive: "Start driving", bike: "Start cycling", walk: "Start walking"}[mode];
        const at = o => parts.find(p => o >= p.offset && o < p.offset + p.length) || parts.at(-1);
        for (const s of steps) {
            const after = at(s.offset + 1), before = s.offset > 1 ? at(s.offset - 1) : null;
            s.road = after?.cls; s.highway = !!after?.highway;
            if (mode === "drive" && before?.highway && after?.link) { s.exit = true; s.label = s.cue === "slightLeft" || s.cue === "left" ? "Take the exit on the left" : "Take the exit"; }
            else if (mode === "drive" && before?.link && after?.highway) { s.merge = true; s.label = "Merge"; }
            else if (mode === "drive" && (s.cue === "slightLeft" || s.cue === "slightRight")) s.label = s.cue === "slightLeft" ? "Keep left" : "Keep right";
            if (generic.test(s.name || "")) s.name = "";
        }
        // A "turn" that the road's own shape makes (a kink where tile pieces join, a short jog) is no turn: compare the
        // direction 40 m before and 40 m after it on the route, and keep only real turns.
        const pointAt = d => {
            let along = 0;
            for (let i = 1; i < line.length; i++) {
                const len = Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]);
                if (along + len >= d) { const t = len ? (d - along) / len : 0; return [line[i - 1][0] + t * (line[i][0] - line[i - 1][0]), line[i - 1][1] + t * (line[i][1] - line[i - 1][1])]; }
                along += len;
            }
            return line.at(-1);
        };
        steps = steps.filter((s, i) => {
            if (!i || mode !== "drive" || s.exit || s.merge || s.offset < 40 || s.offset > metres - 40) return true;
            const a = pointAt(s.offset - 40), b = pointAt(s.offset), c = pointAt(s.offset + 40);
            const d = heading(b, c) - heading(a, b), turn = Math.abs(Math.atan2(Math.sin(d), Math.cos(d))) * 180 / Math.PI;
            if (turn >= 25) return true;
            steps[i - 1].metres += s.metres;
            return false;
        });
        // "via": the named road with the most length on the route.
        const named = new Map();
        for (const p of parts) if (p.name && !generic.test(p.name)) named.set(p.name, (named.get(p.name) || 0) + p.length);
        const via = [...named].sort((a, b) => b[1] - a[1])[0]?.[0] || "";
        return {mode, line, metres, segments: mode === "drive" ? parts.filter(p => p.edge && p.length > 0).map(p => p.edge) : [], seconds, freeSeconds: free, traffic, parts, via, tolls: parts.some(p => p.toll), unpaved: parts.some(p => p.unpaved),
            highways: parts.some(p => p.highway), steps, startGap: start.gap, endGap: end.gap, incomplete: false};
    }
    return {build, route, routes, times, access, speed, carSpeeds, bikeSpeeds, generic};
})();
