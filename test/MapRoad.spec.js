// Driving reports, anonymous speeds and feeds: the Map screen's roadInfo, roadReport and roadSpeeds transitions and
// MapRoadServices, as synthetic signed-in drivers near 0.5°S 20.5°E (no real place).
const shared = {}
function asUser(username, fn) {
    ec.user.internalLoginUser(username)
    try { return fn() } finally { ec.message.clearErrors(); ec.user.logoutUser() }
}
function hit(username, name, params, method) {
    const run = () => { const out = screenTest("apps/Map").render(name, params, method)
        return {status: out.status, json: out.jsonObject, errors: String(out.errorMessages || "")} }
    return username ? asUser(username, run) : run()
}
const area = {w: "20.4", s: "-0.6", e: "20.6", n: "-0.4"}
const report = (who, type, lat, lon) => hit(who, "roadReport", {operation: "create", type, lat: String(lat), lon: String(lon), heading: "90"}, "post")
spec({
    setupSpec() {
        ec.artifactExecution.disableAuthz()
        ec.entity.makeDataLoader().location("component://mr-map/test/data/RoadCases.xml").load()
        ec.artifactExecution.enableAuthz()
    }
})
feature("Signed out, road info and reports are refused with a reason", {
    when() {
        shared.info = hit(null, "roadInfo", area, "get")
        shared.report = report(null, "police", -0.5, 20.5)
    },
    then() {
        shared.info.status == 401 || shared.info.errors.includes("Authentication required")
        shared.report.status == 401 || shared.report.errors.includes("Authentication required")
    }
})
feature("A driver reports police; another sees it with its type and age; a repeat nearby is refused", {
    when() {
        shared.created = report("map.road.one", "police", -0.5, 20.5)
        shared.again = report("map.road.one", "police", -0.5005, 20.501)
        shared.seen = hit("map.road.two", "roadInfo", area, "get")
        shared.bad = report("map.road.two", "parade", -0.5, 20.5)
    },
    then() {
        shared.created.status == 200
        shared.created.json.report.type == "police"
        shared.again.json.error.code == "tooSoon"
        shared.seen.status == 200
        shared.seen.json.reports.some(r => r.id == shared.created.json.report.id && r.type == "police")
        shared.seen.json.reports[0].ageMinutes <= 1
        !JSON.stringify(shared.seen.json).includes("MAP_ROAD_ONE")
        shared.bad.json.error.code == "badType"
    }
})
feature("Still there confirms once per driver; two Not there clear a report", {
    when() {
        const id = report("map.road.one", "hazard", -0.52, 20.52).json.report.id
        shared.id = id
        shared.yes = hit("map.road.two", "roadReport", {operation: "confirm", reportId: id}, "post")
        shared.twice = hit("map.road.two", "roadReport", {operation: "confirm", reportId: id}, "post")
        shared.no1 = hit("map.road.three", "roadReport", {operation: "clear", reportId: id}, "post")
        shared.no2 = hit("map.road.one", "roadReport", {operation: "clear", reportId: id}, "post")
        shared.after = hit("map.road.two", "roadInfo", area, "get")
    },
    then() {
        shared.yes.status == 200 && shared.yes.json.applied == true
        shared.twice.json.applied == false
        shared.no1.status == 200
        // The reporter already voted (Create), so the second clear does not count; the report stays.
        shared.no2.json.applied == false
        shared.after.json.reports.some(r => r.id == shared.id && r.confirmations == 1)
    }
})
feature("Speeds are published only from three samples, with no account; expiry marks old reports", {
    when() {
        const sample = JSON.stringify([{seg: "synthetic-seg-1", kmh: 30, lat: -0.51, lon: 20.51}])
        shared.s1 = hit("map.road.one", "roadSpeeds", {samples: sample}, "post")
        hit("map.road.two", "roadSpeeds", {samples: sample}, "post")
        shared.two = hit("map.road.two", "roadInfo", area, "get")
        hit("map.road.three", "roadSpeeds", {samples: JSON.stringify([{seg: "synthetic-seg-1", kmh: 36, lat: -0.51, lon: 20.51}, {seg: "bad seg!", kmh: 9, lat: 0, lon: 0}])}, "post")
        shared.three = hit("map.road.two", "roadInfo", area, "get")
        ec.artifactExecution.disableAuthz()
        const rows = ec.entity.find("mr.map.MapRoadReport").condition("reportType", "police").list()
        for (const r of rows) { r.set("expireDate", new Date(Date.now() - 1000)); r.update() }
        shared.expired = ec.service.sync().name("mr.map.MapRoadServices.expire#RoadData").call()
        shared.speedRow = ec.entity.find("mr.map.MapRoadSpeed").condition("segmentId", "synthetic-seg-1").one()
        ec.artifactExecution.enableAuthz()
        shared.late = hit("map.road.two", "roadInfo", area, "get")
    },
    then() {
        shared.s1.status == 200 && shared.s1.json.kept == 1
        !shared.two.json.speeds.some(s => s.seg == "synthetic-seg-1")
        shared.three.json.speeds.some(s => s.seg == "synthetic-seg-1" && s.kmh == 32 && s.samples == 3)
        shared.expired.expired >= 1
        !shared.late.json.reports.some(r => r.type == "police")
        !Object.keys(shared.speedRow).some(k => /user|device/i.test(k))
    }
})
feature("A feed that needs a key with none set is skipped and says so", {
    when() {
        ec.artifactExecution.disableAuthz()
        for (const s of ec.entity.find("mr.map.MapIncidentSource").list()) { s.set("enabled", "N"); s.update() }
        const v = ec.entity.makeValue("mr.map.MapIncidentSource")
        for (const [k, x] of Object.entries({sourceId: "TEST_KEYED", regionName: "Test", feedFormat: "udot", feedUrl: "https://example.invalid/events",
            keyName: "mr_map_test_missing_key", pollMinutes: 5, enabled: "Y"})) v.set(k, x)
        v.create()
        shared.run = ec.service.sync().name("mr.map.MapRoadServices.import#IncidentFeeds").parameters({force: true}).call()
        ec.artifactExecution.enableAuthz()
    },
    then() {
        shared.run.results.some(r => r.sourceId == "TEST_KEYED" && r.status.startsWith("No key set"))
    }
})
feature("Feeds: a WZDx closure and work zone, no event not yet started, police activity from a city dispatch feed; the vote key is SHA-256", {
    when() {
        const road = ec.resource.script("component://mr-map/service/mr/map/MapRoad.js")
        const day = 86400000, at = t => new Date(Date.now() + t).toISOString()
        shared.events = road.feedEvents("wzdx", {features: [
            {id: "a", geometry: {type: "LineString", coordinates: [[20.5, -0.5], [20.51, -0.5]]},
                properties: {core_details: {road_names: ["Synthetic Road"], description: "Bridge work"}, vehicle_impact: "all-lanes-closed", start_date: at(-day), end_date: at(day)}},
            {id: "b", geometry: {type: "Point", coordinates: [20.52, -0.51]},
                properties: {core_details: {description: "Shoulder work"}, vehicle_impact: "some-lanes-closed", start_date: at(-day)}},
            {id: "c", geometry: {type: "Point", coordinates: [20.53, -0.52]}, properties: {start_date: at(day)}}]})
        shared.hash = road.sha256("abc")
        shared.cad = road.feedEvents("socrata-cad", [
            {id: "1", onscene_datetime: "2026-01-01T10:00:00.000", data_as_of: "2026-01-01T10:30:00.000", call_type_final_desc: "TRAFFIC STOP",
                intersection_point: {type: "Point", coordinates: [20.5, -0.5]}},
            {id: "2", onscene_datetime: "2026-01-01T10:00:00.000", close_datetime: "2026-01-01T10:10:00.000", intersection_point: {type: "Point", coordinates: [20.5, -0.5]}},
            {id: "3", onscene_datetime: "2026-01-01T10:00:00.000", sensitive_call: true}])
    },
    then() {
        shared.events.length == 2
        shared.events[0].type == "closure" && shared.events[0].description.includes("Synthetic Road")
        shared.events[1].type == "hazard"
        shared.hash == "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        shared.cad.length == 1 && shared.cad[0].type == "police" && shared.cad[0].description == "Police activity · traffic stop" && shared.cad[0].age == 1800000
    }
})
// A stand-in for HERE Traffic v7 flow (locationReferencing=shape): one flow along the synthetic route at 5 m/s with a
// free flow of 15 m/s, and one 20 km away. No request goes to HERE; the live check against HERE is on the server.
const hereAnswer = {results: [
    {location: {shape: {links: [{points: [{lat: -0.5, lng: 20.5}, {lat: -0.5, lng: 20.51}]}]}}, currentFlow: {speed: 5, freeFlow: 15}},
    {location: {shape: {links: [{points: [{lat: -0.7, lng: 20.7}, {lat: -0.7, lng: 20.71}]}]}}, currentFlow: {speed: 20, freeFlow: 20}},
    {location: {shape: {links: [{points: [{lat: -0.5, lng: 20.52}]}]}}, currentFlow: {speed: 9}}]}
