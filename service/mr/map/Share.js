/*
 * More for shared locations (ShareServices.xml, MapShare.secas.xml, plans/plan.md 2.1), Paralino-style:
 *
 * History. The path of a share for a time window (a day the phone picks), from the framework's get#Share as the
 * caller may read it: its owner reads all of it, a viewer only what the server took after the share first reached
 * them. Points outside the share's own start and end never show. Stops are places the person stayed 5 min or more.
 *
 * Places. A circle's places (name, center, radius). Each position a member shares with the circle is checked: a
 * member is "in" a place at most its radius from the center, "out" past the radius plus a margin (50 m or the fix's
 * accuracy), and a change counts only after two fixes in a row, so GPS jitter makes no alert. The other members of
 * the circle who see the share get "arrived at" and "left".
 *
 * Battery. At 15 % or less the people who see the person's shares get one alert; it arms again over 30 %.
 *
 * Privacy zones. Near a zone's center (its radius, plus the fix's accuracy up to the radius) a position becomes the
 * zone's shown point, chosen once at random in the zone, with an accuracy that covers the whole zone. The phone does
 * it before sending; this does it again to each report (an SOS share excepted).
 *
 * Ask. A viewer asks the owner for a position now: the owner gets a push and their phone sends a fresh fix. The ask is
 * answered when the share takes a fix taken after it, else "no answer" after 10 minutes.
 *
 * Trip. An ETA share for a drive: a share with the destination, the route and the arrival time, told to the people
 * chosen, updated as the drive goes, and ended on arrival.
 *
 * Every operation answers {status, body} or {status, error: {code, message}}. No position goes to a log.
 */
const PLACE = "mr.map.MapPlace", PRESENCE = "mr.map.MapPlacePresence", ALERT = "mr.map.MapShareAlert"
const BATTERY = "mr.map.MapBatteryState", ZONE = "mr.map.MapPrivacyZone", ASK = "mr.map.MapLocationAsk", TRIP = "mr.map.MapTrip"
const SHARE = "moqui.maps.LocationShare", AUDIENCE = "moqui.maps.LocationShareAudience"
const AUDIENCE_MEMBER = "moqui.maps.LocationShareAudienceMember", ACCOUNT = "moqui.security.UserAccount"
const ROOM_MEMBER = "moqui.chat.ChatRoomMember", GROUP_MEMBER = "moqui.security.UserGroupMember"
const CHAT_BLOCKS = "component://framework/service/org/moqui/chat/ChatBlocks.js"
const S = "org.moqui.maps.LocationServices."
const MINUTE = 60000, HOUR = 3600000, DAY = 86400000
const STOP_METERS = 100, STOP_MILLIS = 5 * MINUTE, PATH_MAX = 1500, PAGE = 1000, PAGES_MAX = 30
const BATTERY_LOW = 15, BATTERY_REARM = 30
const ASK_WAIT = 10 * MINUTE, ASK_AGAIN = 2 * MINUTE
const MAX_PLACES = 20, MAX_ZONES = 10

const find = (n, p) => ec.entity.find(n).condition(p || {})
const fail = (code, message, status = 400) => ({status, error: {code, message: ec.l10n.localize(message)}})
const ok = body => ({status: 200, body})
const text = v => (v == null ? "" : String(v)).trim()
const millis = v => {
    if (v == null || v === "") return null
    if (typeof v === "number") return v
    if (typeof v.getTime === "function") return v.getTime()
    if (/^-?\d{9,}$/.test(String(v))) return Number(v)
    const t = new Date(String(v).replace(" ", "T")).getTime()
    return Number.isFinite(t) ? t : null
}
const num = v => {
    if (v == null || v === "") return null
    const n = typeof v === "object" && typeof v.toNumber === "function" ? v.toNumber() : Number(v)
    return Number.isFinite(n) ? n : null
}
const me = () => ec.user.userId
const signedOut = () => fail("notSignedIn", "Sign in to use shared locations.", 401)
const notFound = () => fail("notFound", "That share is no longer available.", 404)
const validPoint = (lat, lon) => lat != null && lon != null && Math.abs(lat) <= 90 && Math.abs(lon) <= 180

/** Metres between two points (haversine). */
function metres(lat1, lon1, lat2, lon2) {
    const r = Math.PI / 180, a = Math.sin((lat2 - lat1) * r / 2), b = Math.sin((lon2 - lon1) * r / 2)
    const h = a * a + Math.cos(lat1 * r) * Math.cos(lat2 * r) * b * b
    return 12742000 * Math.asin(Math.min(1, Math.sqrt(h)))
}

/** A framework service in its own transaction: its refusal is its reason, never this request's error. */
function call(name, parameters) {
    ec.message.pushErrors()
    let out = null, error = null
    try {
        out = ec.service.sync().name(name).requireNewTransaction(true).parameters(parameters).call() || {}
        if (ec.message.hasError()) error = ec.message.getErrorsString()
    } catch (err) {
        error = String(err && err.message ? err.message : err)
    } finally {
        ec.message.clearErrors()
        ec.message.popErrors()
    }
    return {out: out || {}, error}
}

