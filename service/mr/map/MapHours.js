/*
 * Opening hours for place search (MapHoursServices.xml, plans/search.md "Opening hours").
 *
 * Overture places have no opening hours. OpenStreetMap has them (opening_hours, ODbL). The server keeps them by z12
 * web map tile: a phone asks for the tiles of a map section or of the places it shows, the server answers the tiles
 * it has and marks the others Pending, and the fill job reads Pending tiles from the hours source, one at a time and
 * at most mr_map_hours_fill_limit a minute. Only the server reads the source, so phones never load public Overpass.
 * The source is an Overpass API (mr_map_hours_overpass_url, the public overpass-api.de by default, or the server's
 * own Overpass instance); mr_map_hours_source=off stops all reads. Ready tiles are read again after 30 days.
 *
 * A signed-in user with Maps access may read mr_map_hours_user_hour_limit tiles an hour (6,000 by default) and add
 * mr_map_hours_user_new_limit new tiles to the queue an hour (1,500 by default). The counts are kept under a keyed
 * hash of the user, never the account.
 */
const TILE = "mr.map.MapHoursTile", USAGE = "mr.map.MapProviderUsage"
const ZOOM = 12, N = 2 ** ZOOM, MAX_TILES = 100, MAX_ROWS = 20000, REFRESH = 30 * 86400000, RETRY_FAILED = 86400000
const ATTRIBUTION = "Opening hours © OpenStreetMap contributors, ODbL 1.0 (https://www.openstreetmap.org/copyright)"
const find = (n, p) => ec.entity.find(n).condition(p || {})
const num = v => { const n = v != null && typeof v === "object" && typeof v.toNumber === "function" ? v.toNumber() : Number(v); return Number.isFinite(n) ? n : NaN }
const prop = (name, fallback) => { const raw = System.getProperty(name), v = raw == null || String(raw).trim() === "" ? NaN : num(raw); return Number.isFinite(v) && v >= 0 ? v : fallback }
const time = v => v == null ? 0 : typeof v === "number" ? v : typeof v.getTime === "function" ? v.getTime() : new Date(String(v).replace(" ", "T")).getTime() || 0
const fail = (code, message, status = 400) => ({status, error: {code, message: ec.l10n.localize(message)}})

// The bounds of tile x, y at z12: [west, south, east, north] in degrees.
function tileBounds(x, y) {
    const lon = v => v / N * 360 - 180, lat = v => Math.atan(Math.sinh(Math.PI * (1 - 2 * v / N))) * 180 / Math.PI
    return [lon(x), lat(y + 1), lon(x + 1), lat(y)]
}
// "x/y" or "12/x/y" items, comma separated: the valid tile keys "12/x/y", without repeats.
function tileKeys(text) {
    const out = []
    for (const item of String(text || "").split(",")) {
        const parts = item.trim().split("/").map(Number)
        const [x, y] = parts.length === 3 && parts[0] === ZOOM ? parts.slice(1) : parts.length === 2 ? parts : []
        if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= N || y >= N) continue
        const key = ZOOM + "/" + x + "/" + y
        if (!out.includes(key)) out.push(key)
    }
    return out
}
// Overpass JSON (out tags center) as rows [name, lon, lat, opening_hours, brand]: only features with hours and a
// name or brand, inside the tile (a way's center can be outside it).
function overpassRows(data, bounds) {
    const rows = [], seen = new Set()
    for (const e of Array.isArray(data?.elements) ? data.elements : []) {
        const t = e?.tags || {}, hours = typeof t.opening_hours === "string" ? t.opening_hours.trim() : ""
        const name = String(t.name || "").trim().slice(0, 120), brand = String(t.brand || "").trim().slice(0, 80)
        const lat = num(e.lat ?? e.center?.lat), lon = num(e.lon ?? e.center?.lon)
        if (!hours || hours.length > 400 || (!name && !brand) || !Number.isFinite(lat) || !Number.isFinite(lon)) continue
        if (bounds && (lon < bounds[0] || lat < bounds[1] || lon >= bounds[2] || lat >= bounds[3])) continue
        const row = [name || brand, Math.round(lon * 1e5) / 1e5, Math.round(lat * 1e5) / 1e5, hours, brand]
        const key = row.join("|")
        if (seen.has(key)) continue
        seen.add(key); rows.push(row)
        if (rows.length >= MAX_ROWS) break
    }
    return rows
}
// The Overpass query of one tile: nodes, ways and relations with opening hours, with their tags and a center.
function overpassQuery([w, s, e, n]) {
    const box = [s, w, n, e].map(v => v.toFixed(6)).join(",")
    return "[out:json][timeout:90];nwr[\"opening_hours\"](" + box + ");out tags center qt;"
}
const userKey = () => "hours|" + ec.resource.script("component://mr-map/service/mr/map/MapRoad.js").sha256(
    "mr-map-hours|" + (System.getProperty("mr_map_vote_salt") || "") + "|" + ec.user.userId).slice(0, 32)
