/*
 * Driving: road reports, anonymous traffic speeds and road-agency incident feeds (MapRoadServices.xml,
 * plans/drive-ux.md steps 10-11).
 *
 * Reports. A driver reports police, a crash, a hazard, a closure or a speed camera at their position. A report lives
 * for its type's time (police 30 min, crash and hazard 60 min, camera 2 h, closure 12 h) after its last "still
 * there"; two "not there" votes clear it. One person (a keyed hash of the user, never the account) votes once per
 * report and reports one type at most once in 10 minutes within 2 km. Feed reports follow their feed, never votes.
 *
 * Speeds. A phone that opted in sends, per Overture road segment it drove all along, its speed: no user, device or
 * trip is stored, only the count and the sum per segment and 5-minute bucket. A segment's speed is published only
 * from 3 samples in the last 30 minutes.
 *
 * Feeds. Each enabled MapIncidentSource is read when its poll time is due: WZDx GeoJSON, the UDOT Traffic API or a
 * 511 API of the same shape. Its key is read from the property its keyName names; with no key set, a source that
 * needs one is skipped and its status says so. One source that fails is logged and the others go on.
 */
const REPORT = "mr.map.MapRoadReport", VOTE = "mr.map.MapRoadReportVote", SPEED = "mr.map.MapRoadSpeed", SOURCE = "mr.map.MapIncidentSource"
const USAGE = "mr.map.MapProviderUsage"
const TYPES = {police: 30, crash: 60, hazard: 60, camera: 120, closure: 720}
const BUCKET = 5 * 60000, WINDOW = 30 * 60000, MIN_SAMPLES = 3
const find = (n, p) => ec.entity.find(n).condition(p || {})
// Milliseconds of a timestamp: a number, a Date-like value, or ISO text (a space for the T is taken).
const time = v => {
    if (v == null) return 0
    if (typeof v === "number") return v
    if (typeof v.getTime === "function") return v.getTime()
    if (/^\d{9,}$/.test(String(v))) return Number(v)
    // An entity timestamp converts as mantle's scripts read it (new Date(value)); text with a space for the T too.
    for (const t of [new Date(v).getTime(), new Date(String(v).replace(" ", "T")).getTime()]) if (Number.isFinite(t)) return t
    return 0
}
// A number from a parameter, a JS number or an entity decimal (which has toNumber, not valueOf).
const num = v => { const n = v != null && typeof v === "object" && typeof v.toNumber === "function" ? v.toNumber() : Number(v); return Number.isFinite(n) ? n : NaN }
const fail = (code, message, status = 400) => ({status, error: {code, message: ec.l10n.localize(message)}})