/** Internal bookkeeping (the rules on a report, alerts): the caller is checked before, by the share. */
function quietly(work) {
    const already = ec.artifactExecution.disableAuthz()
    try { return work() } finally { if (!already) ec.artifactExecution.enableAuthz() }
}

function nameOf(userId) {
    const row = userId ? quietly(() => find(ACCOUNT, {userId}).selectField("userId,userFullName,username").one()) : null
    return row ? row.userFullName || row.username || row.userId : null
}

/** Whether the user is a current member of the circle (chat room). */
function inRoom(chatRoomId, userId) {
    if (!chatRoomId || !userId) return false
    return quietly(() => find(ROOM_MEMBER, {chatRoomId, userId}).condition("leftDate", null).count()) > 0
}

/** The current members of a room but `ownerUserId`, without those blocked by or blocking the owner. */
function roomReaders(chatRoomId, ownerUserId) {
    const ids = Array.from(new Set(Array.from(find(ROOM_MEMBER, {chatRoomId}).condition("leftDate", null)
        .condition("filterEnumId", null).selectField("userId").list()).map(m => m.userId).filter(id => id && id !== ownerUserId)))
    if (!ids.length) return []
    const blocks = ec.resource.script(CHAT_BLOCKS)
    const apart = new Set(Array.from(blocks.execute("blockedBy", {userId: ownerUserId}).userIdList || []))
    for (const id of Array.from(blocks.execute("blockersOf", {senderUserId: ownerUserId, userIdList: ids}).userIdList || [])) apart.add(id)
    return ids.filter(id => !apart.has(id))
}

/** The users an active share reaches now (users, circles, groups by their snapshot), never its owner. */
function readersOf(share) {
    return quietly(() => {
        const ids = new Set()
        for (const row of Array.from(find(AUDIENCE, {shareId: share.shareId}).condition("revokedDate", null).list())) {
            if (row.audienceTypeEnumId === "LsaUser" && row.userId) ids.add(row.userId)
            if (row.audienceTypeEnumId === "LsaChatRoom" && row.chatRoomId) for (const id of roomReaders(row.chatRoomId, share.ownerUserId)) ids.add(id)
            if (row.audienceTypeEnumId === "LsaUserGroup" && row.userGroupId) {
                const current = new Set(Array.from(find(GROUP_MEMBER, {userGroupId: row.userGroupId}).conditionDate("fromDate", "thruDate", null)
                    .selectField("userId,fromDate").list()).map(m => m.userId + "|" + millis(m.fromDate)))
                for (const held of Array.from(find(AUDIENCE_MEMBER, {shareId: share.shareId, audienceSeqId: row.audienceSeqId}).list()))
                    if (current.has(held.userId + "|" + millis(held.memberFromDate))) ids.add(held.userId)
            }
        }
        ids.delete(share.ownerUserId)
        return Array.from(ids)
    })
}

/** A row found by its primary key, when its field is the value; else null (a key lookup takes no other condition). */
const owned = (row, field, value) => (row && value && row[field] === value ? row : null)

const isActive = (share, now) => share && share.revokedDate == null && share.endedDate == null && millis(share.thruDate) > now

/** The owner's shares that are on now. */
function activeShares(ownerUserId, now) {
    return quietly(() => Array.from(find(SHARE, {ownerUserId}).condition("revokedDate", null).condition("endedDate", null)
        .condition("thruDate", "greater", new Date(now)).list()))
}

function alert(userIds, title, message, type = "info") {
    const ids = Array.from(new Set(userIds.filter(Boolean)))
    if (!ids.length) return 0
    ec.makeNotificationMessage().topic("MapAlert").userIds(ids).title(title).type(type).showAlert(true)
        .persistOnSend(true).message(message).send()
    return ids.length
}

/** A share the caller may read (as get#Share says), with one trail page, or null. */
function readable(shareId, pageIndex = 0, pageSize = 1) {
    if (!shareId) return null
    const got = call(S + "get#Share", {shareId, trailPageIndex: pageIndex, trailPageSize: pageSize})
    return got.error || !got.out.share ? null : got.out
}

// ----- History -----

/** The places the person stayed STOP_MILLIS or more, each within STOP_METERS of its first point. */
function stopsOf(points) {
    const stops = []
    let i = 0
    while (i < points.length) {
        const first = points[i]
        let j = i + 1, lat = first.latitude, lon = first.longitude, n = 1
        while (j < points.length && metres(first.latitude, first.longitude, points[j].latitude, points[j].longitude) <= STOP_METERS) {
            lat += points[j].latitude; lon += points[j].longitude; n++; j++
        }
        const last = points[j - 1]
        if (last.observedDate - first.observedDate >= STOP_MILLIS) {
            stops.push({latitude: Math.round(lat / n * 1e6) / 1e6, longitude: Math.round(lon / n * 1e6) / 1e6,
                fromDate: first.observedDate, thruDate: last.observedDate, minutes: Math.round((last.observedDate - first.observedDate) / MINUTE)})
            i = j
        } else i++
    }
    return stops
}

/** At most `max` points: every n-th, with the first, the last and each stop's ends. */
function thin(points, max, keep) {
    if (points.length <= max) return points
    const step = Math.ceil(points.length / max)
    return points.filter((p, i) => i % step === 0 || i === points.length - 1 || keep.has(p.observedDate))
}

