// Hiking plans: via points, legs over the walking graph, distance, time and climb. Plans are stored by latitude and
// longitude, so a plan stays valid when the map is opened from another file or joined with its neighbours.
window.hikePlan = (() => {
    const key = "map.plan.v1";
    const distance = (a, b) => Math.hypot(a[0]-b[0], a[1]-b[1]);
    // Points along a line every `step` metres, with the distance from the start.
    function samples(line, step = 25) {
        const out = [{point: line[0], at: 0}];
        let at = 0;
        for (let i = 1; i < line.length; i++) {
            const a = line[i-1], b = line[i], d = distance(a, b);
            for (let t = step - (at % step); t < d; t += step)
                out.push({point: [a[0]+(b[0]-a[0])*t/d, a[1]+(b[1]-a[1])*t/d], at: at+t});
            at += d;
        }
        if (at > out.at(-1).at) out.push({point: line.at(-1), at});
        return out;
    }
    // Distance, ascent, descent and a time estimate. `height(point)` returns metres or null.
    // With heights, time follows Tobler's hiking function on each 25 m step: 6·e^(−3.5·|slope + 0.05|) km/h.
    // Without them it is Naismith's flat rate of 5 km/h, and ascent stays unknown.
    function metrics(line, height) {
        const points = samples(line);
        const metres = points.at(-1).at;
        const heights = height ? points.map(p => height(p.point)) : [];
        const known = heights.length && heights.every(Number.isFinite);
        if (!known) return {metres, seconds: metres / (5000/3600), ascent: null, descent: null, profile: null};
        // Ignore rises and falls under 5 m: DEM noise would otherwise add hundreds of metres on a long walk.
        let ascent = 0, descent = 0, ref = heights[0], seconds = 0;
        for (let i = 1; i < points.length; i++) {
            const h = heights[i];
            if (h - ref >= 5) { ascent += h - ref; ref = h; }
            else if (ref - h >= 5) { descent += ref - h; ref = h; }
            const dx = points[i].at - points[i-1].at;
            if (dx > 0) seconds += dx / (6000/3600 * Math.exp(-3.5 * Math.abs((heights[i]-heights[i-1])/dx + .05)));
        }
        return {metres, seconds, ascent, descent, profile: points.map((p, i) => [p.at, heights[i]]),
            naismith: metres / (5000/3600) + ascent * 6};
    }
    // Join the legs between consecutive points. A missing leg names the points it could not join.
    function legs(points, route) {
        const parts = [], gaps = [];
        for (let i = 1; i < points.length; i++) {
            const leg = route(points[i-1], points[i]);
            if (!leg || leg.incomplete) gaps.push(i);
            else parts.push(leg);
        }
        if (!parts.length || gaps.length) return {gaps, line: [], steps: [], metres: 0};
        const line = parts.flatMap((p, i) => i ? p.line.slice(1) : p.line);
        let offset = 0;
        const steps = parts.flatMap((p, i) => {
            // A via point continues the walk: only the first leg says "Start walking".
            const shifted = p.steps.map((s, j) => ({...s, offset: s.offset + offset,
                ...(i && !j && s.cue === "start" ? {cue: "straight", label: "Continue straight"} : {})}));
            offset += p.metres;
            return shifted;
        });
        return {gaps, line, steps, metres: parts.reduce((s, p) => s + p.metres, 0)};
    }
    function duration(seconds) {
        const minutes = Math.max(1, Math.round(seconds / 60));
        return minutes < 60 ? minutes + " min" : Math.floor(minutes/60) + " h " + String(minutes % 60).padStart(2, "0") + " min";
    }
    function load() {
        try {
            const plan = JSON.parse(localStorage.getItem(key) || "null");
            if (plan && Array.isArray(plan.points) && plan.points.every(p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)))
                return plan;
        } catch (_) {}
        return null;
    }
    function save(plan) {
        if (!plan?.points?.length) localStorage.removeItem(key);
        else localStorage.setItem(key, JSON.stringify({name: String(plan.name || "Planned hike").slice(0, 80),
            points: plan.points.slice(0, 50).map(([lat, lon]) => [+lat.toFixed(6), +lon.toFixed(6)]), savedAt: Date.now()}));
    }
    return {samples, metrics, legs, duration, load, save};
})();
