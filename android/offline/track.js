// Private track recording and background guidance. On Android a location foreground service (android/voice/MapGuide.kt)
// records and guides with the screen locked. Elsewhere the page records while it is visible, in local storage.
// A point is [lat, lon, altitude or null, accuracy, time, gap]: `gap` marks the first point after a pause.
window.trackRecorder = (() => {
    const port = window.mapGuide;
    // Drive events and page errors go to the Android log (tag MapPage) on a test device: never a position history.
    if (port) {
        const send = text => { try { port.postMessage(JSON.stringify({type: "log", text: String(text).slice(0, 3000)})); } catch (_) {} };
        const info = console.info.bind(console);
        console.info = (...a) => { info(...a); if (/^MRMAP/.test(String(a[0]))) send(a[0]); };
        window.addEventListener("error", e => send("error " + e.message + " " + (e.filename || "").split("/").pop() + ":" + e.lineno));
        window.addEventListener("unhandledrejection", e => send("rejection " + (e.reason?.stack || e.reason)));
    }
    const waiting = new Map(), listeners = new Set();
    if (port) port.onmessage = event => {
        let m;
        try { m = JSON.parse(event.data); } catch (_) { return; }
        const queue = waiting.get(m.type);
        if (queue?.length) queue.shift()(m);
        for (const f of listeners) f(m);
    };
    function ask(message, answer) {
        return new Promise((resolve, reject) => {
            if (!waiting.has(answer)) waiting.set(answer, []);
            waiting.get(answer).push(resolve);
            port.postMessage(JSON.stringify(message));
            setTimeout(() => reject(Error("No answer from the device")), 8000);
        });
    }
    // The page fallback.
    const key = "map.track.";
    const load = (name, fallback) => { try { return JSON.parse(localStorage.getItem(key + name)) ?? fallback; } catch (_) { return fallback; } };
    const store = (name, value) => value === null ? localStorage.removeItem(key + name) : localStorage.setItem(key + name, JSON.stringify(value));
    let watch = null, gap = true;
    // As TrackFilter in MapGuide.kt: drop a fix with poor accuracy or one that needs an impossible speed (the car limit),
    // start a part only when two fixes agree, and after a dropped jump start a new part when three fixes agree.
    const MAX_ACCURACY = 50, MAX_SPEED = 70;
    let kept = null, pending = [];
    function agree(a, b) {
        if (b[4] < a[4]) return false;
        const k = Math.cos(a[0] * Math.PI / 180);
        const d = Math.hypot((b[0] - a[0]) * 111110, (b[1] - a[1]) * 111320 * k);
        return Math.max(0, d - a[3] - b[3]) / Math.max(1, (b[4] - a[4]) / 1000) <= MAX_SPEED;
    }
    function filter(p) {
        if (!(p[3] <= MAX_ACCURACY)) return [];
        if (kept && agree(kept, p)) { const jumped = pending.length > 0; pending = []; kept = p; return [[p, jumped]]; }
        if (pending.length && !agree(pending[pending.length - 1], p)) pending = [];
        pending.push(p);
        if (pending.length < (kept ? 3 : 2)) return [];
        const out = pending.map((f, i) => [f, i === 0]);
        kept = p; pending = [];
        return out;
    }
    function follow() {
        const state = load("state", null);
        if (!state || state.paused || watch !== null || !navigator.geolocation?.watchPosition) return;
        kept = null; pending = [];
        watch = navigator.geolocation.watchPosition(pos => {
            const {latitude, longitude, altitude, accuracy} = pos.coords;
            const out = filter([latitude, longitude, Number.isFinite(altitude) ? altitude : null, accuracy, pos.timestamp || Date.now(), false]);
            if (out.length) {
                const points = load("active", []);
                for (const [f, part] of out) { points.push([f[0], f[1], f[2], f[3], f[4], gap || part]); gap = false; }
                store("active", points);
            }
            for (const f of listeners) f({type: "fix", lat: latitude, lon: longitude, accuracy, recorded: out.length > 0, part: out.some(x => x[1])});
        }, () => {}, {enableHighAccuracy: true, maximumAge: 0});
    }
    function unfollow() { if (watch !== null) navigator.geolocation.clearWatch(watch); watch = null; }
    function metres(points) {
        let m = 0;
        for (let i = 1; i < points.length; i++) {
            if (points[i][5]) continue;
            const [a, b] = [points[i - 1], points[i]], k = Math.cos(a[0] * Math.PI / 180);
            m += Math.hypot((b[0] - a[0]) * 111110, (b[1] - a[1]) * 111320 * k);
        }
        return m;
    }
    const page = {
        async status() {
            const state = load("state", null), points = load("active", []);
            return {type: "status", recording: !!state, paused: !!state?.paused, points: points.length, startedAt: state?.startedAt || 0};
        },
        async record(on) {
            const state = load("state", null) || {startedAt: Date.now()};
            store("state", {...state, paused: !on});
            gap = true;
            if (on) follow(); else unfollow();
            return page.status();
        },
        async finish() {
            unfollow();
            const state = load("state", null), points = load("active", []);
            store("state", null); store("active", null);
            if (!state || !points.length) return null;
            const id = String(state.startedAt);
            store(id, {name: "Track", startedAt: state.startedAt, metres: metres(points), points});
            store("list", [id, ...load("list", []).filter(x => x !== id)]);
            return id;
        },
        async list() {
            return load("list", []).map(id => {
                const t = load(id, null);
                return t && {id, name: t.name, points: t.points.length, metres: t.metres};
            }).filter(Boolean);
        },
        async read(id) { return load(id, null); },
        async active() { return load("active", []); },
        async remove(id) { store(id, null); store("list", load("list", []).filter(x => x !== id)); },
        async save(track) {
            const id = String(Date.now());
            store(id, {name: String(track.name || "Track").slice(0, 80), startedAt: Number(id), metres: metres(track.points), points: track.points});
            store("list", [id, ...load("list", [])]);
            return id;
        }
    };
    const native = port && {
        status: () => ask({type: "status"}, "status"),
        record: on => ask({type: on ? "record" : "pause"}, "status"),
        finish: () => ask({type: "finish"}, "finished").then(m => m.id),
        list: () => ask({type: "tracks"}, "tracks").then(m => m.tracks),
        read: id => ask({type: "track", id}, "track").then(m => m.track),
        active: () => ask({type: "active"}, "active").then(m => m.points),
        remove: id => ask({type: "delete", id}, "tracks"),
        // Location "Allow all the time", asked only after the page has explained why.
        requestBackground: () => port.postMessage(JSON.stringify({type: "background"})),
        // Clear the note of what happened to the recording at the last phone restart.
        restartRead: () => ask({type: "restart-read"}, "status"),
        // Imported tracks stay in the page store; the device store holds recordings.
        save: page.save
    };
    const api = native || page;
    return {
        native: !!native,
        ...api,
        // Native lists hold recordings; imported tracks are added from the page store.
        async list() { return native ? [...await native.list(), ...await page.list()] : page.list(); },
        async read(id) { return (native && await native.read(id)) || page.read(id); },
        async remove(id) { if (native) await native.remove(id); await page.remove(id); },
        metres,
        // Save a GPX file where the user can find it: Downloads on Android, else the browser's share or download.
        // kind "kml": a KML file (bookmark lists), else GPX.
        async exportGpx(name, gpx, kind = "gpx") {
            const kml = kind === "kml";
            if (native) return (await ask({type: "export", name, gpx, ext: kml ? "kml" : "gpx"}, "exported")).name;
            const file = new File([gpx], name.replace(/[^\w .-]/g, "").slice(0, 60) + (kml ? ".kml" : ".gpx"), {type: kml ? "application/vnd.google-earth.kml+xml" : "application/gpx+xml"});
            if (navigator.canShare?.({files: [file]})) { await navigator.share({files: [file]}); return file.name; }
            const a = document.createElement("a");
            a.href = URL.createObjectURL(file); a.download = file.name; a.click();
            setTimeout(() => URL.revokeObjectURL(a.href), 60000);
            return file.name;
        },
        onUpdate(f) { listeners.add(f); return () => listeners.delete(f); },
        // The positions of this phone's shares that wait for a network, by share id (LocationQueue.kt): {} elsewhere.
        shareWaiting(account) {
            if (!port) return Promise.resolve({});
            return ask({type: "share-waiting", account: String(account || "")}, "share-waiting").then(m => m.counts || {}, () => ({}));
        },
        guide(route) { port?.postMessage(JSON.stringify({type: "guide", route})); },
        stopGuide() { port?.postMessage(JSON.stringify({type: "stop-guide"})); },
        mute(value) { port?.postMessage(JSON.stringify({type: "mute", value: !!value})); },
        // Reports ahead on the driving route, said by the service: [{id, along, text}].
        alerts(list) { port?.postMessage(JSON.stringify({type: "alerts", alerts: list})); },
        visible(value) {
            port?.postMessage(JSON.stringify({type: "visible", value}));
            if (!native) { if (value) follow(); }
        },
        resume: follow
    };
})();