function history(p) {
    if (!me()) return signedOut()
    const shareId = text(p.shareId)
    const now = Date.now()
    let thru = Number(p.thruMillis) || now, from = Number(p.fromMillis) || thru - DAY
    if (thru - from > 2 * DAY) from = thru - 2 * DAY
    const first = readable(shareId, 0, PAGE)
    if (!first) return notFound()
    const share = first.share
    const owner = share.ownerUserId === me()
    // the share's own window: never a point before it started or after it ended
    const ended = [millis(share.thruDate), millis(share.revokedDate), millis(share.endedDate), now].filter(v => v != null)
    const start = Math.max(from, millis(share.fromDate) || 0), end = Math.min(thru, ...ended)
    const view = {shareId, owner, ownerName: owner ? nameOf(me()) : share.ownerName || nameOf(share.ownerUserId),
        fromDate: millis(share.fromDate), thruDate: millis(share.thruDate), ongoing: !!share.ongoing,
        approximate: !!share.approximate, keepTrail: !!share.keepTrail}
    const empty = {share: view, window: {fromDate: start, thruDate: end}, points: [], stops: [], count: 0, distanceMeters: 0}
    if (!share.keepTrail) return ok(Object.assign(empty, {noTrail: true}))
    if (end <= start) return ok(empty)
    const maxIndex = Number(first.trailPageMaxIndex) || 0
    const pages = {0: Array.from(first.trailList || [])}
    let reads = 1
    const page = i => {
        if (!pages[i]) { const got = readable(shareId, i, PAGE); reads++; pages[i] = got ? Array.from(got.trailList || []) : [] }
        return pages[i]
    }
    const at = point => millis(point.observedDate)
    // the first page whose last point is at or after the start (the trail is in time order)
    let lo = 0, hi = maxIndex
    while (lo < hi && reads < PAGES_MAX) {
        const mid = Math.floor((lo + hi) / 2), list = page(mid)
        if (list.length && at(list[list.length - 1]) < start) lo = mid + 1
        else hi = mid
    }
    const points = []
    for (let i = lo; i <= maxIndex && reads <= PAGES_MAX + 1; i++) {
        const list = page(i)
        if (!list.length) break
        for (const point of list) {
            const t = at(point)
            if (t == null || t < start || t > end || !validPoint(num(point.latitude), num(point.longitude))) continue
            points.push({latitude: num(point.latitude), longitude: num(point.longitude), accuracy: num(point.accuracy),
                observedDate: t, batteryLevel: point.batteryLevel == null ? null : Number(point.batteryLevel)})
        }
        if (at(list[list.length - 1]) > end) break
    }
    let distance = 0
    for (let i = 1; i < points.length; i++) distance += metres(points[i - 1].latitude, points[i - 1].longitude, points[i].latitude, points[i].longitude)
    const stops = stopsOf(points)
    const keep = new Set(stops.flatMap(s => [s.fromDate, s.thruDate]))
    return ok(Object.assign(empty, {points: thin(points, PATH_MAX, keep), stops, count: points.length, distanceMeters: Math.round(distance)}))
}

// ----- Places -----

function placeView(row) {
    return {placeId: row.placeId, chatRoomId: row.chatRoomId, name: row.placeName, latitude: num(row.latitude),
        longitude: num(row.longitude), radiusMeters: Number(row.radiusMeters), createdByName: nameOf(row.createdByUserId)}
}

/** The places of the caller's circles, and the alerts of the last 7 days. */
function places() {
    if (!me()) return signedOut()
    const rooms = quietly(() => Array.from(find(ROOM_MEMBER, {userId: me()}).condition("leftDate", null).selectField("chatRoomId").list()))
        .map(r => r.chatRoomId)
    if (!rooms.length) return ok({places: [], alerts: []})
    const rows = quietly(() => Array.from(find(PLACE).condition("chatRoomId", "in", rooms).orderBy("placeName").list()))
    const since = new Date(Date.now() - 7 * DAY)
    const alerts = quietly(() => Array.from(find(ALERT).condition("chatRoomId", "in", rooms).condition("createdDate", "greater", since)
        .orderBy("-createdDate").limit(30).list()))
    const names = {}
    for (const r of rows) names[r.placeId] = r.placeName
    return ok({places: rows.map(placeView), alerts: alerts.map(a => ({eventType: a.eventType, placeName: names[a.placeId] || null,
        userName: nameOf(a.userId), mine: a.userId === me(), batteryLevel: a.batteryLevel == null ? null : Number(a.batteryLevel),
        observedDate: millis(a.observedDate)}))})
}

