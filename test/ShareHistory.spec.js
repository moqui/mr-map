// People › History: the path of a share for a day, its stops with their times, read as get#Share lets the caller
// (ShareServices.get#ShareHistory, the Map screen's shareHistory). The owner and a viewer see the day's path; a point
// before the share's start never shows; a person added later sees only what came after; anyone else reads nothing.
// Synthetic people of the framework's location test data near 0.5°S 20.5°E (no real place).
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
spec({
    setupSpec() {
        setupPeople()
        const now = Date.now()
        got.t0 = now - 2 * HOUR
        got.shareId = share("lra.sam", [{audienceTypeEnumId: "LsaUser", userId: "LRA_ANA"}], {}, 3 * HOUR)
        // a walk: 10 fixes 1 min apart, a 12 min stop at one point, then 5 more fixes
        const fixes = []
        for (let i = 0; i < 10; i++) fixes.push({lat: -0.5 - i * 0.001, at: got.t0 + i * MIN})
        for (let i = 0; i < 13; i++) fixes.push({lat: -0.51, lon: 20.5 + (i % 2) * 0.0001, at: got.t0 + (10 + i) * MIN})
        for (let i = 0; i < 5; i++) fixes.push({lat: -0.511 - i * 0.001, at: got.t0 + (23 + i) * MIN})
        got.report = report("lra.sam", got.shareId, fixes)
        // a point the share never took: before its start (written past the framework's own check)
        admin(() => ec.entity.makeValue("moqui.maps.LocationTrailPoint").setAll({shareId: got.shareId, observedDate: new Date(now - 4 * HOUR),
            latitude: -0.9, longitude: 20.9, accuracy: 5, receivedDate: new Date(now)}).create())
    },
    cleanupSpec() { stop("lra.sam", got.shareId) }
})
feature("The owner and a viewer read the day's path with a 12 min stop; a point before the share's start never shows", {
    when() {
        const day = {shareId: got.shareId, fromMillis: Date.now() - 5 * HOUR, thruMillis: Date.now()}
        got.sam = screen("lra.sam", "shareHistory", day)
        got.ana = screen("lra.ana", "shareHistory", day)
        got.omar = screen("lra.omar", "shareHistory", day)
        got.before = screen("lra.ana", "shareHistory", {shareId: got.shareId, fromMillis: Date.now() - 5 * HOUR, thruMillis: Date.now() - 3.5 * HOUR})
        got.late = screen("lra.ana", "shareHistory", {shareId: got.shareId, fromMillis: got.t0 + 20 * MIN, thruMillis: Date.now()})
    },
    then() {
        got.report.taken == 28
        got.sam.status == 200
        got.sam.json.count == 28
        got.sam.json.share.owner == true
        got.ana.status == 200
        got.ana.json.count == 28
        got.ana.json.points.every(p => p.latitude > -0.8)
        got.ana.json.stops.length == 1
        got.ana.json.stops[0].minutes == 12
        got.ana.json.stops[0].fromDate == got.t0 + 10 * MIN
        got.ana.json.distanceMeters > 1000
        got.ana.json.window.fromDate >= Date.now() - 3 * HOUR - 60000
        got.before.json.count == 0
        got.late.json.count == 8
        got.omar.json.error.code == "notFound"
    }
})
feature("A person added later sees only the positions the server took after they were added", {
    when() {
        asUser("lra.sam", () => ec.service.sync().name(S + "update#Share").parameters({shareId: got.shareId,
            addAudienceList: [{audienceTypeEnumId: "LsaUser", userId: "LRA_LUIS"}]}).call())
        got.luisBefore = screen("lra.luis", "shareHistory", {shareId: got.shareId, fromMillis: Date.now() - 5 * HOUR, thruMillis: Date.now() + MIN})
        report("lra.sam", got.shareId, [{lat: -0.6, at: Date.now() - 1000}])
        got.luisAfter = screen("lra.luis", "shareHistory", {shareId: got.shareId, fromMillis: Date.now() - 5 * HOUR, thruMillis: Date.now() + MIN})
    },
    then() {
        got.luisBefore.status == 200
        got.luisBefore.json.count == 0
        got.luisAfter.json.count == 1
        got.luisAfter.json.points[0].latitude == -0.6
    }
})