// The count of one bucket for update, and a function that adds to it.
function counter(id, bucket) {
    const row = find(USAGE, {providerId: id, month: bucket}).forUpdate(true).one()
    const used = row ? num(row.callCount) || 0 : 0
    return {used, add(n) {
        if (!n) return
        if (row) { row.set("callCount", used + n); row.update() }
        else { const v = ec.entity.makeValue(USAGE); v.set("providerId", id); v.set("month", bucket); v.set("callCount", n); v.create() }
    }}
}

// The hours of the asked tiles: {zoom, tiles: {"x/y": rows}, pending: ["x/y"], failed: ["x/y"], attribution}.
function placeHours(p) {
    if (!ec.user.userId) return fail("notSignedIn", "Sign in to your server for opening hours.", 401)
    const keys = tileKeys(p.tiles)
    if (!keys.length) return fail("noTiles", "Name the map tiles.")
    if (keys.length > MAX_TILES) return fail("tooMany", "Ask for at most " + MAX_TILES + " tiles at a time.")
    const now = Date.now(), hour = new Date(now).toISOString().slice(0, 13), me = userKey()
    const reads = counter(me, hour), adds = counter(me + "|new", hour)
    const readLimit = prop("mr_map_hours_user_hour_limit", 6000), newLimit = prop("mr_map_hours_user_new_limit", 1500)
    if (reads.used + keys.length > readLimit)
        return fail("hourLimit", "Opening hours are paused for you this hour: " + readLimit + " map tiles an hour at most.", 429)
    reads.add(keys.length)
    const tiles = {}, pending = [], failed = [], short = k => k.slice(ZOOM.toString().length + 1)
    let added = 0
    for (const key of keys) {
        const row = find(TILE, {tileKey: key}).one()
        if (row?.statusId === "Ready") {
            let rows = []
            try { rows = JSON.parse(row.rowsJson || "[]") } catch (_) { rows = [] }
            tiles[short(key)] = rows
            continue
        }
        if (row?.statusId === "Failed" && now - time(row.requestedDate) < RETRY_FAILED) { failed.push(short(key)); continue }
        if (row) {
            // A failed tile is tried again after a day.
            if (row.statusId === "Failed") { row.set("statusId", "Pending"); row.set("attemptCount", 0); row.set("requestedDate", new Date(now)); row.update() }
            pending.push(short(key)); continue
        }
        if (adds.used + added >= newLimit) { failed.push(short(key)); continue }
        const v = ec.entity.makeValue(TILE)
        v.set("tileKey", key); v.set("statusId", "Pending"); v.set("requestedDate", new Date(now)); v.set("attemptCount", 0)
        v.create()
        added++
        pending.push(short(key))
    }
    adds.add(added)
    const source = String(System.getProperty("mr_map_hours_source") || "overpass")
    return {status: 200, body: {zoom: ZOOM, tiles, pending, failed, attribution: ATTRIBUTION, filling: source !== "off",
        // The fill job reads about this many tiles a minute: the phone asks again after the queue ahead is done.
        retrySeconds: pending.length ? Math.min(900, 60 * Math.ceil((pending.length + 1) / Math.max(1, prop("mr_map_hours_fill_limit", 8)))) : null}}
}

