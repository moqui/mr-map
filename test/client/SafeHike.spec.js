spec({server:false})
const base = "/files/component/mr-map/"
browser.runInPage({
    styles:[base+"android/offline/map.css"],
    scripts:[base+"android/offline/discovery.js",base+"android/offline/tripcheck.js",base+"android/offline/compass.js",base+"android/offline/sos.js"],
    test:base+"test/client/pages/SafeHike.page.js"
})
