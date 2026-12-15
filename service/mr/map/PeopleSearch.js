/*
 * The people a signed-in user may share their location with or invite to a circle, found by part of a first name,
 * last name, username or email address (PeopleServices.find#SharePeople).
 *
 * Matching: the term is cut into words (at most four). Each word must match one of the person's names, username or
 * email address: as a whole word, as the start of one, anywhere inside one, or, for a word of four letters or more,
 * with one letter wrong, missing, added or two letters swapped. Case and accents do not count. The database finds the
 * candidates before any limit (case-insensitive LIKE, with one wildcard letter for the spelling tolerance); this module
 * then checks and ranks them.
 *
 * Reach (SEC-COM-01, as CommsServices.search#Users): no external user (EXTERNAL_USER) is found, a failed check leaves
 * everyone out; ChatServices.get#RefusedUsers, asked as the caller with authorization on, removes the people a chat-target
 * provider refuses and, for an external caller, everyone they share no room with. Disabled, ended, system (_name) and
 * display accounts are left out. Nobody is told why someone is not found.
 *
 * Order: the caller's circle members first, then the people of their direct chats, then the people of their other
 * rooms, then everyone else; in each, the best match first, then by name.
 */

const USER = "moqui.security.UserAccount"
const PERSON = "mantle.party.Person"
const MAX_WORDS = 4
const MAX_WORD = 40
const FUZZY_MIN = 4
const FUZZY_MAX = 16
const CANDIDATES = 200

// lower case, without accents, so "José" and "jose" match
function fold(text) {
    let value = String(text ?? "").toLowerCase()
    try {
        value = value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    } catch (_) {
        // an engine without normalize compares the lower case text
    }
    return value
}

function termWords(term) {
    const seen = new Set()
    for (const word of fold(term).split(/[\s,;]+/)) {
        const clean = word.trim().slice(0, MAX_WORD)
        if (clean) seen.add(clean)
        if (seen.size >= MAX_WORDS) break
    }
    return Array.from(seen)
}

// a LIKE pattern for one word: its % _ and \ are text, not wildcards
const escapeLike = (text) => text.replace(/[\\%_]/g, "\\$&")

// the LIKE patterns of a word: the word itself, and for 4 to 16 letters each one-edit variant
function patterns(word) {
    const letters = Array.from(word)
    const out = new Set(["%" + escapeLike(word) + "%"])
    if (letters.length < FUZZY_MIN || letters.length > FUZZY_MAX) return Array.from(out)
    const join = (parts) => "%" + parts.map((part) => (part === null ? "_" : escapeLike(part))).join("") + "%"
    for (let i = 0; i < letters.length; i++) {
        // one letter wrong
        out.add(join(letters.map((letter, at) => (at === i ? null : letter))))
        // one letter too many in the term
        out.add(join(letters.filter((_, at) => at !== i)))
        // one letter missing in the term
        if (i > 0) out.add(join(letters.slice(0, i).concat([null], letters.slice(i))))
        // two letters swapped
        if (i + 1 < letters.length) out.add(join(letters.map((letter, at) => (at === i || at === i + 1 ? null : letter))))
    }
    return Array.from(out)
}

function anyLike(fields, words) {
    const cf = ec.entity.conditionFactory
    const list = []
    for (const word of words)
        for (const pattern of patterns(word))
            for (const field of fields) list.push(cf.makeCondition(field, "like", pattern).ignoreCase())
    return cf.makeCondition(list, "or")
}

// the smallest number of edits (a letter wrong, missing, added, or two swapped) that makes word a part of text
function editsInside(word, text) {
    const m = word.length
    const n = text.length
    if (!m) return 0
    let before = null
    let previous = new Array(n + 1).fill(0)
    for (let i = 1; i <= m; i++) {
        const row = new Array(n + 1)
        row[0] = i
        for (let j = 1; j <= n; j++) {
            const cost = word[i - 1] === text[j - 1] ? 0 : 1
            let best = Math.min(previous[j] + 1, row[j - 1] + 1, previous[j - 1] + cost)
            if (before && i > 1 && j > 1 && word[i - 1] === text[j - 2] && word[i - 2] === text[j - 1])
                best = Math.min(best, before[j - 2] + 1)
            row[j] = best
        }
        before = previous
        previous = row
    }
    return Math.min(...previous)
}

