// SOS on the server (SosServices.xml): contacts arm a share with one guest link and no reader; a start (sent twice from
// the phone's queue) is one event that lets each linked contact see the share and pushes them; seen and status are the
// owner's; another person reads nothing; the end stops the share and arms again; practice makes no share. Synthetic
// people of the framework's location test data, with synthetic numbers (no real person or place).
const S = "org.moqui.maps.LocationServices."
const got = {}
function asUser(username, fn) {
    ec.user.internalLoginUser(username)
    try { return fn() } finally { ec.message.clearErrors(); ec.user.logoutUser() }
}
function sos(username, name, params, method = "post") {
    return asUser(username, () => {
        const out = screenTest("apps/Map").render(name, params || {}, method)
        return {status: out.status, json: out.jsonObject}
    })
}
function admin(fn) { ec.artifactExecution.disableAuthz(); try { return fn() } finally { ec.artifactExecution.enableAuthz() } }
const shareOf = id => admin(() => ec.entity.find("moqui.maps.LocationShare").condition("shareId", id).one())
const readers = id => admin(() => Array.from(ec.entity.find("moqui.maps.LocationShareAudience").condition("shareId", id).condition("revokedDate", null).list())
    .map(r => r.audienceTypeEnumId + ":" + (r.userId || "")).sort().join(","))
