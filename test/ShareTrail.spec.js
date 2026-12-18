// People › a shared position: the Map screen's shareTrail transition gives the viewer the path the owner shared (the
// kept trail, in time order, with the battery), and nobody else. Synthetic people of the framework's location test data,
// near 0.5°S 20.5°E (no real place). Its share is stopped in cleanup.
const S = "org.moqui.maps.LocationServices."
const shared = {}
function asUser(username, fn) {
    ec.user.internalLoginUser(username)
    try { return fn() } finally { ec.message.clearErrors(); ec.user.logoutUser() }
}
function trail(username) {
    return asUser(username, () => {
        const out = screenTest("apps/Map").render("shareTrail", {shareId: shared.shareId}, "get")
        return {status: out.status, json: out.jsonObject, errors: String(out.errorMessages || "")}
    })
}
spec({
    setupSpec() {
        ec.artifactExecution.disableAuthz()
        ec.entity.makeDataLoader().location("component://framework/test/data/LocationRoomAudienceTestData.xml").load()
        // Map app access for the viewer and the other person, as Maps users have it
        for (const userId of ["LRA_ANA", "LRA_LUIS"])
            ec.entity.makeValue("moqui.security.UserGroupMember").setAll({userGroupId: "MAPS_USERS", userId, fromDate: new Date("2020-01-01T00:00:00Z")}).createOrUpdate()
        ec.artifactExecution.enableAuthz()
        const now = Date.now()
        asUser("lra.sam", () => {
            shared.shareId = ec.service.sync().name(S + "create#Share").parameters({
                audienceList: [{audienceTypeEnumId: "LsaUser", userId: "LRA_ANA"}], thruDate: new Date(now + 3600000), keepTrail: true
            }).call().shareId
            const point = (s, lat, battery) => ({latitude: lat, longitude: 20.5, accuracy: 5, batteryLevel: battery, observedDate: now + s * 1000})
            ec.service.sync().name(S + "report#Positions").parameters({shareId: shared.shareId,
                positions: JSON.stringify([point(1, -0.501, 90), point(2, -0.502, 89), point(3, -0.503, 88)])}).call()
        })
    },
    cleanupSpec() {
        asUser("lra.sam", () => ec.service.sync().name(S + "stop#Share").parameters({shareId: shared.shareId}).call())
    }
})
feature("The viewer reads the shared path in time order with the battery; another person reads nothing", {
    when() {
        shared.ana = trail("lra.ana")
        shared.luis = trail("lra.luis")
    },
    then() {
        shared.shareId != null
        shared.ana.status == 200
        shared.ana.json.trail.map(p => p.latitude).join(",") == "-0.501,-0.502,-0.503"
        shared.ana.json.latest.batteryLevel == 88
        shared.ana.json.trailCount == 3
        shared.luis.json.trail == null
        shared.luis.json.error.code == "notFound"
    }
})
