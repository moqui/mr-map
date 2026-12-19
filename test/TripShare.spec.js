// Drive › Share ETA: a share for chosen people with the destination, the route and the arrival time; they get a push
// and read the trip; the ETA moves on the share; a position at the destination says "arrived" once; the end stops the
// share (ShareServices.start#Trip, update#Trip, end#Trip, MapShare.secas.xml after report#Positions). Synthetic people
// and a synthetic route near 0.5°S 20.5°E (no real place).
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
const shareRow = id => admin(() => ec.entity.find("moqui.maps.LocationShare").condition("shareId", id).one())
spec({
    setupSpec() { setupPeople() },
    cleanupSpec() {
        if (got.shareId) { stop("lra.sam", got.shareId); admin(() => ec.entity.find("mr.map.MapTrip").condition("shareId", got.shareId).deleteAll()) }
    }
})
feature("Sam shares his ETA with Ana and a link: Ana is pushed and reads the route; Luis reads nothing; the ETA moves", {
    when() {
        got.before = pushes("LRA_ANA", "MapAlert").length
        got.eta = Date.now() + 25 * MIN
        const route = JSON.stringify(Array.from({length: 600}, (_, i) => [-0.5 - i * 0.0001, 20.5]))
        got.started = screen("lra.sam", "tripStart", {audience: JSON.stringify([{audienceTypeEnumId: "LsaUser", userId: "LRA_ANA"}]), link: "true",
            destinationName: "North trailhead", latitude: "-0.56", longitude: "20.5", etaMillis: String(got.eta), remainingMeters: "6600", route}, "post")
        got.shareId = got.started.json.shareId
        got.pushed = pushes("LRA_ANA", "MapAlert")
        got.ana = screen("lra.ana", "tripInfo", {shareId: got.shareId})
        got.luis = screen("lra.luis", "tripInfo", {shareId: got.shareId})
        got.list = screen("lra.ana", "trips", {shareIds: got.shareId + ",nope"})
        got.purpose = shareRow(got.shareId).purposeText
        got.moved = screen("lra.sam", "tripUpdate", {shareId: got.shareId, etaMillis: String(got.eta + 7 * MIN), remainingMeters: "5000"}, "post")
        got.purposeAfter = shareRow(got.shareId).purposeText
        got.byAna = screen("lra.ana", "tripUpdate", {shareId: got.shareId, etaMillis: String(got.eta)}, "post")
    },
    then() {
        got.started.status == 200
        got.started.json.linkUrl.includes("/location/")
        got.pushed.length == got.before + 1
        got.pushed[got.pushed.length - 1] == "Sam Rivera is on the way to North trailhead"
        got.ana.status == 200
        got.ana.json.destinationName == "North trailhead"
        got.ana.json.route.length <= 401
        got.ana.json.route.length >= 300
        got.luis.json.error.code == "notFound"
        got.list.json.trips.length == 1
        got.purpose.startsWith("On the way to North trailhead · arrives about ")
        got.moved.json.remainingMeters == 5000
        got.purposeAfter != got.purpose
        got.byAna.json.error.code == "notFound"
    }
})
feature("A position at the destination says arrived once; the end stops the share", {
    when() {
        const before = pushes("LRA_ANA", "MapAlert").length
        report("lra.sam", got.shareId, [{lat: -0.55, at: Date.now() + 1000}])
        got.notYet = pushes("LRA_ANA", "MapAlert").length - before
        report("lra.sam", got.shareId, [{lat: -0.5602, at: Date.now() + 2000}])
        report("lra.sam", got.shareId, [{lat: -0.5601, at: Date.now() + 3000}])
        got.arrived = pushes("LRA_ANA", "MapAlert")
        got.count = got.arrived.length - before
        got.trip = screen("lra.ana", "tripInfo", {shareId: got.shareId})
        got.ended = screen("lra.sam", "tripEnd", {shareId: got.shareId, arrived: "true"}, "post")
        got.share = shareRow(got.shareId)
        got.after = pushes("LRA_ANA", "MapAlert").length - before
    },
    then() {
        got.notYet == 0
        got.count == 1
        got.arrived[got.arrived.length - 1] == "Sam Rivera arrived at North trailhead"
        got.trip.json.arrived == true
        got.ended.status == 200
        got.ended.json.ended == true
        got.share.revokedDate != null
        got.after == 1
    }
})
