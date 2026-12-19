/*
 * SOS on the server (SosServices.xml, plans/initial-design.md §5.5). The phone sends the texts itself, with no data and
 * no server; this is the rest:
 *
 * Contacts. The person's own list, at most 10: a name, a phone number for the text, an email, and the contact's account
 * when they have one (chosen, or the account whose email matches). Saving them arms SOS: an ongoing share with one guest
 * link and no reader (SosArm), whose link the phone keeps for the first text.
 *
 * Start. The armed share gets each linked contact as a reader, the purpose "SOS" and its first position; each linked
 * contact gets a push. A start sent again (the phone's queue) is the same event. Practice makes no share: only a "TEST"
 * push to the chosen linked contacts. End stops the share; the next save of the contacts, or the next start, arms again.
 *
 * Only the owner reads an SOS. A linked contact marks it seen (seen) when they open it, and nothing more.
 */
const CONTACT = "mr.map.SosContact", ARM = "mr.map.SosArm", EVENT = "mr.map.SosEvent", DELIVERY = "mr.map.SosDelivery"
const ACCOUNT = "moqui.security.UserAccount", SHARE = "moqui.maps.LocationShare", AUDIENCE = "moqui.maps.LocationShareAudience"
const MAX_CONTACTS = 10
const find = (n, p) => ec.entity.find(n).condition(p || {})
const fail = (code, message, status = 400) => ({status, error: {code, message: ec.l10n.localize(message)}})
const text = v => (v == null ? "" : String(v)).trim()
const millis = v => {
    if (v == null) return null
    if (typeof v === "number") return v
    if (typeof v.getTime === "function") return v.getTime()
    if (/^\d{9,}$/.test(String(v))) return Number(v)
    const t = new Date(String(v).replace(" ", "T")).getTime()
    return Number.isFinite(t) ? t : null
}
const num = v => { const n = v != null && typeof v === "object" && typeof v.toNumber === "function" ? v.toNumber() : Number(v); return Number.isFinite(n) ? n : null }
const me = () => ec.user.userId
const signedOut = () => fail("notSignedIn", "Sign in to use SOS with your server.", 401)

/** A framework service in its own transaction: its refusal is its reason, never this request's error. */
function call(name, parameters) {
    ec.message.pushErrors()
    let out = null, error = null
    try {
        out = ec.service.sync().name(name).requireNewTransaction(true).parameters(parameters).call() || {}
        if (ec.message.hasError()) error = ec.message.getErrorsString()
    } catch (err) {
        error = String(err && err.message ? err.message : err)
    } finally {
        ec.message.clearErrors()
        ec.message.popErrors()
    }
    return {out: out || {}, error}
}

function nameOf(userId) {
    const row = userId ? find(ACCOUNT, {userId}).selectField("userId,userFullName,username").one() : null
    return row ? row.userFullName || row.username || row.userId : null
}

const phoneOk = v => /^\+?[0-9]{3,15}$/.test(v)
const cleanPhone = v => text(v).replace(/[\s().-]/g, "")
const emailOk = v => !v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)

function contactView(row) {
    return {key: row.contactKey, contactId: row.contactId, name: row.contactName, phone: row.phone, email: row.email || null,
        linkedUserId: row.linkedUserId || null, linkedName: row.linkedUserId ? nameOf(row.linkedUserId) : null}
}

function ownContacts() {
    return Array.from(find(CONTACT, {ownerUserId: me()}).orderBy("sequenceNum").list())
}

/** The armed share when it is still on, else null. */
function armedShare() {
    const arm = find(ARM, {ownerUserId: me()}).one()
    if (!arm || !arm.shareId) return null
    const share = find(SHARE, {shareId: arm.shareId}).one()
    if (!share || share.revokedDate != null || share.endedDate != null || millis(share.thruDate) <= Date.now()) return null
    return share
}

function webLink(path) {
    if (!path) return null
    const root = String(ec.web?.getWebappRootUrl("webroot", null, true, true) || "").replace(/\/+$/, "")
    return /^https?:\/\//.test(root) ? root + path : path
}