/** Add, change or delete a circle's place (operation create, update, delete); any member may. */
function storePlace(p) {
    if (!me()) return signedOut()
    const operation = text(p.operation) || "create"
    if (operation === "delete" || operation === "update") {
        const row = quietly(() => find(PLACE, {placeId: text(p.placeId)}).one())
        if (!row || !inRoom(row.chatRoomId, me())) return fail("notFound", "That place is no longer there.", 404)
        if (operation === "delete") {
            quietly(() => { find(PRESENCE, {placeId: row.placeId}).deleteAll(); row.delete() })
            return ok({deleted: true})
        }
        const checked = checkPlace(p)
        if (checked.error) return checked
        quietly(() => { row.setAll(checked.values); row.update(); find(PRESENCE, {placeId: row.placeId}).deleteAll() })
        return ok({place: placeView(row)})
    }
    const chatRoomId = text(p.chatRoomId)
    if (!inRoom(chatRoomId, me())) return fail("notMember", "Join the circle to add its places.", 403)
    if (quietly(() => find(PLACE, {chatRoomId}).count()) >= MAX_PLACES) return fail("tooMany", "A circle has at most 20 places.")
    const checked = checkPlace(p)
    if (checked.error) return checked
    const row = quietly(() => ec.entity.makeValue(PLACE).setAll(Object.assign({chatRoomId, createdByUserId: me(), createdDate: new Date()},
        checked.values)).setSequencedIdPrimary().create())
    return ok({place: placeView(row)})
}

function checkPlace(p) {
    const name = text(p.name).slice(0, 80), lat = num(p.latitude), lon = num(p.longitude)
    const radius = Math.round(num(p.radiusMeters) ?? 150)
    if (!name) return fail("noName", "Give the place a name.")
    if (!validPoint(lat, lon)) return fail("noPoint", "Choose the place on the map.")
    if (radius < 50 || radius > 2000) return fail("badRadius", "The radius is 50 m to 2 km.")
    return {values: {placeName: name, latitude: Math.round(lat * 1e6) / 1e6, longitude: Math.round(lon * 1e6) / 1e6, radiusMeters: radius}}
}

/** One fix against one place: the new presence and alert, as the hysteresis says. Pure, for the tests too. */
function placeStep(place, state, fix) {
    const radius = Number(place.radiusMeters)
    const accuracy = fix.accuracy == null ? 0 : fix.accuracy
    // a fix too vague to tell is no evidence
    if (accuracy > Math.max(50, radius)) return {state, event: null}
    const d = metres(fix.latitude, fix.longitude, num(place.latitude), num(place.longitude))
    const seen = d <= radius ? "in" : d > radius + Math.max(50, accuracy) ? "out" : null
    const next = Object.assign({}, state)
    if (seen == null) { next.pending = null; next.pendingCount = 0; return {state: next, event: null} }
    if (!state.presence) { next.presence = seen; next.pending = null; next.pendingCount = 0; return {state: next, event: null} }
    if (seen === state.presence) { next.pending = null; next.pendingCount = 0; return {state: next, event: null} }
    next.pendingCount = state.pending === seen ? (state.pendingCount || 0) + 1 : 1
    next.pending = seen
    if (next.pendingCount < 2) return {state: next, event: null}
    next.presence = seen; next.pending = null; next.pendingCount = 0
    return {state: next, event: seen === "in" ? "arrived" : "left"}
}

/** The fixes of a report against the places of the circles the share is for. */
function checkPlaces(share, fixes) {
    if (share.precisionEnumId === "LspApproximate" || !fixes.length) return 0
    const rooms = Array.from(find(AUDIENCE, {shareId: share.shareId, audienceTypeEnumId: "LsaChatRoom"}).condition("revokedDate", null).list())
        .map(r => r.chatRoomId).filter(Boolean)
    let sent = 0
    for (const chatRoomId of Array.from(new Set(rooms))) {
        if (!inRoom(chatRoomId, share.ownerUserId)) continue
        for (const place of Array.from(find(PLACE, {chatRoomId}).list())) {
            const row = find(PRESENCE, {placeId: place.placeId, userId: share.ownerUserId}).one()
            let state = row ? {presence: row.presence, pending: row.pending, pendingCount: Number(row.pendingCount) || 0} : {}
            let last = row ? Number(row.lastObserved) || 0 : 0
            const events = []
            for (const fix of fixes) {
                if (fix.observedDate <= last) continue
                last = fix.observedDate
                const step = placeStep(place, state, fix)
                state = step.state
                if (step.event) events.push({event: step.event, at: fix.observedDate})
            }
            const values = {presence: state.presence || null, pending: state.pending || null, pendingCount: state.pendingCount || 0,
                lastObserved: last}
            if (events.length) values.changedDate = new Date(events[events.length - 1].at)
            if (row) { row.setAll(values); row.update() }
            else ec.entity.makeValue(PRESENCE).setAll(Object.assign({placeId: place.placeId, userId: share.ownerUserId}, values)).create()
            // a change back and forth in one batch (kept with no signal) says only the last one
            const event = events[events.length - 1]
            if (!event) continue
            ec.entity.makeValue(ALERT).setAll({eventType: event.event, placeId: place.placeId, chatRoomId, userId: share.ownerUserId,
                observedDate: new Date(event.at), createdDate: new Date()}).setSequencedIdPrimary().create()
            const who = nameOf(share.ownerUserId) || "A member"
            const words = event.event === "arrived" ? `${who} arrived at ${place.placeName}` : `${who} left ${place.placeName}`
            sent += alert(roomReaders(chatRoomId, share.ownerUserId), words, {kind: "place", event: event.event, placeId: place.placeId,
                placeName: place.placeName, ownerName: who, chatRoomId, at: event.at})
        }
    }
    return sent
}

