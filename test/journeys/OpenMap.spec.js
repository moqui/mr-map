// hemp: mr-map:scenario/OpenMap
// Start-up and the first fix on the released main.js, offline, with a fixed clock.
spec({server:false})
const base = "/files/component/mr-map/"
const app = ["regions","engine","navigation","reader","download","tiles","stream","overview","journey","dem","terrain","plan","track","gpx","modes","drive","discovery"].map(f=>base+"android/offline/"+f+".js")
browser.runInPage({
    styles: ["/libs/material-symbols/outlined.css", base+"android/offline/map.css"],
    scripts: [base+"test/journeys/support/host.js", base+"test/journeys/support/open-last-map.js", base+"test/client/pages/StarterFiles.js", base+"test/client/pages/TransferPort.js", ...app.slice(0,7), base+"test/client/pages/SearchPort.js", ...app.slice(7), base+"android/offline/main.js"],
    test: base+"test/journeys/pages/OpenMap.page.js"
})
