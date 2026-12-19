// hemp: mr-map:scenario/DownloadRegion
// Logic contract of a region download (stream.js) with no app screen: interruption, resume, pause and an offline
// restart. The native MapTransfer.kt service cannot run here; these steps check the page side it drives.
spec({server:false})
const base = "/files/component/mr-map/"
browser.runInPage({
    scripts: [base+"test/journeys/support/host.js", ...["regions","engine","reader","download","tiles","dem","stream"].map(f=>base+"android/offline/"+f+".js")],
    test: base+"test/contracts/pages/DownloadRegion.page.js"
})