/** A new armed share: ongoing, exact, keeping its trail, one guest link and no reader yet. Its link is answered once. */
function arm() {
    const label = (nameOf(me()) || "MR Map user")
    const made = call("org.moqui.maps.LocationServices.create#Share", {audienceList: [{audienceTypeEnumId: "LsaLink"}],
        ongoing: true, precisionEnumId: "LspExact", keepTrail: true, label, purposeText: "SOS ready (no position until an SOS)"})
    if (made.error || !made.out.shareId) {
        ec.logger.warn("SOS: the armed share was not made: " + (made.error || made.out.reasonCode || "no share"))
        return {armed: false, reason: made.error || made.out.reasonCode || null}
    }
    const old = find(ARM, {ownerUserId: me()}).one()
    if (old) { old.shareId = made.out.shareId; old.armedDate = new Date(); old.update() }
    else ec.entity.makeValue(ARM).setAll({ownerUserId: me(), shareId: made.out.shareId, armedDate: new Date()}).create()
    return {armed: true, shareId: made.out.shareId, linkUrl: webLink(made.out.linkPath)}
}

function contacts() {
    if (!me()) return signedOut()
    const share = armedShare()
    return {status: 200, body: {contacts: ownContacts().map(contactView), maxContacts: MAX_CONTACTS,
        armed: share ? {shareId: share.shareId} : null, active: activeEvent()}}
}

/** The person's list, replaced: each checked, matched to an account, and SOS armed when it is not. */
function storeContacts(p) {
    if (!me()) return signedOut()
    let list
    try { list = JSON.parse(String(p.contacts || "[]")) } catch (_) { list = null }
    if (!Array.isArray(list)) return fail("badContacts", "Contacts could not be read.")
    if (list.length > MAX_CONTACTS) return fail("tooMany", `Add at most ${MAX_CONTACTS} emergency contacts.`)
    const clean = []
    for (const raw of list) {
        const name = text(raw && raw.name).slice(0, 100), phone = cleanPhone(raw && raw.phone), email = text(raw && raw.email).toLowerCase().slice(0, 200)
        const key = text(raw && raw.key).slice(0, 40) || ("c" + clean.length)
        if (!name) return fail("noName", "Each contact needs a name.")
        if (!phoneOk(phone)) return fail("badPhone", `Check the phone number of ${name}.`)
        if (!emailOk(email)) return fail("badEmail", `Check the email address of ${name}.`)
        let linkedUserId = text(raw && raw.linkedUserId) || null
        if (linkedUserId) {
            const account = find(ACCOUNT, {userId: linkedUserId}).selectField("userId,disabled").one()
            if (!account || account.disabled === "Y" || linkedUserId === me()) linkedUserId = null
        }
        if (!linkedUserId && email) {
            const typed = text(raw && raw.email)
            const matches = Array.from(find(ACCOUNT).condition("emailAddress", "in", Array.from(new Set([email, typed])))
                .selectField("userId,emailAddress,disabled").limit(3).list())
                .filter(a => a.disabled !== "Y" && a.userId !== me())
            if (matches.length === 1) linkedUserId = matches[0].userId
        }
        clean.push({key, name, phone, email: email || null, linkedUserId})
    }
    find(CONTACT, {ownerUserId: me()}).deleteAll()
    clean.forEach((c, i) => ec.entity.makeValue(CONTACT).setAll({ownerUserId: me(), contactKey: c.key, sequenceNum: i,
        contactName: c.name, phone: c.phone, email: c.email, linkedUserId: c.linkedUserId, createdDate: new Date()}).setSequencedIdPrimary().create())
    // the phone has no usable live link (a new phone, a reinstall, a server address set later): a new armed share,
    // never during an SOS, whose share its contacts are reading
    const current = armedShare()
    if (current && String(p.rearm) === "true" && !activeEvent()) {
        const stopped = call("org.moqui.maps.LocationServices.stop#Share", {shareId: current.shareId})
        if (stopped.error) ec.logger.warn("SOS: the old armed share was not stopped: " + stopped.error)
    }
    const armed = clean.length && !armedShare() ? arm() : null
    const share = armedShare()
    return {status: 200, body: {applied: true, contacts: ownContacts().map(contactView), maxContacts: MAX_CONTACTS,
        armed: share ? {shareId: share.shareId, linkUrl: armed && armed.linkUrl || null} : null,
        armReason: armed && !armed.armed ? armed.reason : null}}
}

function activeEvent() {
    const row = find(EVENT, {ownerUserId: me(), practice: "N"}).condition("endedDate", null).orderBy("-receivedDate").limit(1).one()
    return row ? {sosEventId: row.sosEventId, clientEventId: row.clientEventId, shareId: row.shareId || null} : null
}