// SHA-256 (FIPS 180-4) of a UTF-8 text, as hex: the vote key, so a vote never holds the account.
function sha256(text) {
    const bytes = []
    for (const ch of String(text)) {
        const c = ch.codePointAt(0)
        if (c < 0x80) bytes.push(c)
        else if (c < 0x800) bytes.push(0xc0 | (c >> 6), 0x80 | (c & 63))
        else if (c < 0x10000) bytes.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63))
        else bytes.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63))
    }
    const K = [0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01,
        0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f,
        0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
        0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70,
        0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
        0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]
    let H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]
    const length = bytes.length * 8
    bytes.push(0x80)
    while (bytes.length % 64 !== 56) bytes.push(0)
    for (let i = 7; i >= 0; i--) bytes.push(i >= 4 ? 0 : (length >>> (i * 8)) & 0xff)
    const r = (x, n) => (x >>> n) | (x << (32 - n))
    for (let o = 0; o < bytes.length; o += 64) {
        const w = []
        for (let i = 0; i < 16; i++) w[i] = (bytes[o + 4 * i] << 24) | (bytes[o + 4 * i + 1] << 16) | (bytes[o + 4 * i + 2] << 8) | bytes[o + 4 * i + 3]
        for (let i = 16; i < 64; i++) {
            const s0 = r(w[i - 15], 7) ^ r(w[i - 15], 18) ^ (w[i - 15] >>> 3), s1 = r(w[i - 2], 17) ^ r(w[i - 2], 19) ^ (w[i - 2] >>> 10)
            w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0
        }
        let [a, b, c, d, e, f, g, h] = H
        for (let i = 0; i < 64; i++) {
            const t1 = (h + (r(e, 6) ^ r(e, 11) ^ r(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0
            const t2 = ((r(a, 2) ^ r(a, 13) ^ r(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0
            h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0
        }
        H = H.map((v, i) => (v + [a, b, c, d, e, f, g, h][i]) | 0)
    }
    return H.map(v => (v >>> 0).toString(16).padStart(8, "0")).join("")
}
const voter = () => sha256("mr-map-vote|" + (System.getProperty("mr_map_vote_salt") || "") + "|" + ec.user.userId)
function metresBetween(lat1, lon1, lat2, lon2) {
    const k = Math.cos((lat1 + lat2) / 2 * Math.PI / 180)
    return Math.hypot((lat2 - lat1) * 111110, (lon2 - lon1) * 111320 * k)
}
const attributions = new Map()
const attribution = id => {
    if (!id) return null
    if (!attributions.has(id)) attributions.set(id, find(SOURCE, {sourceId: id}).one()?.attribution || null)
    return attributions.get(id)
}
// The route the app sends for traffic along it: "lat,lon;lat,lon;..." (at most 400 points).
function routePoints(text) {
    return String(text || "").split(";").slice(0, 400).map(x => x.split(",").map(Number)).filter(q => q.length === 2 && q.every(Number.isFinite))
}
// The distance in metres from a point to a polyline of [lat, lon].
function nearLine(q, line) {
    const k = Math.cos(q[0] * Math.PI / 180), X = r => [(r[1] - q[1]) * 111320 * k, (r[0] - q[0]) * 111110]
    let best = Infinity
    for (let i = 1; i < line.length; i++) {
        const [ax, ay] = X(line[i - 1]), [bx, by] = X(line[i]), dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy
        const t = l ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l)) : 0
        best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy))
    }
    return best
}
const publicReport = (r, now) => ({id: r.reportId, type: r.reportType, lat: num(r.latitude), lon: num(r.longitude), attribution: attribution(r.sourceId),
    heading: r.heading == null ? null : num(r.heading), source: r.sourceType === "Feed" ? "feed" : "crowd",
    ageMinutes: Math.max(0, Math.round((now - time(r.createdDate)) / 60000)), confirmations: num(r.confirmCount) || 0,
    description: r.description || null})

// Reports and speeds in an area, and the feeds that cover it. Expired reports are never answered.
function roadInfo(p) {
    if (!ec.user.userId) return fail("notSignedIn", "Sign in for traffic and reports.", 401)
    const w = num(p.w), s = num(p.s), e = num(p.e), n = num(p.n)
    if (![w, s, e, n].every(Number.isFinite) || w >= e || s >= n || e - w > 3 || n - s > 3)
        return fail("badArea", "Choose a smaller area.")
    const now = Date.now()
    const reports = Array.from(find(REPORT).condition("statusId", "Active")
        .condition("latitude", "greater-equals", s).condition("latitude", "less-equals", n)
        .condition("longitude", "greater-equals", w).condition("longitude", "less-equals", e)
        .condition("expireDate", "greater-than", new Date(now)).orderBy("-createdDate").limit(500).list())
        .map(r => publicReport(r, now))
    const sums = new Map()
    for (const row of find(SPEED).condition("bucketStart", "greater-equals", new Date(now - WINDOW))
        .condition("latitude", "greater-equals", s).condition("latitude", "less-equals", n)
        .condition("longitude", "greater-equals", w).condition("longitude", "less-equals", e).limit(20000).list()) {
        const t = sums.get(row.segmentId) || {count: 0, total: 0, newest: 0}
        t.count += num(row.sampleCount) || 0; t.total += num(row.speedTotal) || 0; t.newest = Math.max(t.newest, time(row.bucketStart))
        sums.set(row.segmentId, t)
    }
    const speeds = []
    for (const [seg, t] of sums) if (t.count >= MIN_SAMPLES)
        speeds.push({seg, kmh: Math.round(t.total / t.count), samples: t.count, ageMinutes: Math.round((now - t.newest) / 60000)})
    // Live speeds from a paid provider, when the server has one set: one call for this user and the route ahead
    // (live=1: the app asks at Start and every 5 minutes of a drive), never a shared cache, and no more calls in a
    // month than the server's limit (mr_map_traffic_month_limit, 4,500 by default: inside HERE's free 5,000).
    const provider = String(System.getProperty("mr_map_traffic_provider") || "crowd")
    let flows = [], providerNote = null, providerUsage = null
    if (provider !== "crowd" && PROVIDERS[provider] && String(p.live) === "1") {
        const month = new Date(now).toISOString().slice(0, 7), limit = num(System.getProperty("mr_map_traffic_month_limit")) || 4500
        const hour = new Date(now).toISOString().slice(0, 13), perUser = num(System.getProperty("mr_map_traffic_user_hour_limit")) || 20
        const count = (id, bucket) => { const u = find(USAGE, {providerId: id, month: bucket}).forUpdate(true).one(); return [u, u ? num(u.callCount) || 0 : 0] }
        const bump = (u, used, id, bucket) => { if (u) { u.set("callCount", used + 1); u.update() }
            else { const v = ec.entity.makeValue(USAGE); v.set("providerId", id); v.set("month", bucket); v.set("callCount", 1); v.create() } }
        // The user's own count is kept under a keyed hash, never the account.
        const mine = provider + "|" + voter().slice(0, 32)
        const [total, used] = count(provider, month), [own, ownUsed] = count(mine, hour)
        providerUsage = {month, used, limit}
        if (used >= limit) providerNote = "Live traffic is paused until next month: the server used its " + limit + " calls."
        else if (ownUsed >= perUser) providerNote = "Live traffic is paused for you this hour: " + perUser + " updates an hour at most."
        else if (PROVIDERS[provider].ready()) {
            bump(total, used, provider, month); bump(own, ownUsed, mine, hour)
            providerUsage.used = used + 1
            try { flows = PROVIDERS[provider].flows(w, s, e, n) } catch (err) {
                providerNote = "Live traffic is unavailable now."; ec.logger.warn("Traffic provider " + provider + " failed: " + String(err?.message || err))
            }
            // Along the route: only the flows within about 150 m of the route the app sent.
            const route = routePoints(p.route)
            if (route.length > 1) flows = flows.filter(f => f.points.some(q => nearLine(q, route) < 150))
        }
    }
    const sources = Array.from(find(SOURCE).condition("enabled", "Y").list()).map(x => ({name: x.sourceId, region: x.regionName,
        attribution: x.attribution || null, status: x.lastStatus || null,
        ageMinutes: x.lastPollDate ? Math.round((now - time(x.lastPollDate)) / 60000) : null}))
    return {status: 200, body: {reports, speeds, flows, sources, provider: flows.length ? provider : "crowd", providerNote, providerUsage,
        providerAttribution: flows.length ? PROVIDERS[provider].attribution : null}}
}

function createReport(p) {
    if (!ec.user.userId) return fail("notSignedIn", "Sign in to report.", 401)
    const type = String(p.type || ""), lat = num(p.lat), lon = num(p.lon), heading = p.heading === "" || p.heading == null ? null : num(p.heading)
    if (!TYPES[type]) return fail("badType", "Choose police, crash, hazard, closure or speed camera.")
    if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) return fail("badPosition", "The position is not valid.")
    const me = voter(), now = Date.now()
    // One report of a type per person within 2 km and 10 minutes.
    for (const v of find(VOTE).condition("voterHash", me).condition("vote", "Create").condition("reportType", type)
        .condition("voteDate", "greater-than", new Date(now - 10 * 60000)).list())
        if (metresBetween(lat, lon, num(v.latitude), num(v.longitude)) < 2000)
            return fail("tooSoon", "You reported this here a moment ago.", 429)
    // A report of the same type within 150 m that is still active is confirmed instead.
    const close = Array.from(find(REPORT).condition("statusId", "Active").condition("reportType", type)
        .condition("latitude", "greater-equals", lat - .0015).condition("latitude", "less-equals", lat + .0015)
        .condition("longitude", "greater-equals", lon - .002).condition("longitude", "less-equals", lon + .002)
        .condition("expireDate", "greater-than", new Date(now)).list())
        .find(r => metresBetween(lat, lon, num(r.latitude), num(r.longitude)) < 150)
    if (close) {
        const answer = vote({reportId: close.reportId, operation: "confirm"})
        return answer.error ? answer : {status: 200, body: {report: publicReport(find(REPORT, {reportId: close.reportId}).one(), now), merged: true}}
    }
    const id = ec.entity.sequencedIdPrimary(REPORT, 0, 1)
    const r = ec.entity.makeValue(REPORT)
    for (const [k, v] of Object.entries({reportId: id, reportType: type, latitude: Math.round(lat * 1e6) / 1e6, longitude: Math.round(lon * 1e6) / 1e6,
        heading: Number.isFinite(heading) ? Math.round(((heading % 360) + 360) % 360) : null, statusId: "Active", sourceType: "Crowd",
        createdDate: new Date(now), lastConfirmedDate: new Date(now), expireDate: new Date(now + TYPES[type] * 60000), confirmCount: 0, clearCount: 0})) r.set(k, v)
    r.create()
    const v = ec.entity.makeValue(VOTE)
    for (const [k, x] of Object.entries({reportId: id, voterHash: me, vote: "Create", voteDate: new Date(now), reportType: type,
        latitude: Math.round(lat * 1e4) / 1e4, longitude: Math.round(lon * 1e4) / 1e4})) v.set(k, x)
    v.create()
    return {status: 200, body: {report: publicReport(r, now)}}
}