// ----- Battery -----

/** The battery of a report: one alert at 15 % or less, armed again over 30 %. */
function checkBattery(share, level, at, now) {
    if (level == null || !Number.isInteger(level)) return 0
    const owner = share.ownerUserId
    let row = find(BATTERY, {ownerUserId: owner}).one()
    if (!row) row = ec.entity.makeValue(BATTERY).setAll({ownerUserId: owner, armed: "Y"}).create()
    let sent = 0
    if (level >= BATTERY_REARM) row.armed = "Y"
    else if (level <= BATTERY_LOW && row.armed !== "N") {
        row.armed = "N"
        row.alertedDate = new Date(now)
        const readers = new Set(), rooms = new Set()
        for (const s of activeShares(owner, now)) {
            for (const id of readersOf(s)) readers.add(id)
            for (const r of Array.from(find(AUDIENCE, {shareId: s.shareId, audienceTypeEnumId: "LsaChatRoom"}).condition("revokedDate", null).list()))
                if (r.chatRoomId) rooms.add(r.chatRoomId)
        }
        const who = nameOf(owner) || "A person"
        sent = alert(Array.from(readers), `${who}'s phone battery is low (${level} %)`, {kind: "battery", ownerName: who, batteryLevel: level, at})
        // one row a circle the person shares with, for its "Recent alerts"; one with no circle else
        for (const chatRoomId of rooms.size ? Array.from(rooms) : [null])
            ec.entity.makeValue(ALERT).setAll({eventType: "battery", chatRoomId, userId: owner, batteryLevel: level, observedDate: new Date(at),
                createdDate: new Date(now)}).setSequencedIdPrimary().create()
    }
    row.lastLevel = level
    row.update()
    return sent
}

// ----- Privacy zones -----

function zoneView(row) {
    return {zoneId: row.zoneId, name: row.zoneName, latitude: num(row.latitude), longitude: num(row.longitude),
        radiusMeters: Number(row.radiusMeters), shownLatitude: num(row.shownLatitude), shownLongitude: num(row.shownLongitude),
        shownAccuracy: Number(row.shownAccuracy)}
}

function zones() {
    if (!me()) return signedOut()
    return ok({zones: quietly(() => Array.from(find(ZONE, {ownerUserId: me()}).orderBy("zoneName").list())).map(zoneView)})
}

/** A point at random in the zone, 30 % to 80 % of the radius from its center, and an accuracy that covers the zone. */
function shownPoint(lat, lon, radius) {
    const bearing = Math.random() * 2 * Math.PI, d = radius * (0.3 + Math.random() * 0.5)
    const dLat = d * Math.cos(bearing) / 111320, dLon = d * Math.sin(bearing) / (111320 * Math.max(0.01, Math.cos(lat * Math.PI / 180)))
    const shownLatitude = Math.round((lat + dLat) * 1e6) / 1e6, shownLongitude = Math.round((lon + dLon) * 1e6) / 1e6
    return {shownLatitude, shownLongitude, shownAccuracy: Math.max(500, Math.ceil(radius + metres(lat, lon, shownLatitude, shownLongitude)))}
}

function storeZone(p) {
    if (!me()) return signedOut()
    if (text(p.operation) === "delete") {
        const row = quietly(() => owned(find(ZONE, {zoneId: text(p.zoneId)}).one(), "ownerUserId", me()))
        if (!row) return fail("notFound", "That zone is no longer there.", 404)
        quietly(() => row.delete())
        return zones()
    }
    if (quietly(() => find(ZONE, {ownerUserId: me()}).count()) >= MAX_ZONES) return fail("tooMany", "You can have at most 10 privacy zones.")
    const name = text(p.name).slice(0, 80), lat = num(p.latitude), lon = num(p.longitude)
    const radius = Math.round(num(p.radiusMeters) ?? 300)
    if (!name) return fail("noName", "Give the zone a name.")
    if (!validPoint(lat, lon)) return fail("noPoint", "Choose the zone on the map.")
    if (radius < 100 || radius > 2000) return fail("badRadius", "The radius is 100 m to 2 km.")
    const values = Object.assign({ownerUserId: me(), zoneName: name, latitude: Math.round(lat * 1e6) / 1e6,
        longitude: Math.round(lon * 1e6) / 1e6, radiusMeters: radius, createdDate: new Date()}, shownPoint(lat, lon, radius))
    quietly(() => ec.entity.makeValue(ZONE).setAll(values).setSequencedIdPrimary().create())
    return zones()
}

/** The zone a fix is in (the smallest), or null: at most its radius, plus the fix's accuracy up to the radius. */
function zoneOf(list, lat, lon, accuracy) {
    let best = null
    for (const z of list) {
        const r = Number(z.radiusMeters)
        if (metres(lat, lon, num(z.latitude), num(z.longitude)) <= r + Math.min(accuracy || 0, r) && (!best || r < Number(best.radiusMeters))) best = z
    }
    return best
}