function push(userIds, practice, ownerName, event, extra) {
    const ids = Array.from(new Set(userIds.filter(Boolean)))
    if (!ids.length) return
    const title = practice ? `TEST, not an emergency: ${ownerName} practices SOS` :
        event === "ended" ? `${ownerName} is safe: SOS ended` : `SOS from ${ownerName}`
    ec.makeNotificationMessage().topic("MapSos").userIds(ids).title(title).type(practice || event === "ended" ? "info" : "danger")
        .showAlert(true).alertNoAutoHide(!practice && event !== "ended").persistOnSend(true)
        .message(Object.assign({event, practice, ownerName}, extra || {})).send()
}

/** start#Sos: once per phone event. */
function start(p) {
    if (!me()) return signedOut()
    const clientEventId = text(p.clientEventId).slice(0, 60)
    if (!clientEventId) return fail("noEvent", "The SOS has no ID.")
    const practice = String(p.practice) === "true"
    const again = find(EVENT, {ownerUserId: me(), clientEventId}).one()
    if (again) return {status: 200, body: view(again)}
    const contactsAll = ownContacts()
    let chosen = contactsAll
    if (practice) {
        let keys = []
        try { keys = JSON.parse(String(p.keys || "[]")) } catch (_) {}
        chosen = contactsAll.filter(c => Array.isArray(keys) && keys.includes(c.contactKey))
    }
    const ownerName = nameOf(me()) || "MR Map user"
    const lat = num(p.latitude), lon = num(p.longitude)
    const event = ec.entity.makeValue(EVENT).setAll({ownerUserId: me(), clientEventId, practice: practice ? "Y" : "N",
        startedDate: new Date(millis(Number(p.startedAt) || null) || Date.now()), receivedDate: new Date(),
        latitude: lat, longitude: lon, accuracy: num(p.accuracy), batteryLevel: Number.isInteger(num(p.batteryLevel)) ? num(p.batteryLevel) : null})
        .setSequencedIdPrimary().create()
    const linked = chosen.map(c => c.linkedUserId).filter(Boolean)
    let linkUrl = null, reason = null
    if (!practice) {
        // the armed share, or a new one when it ended; its guests keep the link the phone already texted
        let share = armedShare()
        if (!share) { const armed = arm(); linkUrl = armed.linkUrl || null; share = armedShare(); if (!armed.armed) reason = armed.reason }
        if (share) {
            const have = new Set(Array.from(find(AUDIENCE, {shareId: share.shareId, audienceTypeEnumId: "LsaUser"}).condition("revokedDate", null).list()).map(r => r.userId))
            const add = Array.from(new Set(linked)).filter(id => !have.has(id)).map(userId => ({audienceTypeEnumId: "LsaUser", userId}))
            const changed = call("org.moqui.maps.LocationServices.update#Share", {shareId: share.shareId,
                addAudienceList: add.length ? add : null, purposeText: "SOS"})
            if (changed.error) { reason = changed.error; ec.logger.warn("SOS: the share was not changed: " + changed.error) }
            event.shareId = share.shareId
            event.update()
        }
    }
    for (const c of chosen) ec.entity.makeValue(DELIVERY).setAll({sosEventId: event.sosEventId, contactId: c.contactId,
        contactName: c.contactName, linkedUserId: c.linkedUserId || null, pushedDate: c.linkedUserId ? new Date() : null}).create()
    try { push(linked, practice, ownerName, "started", {shareId: event.shareId || null, sosEventId: event.sosEventId}) }
    catch (err) { ec.logger.warn("SOS: the push was not sent: " + (err && err.message)) }
    return {status: 200, body: Object.assign(view(event), {linkUrl, reason})}
}

/** The owner's view of an event: each contact's text state (as the phone said), push and seen. */
function view(event) {
    const share = event.shareId ? find(SHARE, {shareId: event.shareId}).one() : null
    const link = event.shareId ? find(AUDIENCE, {shareId: event.shareId, audienceTypeEnumId: "LsaLink"}).one() : null
    const linkSeen = link && millis(link.lastViewedDate) && millis(link.lastViewedDate) >= millis(event.startedDate) ? millis(link.lastViewedDate) : null
    const rows = Array.from(find(DELIVERY, {sosEventId: event.sosEventId}).list())
    const keyOf = {}
    for (const c of Array.from(find(CONTACT, {ownerUserId: event.ownerUserId}).list())) keyOf[c.contactId] = c.contactKey
    return {sosEventId: event.sosEventId, clientEventId: event.clientEventId, practice: event.practice === "Y",
        shareId: event.shareId || null, ended: event.endedDate != null, shareLive: !!share && share.revokedDate == null && share.endedDate == null,
        linkSeenDate: linkSeen,
        deliveries: rows.map(r => ({contactId: r.contactId, key: keyOf[r.contactId] || null, name: r.contactName,
            account: !!r.linkedUserId, pushed: r.pushedDate != null, seenDate: millis(r.seenDate), textState: r.textState || null}))}
}

