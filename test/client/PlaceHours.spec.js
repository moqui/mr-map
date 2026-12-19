// hemp: mr-map:scenario/ChooseStop
// Opening hours from the server's OpenStreetMap tiles: kept with the map, joined on the phone, offline. Synthetic
// places and a synthetic server only. Runs in a few seconds.
spec({server:false})
const base = "/files/component/mr-map/"
browser.runInPage({
    styles: ["/libs/material-symbols/outlined.css", base+"android/offline/map.css"],
    scripts: [base+"test/client/pages/StarterFiles.js",base+"test/client/pages/HoursServer.js",base+"test/client/pages/TransferPort.js",base+"android/offline/regions.js",base+"android/offline/places.js",base+"android/offline/hours.js",base+"android/offline/engine.js",base+"android/offline/navigation.js",base+"android/offline/reader.js",base+"android/offline/download.js",base+"android/offline/tiles.js",base+"android/offline/stream.js",base+"android/offline/overview.js",base+"android/offline/journey.js",base+"android/offline/dem.js",base+"android/offline/terrain.js",base+"android/offline/plan.js",base+"android/offline/track.js",base+"android/offline/gpx.js",base+"test/client/pages/SearchPort.js",base+"android/offline/bookmarks.js",base+"android/offline/main.js"],
    test: base+"test/client/pages/PlaceHours.page.js"
})
