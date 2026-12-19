// People › Places: a circle's places with "arrived at" and "left" alerts to the other members who see the share, with
// hysteresis so GPS jitter at the edge makes no alert; and the low-battery alert, once a charge cycle
// (ShareServices.store#SharePlace, MapShare.secas.xml after report#Positions). Synthetic people of the framework's
// location test data: Sam, Ana, Luis, Maya in the circle, Omar outside it; places near 0.5°S 20.5°E (no real place).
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
const step = (state, lat, accuracy) => ec.resource.script("component://mr-map/service/mr/map/Share.js").execute("placeStep",
    {place: {radiusMeters: 100, latitude: -0.5, longitude: 20.5}, state, fix: {latitude: lat, longitude: 20.5, accuracy}})
spec({
    setupSpec() {
        setupPeople()
        got.shareId = share("lra.sam", [{audienceTypeEnumId: "LsaChatRoom", chatRoomId: "LRA_FAMILY"}], {}, HOUR)
        got.t = Date.now() - 50 * MIN
    },
    cleanupSpec() {
        stop("lra.sam", got.shareId)
        admin(() => {
            for (const p of Array.from(ec.entity.find("mr.map.MapPlace").condition("chatRoomId", "LRA_FAMILY").list())) {
                ec.entity.find("mr.map.MapPlacePresence").condition("placeId", p.placeId).deleteAll(); p.delete()
            }
            ec.entity.find("mr.map.MapShareAlert").condition("userId", "LRA_SAM").deleteAll()
            ec.entity.find("mr.map.MapBatteryState").condition("ownerUserId", "LRA_SAM").deleteAll()
        })
    }
})
const next = () => (got.t += MIN)
feature("Hysteresis: a fix in the margin or too vague is no evidence, and a change needs two fixes in a row", {
    when() {
        // 100 m radius; 0.001° of latitude is about 111 m
        got.first = step({}, -0.5005, 5)
        got.once = step(got.first.state, -0.5015, 5)
        got.margin = step(got.once.state, -0.50115, 5)
        got.vague = step({presence: "in"}, -0.502, 300)
        got.twice = step(step({presence: "in"}, -0.502, 5).state, -0.502, 5)
    },
    then() {
        got.first.state.presence == "in" && got.first.event == null
        got.once.event == null && got.once.state.pending == "out"
        got.margin.event == null && got.margin.state.pending == null
        got.vague.event == null && got.vague.state.presence == "in"
        got.twice.event == "left" && got.twice.state.presence == "out"
    }
})
feature("Ana adds a place; Sam arrives and leaves; the other members get one alert each time, Omar and Sam none", {
    when() {
        got.added = screen("lra.ana", "sharePlaceStore", {chatRoomId: "LRA_FAMILY", name: "Park gate", latitude: "-0.52", longitude: "20.5", radiusMeters: "150"}, "post")
        got.notMember = screen("lra.omar", "sharePlaceStore", {chatRoomId: "LRA_FAMILY", name: "X", latitude: "-0.52", longitude: "20.5"}, "post")
        got.before = {ana: pushes("LRA_ANA", "MapAlert").length, luis: pushes("LRA_LUIS", "MapAlert").length}
        // outside, then jitter at the edge (in the margin), then in for two fixes, then out for two
        report("lra.sam", got.shareId, [{lat: -0.505, at: next()}, {lat: -0.505, at: next()}])
        report("lra.sam", got.shareId, [{lat: -0.5214, at: next()}, {lat: -0.5185, at: next()}, {lat: -0.5214, at: next()}])
        got.jitter = pushes("LRA_ANA", "MapAlert").length
        report("lra.sam", got.shareId, [{lat: -0.5201, at: next()}, {lat: -0.5199, at: next()}, {lat: -0.5200, at: next()}])
        got.arrived = pushes("LRA_ANA", "MapAlert")
        report("lra.sam", got.shareId, [{lat: -0.53, at: next()}, {lat: -0.531, at: next()}])
        got.ana = pushes("LRA_ANA", "MapAlert")
        got.luis = pushes("LRA_LUIS", "MapAlert")
        got.maya = pushes("LRA_MAYA", "MapAlert")
        got.omar = pushes("LRA_OMAR", "MapAlert")
        got.sam = pushes("LRA_SAM", "MapAlert")
        got.list = screen("lra.luis", "sharePlaces")
    },
    then() {
        got.added.status == 200
        got.added.json.place.name == "Park gate"
        got.notMember.json.error.code == "notMember"
        got.jitter == got.before.ana
        got.arrived.length == got.before.ana + 1
        got.arrived[got.arrived.length - 1] == "Sam Rivera arrived at Park gate"
        got.ana.length == got.before.ana + 2
        got.ana[got.ana.length - 1] == "Sam Rivera left Park gate"
        got.luis.length == got.before.luis + 2
        got.maya.length >= 2
        got.omar.length == 0
        got.sam.length == 0
        got.list.json.places.length == 1
        got.list.json.alerts.map(a => a.eventType).join(",") == "left,arrived"
    }
})
feature("Low battery: one alert at 15 %, none again until the phone is charged over 30 %", {
    when() {
        const before = pushes("LRA_ANA", "MapAlert").length
        report("lra.sam", got.shareId, [{lat: -0.6, at: next(), battery: 40}, {lat: -0.6, at: next(), battery: 15}])
        got.first = pushes("LRA_ANA", "MapAlert").length - before
        report("lra.sam", got.shareId, [{lat: -0.6, at: next(), battery: 14}])
        report("lra.sam", got.shareId, [{lat: -0.6, at: next(), battery: 12}])
        got.still = pushes("LRA_ANA", "MapAlert").length - before
        report("lra.sam", got.shareId, [{lat: -0.6, at: next(), battery: 35}])
        report("lra.sam", got.shareId, [{lat: -0.6, at: next(), battery: 15}])
        got.again = pushes("LRA_ANA", "MapAlert")
        got.omar = pushes("LRA_OMAR", "MapAlert").length
        got.list = screen("lra.ana", "sharePlaces")
    },
    then() {
        got.first == 1
        got.still == 1
        got.again[got.again.length - 1] == "Sam Rivera's phone battery is low (15 %)"
        got.omar == 0
        got.list.json.alerts.filter(a => a.eventType === "battery").length == 2
        got.list.json.alerts[0].batteryLevel == 15
    }
})