function ownEvent(p) {
    const id = text(p.sosEventId), client = text(p.clientEventId)
    if (id) return find(EVENT, {sosEventId: id, ownerUserId: me()}).one()
    if (client) return find(EVENT, {clientEventId: client, ownerUserId: me()}).one()
    return null
}

/** status#Sos: the event, with the text states the phone sends (texts: {key: state}). */
function status(p) {
    if (!me()) return signedOut()
    const event = ownEvent(p)
    if (!event) return fail("notFound", "That SOS is not on this server.", 404)
    let texts = null
    try { texts = p.texts ? JSON.parse(String(p.texts)) : null } catch (_) {}
    if (texts && typeof texts === "object") {
        const byKey = {}
        for (const c of Array.from(find(CONTACT, {ownerUserId: me()}).list())) byKey[c.contactKey] = c.contactId
        for (const [key, state] of Object.entries(texts)) {
            if (!["queued", "sent", "failed", "delivered", "composer"].includes(state) || !byKey[key]) continue
            const row = find(DELIVERY, {sosEventId: event.sosEventId, contactId: byKey[key]}).one()
            if (row && row.textState !== state && row.textState !== "delivered") { row.textState = state; row.textDate = new Date(); row.update() }
        }
    }
    return {status: 200, body: view(event)}
}

/** end#Sos: the share stops, each linked contact is told. The next save or start arms again. */
function end(p) {
    if (!me()) return signedOut()
    const event = ownEvent(p)
    if (!event) return fail("notFound", "That SOS is not on this server.", 404)
    if (event.endedDate == null) {
        event.endedDate = new Date()
        event.update()
        if (event.shareId && event.practice !== "Y") {
            const stopped = call("org.moqui.maps.LocationServices.stop#Share", {shareId: event.shareId})
            if (stopped.error) ec.logger.warn("SOS: the share was not stopped: " + stopped.error)
            const arm = find(ARM, {ownerUserId: me()}).one()
            if (arm && arm.shareId === event.shareId) arm.delete()
            const linked = Array.from(find(DELIVERY, {sosEventId: event.sosEventId}).list()).map(r => r.linkedUserId).filter(Boolean)
            try { push(linked, false, nameOf(me()) || "MR Map user", "ended", {sosEventId: event.sosEventId}) }
            catch (err) { ec.logger.warn("SOS: the end push was not sent: " + (err && err.message)) }
        }
    }
    const share = event.practice === "Y" ? null : armedShare()
    const armed = !share && ownContacts().length && event.practice !== "Y" ? arm() : null
    return {status: 200, body: Object.assign(view(event), {armed: armed && armed.armed ? {shareId: armed.shareId, linkUrl: armed.linkUrl} : null})}
}

/** seen#Sos: a linked contact opened the SOS share. Nothing else of the event is answered. */
function seen(p) {
    if (!me()) return signedOut()
    const shareId = text(p.shareId)
    const events = Array.from(find(EVENT, {shareId}).condition("endedDate", null).list())
    let marked = 0
    for (const event of events) {
        const row = find(DELIVERY, {sosEventId: event.sosEventId, linkedUserId: me()}).one()
        if (row && row.seenDate == null) { row.seenDate = new Date(); row.update(); marked++ }
    }
    return {status: 200, body: {applied: true, marked}}
}

/** incoming#Sos: the SOS shares that reached the caller as a linked contact, so their list can mark them. */
function incoming() {
    if (!me()) return signedOut()
    const rows = Array.from(find(DELIVERY, {linkedUserId: me()}).list())
    const out = []
    for (const r of rows) {
        const event = find(EVENT, {sosEventId: r.sosEventId}).one()
        if (!event || event.endedDate != null) continue
        out.push({shareId: event.shareId || null, practice: event.practice === "Y", ownerName: nameOf(event.ownerUserId),
            startedDate: millis(event.startedDate), seen: r.seenDate != null})
    }
    return {status: 200, body: {sos: out}}
}

const operations = {contacts, storeContacts, start, status, end, seen, incoming}
;({
    execute: (op, parameters) => {
        if (!Object.hasOwn(operations, op)) throw new Error("Unknown SOS operation " + op)
        return operations[op](parameters || {})
    }
})