function vote(p) {
    if (!ec.user.userId) return fail("notSignedIn", "Sign in to confirm reports.", 401)
    const operation = String(p.operation || "")
    if (!["confirm", "clear"].includes(operation)) return fail("badOperation", "Report unavailable")
    const r = find(REPORT, {reportId: String(p.reportId || "")}).forUpdate(true).one()
    if (!r || r.statusId !== "Active") return fail("gone", "This report is gone.", 404)
    const me = voter(), now = Date.now()
    if (find(VOTE, {reportId: r.reportId, voterHash: me}).one()) return {status: 200, body: {applied: false, reason: "voted"}}
    const v = ec.entity.makeValue(VOTE)
    for (const [k, x] of Object.entries({reportId: r.reportId, voterHash: me, vote: operation === "confirm" ? "Confirm" : "Clear",
        voteDate: new Date(now), reportType: r.reportType})) v.set(k, x)
    v.create()
    if (r.sourceType === "Feed") return {status: 200, body: {applied: true}}
    if (operation === "confirm") {
        r.set("confirmCount", (num(r.confirmCount) || 0) + 1)
        r.set("lastConfirmedDate", new Date(now))
        r.set("expireDate", new Date(now + (TYPES[r.reportType] || 60) * 60000))
    } else {
        const cleared = (num(r.clearCount) || 0) + 1
        r.set("clearCount", cleared)
        if (cleared >= 2) r.set("statusId", "Cleared")
    }
    r.update()
    return {status: 200, body: {applied: true, statusId: r.statusId}}
}