feature("Traffic from HERE through the server: its flows along the route ahead, in km/h, with HERE's attribution; each call counts", {
    when() {
        const road = ec.resource.script("component://mr-map/service/mr/map/MapRoad.js")
        shared.parsed = road.hereFlows(hereAnswer)
        let calls = 0
        const fake = {here: {attribution: "Traffic © HERE", ready: () => true, flows: () => { calls++; return road.hereFlows(hereAnswer) }}}
        // The service runs with the screen's authorization; here it is called directly, as the signed-in driver.
        const ask = live => asUser("map.road.one", () => { ec.artifactExecution.disableAuthz()
            try { return ec.transaction.runUseOrBegin(null, "Road info failed", () => road.roadInfoWith({w: "20.4", s: "-0.8", e: "20.8", n: "-0.4", live,
                route: "-0.5,20.5;-0.5,20.505;-0.5,20.51"}, fake, "here")) }
            finally { ec.artifactExecution.enableAuthz() } })
        shared.live = ask("1")
        shared.plain = ask("")
        shared.calls = calls
        ec.artifactExecution.disableAuthz()
        shared.used = ec.entity.find("mr.map.MapProviderUsage").condition("providerId", "here").one()
        ec.artifactExecution.enableAuthz()
    },
    then() {
        shared.parsed.length == 2 && shared.parsed[0].kmh == 18 && shared.parsed[0].freeKmh == 54
        shared.live.status == 200
        shared.live.body.flows.length == 1 && shared.live.body.flows[0].kmh == 18
        shared.live.body.providerAttribution == "Traffic © HERE" && shared.live.body.provider == "here"
        // Without live=1 (no drive) the provider is never called.
        shared.plain.body.flows.length == 0 && shared.calls == 1
        Number(shared.used.callCount) == 1
    }
})
feature("Speed cameras from OpenStreetMap: a missing tile is queued once; a Ready tile answers its cameras as feed reports", {
    when() {
        const road = ec.resource.script("component://mr-map/service/mr/map/MapRoad.js")
        shared.rows = road.cameraRows({elements: [
            {type: "node", id: 101, lat: -0.5, lon: 20.505, tags: {highway: "speed_camera", maxspeed: "50", direction: "90"}},
            {type: "node", id: 102, lat: -0.5, lon: 20.505, tags: {highway: "traffic_signals"}},
            {type: "way", id: 103, tags: {highway: "speed_camera"}},
            {type: "node", id: 104, lat: 10, lon: 10, tags: {highway: "speed_camera"}}]}, [20.39, -0.71, 20.75, -0.35])
        shared.query = road.cameraQuery([20.39, -0.71, 20.75, -0.35])
        const keys = road.cameraTileKeys(20.5, -0.51, 20.51, -0.49, [[-0.5, 20.5], [-0.5, 20.51]])
        shared.keys = keys
        const info = () => hit("map.road.one", "roadInfo", {w: "20.5", s: "-0.51", e: "20.51", n: "-0.49", route: "-0.5,20.5;-0.5,20.51"}, "get")
        shared.first = info()
        shared.again = info()
        ec.artifactExecution.disableAuthz()
        shared.queued = ec.entity.find("mr.map.MapCameraTile").condition("tileKey", keys[0]).list().length
        const t = ec.entity.find("mr.map.MapCameraTile").condition("tileKey", keys[0]).one()
        t.set("statusId", "Ready"); t.set("rowsJson", JSON.stringify(shared.rows)); t.set("fetchedDate", new Date()); t.update()
        ec.artifactExecution.enableAuthz()
        shared.ready = info()
    },
    then() {
        shared.rows.length == 1 && shared.rows[0][0] == "101" && shared.rows[0][3] == "50" && shared.rows[0][4] == "90"
        shared.query.includes('node["highway"="speed_camera"]') && shared.query.startsWith("[out:json]")
        shared.keys.length == 1 && shared.keys[0].startsWith("10/")
        shared.first.status == 200 && shared.first.json.cameraPending.includes(shared.keys[0])
        !shared.first.json.reports.some(r => r.type == "camera")
        shared.queued == 1
        shared.ready.json.cameraPending.length == 0
        shared.ready.json.reports.some(r => r.id == "osm-101" && r.type == "camera" && r.source == "feed" && r.maxspeed == "50" && r.attribution.includes("OpenStreetMap"))
    }
})
