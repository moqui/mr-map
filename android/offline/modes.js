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
                    seg: props.id || "", cls: props.class || "unknown", rules, speeds: Object.fromEntries(modes.map(m => [m, speed(props, m)]))});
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
    // Edge-based Dijkstra on travel time. A state is a directed edge, so turn restrictions and turn costs apply.
    function route(graph, mode, from, to, {limit = mode === "drive" ? 250 : 175} = {}) {
        const [start, end] = ends(graph, mode, from, to, limit);
        if (!start || !end) return null;
        const first = search(graph, mode, start, end);
        if (first) return first;
        // A one-way way or a fragment can make the closest way unreachable. Try the next closest ways at each end.
        const root = components(graph, mode).of(end.e);
        const starts = [start, ...nearby(graph, mode, from, limit, start.e, root)];
        const finishes = [end, ...nearby(graph, mode, to, limit, end.e, root)];
        for (const s of starts) for (const e of finishes) {
            if (s === start && e === end) continue;
            const found = search(graph, mode, s, e);
            if (found) return found;
        }
        return null;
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
    // Edge-based Dijkstra from one snapped point to another.
    function search(graph, mode, start, end) {
        const out = new Map();
        const directed = [];
        function add(edge, forward) {
            const shape = forward ? edge.shape : edge.shape.slice().reverse();
            const d = {edge, forward, from: forward ? edge.a : edge.b, to: forward ? edge.b : edge.a, shape, length: edge.length,
                time: edge.length / (edge.speeds[mode] / 3.6) * (edge.rules[mode].destination ? 5 : 1)};
            d.id = directed.push(d) - 1;
            if (!out.has(d.from)) out.set(d.from, []);
            out.get(d.from).push(d);
        }
        for (const e of graph.edges) {
            const m = e.rules[mode].mask;
            if (m & 1) add(e, true);
            if (m & 2) add(e, false);
        }
        const S = split(start), T = split(end), speedOf = e => e.speeds[mode] / 3.6;
        // Start states: from the snapped point along the start edge in each allowed direction.
        const seeds = [];
        const m0 = start.e.rules[mode].mask;
        if (m0 & 1) seeds.push({to: start.e.b, shape: S.after, length: S.la, edge: start.e, forward: true});
        if (m0 & 2) seeds.push({to: start.e.a, shape: S.before.slice().reverse(), length: S.lb, edge: start.e, forward: false});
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
        let finish = null;
        const mEnd = end.e.rules[mode].mask;
        // Same edge: go straight along it when the direction allows.
        if (start.e === end.e) {
            const forward = start.i + start.t <= end.i + end.t;
            if (m0 & (forward ? 1 : 2)) {
                const a = Math.min(start.i + start.t, end.i + end.t), b = Math.max(start.i + start.t, end.i + end.t);
                const shape = [forward ? start.point : end.point, ...start.e.shape.slice(Math.ceil(a), Math.floor(b) + 1), forward ? end.point : start.point];
                const line = forward ? shape : shape.slice().reverse();
                const length = Math.abs(S.lb - T.lb);
                return result(mode, [{shape: line, length, edge: start.e, name: start.e.name, time: length / speedOf(start.e)}], start, end);
            }
        }
        for (const s of seeds) { const d = {...s, id: -1 - seeds.indexOf(s), time: s.length / speedOf(s.edge)}; best.set(d.id, d.time); prev.set(d.id, null); push(d.time, d); }
        const turn = (a, b) => {
            if (mode !== "drive") return 0;
            const t = angle(a, b);
            if (Math.abs(t) > 155) return 120;
            return Math.abs(t) > 50 ? (t > 0 ? 3 : 7) : 0;
        };
        while (heap.length) {
            const [cost, d] = pop();
            if (cost > best.get(d.id)) continue;
            // Reaching the end edge: finish along it to the snapped point.
            if (d.to === (mEnd & 1 ? end.e.a : -1) || d.to === (mEnd & 2 ? end.e.b : -1)) {
                const forward = d.to === end.e.a;
                const tail = forward ? T.before : T.after.slice().reverse(), length = forward ? T.lb : T.la;
                const total = cost + turn(d, {shape: tail}) + length / speedOf(end.e);
                if (!finish || total < finish.cost) finish = {cost: total, d, tail, length};
            }
            if (finish && cost > finish.cost) break;
            for (const n of out.get(d.to) || []) {
                if (mode === "drive" && d.edge) {
                    const ban = graph.banned.get(d.edge.seg + "|" + (d.forward ? 1 : 2)) || graph.banned.get(d.edge.seg + "|3");
                    if (ban?.has(n.edge.seg) && n.edge.seg !== d.edge.seg) continue;
                    if (n.edge === d.edge) continue;
                }
                const next = cost + turn(d, n) + n.time;
                if (next < (best.get(n.id) ?? Infinity)) { best.set(n.id, next); prev.set(n.id, d); push(next, n); }
            }
        }
        if (!finish) return null;
        const legs = [{shape: finish.tail, length: finish.length, edge: end.e, name: end.e.name, time: finish.length / speedOf(end.e)}];
        for (let d = finish.d; d; d = prev.get(d.id)) legs.push({shape: d.shape, length: d.length, edge: d.edge, name: d.edge.name, time: d.time});
        legs.reverse();
        return result(mode, legs, start, end, finish.cost);
    }
    function result(mode, legs, start, end, seconds) {
        const line = [];
        for (const l of legs) for (const p of l.shape) { const q = line.at(-1); if (!q || q[0] !== p[0] || q[1] !== p[1]) line.push(p); }
        const metres = legs.reduce((m, l) => m + l.length, 0);
        const steps = window.walkGuide.maneuvers(legs.filter(l => l.shape.length > 1).map(l => ({shape: l.shape, name: l.name, cost: l.length})));
        if (steps[0]) steps[0].label = {drive: "Start driving", bike: "Start cycling", walk: "Start walking"}[mode];
        return {mode, line, metres, segments: mode==="drive"?legs.filter(l=>l.length>0).map(l=>l.edge):[], seconds: seconds ?? legs.reduce((s, l) => s + l.time, 0), steps, startGap: start.gap, endGap: end.gap, incomplete: false};
    }
    return {build, route, access, speed, carSpeeds, bikeSpeeds};
})();
