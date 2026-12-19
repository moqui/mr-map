// hemp: mr-map:scenario/ChooseStop
// Place search ranking, business details and opening hours, with synthetic places only. Runs in well under a second.
spec({server:false})
const base = "/files/component/mr-map/"
browser.runInPage({
    scripts: [base+"android/offline/places.js"],
    test: base+"test/client/pages/PlaceSearch.page.js"
})