// Read one tile from the hours source and keep it. A failure counts an attempt; the third makes the tile Failed.
function fillTile(p) {
    const key = String(p.tileKey || ""), [x, y] = key.split("/").slice(1).map(Number)
    const row = find(TILE, {tileKey: key}).forUpdate(true).one()
    if (!row || !Number.isInteger(x) || !Number.isInteger(y)) return {status: "missing"}
    const bounds = tileBounds(x, y), url = String(System.getProperty("mr_map_hours_overpass_url") || "https://overpass-api.de/api/interpreter")
    try {
        if (!/^https:\/\//.test(url)) throw new Error("the Overpass URL is not https")
        const r = ec.service.rest().uri(url + "?data=" + encodeURIComponent(overpassQuery(bounds))).timeout(120).denyInternal()
            .addHeader("Accept", "application/json").addHeader("User-Agent", "MR-Map-Server/1.0 (opening hours tiles, one server cache)").call()
        // Too many requests or an overloaded source: leave the tile Pending, count no attempt, stop this run.
        if ([429, 502, 503, 504].includes(r.statusCode)) return {status: "busy", code: r.statusCode}
        if (r.statusCode < 200 || r.statusCode >= 300) throw new Error("HTTP " + r.statusCode)
        const data = JSON.parse(r.text(64 * 1024 * 1024))
        // Overpass answers 200 with a "remark" when its own timeout or memory limit stopped the query.
        if (data?.remark && /runtime error|timed out|out of memory/i.test(String(data.remark))) throw new Error(String(data.remark).slice(0, 160))
        const rows = overpassRows(data, bounds)
        row.set("rowsJson", JSON.stringify(rows)); row.set("rowCount", rows.length); row.set("statusId", "Ready")
        row.set("fetchedDate", new Date()); row.set("attemptCount", 0); row.set("lastError", null); row.update()
        return {status: "ready", rows: rows.length}
    } catch (err) {
        const attempts = (num(row.attemptCount) || 0) + 1, message = String(err?.message || err).slice(0, 250)
        ec.logger.warn("Opening hours tile " + key + " failed (attempt " + attempts + "): " + message)
        row.set("attemptCount", attempts); row.set("lastError", message)
        // A Ready tile that fails a refresh keeps its rows.
        if (attempts >= 3 && row.statusId !== "Ready") { row.set("statusId", "Failed"); row.set("requestedDate", new Date()) }
        row.update()
        return {status: "failed", message}
    }
}

// The fill job: Pending tiles oldest first, then Ready tiles over 30 days old, at most the limit a run and 50 s.
// Each tile is its own transaction (fill#HoursTile); one that fails is logged and the next goes on.
function fillTiles(p) {
    const source = String(System.getProperty("mr_map_hours_source") || "overpass")
    if (source === "off") return {filled: 0, failed: 0, note: "mr_map_hours_source is off"}
    // A job run passes no limit (null): the property, else 8.
    const asked = p.limit == null || p.limit === "" ? NaN : num(p.limit), limit = Math.min(60, asked >= 0 ? asked : prop("mr_map_hours_fill_limit", 8)), started = Date.now()
    let filled = 0, failed = 0, note = null
    if (!limit) return {filled, failed, note: "limit 0"}
    const queue = Array.from(find(TILE).condition("statusId", "Pending").orderBy("requestedDate").limit(limit).list()).map(r => r.tileKey)
    if (queue.length < limit) for (const r of find(TILE).condition("statusId", "Ready")
        .condition("fetchedDate", "less-than", new Date(started - REFRESH)).orderBy("fetchedDate").limit(Math.min(2, limit - queue.length)).list()) queue.push(r.tileKey)
    for (const key of queue) {
        if (Date.now() - started > 50000) break
        let out
        try {
            out = ec.service.sync().name("mr.map.MapHoursServices.fill#HoursTile").parameters({tileKey: key}).requireNewTransaction(true).call() || {}
        } catch (err) { out = {status: "failed"}; ec.logger.warn("Opening hours tile " + key + " stopped: " + String(err?.message || err)) }
        if (ec.message.hasError()) { ec.logger.warn("Opening hours tile " + key + ": " + ec.message.getErrorsString()); ec.message.clearErrors(); out = {status: "failed"} }
        if (out.status === "busy") { note = "The hours source is busy (HTTP " + out.code + "); the rest waits for the next run"; break }
        if (out.status === "ready") filled++; else if (out.status === "failed") failed++
    }
    // Hour counters older than a day go.
    const old = new Date(started - 86400000).toISOString().slice(0, 13)
    find(USAGE).condition("providerId", "like", "hours|%").condition("month", "less-than", old).deleteAll()
    if (queue.length) ec.logger.info("Opening hours fill: " + filled + " ready, " + failed + " failed of " + queue.length + (note ? "; " + note : ""))
    return {filled, failed, note}
}

const operations = {placeHours, fillTile, fillTiles}
;({
    // for a spec: the pure parts
    tileBounds, tileKeys, overpassRows, overpassQuery, userKey,
    execute: (op, parameters) => {
        if (!Object.hasOwn(operations, op)) throw new Error("Unknown hours operation " + op)
        return operations[op](parameters)
    }
})
