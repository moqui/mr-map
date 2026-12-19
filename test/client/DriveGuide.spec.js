// hemp: mr-map:scenario/FindAndRoute
spec({server:false})
const base = "/files/component/mr-map/"
browser.runInPage({
    styles: ["/libs/material-symbols/outlined.css", base+"android/offline/map.css"],
    scripts: [base+"android/offline/regions.js",base+"android/offline/places.js",base+"android/offline/engine.js",base+"android/offline/navigation.js",base+"android/offline/download.js",base+"android/offline/modes.js",base+"android/offline/drive.js"],
    test: base+"test/client/pages/DriveGuide.page.js"
})
