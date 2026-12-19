// Opening hours tiles: the Map screen's placeHours transition and MapHours.js, as synthetic signed-in users. The
// tile 12/1820/2406 is open sea near 30°S 20°W with made-up places. No request goes to the hours source.
const shared = {}
const hours = () => ec.resource.script("component://mr-map/service/mr/map/MapHours.js")
function asUser(username, fn) {
    ec.user.internalLoginUser(username)
    try { return fn() } finally { ec.message.clearErrors(); ec.user.logoutUser() }
}
function hit(username, tiles) {
    const run = () => { const out = screenTest("apps/Map").render("placeHours", {tiles}, "get")
        return {status: out.status, json: out.jsonObject, errors: String(out.errorMessages || "")} }
    return username ? asUser(username, run) : run()
}
spec({
    setupSpec() {
        ec.artifactExecution.disableAuthz()
        ec.entity.makeDataLoader().location("component://mr-map/test/data/HoursCases.xml").load()
        ec.artifactExecution.enableAuthz()
    }
})
feature("Signed out, or without Maps access, opening hours are refused", {
    when() {
        shared.out = hit(null, "1820/2406")
        shared.none = hit("map.hours.none", "1820/2406")
    },
    then() {
        shared.out.status == 401 || shared.out.errors.includes("Authentication required")
        shared.none.status != 200
    }
})
feature("A kept tile answers its rows; a new tile is queued once; bad keys are left out", {
    when() {
        shared.first = hit("map.hours.one", "1820/2406,12/1821/2406,bad,99999/1,1820/2406")
        shared.again = hit("map.hours.one", "1821/2406")
        ec.artifactExecution.disableAuthz()
        shared.queued = ec.entity.find("mr.map.MapHoursTile").condition("tileKey", "12/1821/2406").list().length
        ec.artifactExecution.enableAuthz()
        shared.many = hit("map.hours.one", Array.from({length: 101}, (_, i) => "1700/" + (2000 + i)).join(","))
        shared.empty = hit("map.hours.one", "")
    },
    then() {
        shared.first.status == 200
        shared.first.json.zoom == 12
        shared.first.json.tiles["1820/2406"].length == 2
        shared.first.json.tiles["1820/2406"][1][3] == "24/7"
        shared.first.json.pending.length == 1 && shared.first.json.pending[0] == "1821/2406"
        shared.first.json.attribution.includes("OpenStreetMap") && shared.first.json.attribution.includes("ODbL")
        shared.first.json.retrySeconds > 0
        shared.again.json.pending[0] == "1821/2406"
        shared.queued == 1
        shared.many.json.error.code == "tooMany"
        shared.empty.json.error.code == "noTiles"
    }
})
feature("A user over the hour limit is refused with the reason, and the count holds no account", {
    when() {
        const key = asUser("map.hours.one", () => hours().userKey())
        shared.key = key
        ec.artifactExecution.disableAuthz()
        const hour = new Date().toISOString().slice(0, 13)
        const row = ec.entity.find("mr.map.MapProviderUsage").condition({providerId: key, month: hour}).one()
        if (row) { row.set("callCount", 5999); row.update() }
        else { const v = ec.entity.makeValue("mr.map.MapProviderUsage"); v.set("providerId", key); v.set("month", hour); v.set("callCount", 5999); v.create() }
        ec.artifactExecution.enableAuthz()
        shared.over = hit("map.hours.one", "1820/2406,1821/2406")
    },
    then() {
        shared.over.json.error.code == "hourLimit"
        shared.over.json.error.message.includes("6000")
        !shared.key.includes("MAP_HOURS_ONE")
    }
})
feature("Overpass features become rows only with hours, a name or brand, and a point inside the tile", {
    when() {
        const h = hours(), bounds = h.tileBounds(1820, 2406)
        shared.bounds = bounds
        shared.rows = h.overpassRows({elements: [
            {type: "node", lat: -30.02, lon: -20.0, tags: {name: "Sea Cafe", opening_hours: "Mo-Fr 07:00-18:00", amenity: "cafe"}},
            {type: "way", center: {lat: -30.03, lon: -19.99}, tags: {brand: "Example Coffee", opening_hours: "24/7"}},
            {type: "node", lat: -30.02, lon: -20.0, tags: {name: "No Hours"}},
            {type: "node", lat: -30.02, lon: -20.0, tags: {opening_hours: "24/7"}},
            {type: "node", lat: -10, lon: -20.0, tags: {name: "Far Away", opening_hours: "24/7"}},
            {type: "node", lat: -30.02, lon: -20.0, tags: {name: "Sea Cafe", opening_hours: "Mo-Fr 07:00-18:00"}}
        ]}, bounds)
        shared.query = h.overpassQuery(bounds)
        shared.keys = h.tileKeys("1/2, 12/3/4 ,x,4096/0,-1/2")
    },
    then() {
        shared.bounds[0] < -20.0 && shared.bounds[2] > -19.99 && shared.bounds[1] < -30.03 && shared.bounds[3] > -30.02
        shared.rows.length == 2
        shared.rows[0][0] == "Sea Cafe" && shared.rows[0][1] == -20 && shared.rows[0][2] == -30.02
        shared.rows[1][0] == "Example Coffee" && shared.rows[1][4] == "Example Coffee"
        shared.query.includes("nwr[\"opening_hours\"]") && shared.query.includes("out tags center")
        shared.keys.length == 2 && shared.keys[0] == "12/1/2" && shared.keys[1] == "12/3/4"
    }
})
feature("The fill job with limit 0 reads no tile", {
    when() {
        ec.artifactExecution.disableAuthz()
        shared.fill = ec.service.sync().name("mr.map.MapHoursServices.fill#HoursTiles").parameters({limit: 0}).call()
        ec.artifactExecution.enableAuthz()
    },
    then() {
        shared.fill.filled == 0 && shared.fill.failed == 0
    }
})
feature("A job run with no limit reads the queue; an unreachable source leaves the tile Pending with one attempt", {
    when() {
        ec.artifactExecution.disableAuthz()
        // A test run sends nothing to the network, so the read of the queued tile fails at once.
        shared.run = ec.service.sync().name("mr.map.MapHoursServices.fill#HoursTiles").call()
        ec.message.clearErrors()
        shared.tile = ec.entity.find("mr.map.MapHoursTile").condition("tileKey", "12/1821/2406").one()
        ec.artifactExecution.enableAuthz()
    },
    then() {
        shared.run.failed >= 1
        shared.tile.statusId == "Pending" && shared.tile.attemptCount == 1
    }
})