// Speed samples: [{seg, kmh, lat, lon}], at most 200, each a whole Overture segment the phone drove.
function addSpeeds(p) {
    if (!ec.user.userId) return fail("notSignedIn", "Sign in to share traffic.", 401)
    let samples
    try { samples = JSON.parse(String(p.samples || "[]")) } catch (_) { return fail("badSamples", "Samples unreadable") }
    if (!Array.isArray(samples) || samples.length > 200) return fail("badSamples", "Samples unreadable")
    const bucket = new Date(Math.floor(Date.now() / BUCKET) * BUCKET)
    let kept = 0
    for (const s of samples) {
        const seg = String(s?.seg || ""), kmh = num(s?.kmh), lat = num(s?.lat), lon = num(s?.lon)
        if (!/^[A-Za-z0-9_.:-]{1,64}$/.test(seg) || !(kmh >= 0 && kmh <= 250) || !(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) continue
        const row = find(SPEED, {segmentId: seg, bucketStart: bucket}).forUpdate(true).one()
        if (row) {
            row.set("sampleCount", (num(row.sampleCount) || 0) + 1)
            row.set("speedTotal", (num(row.speedTotal) || 0) + kmh)
            row.update()
        } else {
            const v = ec.entity.makeValue(SPEED)
            for (const [k, x] of Object.entries({segmentId: seg, bucketStart: bucket, sampleCount: 1, speedTotal: kmh,
                latitude: Math.round(lat * 1000) / 1000, longitude: Math.round(lon * 1000) / 1000})) v.set(k, x)
            v.create()
        }
        kept++
    }
    return {status: 200, body: {applied: true, kept}}
}

// Old data goes: expired reports are marked, and kept 7 days; speed buckets over 2 hours old and votes over a day old
// are deleted.
function expireRoadData() {
    const now = Date.now()
    let expired = 0
    for (const r of find(REPORT).condition("statusId", "Active").condition("expireDate", "less-equals", new Date(now)).limit(5000).list()) {
        r.set("statusId", "Expired"); r.update(); expired++
    }
    const gone = find(REPORT).condition("statusId", "in", ["Expired", "Cleared"]).condition("expireDate", "less-than", new Date(now - 7 * 86400000)).deleteAll()
    const speeds = find(SPEED).condition("bucketStart", "less-than", new Date(now - 2 * 3600000)).deleteAll()
    const votes = find(VOTE).condition("voteDate", "less-than", new Date(now - 86400000)).deleteAll()
    return {expired, deleted: gone, speedsDeleted: speeds, votesDeleted: votes}
}

// Traffic providers: flows(w, s, e, n) answers [{points: [[lat, lon], ...], kmh, freeKmh}] for the area. Each call
// serves one user (the provider terms allow no cache shared by many users). Off until the server has its key.
// HERE Traffic API v7 flow: the API key is the server property mr_map_here_auth, sent by the host as the X-API-Key
// header and only to the base URL in mr_map_here_auth_url (https://data.traffic.hereapi.com/v7/).
const PROVIDERS = {
    here: {
        attribution: "Traffic © HERE",
        ready: () => System.isPropertySet("mr_map_here_auth") && System.isPropertySet("mr_map_here_auth_url"),
        flows(w, s, e, n) {
            const url = "https://data.traffic.hereapi.com/v7/flow?locationReferencing=shape&in=bbox:" + [w, s, e, n].map(v => v.toFixed(4)).join(",")
            const r = ec.service.rest().uri(url).timeout(15).denyInternal().addHeader("Accept", "application/json")
                .addPropertyHeader("X-API-Key", "mr_map_here_auth", "mr_map_here_auth_url").call()
            if (r.statusCode < 200 || r.statusCode >= 300) throw new Error("HTTP " + r.statusCode)
            const out = []
            for (const x of JSON.parse(r.text(10 * 1024 * 1024))?.results || []) {
                const flow = x.currentFlow || {}, speed = num(flow.speed), free = num(flow.freeFlow)
                if (!Number.isFinite(speed)) continue
                for (const link of x.location?.shape?.links || []) {
                    const points = (link.points || []).map(p => [num(p.lat), num(p.lng)]).filter(p => p.every(Number.isFinite))
                    if (points.length > 1) out.push({points, kmh: Math.round(speed * 3.6), freeKmh: Number.isFinite(free) ? Math.round(free * 3.6) : null})
                }
                if (out.length > 4000) break
            }
            return out
        }
    }
}

// A feed's events as {id, type, lat, lon, description, end}: WZDx road events, or UDOT / 511 events.
function feedEvents(format, data) {
    const out = []
    if (format === "wzdx") {
        for (const f of Array.isArray(data?.features) ? data.features : []) {
            const props = f?.properties || {}, core = props.core_details || props
            const g = f?.geometry, coords = g?.type === "Point" ? [g.coordinates] : g?.type === "LineString" ? g.coordinates :
                g?.type === "MultiPoint" ? g.coordinates : g?.type === "MultiLineString" ? g.coordinates[0] : null
            if (!coords?.length) continue
            const [lon, lat] = coords[0]
            // Only events going on now; "all lanes closed" is a closure, other work zones are a hazard.
            const start = props.start_date ? time(props.start_date) : 0
            if (start > Date.now() || !Number.isFinite(lat) || !Number.isFinite(lon)) continue
            const closed = String(props.vehicle_impact || "") === "all-lanes-closed" || core.event_type === "road-closure"
            const end = props.end_date ? time(props.end_date) : null
            out.push({id: String(f.id || core.road_event_id || core.name || lat + "," + lon), type: closed ? "closure" : "hazard", lat, lon,
                description: [core.road_names?.join?.(", "), core.description || props.description, closed ? "Road closed" : "Road work"].filter(Boolean).join(" · ").slice(0, 250),
                end: Number.isFinite(end) ? end : null})
        }
    } else if (format === "socrata-cad") {
        // A city's open police dispatch feed (Socrata, as San Francisco's Law Enforcement Dispatched Calls): calls with
        // a unit on scene and not closed, at their intersection. Shown as "Police activity", never as a police car.
        for (const c of Array.isArray(data) ? data : []) {
            const pt = c.intersection_point?.coordinates
            if (!Array.isArray(pt) || c.close_datetime || !c.onscene_datetime || c.sensitive_call === true) continue
            const [lon, lat] = pt.map(Number)
            if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue
            // The feed's times are local without a zone: the age is the time from on scene to the feed's own time.
            const asOf = time(c.data_as_of), onScene = time(c.onscene_datetime)
            const age = Number.isFinite(asOf) && Number.isFinite(onScene) ? Math.max(0, asOf - onScene) : 0
            out.push({id: String(c.id || c.cad_number), type: "police", lat, lon, age,
                description: ("Police activity" + (c.call_type_final_desc ? " · " + String(c.call_type_final_desc).toLowerCase() : "")).slice(0, 120),
                end: null})
        }
    } else if (format === "udot" || format === "ibi511") {
        for (const e of Array.isArray(data) ? data : Array.isArray(data?.events) ? data.events : []) {
            const lat = num(e.Latitude ?? e.latitude), lon = num(e.Longitude ?? e.longitude)
            if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue
            const kind = String(e.EventType ?? e.eventType ?? "") + " " + String(e.EventSubType ?? e.eventSubType ?? "")
            const closed = /closure|closed/i.test(kind + " " + String(e.IsFullClosure ?? e.isFullClosure ?? ""))
            const type = closed ? "closure" : /accident|crash|incident/i.test(kind) ? "crash" : "hazard"
            const end = e.PlannedEndDate ?? e.plannedEndDate
            out.push({id: String(e.ID ?? e.Id ?? e.id ?? lat + "," + lon), type, lat, lon,
                description: String(e.Description ?? e.description ?? kind).slice(0, 250),
                end: end ? (num(end) > 1e9 ? num(end) * (num(end) < 1e11 ? 1000 : 1) : time(end)) : null})
        }
    }
    return out
}

// Read the feeds that are due. Each source is its own try: one that fails is logged and the rest go on.
function importFeeds(p) {
    const now = Date.now(), results = []
    for (const source of find(SOURCE).condition("enabled", "Y").list()) {
        const due = !source.lastPollDate || now - time(source.lastPollDate) >= (num(source.pollMinutes) || 5) * 60000 - 15000
        if (!due && !p.force) continue
        let status, count = 0
        try {
            let url = String(source.feedUrl || "")
            if (!/^https:\/\//.test(url)) throw new Error("the feed URL is not https")
            // Some feeds refuse a request with no User-Agent.
            const client = ec.service.rest().uri(url).timeout(30).denyInternal().addHeader("Accept", "application/json")
                .addHeader("User-Agent", "MR-Map-Server/1.0 (road incident feeds)")
            // A key that goes in the URL (keyParameter "?name"): the host can send a server property only as a header,
            // and a script never reads a key, so such a feed waits for a property URL parameter in the framework.
            const inUrl = source.keyName && String(source.keyParameter || "").startsWith("?")
            if (inUrl && typeof client.addPropertyParameter === "function" && System.isPropertySet(String(source.keyName)) &&
                    System.isPropertySet(String(source.keyName) + "_url")) {
                client.addPropertyParameter(String(source.keyParameter).slice(1), String(source.keyName), String(source.keyName) + "_url")
            } else if (inUrl) {
                status = !System.isPropertySet(String(source.keyName)) || !System.isPropertySet(String(source.keyName) + "_url")
                    ? "No key set: set " + source.keyName + " and " + source.keyName + "_url on the server to use this feed"
                    : "Key set, but this feed takes its key in the URL and this server can send a key only as a header"
                ec.logger.warn("Road feed " + source.sourceId + " skipped: " + status)
                source.set("lastStatus", status); source.set("lastPollDate", new Date(now)); source.update()
                results.push({sourceId: source.sourceId, status}); continue
            }
            if (source.keyName && !inUrl) {
                // The key is a server property the script never reads: the host sends it as a header, and only to
                // the base URL in the property keyName_url (addPropertyHeader).
                if (!System.isPropertySet(String(source.keyName)) || !System.isPropertySet(String(source.keyName) + "_url")) {
                    status = "No key set: set " + source.keyName + " and " + source.keyName + "_url on the server to use this feed"
                    ec.logger.warn("Road feed " + source.sourceId + " skipped: no key in " + source.keyName)
                    source.set("lastStatus", status); source.set("lastPollDate", new Date(now)); source.update()
                    results.push({sourceId: source.sourceId, status}); continue
                }
                client.addPropertyHeader(source.keyParameter || "Authorization", String(source.keyName), String(source.keyName) + "_url")
            }
            const response = client.call()
            if (response.statusCode < 200 || response.statusCode >= 300) throw new Error("HTTP " + response.statusCode)
            const events = feedEvents(source.feedFormat, JSON.parse(response.text(20 * 1024 * 1024)))
            const seen = new Set()
            for (const e of events.slice(0, 5000)) {
                if (e.end && e.end < now) continue
                seen.add(e.id)
                const old = find(REPORT, {sourceId: source.sourceId, externalId: e.id}).one()
                const fields = {reportType: e.type, latitude: Math.round(e.lat * 1e6) / 1e6, longitude: Math.round(e.lon * 1e6) / 1e6,
                    description: e.description, statusId: "Active", expireDate: new Date(e.end || now + (e.type === "police" ? 2 * 3600000 : 7 * 86400000))}
                if (old) {
                    const changed = Object.entries(fields).some(([k, v]) => k === "expireDate" ? time(old[k]) !== v.getTime() : String(old[k] ?? "") !== String(v ?? ""))
                    if (changed) { for (const [k, v] of Object.entries(fields)) old.set(k, v); old.update() }
                }
                else {
                    const v = ec.entity.makeValue(REPORT)
                    for (const [k, x] of Object.entries({...fields, reportId: ec.entity.sequencedIdPrimary(REPORT, 0, 1), sourceType: "Feed",
                        sourceId: source.sourceId, externalId: e.id, createdDate: new Date(now - (e.age || 0)), lastConfirmedDate: new Date(now),
                        confirmCount: 0, clearCount: 0})) v.set(k, x)
                    v.create()
                }
                count++
            }
            // Events the feed no longer lists are cleared.
            for (const r of find(REPORT).condition("sourceId", source.sourceId).condition("statusId", "Active").list())
                if (!seen.has(r.externalId)) { r.set("statusId", "Cleared"); r.update() }
            status = "OK · " + count + " events"
        } catch (err) {
            status = "Failed: " + String(err?.message || err).slice(0, 200)
            ec.logger.warn("Road feed " + source.sourceId + " failed: " + status)
        }
        source.set("lastStatus", status); source.set("lastCount", count); source.set("lastPollDate", new Date(now)); source.update()
        results.push({sourceId: source.sourceId, status, count})
    }
    return {results}
}

const operations = {roadInfo, createReport, vote, addSpeeds, expireRoadData, importFeeds}
;({
    // for a spec: the feed parser and the hash alone
    feedEvents,
    sha256,
    execute: (op, parameters) => {
        if (!Object.hasOwn(operations, op)) throw new Error("Unknown road operation " + op)
        return operations[op](parameters)
    }
})