/** A report's positions with each one in a zone made the zone's shown point (the pre-auth rule). */
function zoneReport(p) {
    const parameters = p.parameters || {}
    const owner = me()
    if (!owner) return {}
    return quietly(() => {
        const list = Array.from(find(ZONE, {ownerUserId: owner}).list())
        if (!list.length) return {}
        const share = owned(find(SHARE, {shareId: text(parameters.shareId)}).one(), "ownerUserId", owner)
        // an SOS goes exact: the person asked for help
        if (!share || share.purposeText === "SOS") return {}
        const hide = point => {
            const lat = num(point.latitude), lon = num(point.longitude)
            if (!validPoint(lat, lon)) return null
            const zone = zoneOf(list, lat, lon, num(point.accuracy))
            if (!zone) return null
            return {latitude: num(zone.shownLatitude), longitude: num(zone.shownLongitude),
                accuracy: Math.max(Number(zone.shownAccuracy), num(point.accuracy) || 0)}
        }
        if (parameters.positions != null) {
            let points = null
            try { points = JSON.parse(String(parameters.positions)) } catch (_) { return {} }
            if (!Array.isArray(points)) return {}
            let changed = 0
            const out = points.map(point => {
                const hidden = point && typeof point === "object" ? hide(point) : null
                if (!hidden) return point
                changed++
                const copy = Object.assign({}, point, hidden)
                delete copy.heading; delete copy.speed
                return copy
            })
            return changed ? {changed: {positions: JSON.stringify(out)}, hidden: changed} : {}
        }
        const hidden = hide(parameters)
        return hidden ? {changed: Object.assign(hidden, {heading: null, speed: null}), hidden: 1} : {}
    })
}

// ----- Ask for a position now -----

function askView(row, latest, now) {
    const asked = millis(row.askedDate)
    const answered = row.answeredDate != null || (latest && millis(latest.observedDate) >= asked)
    return {askId: row.askId, shareId: row.shareId, askedDate: asked,
        state: answered ? "answered" : now - asked > ASK_WAIT ? "noAnswer" : "asked",
        answeredDate: millis(row.answeredDate) || (answered && latest ? millis(latest.observedDate) : null)}
}

function ask(p) {
    if (!me()) return signedOut()
    const shareId = text(p.shareId)
    const got = readable(shareId)
    if (!got) return fail("notShared", "This person does not share with you now.", 404)
    if (got.share.ownerUserId === me()) return fail("own", "This is your own share.")
    const now = Date.now()
    const recent = quietly(() => Array.from(find(ASK, {shareId, askerUserId: me()}).condition("askedDate", "greater", new Date(now - ASK_AGAIN))
        .orderBy("-askedDate").limit(1).list())[0])
    if (recent) return ok(askView(recent, got.latest, now))
    const row = quietly(() => ec.entity.makeValue(ASK).setAll({shareId, ownerUserId: got.share.ownerUserId, askerUserId: me(),
        askedDate: new Date(now)}).setSequencedIdPrimary().create())
    const who = nameOf(me()) || "A friend"
    try {
        ec.makeNotificationMessage().topic("MapAsk").userIds([got.share.ownerUserId]).title(`${who} asks where you are`).type("info")
            .showAlert(true).persistOnSend(true).message({kind: "ask", askId: row.askId, shareId, askerName: who}).send()
    } catch (err) { ec.logger.warn("Map ask: the push was not sent: " + (err && err.message)) }
    return ok(askView(row, null, now))
}

function askStatus(p) {
    if (!me()) return signedOut()
    const row = quietly(() => owned(find(ASK, {askId: text(p.askId)}).one(), "askerUserId", me()))
    if (!row) return fail("notFound", "That question is no longer there.", 404)
    const got = readable(row.shareId)
    if (!got) return ok(Object.assign(askView(row, null, Date.now()), {state: "notShared"}))
    return ok(askView(row, got.latest, Date.now()))
}

/** The asks of the last 10 minutes for the caller's own shares not answered yet: the phone answers them. */
function myAsks() {
    if (!me()) return signedOut()
    const now = Date.now()
    const rows = quietly(() => Array.from(find(ASK, {ownerUserId: me(), answeredDate: null}).condition("askedDate", "greater", new Date(now - ASK_WAIT))
        .orderBy("-askedDate").list()))
    return ok({asks: rows.map(r => ({askId: r.askId, shareId: r.shareId, askerName: nameOf(r.askerUserId), askedDate: millis(r.askedDate)}))})
}

function answerAsks(share, newest) {
    if (newest == null) return 0
    const rows = Array.from(find(ASK, {shareId: share.shareId, answeredDate: null}).condition("askedDate", "less-equals", new Date(newest)).list())
    for (const r of rows) { r.answeredDate = new Date(); r.update() }
    return rows.length
}

// ----- Trip: share my ETA on a drive -----

function tripView(row, now) {
    let route = []
    try { route = JSON.parse(row.routeJson || "[]") } catch (_) {}
    return {shareId: row.shareId, destinationName: row.destinationName, latitude: num(row.latitude), longitude: num(row.longitude),
        route, etaDate: millis(row.etaDate), remainingMeters: row.remainingMeters == null ? null : Number(row.remainingMeters),
        arrived: row.arrivedDate != null, ended: row.endedDate != null, updatedDate: millis(row.updatedDate)}
}