// how well a term word matches a person: 0 a whole word, 1 the start of one, 2 inside one, 3 one edit; null no match
function wordScore(word, texts) {
    let best = null
    for (const text of texts) {
        if (!text) continue
        const parts = text.split(/[\s@._+-]+/).filter(Boolean)
        let score = null
        if (text === word || parts.includes(word)) score = 0
        else if (text.startsWith(word) || parts.some((part) => part.startsWith(word))) score = 1
        else if (text.includes(word)) score = 2
        else if (word.length >= FUZZY_MIN && editsInside(word, text) <= 1) score = 3
        if (score !== null && (best === null || score < best)) best = score
        if (best === 0) break
    }
    return best
}

function accountFind() {
    const cf = ec.entity.conditionFactory
    return ec.entity.find(USER)
        .condition(cf.makeCondition("username", "not-like", "\\_%"))
        .condition(cf.makeCondition("disabled", "not-equals", "Y", true))
        .condition(cf.makeCondition("displayAccount", "not-equals", "Y", true))
        .condition(cf.makeCondition("terminateDate", "greater-than", ec.user.nowTimestamp, true))
        .selectField("userId,username,userFullName,emailAddress,partyId")
        .limit(CANDIDATES)
        .disableAuthz()
}

function findCandidates(words) {
    const byUser = new Map()
    for (const row of accountFind().condition(anyLike(["username", "userFullName", "emailAddress"], words)).list())
        byUser.set(row.userId, row)
    const people = new Map()
    if (ec.entity.isEntityDefined(PERSON)) {
        const named = Array.from(ec.entity.find(PERSON).condition(anyLike(["firstName", "lastName", "nickname"], words))
            .selectField("partyId,firstName,lastName,nickname").limit(CANDIDATES).disableAuthz().list())
        for (const row of named) people.set(row.partyId, row)
        const partyIds = Array.from(people.keys())
        if (partyIds.length)
            for (const row of accountFind().condition("partyId", "in", partyIds).list()) byUser.set(row.userId, row)
        // the names of the people the account fields found
        const missing = Array.from(new Set(Array.from(byUser.values()).map((row) => row.partyId).filter((id) => id && !people.has(id))))
        if (missing.length)
            for (const row of ec.entity.find(PERSON).condition("partyId", "in", missing)
                    .selectField("partyId,firstName,lastName,nickname").disableAuthz().list())
                people.set(row.partyId, row)
    }
    return {accounts: Array.from(byUser.values()), people}
}

// the reach rules of the chat directory; throws when a check fails, so the caller answers an error, not an empty list
function reachable(ids) {
    if (!ids.length) return new Set()
    const outside = ec.service.sync().name("org.moqui.chat.ChatServices.get#ExternalUsers")
        .parameter("userIdList", ids).disableAuthz().call()
    if (!outside || ec.message.hasError()) throw new Error("the external user check failed")
    const external = new Set(Array.from(outside.externalUserIdList || []))
    const inside = ids.filter((id) => !external.has(id))
    if (!inside.length) return new Set()
    // as the caller, with authorization on: with it off the check refuses no one
    const refusedOut = ec.service.sync().name("org.moqui.chat.ChatServices.get#RefusedUsers")
        .parameters({userIdList: inside, hook: "chat-target"}).call()
    if (!refusedOut || ec.message.hasError()) throw new Error("the refused user check failed")
    const refused = new Set(Array.from(refusedOut.refusedUserIdList || []))
    return new Set(inside.filter((id) => !refused.has(id)))
}

