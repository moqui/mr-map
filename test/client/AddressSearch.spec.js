// hemp: mr-map:scenario/FindAndRoute
// Street address detection and matching, with synthetic addresses only. Runs in well under a second.
spec({server:false})
const base = "/files/component/mr-map/"
browser.runInPage({
    scripts: [base+"android/offline/places.js",base+"android/offline/engine.js"],
    test: base+"test/client/pages/AddressSearch.page.js"
})