function etaWords(eta, destination) {
    const at = ec.l10n.format(new Date(eta), "HH:mm", null, null)
    return `On the way to ${destination} · arrives about ${at}`.slice(0, 250)
}

function startTrip(p) {
    if (!me()) return signedOut()
    let audience = null
    try { audience = JSON.parse(String(p.audience || "[]")) } catch (_) {}
    audience = Array.isArray(audience) ? audience.filter(a => a && (a.audienceTypeEnumId === "LsaUser" && a.userId ||
        a.audienceTypeEnumId === "LsaChatRoom" && a.chatRoomId)).slice(0, 10) : []
    const link = String(p.link) === "true"
    if (!audience.length && !link) return fail("noAudience", "Choose who sees your ETA.")
    const name = text(p.destinationName).slice(0, 120) || "the destination"
    const lat = num(p.latitude), lon = num(p.longitude), eta = millis(Number(p.etaMillis) || null)
    const now = Date.now()
    if (!validPoint(lat, lon)) return fail("noDestination", "The drive has no destination.")
    if (!eta || eta < now - MINUTE) return fail("noEta", "The drive has no arrival time.")
    let route = []
    try { route = JSON.parse(String(p.route || "[]")) } catch (_) {}
    route = Array.isArray(route) ? route.filter(q => Array.isArray(q) && validPoint(num(q[0]), num(q[1])))
        .map(q => [Math.round(num(q[0]) * 1e5) / 1e5, Math.round(num(q[1]) * 1e5) / 1e5]) : []
    if (route.length > 400) { const step = Math.ceil(route.length / 400); route = route.filter((q, i) => i % step === 0 || i === route.length - 1) }
    const maxHours = Number(ec.factory.getConfValue("location@max-share-hours")) || 24
    const thru = Math.min(now + maxHours * HOUR - MINUTE, Math.max(eta, now) + 2 * HOUR)
    const list = audience.map(a => a.audienceTypeEnumId === "LsaUser" ? {audienceTypeEnumId: "LsaUser", userId: text(a.userId)} :
        {audienceTypeEnumId: "LsaChatRoom", chatRoomId: text(a.chatRoomId)})
    if (link) list.push({audienceTypeEnumId: "LsaLink"})
    const made = call(S + "create#Share", {audienceList: list, thruDate: new Date(thru), precisionEnumId: "LspExact",
        keepTrail: true, trailKeepDays: 1, purposeText: etaWords(eta, name)})
    if (made.error || !made.out.shareId) return fail("refused", made.error || "Could not start the ETA share.")
    const shareId = made.out.shareId
    const row = quietly(() => ec.entity.makeValue(TRIP).setAll({shareId, ownerUserId: me(), destinationName: name, latitude: lat,
        longitude: lon, routeJson: JSON.stringify(route), etaDate: new Date(eta), remainingMeters: Math.round(num(p.remainingMeters) || 0),
        startedDate: new Date(now), updatedDate: new Date(now)}).create())
    const share = quietly(() => find(SHARE, {shareId}).one())
    const who = nameOf(me()) || "A friend"
    try {
        alert(readersOf(share), `${who} is on the way to ${name}`, {kind: "trip", event: "started", shareId, ownerName: who,
            destinationName: name, etaDate: eta})
    } catch (err) { ec.logger.warn("Map trip: the push was not sent: " + (err && err.message)) }
    let linkUrl = null
    if (made.out.linkPath) {
        const root = String(ec.web?.getWebappRootUrl("webroot", null, true, true) || "").replace(/\/+$/, "")
        linkUrl = /^https?:\/\//.test(root) ? root + made.out.linkPath : made.out.linkPath
    }
    return ok(Object.assign(tripView(row, now), {linkUrl}))
}

function ownTrip(shareId) {
    const row = quietly(() => owned(find(TRIP, {shareId: text(shareId)}).one(), "ownerUserId", me()))
    return row && row.endedDate == null ? row : null
}

function updateTrip(p) {
    if (!me()) return signedOut()
    const row = ownTrip(p.shareId)
    if (!row) return fail("notFound", "That ETA share has ended.", 404)
    const eta = millis(Number(p.etaMillis) || null)
    const now = Date.now()
    if (eta && eta > now - HOUR) {
        const before = millis(row.etaDate)
        row.etaDate = new Date(eta)
        if (before == null || Math.abs(eta - before) >= MINUTE) {
            const changed = call(S + "update#Share", {shareId: row.shareId, purposeText: etaWords(eta, row.destinationName)})
            if (changed.error) ec.logger.warn("Map trip: the ETA was not changed on the share: " + changed.error)
        }
    }
    if (num(p.remainingMeters) != null) row.remainingMeters = Math.round(num(p.remainingMeters))
    row.updatedDate = new Date(now)
    quietly(() => row.update())
    return ok(tripView(row, now))
}

