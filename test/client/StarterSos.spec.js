spec({server:false})
const base = "/files/component/mr-map/"
browser.runInPage({
    styles:[base+"android/offline/map.css"],
    scripts:[base+"android/offline/sos.js",base+"android/offline/people.js"],
    test:base+"test/client/pages/StarterSos.page.js"
})
