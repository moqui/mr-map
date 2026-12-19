// People › Privacy zones: near a zone's center a shared position becomes the zone's shown point (chosen once at random
// in the zone, never its center) with an accuracy that covers the zone, on the server for each report too; a position
// outside stays exact; an SOS share stays exact (ShareServices.store#PrivacyZone, MapShare.secas.xml before
// report#Position(s)). Synthetic people and points near 0.5°S 20.5°E (no real place).
const S = "org.moqui.maps.LocationServices."
const got = {}
function asUser(username, fn) {
    ec.user.internalLoginUser(username)
    try { return fn() } finally { ec.message.clearErrors(); ec.user.logoutUser() }
}
function admin(fn) {
    const already = ec.artifactExecution.disableAuthz()
    try { return fn() } finally { if (!already) ec.artifactExecution.enableAuthz() }
}
function screen(username, name, params, method) {
    return asUser(username, () => {
        const out = screenTest("apps/Map").render(name, params || {}, method || "get")
        return {status: out.status, json: out.jsonObject}
    })
}
function setupPeople() {
    admin(() => {
        ec.entity.makeDataLoader().location("component://framework/test/data/LocationRoomAudienceTestData.xml").load()
        for (const userId of ["LRA_SAM", "LRA_ANA", "LRA_LUIS", "LRA_MAYA", "LRA_OMAR"])
            ec.entity.makeValue("moqui.security.UserGroupMember").setAll({userGroupId: "MAPS_USERS", userId, fromDate: new Date("2020-01-01T00:00:00Z")}).createOrUpdate()
    })
}
// a share started backMillis ago (its start moved back, so older synthetic fixes are in it)
function share(username, audienceList, extra, backMillis) {
    const id = asUser(username, () => ec.service.sync().name(S + "create#Share").parameters(Object.assign({audienceList,
        thruDate: new Date(Date.now() + 3600000), keepTrail: true}, extra || {})).call().shareId)
    if (backMillis) admin(() => { const row = ec.entity.find("moqui.maps.LocationShare").condition("shareId", id).one(); row.fromDate = new Date(Date.now() - backMillis); row.update() })
    return id
}
// one batch of fixes {lat, lon, at, accuracy, battery}, past the 5 s report interval
function report(username, shareId, fixes) {
    admin(() => {
        const latest = ec.entity.find("moqui.maps.LocationLatest").condition("shareId", shareId).one()
        if (latest) { latest.receivedDate = new Date(Date.now() - 60000); latest.update() }
    })
    return asUser(username, () => ec.service.sync().name(S + "report#Positions").parameters({shareId, positions: JSON.stringify(fixes.map(f =>
        Object.assign({latitude: f.lat, longitude: f.lon ?? 20.5, accuracy: f.accuracy ?? 5, observedDate: f.at},
            f.battery != null ? {batteryLevel: f.battery} : {})))}).call())
}
function stop(username, shareId) {
    if (shareId) asUser(username, () => ec.service.sync().name(S + "stop#Share").parameters({shareId}).call())
}
// the titles of the pushes of a topic that reached the user
function pushes(userId, topic) {
    return admin(() => {
        const ids = Array.from(ec.entity.find("moqui.security.user.NotificationMessage").condition("topic", topic).selectField("notificationMessageId").list())
            .map(r => r.notificationMessageId)
        if (!ids.length) return []
        const mine = Array.from(ec.entity.find("moqui.security.user.NotificationMessageUser").condition("userId", userId)
            .condition("notificationMessageId", "in", ids).list()).map(r => r.notificationMessageId)
        if (!mine.length) return []
        return Array.from(ec.entity.find("moqui.security.user.NotificationMessage").condition("notificationMessageId", "in", mine)
            .orderBy("notificationMessageId").list()).map(r => String(r.titleText || ""))
    })
}
const HOUR = 3600000, MIN = 60000
const trail = id => admin(() => Array.from(ec.entity.find("moqui.maps.LocationTrailPoint").condition("shareId", id).orderBy("observedDate").list()))
const metres = (a, b, c, d) => { const r = Math.PI / 180, x = Math.sin((c - a) * r / 2), y = Math.sin((d - b) * r / 2)
    return 12742000 * Math.asin(Math.sqrt(x * x + Math.cos(a * r) * Math.cos(c * r) * y * y)) }