function endTrip(p) {
    if (!me()) return signedOut()
    const row = quietly(() => owned(find(TRIP, {shareId: text(p.shareId)}).one(), "ownerUserId", me()))
    if (!row) return fail("notFound", "That ETA share has ended.", 404)
    const now = Date.now(), arrived = String(p.arrived) === "true"
    const share = quietly(() => find(SHARE, {shareId: row.shareId}).one())
    const readers = share && isActive(share, now) ? readersOf(share) : []
    if (row.endedDate == null) {
        if (arrived && row.arrivedDate == null) {
            row.arrivedDate = new Date(now)
            const who = nameOf(me()) || "A friend"
            try { alert(readers, `${who} arrived at ${row.destinationName}`, {kind: "trip", event: "arrived", shareId: row.shareId, ownerName: who,
                destinationName: row.destinationName}) } catch (err) { ec.logger.warn("Map trip: the push was not sent: " + (err && err.message)) }
        }
        row.endedDate = new Date(now)
        quietly(() => row.update())
    }
    const stopped = call(S + "stop#Share", {shareId: row.shareId})
    if (stopped.error) ec.logger.warn("Map trip: the share was not stopped: " + stopped.error)
    return ok(tripView(row, now))
}

/** The trip of a share for one who may read it: its owner or its audience. */
function trip(p) {
    if (!me()) return signedOut()
    const shareId = text(p.shareId)
    const row = quietly(() => find(TRIP, {shareId}).one())
    if (!row) return fail("notFound", "That ETA share has ended.", 404)
    if (row.ownerUserId !== me() && !readable(shareId)) return notFound()
    return ok(tripView(row, Date.now()))
}

/** The trips of the shares the caller sees (by share), for the People list. */
function trips(p) {
    if (!me()) return signedOut()
    const ids = text(p.shareIds).split(",").map(text).filter(Boolean).slice(0, 50)
    if (!ids.length) return ok({trips: []})
    const rows = quietly(() => Array.from(find(TRIP).condition("shareId", "in", ids).condition("endedDate", null).list()))
    const out = []
    for (const row of rows) if (row.ownerUserId === me() || readable(row.shareId)) out.push(tripView(row, Date.now()))
    return ok({trips: out})
}

/** A trip's arrival from a report: at most 75 m from the destination, said once to the people who see it. */
function checkTrip(share, fixes, now) {
    const row = find(TRIP, {shareId: share.shareId}).one()
    if (!row || row.endedDate != null || row.arrivedDate != null) return 0
    const hit = fixes.find(f => (f.accuracy == null || f.accuracy <= 75) &&
        metres(f.latitude, f.longitude, num(row.latitude), num(row.longitude)) <= 75)
    if (!hit) return 0
    row.arrivedDate = new Date(hit.observedDate)
    row.remainingMeters = 0
    row.update()
    const who = nameOf(share.ownerUserId) || "A friend"
    return alert(readersOf(share), `${who} arrived at ${row.destinationName}`, {kind: "trip", event: "arrived", shareId: share.shareId,
        ownerName: who, destinationName: row.destinationName})
}

// ----- The rule after each report -----

/** The fixes a report took, in time order (the rule's parameters, after the zones). */
function fixesOf(parameters) {
    let points
    if (parameters.positions != null) {
        try { points = JSON.parse(String(parameters.positions)) } catch (_) { points = [] }
        if (!Array.isArray(points)) points = []
    } else points = [parameters]
    return points.map(point => ({latitude: num(point && point.latitude), longitude: num(point && point.longitude),
        accuracy: num(point && point.accuracy), observedDate: millis(point && point.observedDate) ?? Date.now(),
        batteryLevel: point && point.batteryLevel != null && point.batteryLevel !== "" ? Math.round(num(point.batteryLevel)) : null}))
        .filter(f => validPoint(f.latitude, f.longitude)).sort((a, b) => a.observedDate - b.observedDate)
}

/**
 * After report#Position(s): places, battery, asks and a trip's arrival. A failure in one never fails the report or the
 * next one; each logs its name only.
 */
function afterReport(p) {
    const parameters = p.parameters || {}, results = p.results || {}
    if (Number(results.statusCode) !== 200 || (results.taken != null && Number(results.taken) < 1)) return {}
    const owner = me()
    if (!owner) return {}
    return quietly(() => {
        const share = owned(find(SHARE, {shareId: text(parameters.shareId)}).one(), "ownerUserId", owner)
        if (!share) return {}
        const now = Date.now(), fixes = fixesOf(parameters), out = {}
        const each = (name, work) => { try { out[name] = work() } catch (err) { ec.logger.warn("Map share rule " + name + " failed: " + (err && err.message)) } }
        const withBattery = fixes.filter(f => f.batteryLevel != null)
        each("places", () => checkPlaces(share, fixes))
        if (withBattery.length) each("battery", () => checkBattery(share, withBattery[withBattery.length - 1].batteryLevel,
            withBattery[withBattery.length - 1].observedDate, now))
        if (fixes.length) each("asks", () => answerAsks(share, fixes[fixes.length - 1].observedDate))
        each("trip", () => checkTrip(share, fixes, now))
        return out
    })
}

const operations = {history, places, storePlace, zones, storeZone, zoneReport, ask, askStatus, myAsks, startTrip, updateTrip,
    endTrip, trip, trips, afterReport, placeStep: p => placeStep(p.place, p.state || {}, p.fix)}
;({
    execute: (op, parameters) => {
        if (!Object.hasOwn(operations, op)) throw new Error("Unknown share operation " + op)
        return operations[op](parameters || {})
    }
})