spec({
    setupSpec() {
        ec.artifactExecution.disableAuthz()
        ec.entity.makeDataLoader().location("component://framework/test/data/LocationRoomAudienceTestData.xml").load()
        for (const userId of ["LRA_SAM", "LRA_ANA", "LRA_LUIS"])
            ec.entity.makeValue("moqui.security.UserGroupMember").setAll({userGroupId: "MAPS_USERS", userId, fromDate: new Date("2020-01-01T00:00:00Z")}).createOrUpdate()
        const ana = ec.entity.find("moqui.security.UserAccount").condition("userId", "LRA_ANA").one()
        ana.emailAddress = "ana.sos@example.invalid"; ana.update()
        ec.artifactExecution.enableAuthz()
    },
    cleanupSpec() {
        ec.artifactExecution.disableAuthz()
        for (const e of Array.from(ec.entity.find("mr.map.SosEvent").condition("ownerUserId", "LRA_SAM").list())) {
            ec.entity.find("mr.map.SosDelivery").condition("sosEventId", e.sosEventId).deleteAll()
            e.delete()
        }
        ec.entity.find("mr.map.SosContact").condition("ownerUserId", "LRA_SAM").deleteAll()
        const arm = ec.entity.find("mr.map.SosArm").condition("ownerUserId", "LRA_SAM").one()
        ec.artifactExecution.enableAuthz()
        if (arm) asUser("lra.sam", () => ec.service.sync().name(S + "stop#Share").parameters({shareId: arm.shareId}).call())
        ec.artifactExecution.disableAuthz()
        if (arm) arm.delete()
        const ana = ec.entity.find("moqui.security.UserAccount").condition("userId", "LRA_ANA").one()
        ana.emailAddress = null; ana.update()
        ec.artifactExecution.enableAuthz()
    }
})
feature("Saving contacts links the one with an account and arms a share with a link and no reader", {
    when() {
        got.saved = sos("lra.sam", "sosStore", {contacts: JSON.stringify([
            {key: "k1", name: "Ana", phone: "+1 555 0100", email: "Ana.SOS@example.invalid"},
            {key: "k2", name: "Guest", phone: "5550101"}])})
        got.tooMany = sos("lra.sam", "sosStore", {contacts: JSON.stringify(Array.from({length: 11}, (_, i) => ({key: "x" + i, name: "N" + i, phone: "555010" + i})))})
        got.badPhone = sos("lra.sam", "sosStore", {contacts: JSON.stringify([{key: "k", name: "Bad", phone: "call me"}])})
        got.armed = got.saved.json.armed
    },
    then() {
        got.saved.status == 200
        got.saved.json.contacts.length == 2
        got.saved.json.contacts[0].linkedUserId == "LRA_ANA"
        got.saved.json.contacts[0].phone == "+15550100"
        got.saved.json.contacts[1].linkedUserId == null
        got.armed.shareId != null
        String(got.armed.linkUrl).includes("/location/")
        readers(got.armed.shareId) == "LsaLink:"
        shareOf(got.armed.shareId).ongoing == "Y"
        got.tooMany.json.error.code == "tooMany"
        got.badPhone.json.error.code == "badPhone"
    }
})
feature("A start sent twice is one SOS: Ana reads the share and is pushed; Luis reads nothing", {
    when() {
        const params = {clientEventId: "sos-spec-1", practice: "false", startedAt: String(Date.now()), latitude: "-0.5", longitude: "20.5", accuracy: "8", batteryLevel: "61"}
        got.start = sos("lra.sam", "sosStart", params)
        got.again = sos("lra.sam", "sosStart", params)
        got.events = admin(() => ec.entity.find("mr.map.SosEvent").condition("ownerUserId", "LRA_SAM").condition("clientEventId", "sos-spec-1").count())
        got.anaSees = asUser("lra.ana", () => Array.from(ec.service.sync().name(S + "find#SharedWithMe").call().shareList || []).map(s => s.shareId))
        got.incoming = sos("lra.ana", "sosIncoming", {}, "get")
        got.luisIncoming = sos("lra.luis", "sosIncoming", {}, "get")
        got.luisStatus = sos("lra.luis", "sosStatus", {clientEventId: "sos-spec-1"})
        got.seen = sos("lra.ana", "sosSeen", {shareId: got.start.json.shareId})
        got.status = sos("lra.sam", "sosStatus", {clientEventId: "sos-spec-1", texts: JSON.stringify({k1: "delivered", k2: "sent"})})
        got.pushes = admin(() => ec.entity.find("moqui.security.user.NotificationMessage").condition("topic", "MapSos").count())
    },
    then() {
        got.start.status == 200
        got.start.json.shareId == got.armed.shareId
        got.again.json.sosEventId == got.start.json.sosEventId
        got.events == 1
        readers(got.armed.shareId) == "LsaLink:,LsaUser:LRA_ANA"
        shareOf(got.armed.shareId).purposeText == "SOS"
        got.anaSees.includes(got.armed.shareId)
        got.incoming.json.sos.length == 1
        got.luisIncoming.json.sos.length == 0
        got.luisStatus.json.error.code == "notFound"
        got.seen.json.marked == 1
        got.status.json.deliveries.find(d => d.key == "k1").seenDate != null
        got.status.json.deliveries.find(d => d.key == "k1").textState == "delivered"
        got.status.json.deliveries.find(d => d.key == "k2").account == false
        got.pushes >= 1
    }
})
feature("The end stops the share and arms a new one; practice makes no share", {
    when() {
        got.end = sos("lra.sam", "sosEnd", {clientEventId: "sos-spec-1"})
        got.after = shareOf(got.armed.shareId)
        got.practice = sos("lra.sam", "sosStart", {clientEventId: "sos-spec-2", practice: "true", keys: JSON.stringify(["k2"])})
        // a phone with no usable live link asks for a new one: the old armed share stops
        got.rearm = sos("lra.sam", "sosStore", {rearm: "true", contacts: JSON.stringify([{key: "k1", name: "Ana", phone: "+15550100"}])})
    },
    then() {
        got.end.status == 200
        got.end.json.ended == true
        got.after.revokedDate != null || got.after.endedDate != null
        got.end.json.armed.shareId != got.armed.shareId
        got.practice.json.shareId == null
        got.practice.json.deliveries.length == 1
        got.practice.json.deliveries[0].key == "k2"
        got.rearm.json.armed.shareId != got.end.json.armed.shareId
        String(got.rearm.json.armed.linkUrl).includes("/location/")
        shareOf(got.end.json.armed.shareId).revokedDate != null || shareOf(got.end.json.armed.shareId).endedDate != null
    }
})