// 0 a circle member, 1 a direct chat contact, 2 someone of another room of the caller's, 3 anyone else
function closeness(me, ids) {
    const rank = new Map()
    if (!ids.length) return rank
    const mine = Array.from(ec.entity.find("moqui.chat.ChatRoomMember").condition("userId", me)
        .selectField("chatRoomId,leftDate").disableAuthz().list())
    const roomIds = Array.from(new Set(mine.map((row) => row.chatRoomId)))
    if (!roomIds.length) return rank
    const circleTypes = new Set(Array.from(ec.entity.find("moqui.basic.Enumeration")
        .condition({enumTypeId: "ChatRoomType", optionValue: "invite-only"}).selectField("enumId").disableAuthz().list(), (row) => row.enumId))
    const kind = new Map()
    for (const room of ec.entity.find("moqui.chat.ChatRoom").condition("chatRoomId", "in", roomIds)
            .selectField("chatRoomId,roomTypeEnumId,archivedDate").disableAuthz().list()) {
        if (room.archivedDate) continue
        kind.set(room.chatRoomId, circleTypes.has(room.roomTypeEnumId) ? 0 : room.roomTypeEnumId === "CrtDirect" ? 1 : 2)
    }
    // a room the caller left counts only when it is a direct chat
    const current = mine.filter((row) => kind.has(row.chatRoomId) && (!row.leftDate || kind.get(row.chatRoomId) === 1))
        .map((row) => row.chatRoomId)
    if (!current.length) return rank
    for (const row of ec.entity.find("moqui.chat.ChatRoomMember").condition("chatRoomId", "in", Array.from(new Set(current)))
            .condition("userId", "in", ids).selectField("chatRoomId,userId,leftDate").disableAuthz().list()) {
        const value = kind.get(row.chatRoomId)
        if (row.leftDate && value !== 1) continue
        if (!rank.has(row.userId) || value < rank.get(row.userId)) rank.set(row.userId, value)
    }
    return rank
}

const NOTES = ["In your circle", "Contact", "In a chat with you"]

function personName(person) {
    if (!person) return ""
    return [person.firstName, person.lastName].filter((part) => part && String(part).trim()).join(" ").trim()
}

function findSharePeople(parameters) {
    const me = ec.user.userId
    if (!me) return {people: [], reasonCode: "notSignedIn"}
    const words = termWords(parameters.term)
    if (!words.length || words.join("").length < 2) return {people: [], reasonCode: "shortTerm"}
    const limit = Math.min(Math.max(Number(parameters.limit) || 12, 1), 50)

    const {accounts, people} = findCandidates(words)
    const scored = []
    for (const account of accounts) {
        if (account.userId === me) continue
        const person = account.partyId ? people.get(account.partyId) : null
        const texts = [account.userFullName, person?.firstName, person?.lastName, person?.nickname, account.username, account.emailAddress]
            .map(fold).filter(Boolean)
        let total = 0
        let matched = true
        for (const word of words) {
            const score = wordScore(word, texts)
            if (score === null) { matched = false; break }
            total += score
        }
        if (!matched) continue
        const label = String(account.userFullName || "").trim() || personName(person) || account.username
        scored.push({userId: account.userId, label, total})
    }
    const allowed = reachable(scored.map((row) => row.userId))
    const kept = scored.filter((row) => allowed.has(row.userId))
    const rank = closeness(me, kept.map((row) => row.userId))
    kept.sort((a, b) => (rank.get(a.userId) ?? 3) - (rank.get(b.userId) ?? 3) || a.total - b.total ||
        fold(a.label).localeCompare(fold(b.label)) || a.userId.localeCompare(b.userId))
    return {
        people: kept.slice(0, limit).map((row) => {
            const near = rank.get(row.userId)
            return near === undefined ? {value: row.userId, label: row.label} : {value: row.userId, label: row.label, note: NOTES[near]}
        }),
        reasonCode: kept.length ? null : "noMatch"
    }
}

const operations = {findSharePeople}
;({
    // for a spec: the matching rules alone
    termWords,
    patterns,
    editsInside,
    wordScore,
    execute: (op, parameters) => {
        if (!Object.hasOwn(operations, op)) throw new Error("Unknown people search operation " + op)
        return operations[op](parameters)
    }
})
