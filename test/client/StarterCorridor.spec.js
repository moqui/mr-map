// hemp: mr-map:scenario/FindAndRoute
spec({server:false})
const base = "/files/component/mr-map/"
browser.runInPage({
    styles: ["/libs/material-symbols/outlined.css", base+"android/offline/map.css"],
    scripts: [base+"test/client/pages/StarterFiles.js",base+"test/client/pages/TransferPort.js",base+"android/offline/regions.js",base+"android/offline/places.js",base+"android/offline/engine.js",base+"android/offline/navigation.js",base+"android/offline/reader.js",base+"android/offline/download.js",base+"android/offline/tiles.js",base+"android/offline/stream.js",base+"android/offline/overview.js",base+"android/offline/journey.js",base+"android/offline/dem.js",base+"android/offline/terrain.js",base+"android/offline/plan.js",base+"android/offline/track.js",base+"android/offline/gpx.js",base+"android/offline/modes.js",base+"android/offline/drive.js",base+"android/offline/discovery.js",base+"android/offline/tripcheck.js",base+"android/offline/compass.js",base+"test/client/pages/HeadingPort.js",base+"android/offline/bookmarks.js",base+"android/offline/main.js"],
    test: base+"test/client/pages/StarterCorridor.page.js"
})
