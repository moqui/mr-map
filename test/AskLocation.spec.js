// People › Ask for location: a viewer asks the owner of a share for a position now; the owner gets a push and their
// phone sees the ask (myAsks); the ask is answered by the next position the phone took after it, else "no answer"
// after 10 minutes; a person the owner does not share with cannot ask (ShareServices.ask#Location). Synthetic people
// near 0.5°S 20.5°E (no real place).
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
        got.shareId = share("lra.sam", [{audienceTypeEnumId: "LsaUser", userId: "LRA_ANA"}], {}, HOUR)
        report("lra.sam", got.shareId, [{lat: -0.5, at: Date.now() - 20 * MIN}])
        got.quietId = share("lra.sam", [{audienceTypeEnumId: "LsaUser", userId: "LRA_ANA"}], {}, HOUR)
        report("lra.sam", got.quietId, [{lat: -0.5, at: Date.now() - 20 * MIN}])
    },
    cleanupSpec() {
        stop("lra.sam", got.shareId); stop("lra.sam", got.quietId)
        admin(() => { for (const id of [got.shareId, got.quietId]) ec.entity.find("mr.map.MapLocationAsk").condition("shareId", id).deleteAll() })
    }
})
feature("Ana asks Sam: Sam is pushed and his phone sees the ask; his next fix answers it", {
    when() {
        got.before = pushes("LRA_SAM", "MapAsk").length
        got.asked = screen("lra.ana", "askLocation", {shareId: got.shareId}, "post")
        got.again = screen("lra.ana", "askLocation", {shareId: got.shareId}, "post")
        got.pushed = pushes("LRA_SAM", "MapAsk")
        got.mine = screen("lra.sam", "myAsks")
        got.waiting = screen("lra.ana", "askStatus", {askId: got.asked.json.askId})
        report("lra.sam", got.shareId, [{lat: -0.501, at: Date.now()}])
        got.answered = screen("lra.ana", "askStatus", {askId: got.asked.json.askId})
        got.mineAfter = screen("lra.sam", "myAsks")
    },
    then() {
        got.asked.status == 200
        got.asked.json.state == "asked"
        got.again.json.askId == got.asked.json.askId
        got.pushed.length == got.before + 1
        got.pushed[got.pushed.length - 1] == "Ana Rivera asks where you are"
        got.mine.json.asks.length == 1
        got.mine.json.asks[0].askerName == "Ana Rivera"
        got.waiting.json.state == "asked"
        got.answered.json.state == "answered"
        got.mineAfter.json.asks.length == 0
    }
})
feature("An ask with no answer in 10 minutes says so; Luis, who sees no share, and Sam on his own share cannot ask", {
    when() {
        const row = admin(() => ec.entity.makeValue("mr.map.MapLocationAsk").setAll({shareId: got.quietId, ownerUserId: "LRA_SAM",
            askerUserId: "LRA_ANA", askedDate: new Date(Date.now() - 11 * MIN)}).setSequencedIdPrimary().create())
        got.late = screen("lra.ana", "askStatus", {askId: row.askId})
        got.luis = screen("lra.luis", "askLocation", {shareId: got.shareId}, "post")
        got.own = screen("lra.sam", "askLocation", {shareId: got.shareId}, "post")
        got.other = screen("lra.luis", "askStatus", {askId: row.askId})
    },
    then() {
        got.late.json.state == "noAnswer"
        got.luis.json.error.code == "notShared"
        got.own.json.error.code == "own"
        got.other.json.error.code == "notFound"
    }
})