spec({
    setupSpec() {
        setupPeople()
        got.shareId = share("lra.sam", [{audienceTypeEnumId: "LsaUser", userId: "LRA_ANA"}], {}, HOUR)
        got.sosId = share("lra.sam", [{audienceTypeEnumId: "LsaUser", userId: "LRA_ANA"}], {purposeText: "SOS"}, HOUR)
    },
    cleanupSpec() {
        stop("lra.sam", got.shareId); stop("lra.sam", got.sosId)
        admin(() => ec.entity.find("mr.map.MapPrivacyZone").condition("ownerUserId", "LRA_SAM").deleteAll())
    }
})
feature("A zone's shown point is inside it but away from its center; a report inside the zone stores only that point", {
    when() {
        got.made = screen("lra.sam", "privacyZoneStore", {name: "Home", latitude: "-0.55", longitude: "20.55", radiusMeters: "300"}, "post")
        got.zone = got.made.json.zones[0]
        got.other = screen("lra.ana", "privacyZones")
        const t = Date.now() - 30 * MIN
        report("lra.sam", got.shareId, [{lat: -0.5505, lon: 20.5502, at: t, accuracy: 8}, {lat: -0.53, lon: 20.55, at: t + MIN}])
        got.points = trail(got.shareId)
        admin(() => { const l = ec.entity.find("moqui.maps.LocationLatest").condition("shareId", got.shareId).one(); l.receivedDate = new Date(Date.now() - 60000); l.update() })
        asUser("lra.sam", () => ec.service.sync().name(S + "report#Position").parameters({shareId: got.shareId, latitude: -0.5499, longitude: 20.5499,
            accuracy: 5, heading: 90, speed: 1.2, observedDate: new Date(t + 2 * MIN)}).call())
        got.latest = admin(() => ec.entity.find("moqui.maps.LocationLatest").condition("shareId", got.shareId).one())
        report("lra.sam", got.sosId, [{lat: -0.5505, lon: 20.5502, at: t}])
        got.sos = trail(got.sosId)
    },
    then() {
        got.made.status == 200
        got.zone.name == "Home"
        metres(-0.55, 20.55, got.zone.shownLatitude, got.zone.shownLongitude) >= 89
        metres(-0.55, 20.55, got.zone.shownLatitude, got.zone.shownLongitude) <= 241
        got.zone.shownAccuracy >= 500
        got.other.json.zones.length == 0
        got.points.length == 2
        got.points[0].latitude == got.zone.shownLatitude
        got.points[0].longitude == got.zone.shownLongitude
        got.points[0].accuracy >= 500
        got.points[1].latitude == -0.53
        got.points[1].accuracy == 5
        got.latest.latitude == got.zone.shownLatitude
        got.latest.heading == null
        got.latest.speed == null
        got.sos[0].latitude == -0.5505
    }
})
feature("A zone is deleted by its owner only; then positions there are exact again", {
    when() {
        got.zoneId = admin(() => ec.entity.find("mr.map.MapPrivacyZone").condition("ownerUserId", "LRA_SAM").one().zoneId)
        got.byAna = screen("lra.ana", "privacyZoneStore", {operation: "delete", zoneId: got.zoneId}, "post")
        got.bySam = screen("lra.sam", "privacyZoneStore", {operation: "delete", zoneId: got.zoneId}, "post")
        report("lra.sam", got.shareId, [{lat: -0.5506, lon: 20.5501, at: Date.now() - 10 * MIN}])
        got.points = trail(got.shareId)
    },
    then() {
        got.byAna.json.error.code == "notFound"
        got.bySam.status == 200
        got.bySam.json.zones.length == 0
        got.points[got.points.length - 1].latitude == -0.5506
    }
})
