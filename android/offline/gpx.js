// GPX 1.1 import and export for tracks and planned routes (https://www.topografix.com/GPX/1/1/).
window.gpxFiles = (() => {
    const escape = s => String(s).replace(/[<>&"']/g, c => ({"<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;"}[c]));
    const number = v => { const n = parseFloat(v); return Number.isFinite(n) ? n : null; };
    // Tracks, routes and waypoints. A track point is [lat, lon, elevation or null, null, time or 0, gap].
    function parse(text) {
        if (typeof text !== "string" || text.length > 40 * 1024 * 1024) throw Error("Choose a GPX file up to 40 MB.");
        const doc = new DOMParser().parseFromString(text, "application/xml");
        if (doc.getElementsByTagName("parsererror").length || doc.documentElement.localName !== "gpx") throw Error("This is not a GPX file.");
        const child = (node, name) => [...node.children].find(c => c.localName === name);
        const point = (node, gap) => {
            const lat = number(node.getAttribute("lat")), lon = number(node.getAttribute("lon"));
            if (lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
            const time = Date.parse(child(node, "time")?.textContent || "");
            return [lat, lon, number(child(node, "ele")?.textContent), null, Number.isFinite(time) ? time : 0, gap];
        };
        const all = name => [...doc.getElementsByTagNameNS("*", name)];
        const label = (node, fallback) => (child(node, "name")?.textContent || fallback).trim().slice(0, 80) || fallback;
        const tracks = [];
        for (const trk of all("trk")) {
            const points = [];
            for (const seg of [...trk.children].filter(c => c.localName === "trkseg"))
                [...seg.children].filter(c => c.localName === "trkpt").forEach((p, i) => { const q = point(p, i === 0 && points.length > 0); if (q) points.push(q); });
            if (points.length >= 2) tracks.push({name: label(trk, "Imported track"), points});
        }
        for (const rte of all("rte")) {
            const points = [...rte.children].filter(c => c.localName === "rtept").map(p => point(p, false)).filter(Boolean);
            if (points.length >= 2) tracks.push({name: label(rte, "Imported route"), points, route: true});
        }
        const waypoints = all("wpt").map(w => { const p = point(w, false); return p && {name: label(w, "Waypoint"), lat: p[0], lon: p[1]}; }).filter(Boolean);
        if (!tracks.length && !waypoints.length) throw Error("The GPX file has no track, route or waypoint.");
        return {tracks, waypoints};
    }
    // A track (with segments split at pauses) or a planned route.
    function serialize({name, points, route = false}) {
        const ele = p => Number.isFinite(p[2]) ? "<ele>" + p[2].toFixed(1) + "</ele>" : "";
        const time = p => p[4] ? "<time>" + new Date(p[4]).toISOString() + "</time>" : "";
        const at = p => 'lat="' + p[0].toFixed(7) + '" lon="' + p[1].toFixed(7) + '"';
        let body;
        if (route) body = "<rte><name>" + escape(name) + "</name>" + points.map(p => "<rtept " + at(p) + ">" + ele(p) + "</rtept>").join("") + "</rte>";
        else {
            const segments = [];
            for (const p of points) { if (!segments.length || p[5]) segments.push([]); segments.at(-1).push(p); }
            body = "<trk><name>" + escape(name) + "</name>" + segments.map(s => "<trkseg>" +
                s.map(p => "<trkpt " + at(p) + ">" + ele(p) + time(p) + "</trkpt>").join("") + "</trkseg>").join("") + "</trk>";
        }
        return '<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="MR Map" xmlns="http://www.topografix.com/GPX/1/1">' +
            "<metadata><name>" + escape(name) + "</name></metadata>" + body + "</gpx>\n";
    }
    return {parse, serialize};
})();
