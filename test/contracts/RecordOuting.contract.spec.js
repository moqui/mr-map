// hemp: mr-map:scenario/RecordOuting
// Logic contract of the page track recorder (track.js, the path where no Android service runs) and the GPX export
// (gpx.js). Synthetic fixes with fixed times. The locked-screen recording needs the MapGuide.kt service on a phone.
spec({server:false})
const base = "/files/component/mr-map/"
browser.runInPage({
    scripts: [base+"test/journeys/support/host.js", base+"test/contracts/pages/RecordOuting.fixes.js", base+"android/offline/track.js", base+"android/offline/gpx.js"],
    test: base+"test/contracts/pages/RecordOuting.page.js"
})
