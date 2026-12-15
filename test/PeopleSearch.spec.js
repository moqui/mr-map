// People › Share my location › Find: the sharePeople transition and PeopleServices.find#SharePeople, as the signed-in user.
const shared = {}
function asUser(username, fn) {
    ec.user.internalLoginUser(username)
    try { return fn() } finally { ec.message.clearErrors(); ec.user.logoutUser() }
}
function find(username, term) {
    const run = () => {
        const out = screenTest("apps/Map").render("sharePeople", {term}, "get")
        return {status: out.status, json: out.jsonObject, errors: String(out.errorMessages || "")}
    }
    return username ? asUser(username, run) : run()
}
const labels = (answer) => Array.from(answer.json?.people || []).map((person) => person.label)
function circle(person, params) {
    return asUser("map.people." + person, () => ec.service.sync().name("mr.map.CircleServices.update#Circle")
        .parameters(params).requireNewTransaction(true).disableAuthz().call() || {})
}

spec({
    setupSpec() {
        ec.artifactExecution.disableAuthz()
        ec.entity.makeDataLoader().location("component://mr-map/test/data/PeopleCases.xml").load()
        ec.artifactExecution.enableAuthz()
        // the friend joins the sharer's circle, so the friend is ranked first
        const circleId = circle("sharer", {operation: "create", roomName: "Test circle"}).circleId
        const invitationId = circle("sharer", {operation: "invite", chatRoomId: circleId, invitee: "MAP_PPL_FRIEND"}).invitationId
        circle("friend", {operation: "accept", chatRoomInviteId: invitationId})
    }
})
feature("The sharer finds the friend by part of a name, last name, email and with a typo", {
    when() {
        shared.part = find("map.people.sharer", "tes")
        shared.last = find("map.people.sharer", "FRIEND")
        shared.email = find("map.people.sharer", "test.friend@example")
        shared.typo = find("map.people.sharer", "Frend")
        shared.swap = find("map.people.sharer", "Test Firend")
        shared.person = find("map.people.sharer", "other")
    },
    then() {
        shared.part.status == 200
        labels(shared.part)[0] == "Test Friend"
        shared.part.json.people[0].value == "MAP_PPL_FRIEND"
        shared.part.json.people[0].note == "In your circle"
        labels(shared.part).includes("Test Other")
        !labels(shared.part).includes("Test Sharer")
        labels(shared.last).join() == "Test Friend"
        labels(shared.email).join() == "Test Friend"
        labels(shared.typo).join() == "Test Friend"
        labels(shared.swap).join() == "Test Friend"
        labels(shared.person).join() == "Test Other"
        !JSON.stringify(shared.part.json).includes("example.invalid")
    }
})
feature("An external user is not found, and nobody found offers a guest link", {
    when() {
        shared.client = find("map.people.sharer", "client")
        shared.none = find("map.people.sharer", "zzqxv")
    },
    then() {
        labels(shared.client).length == 0
        shared.none.status == 200
        shared.none.json.people.length == 0
        shared.none.json.reasonCode == "noMatch"
        shared.none.json.invite.guestLink == true
    }
})
feature("A signed-out request gets an error, not an empty list", {
    when() {
        shared.out = find(null, "friend")
        shared.service = ec.service.sync().name("mr.map.PeopleServices.find#SharePeople").parameters({term: "friend"})
            .disableAuthz().call()
        ec.message.clearErrors()
    },
    then() {
        // the screen refuses it before the transition (over HTTP a 401 with an errors object)
        shared.out.errors.includes("Authentication required")
        !Array.isArray(shared.out.json)
        !shared.out.json?.people
        shared.service.reasonCode == "notSignedIn"
        shared.service.people.length == 0
    }
})
feature("Matching rules: words, patterns and edits", {
    expect() {
        PeopleSearch().termWords("  José  de  la  Cruz  Smith ").join("|") == "jose|de|la|cruz"
        PeopleSearch().patterns("ab_c").includes("%ab\\_c%")
        PeopleSearch().editsInside("frend", "test friend") == 1
        PeopleSearch().editsInside("firend", "test friend") == 1
        PeopleSearch().editsInside("frind", "test friend") == 1
        PeopleSearch().editsInside("frnd", "test friend") == 2
        PeopleSearch().wordScore("fri", ["test friend"]) == 1
        PeopleSearch().wordScore("ien", ["test friend"]) == 2
        PeopleSearch().wordScore("xyz", ["test friend"]) == null
    }
})
function PeopleSearch() { return ec.resource.script("component://mr-map/service/mr/map/PeopleSearch.js") }
