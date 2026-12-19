// Driving guidance: when to speak each turn, what to say, where the car is between GPS fixes, the speed limit, the
// side of the destination and the reports ahead. Cue timing follows Organic Maps (libs/routing/
// turns_notification_manager.cpp): a first cue about 24 s before the turn (at least 60 m, at most 2 km), said with
// the distance rounded down to a spoken step; a second cue about 7 s before it (6 s plus the lead, 30 to 150 m); a turn that follows
// within 400 m is said with the first ("Turn left, then turn right"). On a highway an exit also gets an early cue
// about 2 km before it. The car's position between fixes is the expected one from its speed, so a late fix never
// makes a cue late. The Android service (android/voice/MapGuide.kt, DriveCues) uses the same numbers and texts.
window.driveGuide = (() => {
    const FIRST = 24, FIRST_MIN = 60, FIRST_MAX = 2000, NOW = 6, NOW_MIN = 30, NOW_MAX = 150, THEN = 400, EARLY = 2000;
    // The time between the decision and the first sound: the GPS delay and the start of speech.
    const LEAD = 1.2;
    const spoken = [50, 100, 150, 200, 250, 300, 400, 500, 600, 700, 800, 900, 1000, 1500, 2000, 2500, 3000];
    const generic = /^(footway|path|pedestrian|residential|unclassified|tertiary|secondary|primary|trunk|motorway|cycleway|track|bridleway|service|living_street|unknown)$/i;
    const actions = {left: "turn left", right: "turn right", straight: "continue straight", slightLeft: "keep left", slightRight: "keep right",
        back: "make a U-turn", start: "head out", end: "arrive"};
    function words(m) {
        if (m >= 1000) { const km = m / 1000; return (Number.isInteger(km) ? km : km.toFixed(1)) + (km === 1 ? " kilometer" : " kilometers"); }
        return m + " meters";
    }
    const floorSpoken = m => [...spoken].reverse().find(d => d <= m) || 0;
    const clean = name => { const n = String(name || "").replace(/[<>\x00-\x1F]/g, " ").replace(/\s+/g, " ").trim().slice(0, 100); return generic.test(n) ? "" : n; };
    // The action of a step, lower case: "turn right onto Main Street", "take the exit", "keep left".
    function action(step) {
        if (/^Stop\b/.test(step.label || "")) return "your stop" + (step.name ? ", " + String(step.name).slice(0, 80) + "," : "") + " is ahead";
        const name = clean(step.name);
        let text = step.exit ? (step.label || "Take the exit").toLowerCase() : step.merge ? "merge" : actions[step.cue] || "continue";
        if (name) text += (step.cue === "straight" && !step.exit && !step.merge ? " on " : " onto ") + name;
        return text;
    }
    const cap = s => s ? s[0].toUpperCase() + s.slice(1) : s;
    // The lanes to use for a turn, as Organic Maps chooses them (libs/routing/lanes/lanes_recommendation.cpp): the
    // lanes with the turn's own arrow; else an arrow close to it (a slight right for a right turn); else the first
    // lane with no arrows on the side of the turn. With none of these, no lanes show.
    const exactWay = {straight: ["through"], left: ["left"], right: ["right"], slightLeft: ["slight_left"], slightRight: ["slight_right"],
        sharpLeft: ["sharp_left"], sharpRight: ["sharp_right"], back: ["reverse"]};
    const nearWay = {straight: ["slight_right", "slight_left"], left: ["slight_left", "sharp_left"], right: ["slight_right", "sharp_right"],
        slightLeft: ["left"], slightRight: ["right"], sharpLeft: ["left"], sharpRight: ["right"], back: ["sharp_left"]};
    function recommend(lanes, step) {
        if (!Array.isArray(lanes) || !lanes.length) return null;
        const list = lanes.map(l => ({turns: (Array.isArray(l?.turns) ? l.turns : []).map(String)}));
        const way = step.exit ? (step.cue === "left" || step.cue === "slightLeft" ? "slightLeft" : "slightRight") : step.cue;
        if (!exactWay[way]) return null;
        let use = list.map(l => l.turns.some(t => exactWay[way].includes(t)));
        if (!use.some(Boolean)) use = list.map(l => l.turns.some(t => nearWay[way].includes(t)));
        if (!use.some(Boolean)) {
            const leftSide = /left/i.test(way), rightSide = /right/i.test(way);
            const order = leftSide ? list.map((_, i) => i) : rightSide ? list.map((_, i) => list.length - 1 - i) : [];
            const free = order.find(i => !list[i].turns.length);
            if (free !== undefined) use[free] = true;
        }
        if (!use.some(Boolean)) return null;
        return list.map((l, i) => ({turns: l.turns, use: !!use[i]}));
    }
    const lanesText = step => {
        const lanes = step.lanes;
        if (!Array.isArray(lanes) || !lanes.length) return "";
        const use = lanes.map((l, i) => l.use ? i : -1).filter(i => i >= 0);
        if (!use.length || use.length === lanes.length) return "";
        const side = use.every(i => i >= lanes.length / 2) ? "right" : use.every(i => i < lanes.length / 2) ? "left" : "";
        return side ? " Use the " + side + (use.length > 1 ? " " + use.length + " lanes" : " lane") + "." : "";
    };
    // The side of the destination from the last stretch of the route. The local grid has x east and y south.
    function side(line, pin) {
        if (!pin || line.length < 2) return "ahead";
        let i = line.length - 2;
        while (i > 0 && Math.hypot(line.at(-1)[0] - line[i][0], line.at(-1)[1] - line[i][1]) < 8) i--;
        const a = line[i], b = line.at(-1), dx = b[0] - a[0], dy = b[1] - a[1], px = pin[0] - b[0], py = pin[1] - b[1];
        if (Math.hypot(px, py) < 4) return "ahead";
        const cross = dx * py - dy * px;
        return cross > 0 ? "right" : "left";
    }
    // The texts for a step: the first cue at `distance`, the early exit cue and the second cue (with the next turn
    // when it comes within 400 m).
    function texts(step, next, distance) {
        const act = action(step), lanes = lanesText(step);
        const arrive = step.cue === "end";
        const destOf = s => "your destination is " + (s.side === "left" || s.side === "right" ? "on the " + s.side : "ahead");
        const dest = destOf(step);
        const first = arrive ? "In " + words(distance) + ", " + dest + "." : "In " + words(distance) + ", " + act + "." + lanes;
        let now = arrive ? cap(dest) + "." : cap(act) + ".";
        if (!arrive && next && next.offset - step.offset < THEN) now = cap(act) + ", then " + (next.cue === "end" ? destOf(next) : action(next)) + ".";
        const early = step.exit ? "In " + words(EARLY) + ", " + act + "." + lanes : "";
        return {first, now, early};
    }
    // The steps to speak: the route's turns after the start, then the arrival with its side.
    function plan(route, pin) {
        // A street that only changes its name ("continue straight") is not said, as in Organic Maps; a stop is.
        const steps = route.steps.slice(1).filter(s => s.offset > 0 && (s.cue !== "straight" || s.exit || s.merge || /^Stop\b/.test(s.label || "")))
            .map(s => ({...s}));
        for (const s of steps) {
            const part = route.parts?.find(p => s.offset - 1 >= p.offset && s.offset - 1 < p.offset + p.length);
            const lanes = recommend(part?.lanes, s);
            if (lanes) s.lanes = lanes;
        }
        steps.push({cue: "end", label: "Arrive", name: "", offset: route.metres, side: side(route.line, pin)});
        return steps;
    }
    // The speed limit and the road at a distance along the route.
    function partAt(route, along) {
        return route.parts?.find(p => along >= p.offset && along < p.offset + p.length) || route.parts?.at(-1) || null;
    }
    // A planner for one route. `update(along, speed, at)` takes the distance along the route at time `at` (ms) and the
    // speed in m/s, and answers the cues due now. `predict(now)` is the expected distance along the route at `now`.
    function planner(route, pin, {log = () => {}} = {}) {
        const steps = plan(route, pin);
        const said = steps.map(() => ({first: false, now: false, early: false, distance: 0}));
        let cursor = 0, last = null;
        function update(along, speed, at = Date.now()) {
            last = {along, speed: Math.max(0, speed || 0), at};
            return due(along + Math.max(3, last.speed) * LEAD, Math.max(3, last.speed), at);
        }
        function predict(now = Date.now()) {
            if (!last) return 0;
            return last.along + last.speed * Math.min(3, Math.max(0, (now - last.at) / 1000));
        }
        // Between fixes: the cues due at the expected position.
        function tick(now = Date.now()) {
            if (!last || !last.speed) return [];
            return due(predict(now) + last.speed * LEAD, last.speed, now);
        }
        function due(ahead, v, at) {
            const out = [];
            while (steps[cursor] && steps[cursor].offset < ahead - v * LEAD - 20) {
                log({type: "passed", step: cursor, at, offset: steps[cursor].offset});
                cursor++;
            }
            const step = steps[cursor];
            if (!step) return out;
            const s = said[cursor], remaining = step.offset - ahead, next = steps[cursor + 1];
            const firstAt = Math.max(FIRST_MIN, Math.min(FIRST_MAX, v * FIRST)), nowAt = Math.max(NOW_MIN, Math.min(NOW_MAX, v * NOW));
            const previous = steps[cursor - 1];
            // An early exit cue, about 2 km before it on a highway.
            if (step.exit && !s.early && remaining <= EARLY && remaining > firstAt + 300) {
                s.early = true;
                const distance = floorSpoken(remaining + v * LEAD);
                out.push({kind: "early", step, text: "In " + words(distance) + ", " + action(step) + "." + lanesText(step), remaining: step.offset - ahead + v * LEAD, distance});
            }
            // The first cue: a turn that comes right after the last one was said with it.
            const combined = previous && said[cursor - 1].now && step.offset - previous.offset < THEN;
            if (!s.first && !s.now && !combined && remaining <= firstAt && remaining > nowAt + v * 4) {
                const distance = floorSpoken(remaining + v * LEAD);
                s.first = true;
                if (distance >= 50) out.push({kind: "first", step, text: texts(step, next, distance).first, remaining: step.offset - ahead + v * LEAD, distance});
            }
            // A turn within 50 m of the last one, said with it ("then"), is not said again (Organic Maps
            // kDistanceNotifyThresholdM).
            if (!s.now && combined && previous && step.offset - previous.offset < 50 && step.cue !== "end") s.now = true;
            if (!s.now && remaining <= nowAt && remaining > -10) {
                s.now = true;
                out.push({kind: "now", step, text: texts(step, next, 0).now, remaining: step.offset - ahead + v * LEAD});
            }
            return out;
        }
        return {steps, update, tick, predict, get cursor() { return cursor; }, get step() { return steps[cursor]; }, get next() { return steps[cursor + 1]; }};
    }
    // Reports along the route: each once, about 1 km ahead (30 s at speed), with its distance rounded down.
    function reportCues(route, reports, project) {
        const said = new Set();
        const names = {police: "Police reported ahead", crash: "Crash ahead", hazard: "Hazard ahead", closure: "Road closed ahead", camera: "Speed camera ahead"};
        return (along, speed) => {
            const v = Math.max(3, speed || 0), out = [];
            for (const r of reports()) {
                if (said.has(r.id) || !Number.isFinite(r.along)) continue;
                const remaining = r.along - along, at = Math.max(200, Math.min(1500, v * 35));
                if (remaining < 0 || remaining > at) continue;
                said.add(r.id);
                const d = floorSpoken(remaining);
                out.push({kind: "report", report: r, text: (names[r.type] || "Report ahead") + (d >= 100 ? ", " + words(d) + "." : ".")});
            }
            return out;
        };
    }
    // The cue list for the Android service: each spoken step's offset, its words and the lock-screen title.
    function cueList(route, pin) {
        const steps = plan(route, pin);
        return steps.map((s, i) => {
            const t = texts(s, steps[i + 1], 0), end = s.cue === "end";
            const act = end ? "your destination is " + (s.side === "ahead" ? "ahead" : "on the " + s.side) : action(s);
            return {offset: Math.round(s.offset * 10) / 10, act, lanes: lanesText(s), now: t.now, early: t.early, title: cap(act)};
        });
    }
    return {planner, plan, texts, recommend, action, side, partAt, words, floorSpoken, reportCues, cueList, FIRST, NOW, THEN, EARLY, LEAD};
})();
