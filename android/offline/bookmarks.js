// Bookmarks in named lists, as Organic Maps keeps them (BookmarkCategoriesFragment, libs/kml): lists with a name and a
// "show on the map" switch, each bookmark in one list with its name, kind and position in degrees. All of it stays on
// this device (localStorage "map.bookmarks.v1"). A list goes out as GPX 1.1 waypoints or as KML 2.2 placemarks.
window.bookmarkLists = (() => {
    const KEY = "map.bookmarks.v1", MAX_LISTS = 100, MAX_MARKS = 5000;
    const id = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    const clean = (v, n = 80) => String(v ?? "").replace(/[\x00-\x1F<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
    const fresh = () => ({lists: [{id: "saved", name: "Saved", shown: true}], marks: []});
    function valid(s) {
        return s && Array.isArray(s.lists) && Array.isArray(s.marks) && s.lists.every(l => l && typeof l.id === "string" && typeof l.name === "string") &&
            s.marks.every(m => m && typeof m.id === "string" && Number.isFinite(m.lat) && Number.isFinite(m.lon));
    }
    function load(store = localStorage) {
        try { const s = JSON.parse(store.getItem(KEY) || "null"); if (valid(s) && s.lists.length) return s; } catch (_) {}
        return fresh();
    }
    // Throws when the device storage is full: the caller says so.
    function save(s, store = localStorage) { store.setItem(KEY, JSON.stringify(s)); return s; }
    const list = (s, listId) => s.lists.find(l => l.id === listId) || null;
    const count = (s, listId) => s.marks.filter(m => m.list === listId).length;
    function create(s, name) {
        const n = clean(name);
        if (!n) throw Error("Name the list.");
        if (s.lists.length >= MAX_LISTS) throw Error("At most " + MAX_LISTS + " lists.");
        if (s.lists.some(l => l.name.toLowerCase() === n.toLowerCase())) throw Error("A list named " + n + " exists.");
        const l = {id: id(), name: n, shown: true};
        s.lists.push(l);
        return l;
    }
    function rename(s, listId, name) {
        const l = list(s, listId), n = clean(name);
        if (!l) throw Error("This list is gone.");
        if (!n) throw Error("Name the list.");
        if (s.lists.some(x => x !== l && x.name.toLowerCase() === n.toLowerCase())) throw Error("A list named " + n + " exists.");
        l.name = n;
        return l;
    }
    // A list goes with its bookmarks. With no list left, an empty "Saved" list comes back.
    function remove(s, listId) {
        s.lists = s.lists.filter(l => l.id !== listId);
        s.marks = s.marks.filter(m => m.list !== listId);
        if (!s.lists.length) s.lists.push(fresh().lists[0]);
        return s;
    }
    function shown(s, listId, value) { const l = list(s, listId); if (l) l.shown = !!value; return l; }
    // The bookmark at a position (within about 1 m), in any list. With a name: also the same place from another map
    // source, which puts it up to 200 m away (a park, a zoo).
    const at = (s, lat, lon, name) => s.marks.find(m => Math.abs(m.lat - lat) < 1e-5 && Math.abs(m.lon - lon) < 1e-5) ||
        (name && !/^(Dropped pin|Pin)$/.test(name) && s.marks.find(m => m.name.toLowerCase() === clean(name).toLowerCase() &&
            Math.hypot((m.lat - lat) * 111320, (m.lon - lon) * 111320 * Math.cos(lat * Math.PI / 180)) < 200)) || null;
    function add(s, listId, {name, kind, lat, lon, address}) {
        if (!list(s, listId)) throw Error("This list is gone.");
        if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) throw Error("The position is not valid.");
        if (s.marks.length >= MAX_MARKS) throw Error("At most " + MAX_MARKS + " bookmarks.");
        const old = at(s, lat, lon, name);
        if (old) { old.list = listId; return old; }
        const m = {id: id(), list: listId, name: clean(name) || "Pin", kind: clean(kind, 40) || "Saved", lat: +lat.toFixed(7), lon: +lon.toFixed(7),
            at: Date.now(), ...(address ? {address: clean(address, 160)} : {})};
        s.marks.unshift(m);
        return m;
    }
    function move(s, markId, listId) {
        const m = s.marks.find(x => x.id === markId);
        if (!m || !list(s, listId)) throw Error("This bookmark or list is gone.");
        m.list = listId;
        return m;
    }
    function drop(s, markId) { s.marks = s.marks.filter(m => m.id !== markId); return s; }
    // The bookmarks of the lists shown on the map.
    const visible = s => { const on = new Set(s.lists.filter(l => l.shown !== false).map(l => l.id)); return s.marks.filter(m => on.has(m.list)); };
    // The pins one map kept before lists (map.device.pins.v1<map>, in that map's own metres) go once into "Saved".
    function migrate(s, mapKey, pins, degrees) {
        if (!Array.isArray(pins) || !pins.length || s.migrated?.includes(mapKey)) return false;
        const target = list(s, "saved") ? "saved" : s.lists[0].id;
        for (const p of pins.slice(0, 1000)) {
            try { const [lat, lon] = degrees(p.point); add(s, target, {name: p.name, kind: p.kind, lat, lon, address: p.address}); } catch (_) {}
        }
        s.migrated = [...(s.migrated || []), mapKey].slice(-200);
        return true;
    }
    const xml = v => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    function gpx(s, listId) {
        const l = list(s, listId), marks = s.marks.filter(m => m.list === listId);
        return '<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="MR Map" xmlns="http://www.topografix.com/GPX/1/1">\n' +
            "  <metadata><name>" + xml(l?.name) + "</name></metadata>\n" +
            marks.map(m => '  <wpt lat="' + m.lat + '" lon="' + m.lon + '"><name>' + xml(m.name) + "</name><desc>" + xml([m.kind, m.address].filter(Boolean).join(" · ")) +
                "</desc></wpt>\n").join("") + "</gpx>\n";
    }
    function kml(s, listId) {
        const l = list(s, listId), marks = s.marks.filter(m => m.list === listId);
        return '<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2">\n<Document>\n  <name>' + xml(l?.name) + "</name>\n" +
            marks.map(m => "  <Placemark><name>" + xml(m.name) + "</name><description>" + xml([m.kind, m.address].filter(Boolean).join(" · ")) +
                "</description><Point><coordinates>" + m.lon + "," + m.lat + "</coordinates></Point></Placemark>\n").join("") + "</Document>\n</kml>\n";
    }
    return {KEY, load, save, list, count, create, rename, remove, shown, at, add, move, drop, visible, migrate, gpx, kml};
})();
