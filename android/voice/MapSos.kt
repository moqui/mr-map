package org.moqui.mobile

import android.Manifest
import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.VibrationEffect
import android.os.Vibrator
import android.provider.ContactsContract
import android.telephony.SmsManager
import android.telephony.SmsMessage
import android.telephony.TelephonyManager
import android.util.Log
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.webkit.WebView
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.result.contract.ActivityResultContracts
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebViewCompat
import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale

private const val TAG = "MapSos"
private const val SOS_ORIGIN = "http://moqui-shell.localhost"

/**
 * SOS on the phone (plans/plan.md 2.1, plans/initial-design.md §5.5). The texts go from here, with no data and no
 * server: [SosService] takes a fix, words the text and sends it to each contact by SmsManager when the person allowed
 * texts (SEND_SMS), or opens the composer with every number. It keeps each text's state (queued, sent, failed,
 * delivered with the network's delivery report only), retries a failed one, and sends an update every few minutes
 * when the person chose that. The page asks the server for the rest (the share, pushes, guest links).
 *
 * An SOS starts only from the native hold screen ([SosHold]): the person holds the button down for 3 s, with a
 * countdown and Cancel. A short tap sends nothing. The location notification's SOS button opens the same screen,
 * also over the lock screen.
 */
internal class MapSos(private val activity: MainActivity) {
    private val main = Handler(Looper.getMainLooper())
    private val askSms = activity.registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        SosControl.send(JSONObject().put("type", "sms-permission").put("granted", granted))
    }
    private val pick = activity.registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val uri = result.data?.data
        val out = JSONObject().put("type", "picked")
        if (result.resultCode == Activity.RESULT_OK && uri != null) {
            runCatching {
                activity.contentResolver.query(uri, arrayOf(ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME,
                    ContactsContract.CommonDataKinds.Phone.NUMBER), null, null, null)?.use { c ->
                    if (c.moveToFirst()) out.put("name", c.getString(0) ?: "").put("phone", c.getString(1) ?: "")
                }
            }.onFailure { Log.w(TAG, "Contact not read: " + it.javaClass.simpleName) }
        }
        SosControl.send(out)
    }

    fun attach(view: WebView) {
        SosControl.activity = activity
        activity.addOnNewIntentListener { intent -> opened(intent) }
        WebViewCompat.addWebMessageListener(view, "mapSos", setOf(SOS_ORIGIN)) { _, msg, _, top, reply ->
            if (!top) return@addWebMessageListener
            val m = runCatching { JSONObject(msg.data.orEmpty().take(200_000)) }.getOrNull() ?: return@addWebMessageListener
            SosControl.listener = reply
            handle(m)
        }
        clock(view)
        // an SOS still on after Android or the person stopped the app: its service sends again (updates, retries)
        if (SosStore.run(activity)?.let { !it.has("endedAt") || it.optBoolean("safe") } == true) SosService.poke(activity, "resume")
        main.post { opened(activity.intent) }
    }

    /** The phone's 12- or 24-hour clock for the page, set before its scripts run and again on each resume. */
    private fun clock(view: WebView) {
        val h24 = android.text.format.DateFormat.is24HourFormat(activity)
        val script = "window.mapClock={h24:$h24};"
        runCatching {
            if (androidx.webkit.WebViewFeature.isFeatureSupported(androidx.webkit.WebViewFeature.DOCUMENT_START_SCRIPT))
                WebViewCompat.addDocumentStartJavaScript(view, script, setOf(SOS_ORIGIN))
        }
        activity.lifecycle.addObserver(object : androidx.lifecycle.DefaultLifecycleObserver {
            override fun onResume(owner: androidx.lifecycle.LifecycleOwner) {
                val now = android.text.format.DateFormat.is24HourFormat(activity)
                view.evaluateJavascript("window.mapClock={h24:$now};", null)
            }
        })
    }

    /** The notification's SOS button: the hold screen, over the lock screen. */
    private fun opened(intent: Intent?) {
        if (intent?.action != LocationShare.ACTION_EXTRA) return
        intent.action = Intent.ACTION_MAIN
        activity.showOverLock(true)
        hold(false, null) { activity.showOverLock(false) }
    }

    private fun hold(practice: Boolean, keys: JSONArray?, after: () -> Unit = {}) {
        if (SosStore.active(activity) && !practice) {
            SosControl.send(JSONObject().put("type", "status").put("run", SosStore.run(activity)))
            after(); return
        }
        SosHold.show(activity, practice) { held ->
            after()
            if (!held) { SosControl.send(JSONObject().put("type", "hold-cancelled").put("practice", practice)); return@show }
            val run = SosRun.start(activity, practice, keys)
            if (run == null) SosControl.send(JSONObject().put("type", "error").put("message", "Add an emergency contact first."))
            else SosControl.send(JSONObject().put("type", "held").put("practice", practice).put("run", run))
        }
    }

    private fun handle(m: JSONObject) {
        when (m.optString("type")) {
            "status" -> SosControl.send(status())
            "config" -> { m.optJSONObject("config")?.let { SosStore.config(activity, it) }; SosControl.send(status()) }
            "ask-sms" -> askSms.launch(Manifest.permission.SEND_SMS)
            "pick" -> runCatching { pick.launch(Intent(Intent.ACTION_PICK, ContactsContract.CommonDataKinds.Phone.CONTENT_URI)) }
                .onFailure { SosControl.send(JSONObject().put("type", "picked").put("error", "No contacts app")) }
            "hold" -> hold(m.optBoolean("practice"), m.optJSONArray("keys"))
            "end" -> { SosRun.end(activity, m.optBoolean("safe", true)); SosControl.send(status()) }
            "forget" -> { SosStore.forget(activity); SosControl.send(status()) }
            "resend" -> { SosService.poke(activity, "resend"); SosControl.send(status()) }
            "compose" -> SosRun.compose(activity)
            "text-position" -> PositionText.ask(activity, m)
            "dial" -> dial()
            "settings" -> runCatching {
                activity.startActivity(Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.fromParts("package", activity.packageName, null)))
            }
        }
    }

    private fun status() = JSONObject().put("type", "status")
        .put("run", SosStore.run(activity) ?: JSONObject.NULL)
        .put("sms", SosRun.canText(activity))
        .put("telephony", activity.packageManager.hasSystemFeature(PackageManager.FEATURE_TELEPHONY_MESSAGING))
        .put("emergency", SosRun.emergencyNumber(activity))
        .put("battery", SosRun.battery(activity) ?: JSONObject.NULL)
        .put("airplane", android.provider.Settings.Global.getInt(activity.contentResolver, android.provider.Settings.Global.AIRPLANE_MODE_ON, 0) == 1)
        .put("h24", android.text.format.DateFormat.is24HourFormat(activity))

    private fun dial() {
        val number = SosRun.emergencyNumber(activity)
        runCatching { activity.startActivity(Intent(Intent.ACTION_DIAL, Uri.parse("tel:$number"))) }
            .onFailure { SosControl.send(JSONObject().put("type", "error").put("message", "No phone app. Call $number.")) }
    }
}

internal object SosControl {
    @Volatile var listener: JavaScriptReplyProxy? = null
    @Volatile var activity: MainActivity? = null
    private val main = Handler(Looper.getMainLooper())
    fun send(value: JSONObject) { main.post { runCatching { listener?.postMessage(value.toString()) } } }
}

/** The SOS settings and the current run, in this app's own storage (the page keeps its copy too). */
internal object SosStore {
    private const val PREFS = "map-sos"
    private fun prefs(c: Context) = c.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    fun config(c: Context): JSONObject = runCatching { JSONObject(prefs(c).getString("config", "{}")!!) }.getOrElse { JSONObject() }
    fun config(c: Context, value: JSONObject) { prefs(c).edit().putString("config", value.toString()).apply() }
    @Synchronized fun run(c: Context): JSONObject? = prefs(c).getString("run", null)?.let { runCatching { JSONObject(it) }.getOrNull() }
    @Synchronized fun save(c: Context, run: JSONObject) { prefs(c).edit().putString("run", run.toString()).commit() }
    fun active(c: Context) = run(c)?.let { !it.optBoolean("practice") && !it.has("endedAt") } == true
    fun forget(c: Context) { if (run(c)?.has("endedAt") != false) prefs(c).edit().remove("run").apply() }
    /** One text's state: queued, sent, failed, delivered (the network's report only), with when and why. */
    @Synchronized fun state(c: Context, batch: String, key: String, state: String, code: Int = 0, kind: String = "sos") {
        val run = run(c) ?: return
        if (run.optString("batch") != batch) return
        val states = run.optJSONObject(if (kind == "safe") "safeStates" else "states") ?: JSONObject()
        val old = states.optJSONObject(key) ?: JSONObject()
        // delivered stays: a late "sent" never takes it back
        if (old.optString("state") == "delivered" && state != "delivered") return
        old.put("state", state).put("at", System.currentTimeMillis())
        if (code != 0) old.put("code", code)
        if (state == "failed") old.put("tries", old.optInt("tries") + 1)
        states.put(key, old)
        run.put(if (kind == "safe") "safeStates" else "states", states)
        save(c, run)
        SosControl.send(JSONObject().put("type", "sms").put("key", key).put("state", state).put("kind", kind).put("run", run))
    }
}

/** Starting and ending an SOS, the texts' words and the phone facts they use. */
internal object SosRun {
    fun canText(c: Context) = c.checkSelfPermission(Manifest.permission.SEND_SMS) == PackageManager.PERMISSION_GRANTED &&
        c.packageManager.hasSystemFeature(PackageManager.FEATURE_TELEPHONY_MESSAGING)

    /** The run for every contact (an SOS) or the chosen ones (practice); null with no contact. */
    fun start(c: Context, practice: Boolean, keys: JSONArray?): JSONObject? {
        val config = SosStore.config(c)
        val all = config.optJSONArray("contacts") ?: JSONArray()
        val wanted = keys?.let { k -> (0 until k.length()).map { k.optString(it) }.toSet() }
        val chosen = JSONArray()
        for (i in 0 until all.length()) {
            val one = all.optJSONObject(i) ?: continue
            if (one.optString("phone").isBlank()) continue
            if (wanted == null || one.optString("key") in wanted) chosen.put(one)
        }
        if (chosen.length() == 0) return null
        val now = System.currentTimeMillis()
        val run = JSONObject().put("batch", "sos-$now").put("practice", practice).put("startedAt", now)
            .put("contacts", chosen).put("states", JSONObject()).put("mode", if (canText(c)) "sms" else "composer")
            .put("repeatMinutes", if (practice) 0 else config.optInt("repeatMinutes", 0))
        for (i in 0 until chosen.length()) run.getJSONObject("states").put(chosen.getJSONObject(i).optString("key"),
            JSONObject().put("state", "queued").put("at", now))
        SosStore.save(c, run)
        // the share the page starts for this SOS needs no second question: the hold was the person's act
        if (!practice) config.optString("account").takeIf { it.isNotBlank() }?.let { LocationShare.consentHeld(it, now + 12 * 3_600_000L) }
        SosService.poke(c, "start")
        Log.i(TAG, "SOS ${run.optString("batch")} started for ${chosen.length()} contacts, practice=$practice, mode=${run.optString("mode")}")
        return run
    }

    fun end(c: Context, safe: Boolean) {
        val run = SosStore.run(c) ?: return
        if (run.has("endedAt")) return
        run.put("endedAt", System.currentTimeMillis()).put("safe", safe && !run.optBoolean("practice"))
        if (run.optBoolean("safe")) {
            val states = JSONObject()
            val contacts = run.optJSONArray("contacts") ?: JSONArray()
            for (i in 0 until contacts.length()) states.put(contacts.getJSONObject(i).optString("key"),
                JSONObject().put("state", "queued").put("at", System.currentTimeMillis()))
            run.put("safeStates", states)
        }
        SosStore.save(c, run)
        SosStore.config(c).optString("account").takeIf { it.isNotBlank() }?.let { LocationShare.consentEnd(it) }
        SosService.poke(c, "end")
    }

    /** No SEND_SMS: the composer, with every number and the text, from the app in front. The person taps Send. */
    fun compose(c: Context) {
        val run = SosStore.run(c) ?: return
        val text = if (run.has("endedAt") && run.optBoolean("safe")) run.optString("safeText") else run.optString("text")
        if (text.isBlank()) return
        val contacts = run.optJSONArray("contacts") ?: return
        val numbers = (0 until contacts.length()).map { contacts.getJSONObject(it).optString("phone") }.filter { it.isNotBlank() }
        val activity = SosControl.activity ?: return
        val separator = if (Build.MANUFACTURER.equals("samsung", true)) "," else ";"
        val intent = Intent(Intent.ACTION_SENDTO, Uri.parse("smsto:" + numbers.joinToString(separator) { Uri.encode(it) }))
            .putExtra("sms_body", text)
        activity.runOnUiThread {
            runCatching { activity.startActivity(intent) }
                .onFailure { SosControl.send(JSONObject().put("type", "error").put("message", "No text message app on this phone.")) }
        }
        run.put("composerAt", System.currentTimeMillis())
        SosStore.save(c, run)
    }

    fun battery(c: Context): Int? = runCatching {
        (c.getSystemService(Context.BATTERY_SERVICE) as android.os.BatteryManager)
            .getIntProperty(android.os.BatteryManager.BATTERY_PROPERTY_CAPACITY).takeIf { it in 0..100 }
    }.getOrNull()

    /** The local emergency number by the network's (else the SIM's) country; 112 where none is known. */
    fun emergencyNumber(c: Context): String {
        val tm = c.getSystemService(Context.TELEPHONY_SERVICE) as? TelephonyManager
        val country = (tm?.networkCountryIso?.takeIf { it.isNotBlank() } ?: tm?.simCountryIso ?: "").uppercase(Locale.ROOT)
        return EMERGENCY[country] ?: "112"
    }

    /** Countries whose main number is not 112 (112 also works on most GSM networks). */
    private val EMERGENCY = mapOf(
        "US" to "911", "CA" to "911", "MX" to "911", "PR" to "911", "GU" to "911", "VI" to "911", "AS" to "911",
        "AR" to "911", "UY" to "911", "PY" to "911", "PE" to "911", "EC" to "911", "VE" to "911", "PA" to "911",
        "CR" to "911", "SV" to "911", "GT" to "911", "HN" to "911", "NI" to "911", "DO" to "911", "JM" to "911",
        "BS" to "911", "BB" to "911", "BZ" to "911", "PH" to "911", "CO" to "123", "BR" to "190", "CL" to "131",
        "GB" to "999", "IE" to "112", "HK" to "999", "MY" to "999", "SG" to "999", "AU" to "000", "NZ" to "111",
        "JP" to "119", "KR" to "119", "CN" to "110", "TW" to "110"
    )

    private fun clock(c: Context, ms: Long) = android.text.format.DateFormat.getTimeFormat(c).format(java.util.Date(ms))
    private fun f(v: Double) = String.format(Locale.ROOT, "%.5f", v)

    /** The text: plain ASCII, so a long one stays in fewer parts. */
    fun words(c: Context, run: JSONObject, fix: Location?, update: Boolean): String {
        val config = SosStore.config(c)
        val name = config.optString("name").ifBlank { "MR Map user" }.take(60)
        val now = System.currentTimeMillis()
        val head = when {
            run.optBoolean("practice") -> "TEST, not an emergency. SOS practice from $name"
            update -> "SOS update from $name"
            else -> "SOS from $name"
        }
        val where = if (fix == null) "position not known yet, updates follow" else {
            val age = (now - fix.time) / 60000
            val acc = if (fix.hasAccuracy()) " accuracy ${Math.round(fix.accuracy)} m" else ""
            "https://www.openstreetmap.org/?mlat=${f(fix.latitude)}&mlon=${f(fix.longitude)}#map=17/${f(fix.latitude)}/${f(fix.longitude)} " +
                "(${f(fix.latitude)},${f(fix.longitude)}$acc" + (if (age >= 2) ", from $age min before" else "") + ")"
        }
        val battery = battery(c)?.let { ", battery $it%" } ?: ""
        val link = config.optString("link").takeIf { it.startsWith("https://") && !run.optBoolean("practice") }?.let { " Live: $it" } ?: ""
        return "$head: $where at ${clock(c, fix?.time ?: now)}$battery.$link"
    }

    fun safeWords(c: Context): String {
        val name = SosStore.config(c).optString("name").ifBlank { "MR Map user" }.take(60)
        return "I am safe. $name ended the SOS at ${clock(c, System.currentTimeMillis())}."
    }
}

/**
 * The SOS while it runs: a foreground service of type location (started from the app in front, by the hold), so it
 * reads fixes with the screen locked. It sends the texts, retries failed ones every 30 s, sends the updates, and the
 * "I am safe" texts at the end.
 */
class SosService : Service(), LocationListener {
    companion object {
        private const val CHANNEL = "map-sos"
        private const val NOTE = 7411
        const val RETRY_MS = 30_000L
        const val MAX_TRIES = 40
        @Volatile var instance: SosService? = null
        fun poke(c: Context, action: String) {
            val intent = Intent(c, SosService::class.java).setAction(action)
            try {
                if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(intent) else c.startService(intent)
            } catch (e: Exception) {
                Log.w(TAG, "SOS service did not start: " + e.javaClass.simpleName)
                // in front, the texts still go from here
                instance?.act(action) ?: Handler(Looper.getMainLooper()).post { SosService.direct(c, action) }
            }
        }
        /** No service (Android refused it): one pass of the texts from the app process. */
        fun direct(c: Context, action: String) {
            val run = SosStore.run(c) ?: return
            val fix = SosService.lastKnown(c)
            if (action == "start") {
                run.put("text", SosRun.words(c, run, fix, false)); fix?.let { run.put("fix", fixJson(it)) }
                SosStore.save(c, run); Texts.sendAll(c, run, "sos")
            } else if (action == "end" && run.optBoolean("safe")) {
                run.put("safeText", SosRun.safeWords(c)); SosStore.save(c, run); Texts.sendAll(c, run, "safe")
            }
        }
        fun fixJson(l: Location) = JSONObject().put("latitude", l.latitude).put("longitude", l.longitude)
            .put("accuracy", if (l.hasAccuracy()) l.accuracy.toDouble() else JSONObject.NULL).put("time", l.time)
        @android.annotation.SuppressLint("MissingPermission")
        fun lastKnown(c: Context): Location? {
            val lm = c.getSystemService(Context.LOCATION_SERVICE) as? LocationManager ?: return null
            return runCatching {
                listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER, "fused")
                    .mapNotNull { p -> runCatching { lm.getLastKnownLocation(p) }.getOrNull() }.maxByOrNull { it.time }
            }.getOrNull()
        }
    }

    private val main = Handler(Looper.getMainLooper())
    private var fix: Location? = null
    private var listening = false
    private var firstSent = false
    private var safeSent = false
    private val repeat = Runnable { update() }
    private val retry = Runnable { resend() }
    private val firstTimeout = Runnable { first() }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        instance = this
        val nm = getSystemService(NotificationManager::class.java)
        if (nm?.getNotificationChannel(CHANNEL) == null)
            nm?.createNotificationChannel(NotificationChannel(CHANNEL, "SOS", NotificationManager.IMPORTANCE_HIGH))
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        foreground()
        act(intent?.action ?: "resume")
        return START_STICKY
    }

    private fun foreground() {
        val run = SosStore.run(this)
        val open = packageManager.getLaunchIntentForPackage(packageName)?.let {
            PendingIntent.getActivity(this, 11, it, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        }
        val count = run?.optJSONArray("contacts")?.length() ?: 0
        val text = when {
            run == null -> "SOS"
            run.has("endedAt") -> "Ending the SOS"
            run.optBoolean("practice") -> "SOS practice: test texts to $count contacts"
            else -> "SOS on: texts to $count contacts. Open MR Map to see who got it, or to say you are safe."
        }
        val n: Notification = Notification.Builder(this, CHANNEL)
            .setSmallIcon(android.R.drawable.ic_dialog_alert)
            .setContentTitle(if (run?.optBoolean("practice") == true) "SOS practice" else "SOS on")
            .setContentText(text).setStyle(Notification.BigTextStyle().bigText(text))
            .setOngoing(true).setCategory(Notification.CATEGORY_ALARM)
            .apply { if (open != null) setContentIntent(open) }
            .build()
        try {
            if (Build.VERSION.SDK_INT >= 29 && hasLocation()) startForeground(NOTE, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION)
            else if (Build.VERSION.SDK_INT >= 34) startForeground(NOTE, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SHORT_SERVICE)
            else startForeground(NOTE, n)
        } catch (e: Exception) {
            Log.w(TAG, "SOS notification not in front: " + e.javaClass.simpleName)
        }
    }

    private fun hasLocation() = checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
        checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED

    fun act(action: String) {
        val run = SosStore.run(this) ?: return finish()
        when (action) {
            "start" -> { firstSent = false; safeSent = false; listen(); fix = fix ?: lastKnown(this)?.takeIf { fresh(it) }
                main.removeCallbacks(firstTimeout)
                if (fix != null && fix!!.hasAccuracy() && fix!!.accuracy <= 50 && fresh(fix!!)) first() else main.postDelayed(firstTimeout, 8_000) }
            "end" -> end()
            "resend" -> resend(force = true)
            else -> when {
                !run.has("endedAt") -> { listen(); if (!run.has("text")) act("start") else schedule(run) }
                // ended, with "I am safe" texts not sent yet: only those, never again the ones that went
                pending(run) -> { safeSent = true; main.removeCallbacks(retry); main.postDelayed(retry, 1000) }
                else -> finish()
            }
        }
    }

    private fun fresh(l: Location) = System.currentTimeMillis() - l.time < 120_000

    @android.annotation.SuppressLint("MissingPermission")
    private fun listen() {
        if (listening || !hasLocation()) return
        val lm = getSystemService(Context.LOCATION_SERVICE) as? LocationManager ?: return
        for (p in listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER)) runCatching {
            if (lm.isProviderEnabled(p)) { lm.requestLocationUpdates(p, 10_000L, 0f, this, Looper.getMainLooper()); listening = true }
        }
    }

    override fun onLocationChanged(location: Location) {
        if (fix == null || location.time >= fix!!.time) fix = location
        if (!firstSent && location.hasAccuracy() && location.accuracy <= 50) { main.removeCallbacks(firstTimeout); first() }
    }
    override fun onProviderEnabled(provider: String) {}
    override fun onProviderDisabled(provider: String) {}
    @Deprecated("Deprecated in Java") override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {}

    /** The first texts: with the best fix of the first 8 s, or the last known one, or none. */
    private fun first() {
        if (firstSent) return
        firstSent = true
        val run = SosStore.run(this) ?: return finish()
        val best = fix ?: lastKnown(this)
        run.put("text", SosRun.words(this, run, best, false))
        best?.let { run.put("fix", fixJson(it)) }
        run.put("battery", SosRun.battery(this) ?: JSONObject.NULL)
        SosStore.save(this, run)
        SosControl.send(JSONObject().put("type", "fix").put("run", run))
        if (run.optString("mode") == "sms" && SosRun.canText(this)) Texts.sendAll(this, run, "sos")
        else SosRun.compose(this)
        schedule(run)
        if (run.optBoolean("practice")) main.postDelayed({ if (SosStore.run(this)?.optString("batch") == run.optString("batch")) settleAndStop() }, 120_000)
    }

    private fun schedule(run: JSONObject) {
        main.removeCallbacks(repeat)
        val minutes = run.optInt("repeatMinutes")
        if (minutes > 0 && !run.optBoolean("practice") && !run.has("endedAt")) main.postDelayed(repeat, minutes * 60_000L)
        main.removeCallbacks(retry)
        main.postDelayed(retry, RETRY_MS)
    }

    private fun update() {
        val run = SosStore.run(this) ?: return finish()
        if (run.has("endedAt")) return
        val text = SosRun.words(this, run, fix ?: lastKnown(this), true)
        if (SosRun.canText(this)) Texts.sendText(this, run, text, "update")
        run.put("updates", run.optInt("updates") + 1).put("lastUpdateAt", System.currentTimeMillis())
        fix?.let { run.put("fix", fixJson(it)) }
        SosStore.save(this, run)
        SosControl.send(JSONObject().put("type", "update").put("run", run))
        schedule(run)
    }

    /** Each failed text again, every 30 s, at most 40 times (20 min): a phone with no signal sends when it comes back. */
    private fun resend(force: Boolean = false) {
        val run = SosStore.run(this) ?: return finish()
        if (!SosRun.canText(this)) return
        for (kind in listOf("sos", "safe")) {
            val states = run.optJSONObject(if (kind == "safe") "safeStates" else "states") ?: continue
            val text = run.optString(if (kind == "safe") "safeText" else "text")
            if (text.isBlank()) continue
            for (key in states.keys().asSequence().toList()) {
                val s = states.getJSONObject(key)
                if (s.optString("state") == "failed" && (force || s.optInt("tries") < MAX_TRIES)) Texts.sendOne(this, run, key, text, kind)
            }
        }
        if (run.has("endedAt") && !pending(run)) return settleAndStop()
        main.removeCallbacks(retry)
        main.postDelayed(retry, RETRY_MS)
    }

    private fun pending(run: JSONObject): Boolean {
        val states = run.optJSONObject(if (run.has("endedAt") && run.optBoolean("safe")) "safeStates" else "states") ?: return false
        return states.keys().asSequence().any { states.getJSONObject(it).optString("state").let { s -> s == "queued" || (s == "failed") } }
    }

    private fun end() {
        main.removeCallbacks(repeat)
        main.removeCallbacks(firstTimeout)
        val run = SosStore.run(this) ?: return finish()
        if (run.optBoolean("safe") && !safeSent) {
            safeSent = true
            run.put("safeText", SosRun.safeWords(this))
            SosStore.save(this, run)
            if (SosRun.canText(this)) Texts.sendAll(this, run, "safe") else SosRun.compose(this)
            foreground()
            main.removeCallbacks(retry)
            main.postDelayed(retry, RETRY_MS)
            // the service ends once the safe texts went, or after their retries
            main.postDelayed({ settleAndStop() }, MAX_TRIES * RETRY_MS)
        } else settleAndStop()
    }

    private fun settleAndStop() {
        main.removeCallbacksAndMessages(null)
        finish()
    }

    private fun finish() {
        runCatching { (getSystemService(Context.LOCATION_SERVICE) as LocationManager).removeUpdates(this) }
        listening = false
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    override fun onDestroy() {
        instance = null
        main.removeCallbacksAndMessages(null)
        runCatching { (getSystemService(Context.LOCATION_SERVICE) as LocationManager).removeUpdates(this) }
        super.onDestroy()
    }
}

/** SmsManager sends, with a sent and a delivery report per part to [SosSms]. */
internal object Texts {
    fun sendAll(c: Context, run: JSONObject, kind: String) {
        val text = run.optString(if (kind == "safe") "safeText" else "text")
        val contacts = run.optJSONArray("contacts") ?: return
        for (i in 0 until contacts.length()) sendOne(c, run, contacts.getJSONObject(i).optString("key"), text, kind)
    }

    /** An update: to every contact, its states not kept (the first text's states stay what the person sees). */
    fun sendText(c: Context, run: JSONObject, text: String, kind: String) {
        val contacts = run.optJSONArray("contacts") ?: return
        for (i in 0 until contacts.length()) {
            val one = contacts.getJSONObject(i)
            send(c, run.optString("batch"), one.optString("key"), one.optString("phone"), text, kind)
        }
    }

    fun sendOne(c: Context, run: JSONObject, key: String, text: String, kind: String) {
        val contacts = run.optJSONArray("contacts") ?: return
        val one = (0 until contacts.length()).map { contacts.getJSONObject(it) }.firstOrNull { it.optString("key") == key } ?: return
        SosStore.state(c, run.optString("batch"), key, "queued", 0, kind)
        if (!send(c, run.optString("batch"), key, one.optString("phone"), text, kind)) SosStore.state(c, run.optString("batch"), key, "failed", -1, kind)
    }

    fun send(c: Context, batch: String, key: String, phone: String, text: String, kind: String): Boolean = try {
        val sms = if (Build.VERSION.SDK_INT >= 31) c.getSystemService(SmsManager::class.java) else @Suppress("DEPRECATION") SmsManager.getDefault()
        val parts = sms.divideMessage(text)
        val sent = ArrayList<PendingIntent>()
        val delivered = ArrayList<PendingIntent>()
        for (i in parts.indices) {
            sent.add(report(c, "sent", batch, key, kind, i, parts.size))
            delivered.add(report(c, "delivered", batch, key, kind, i, parts.size))
        }
        sms.sendMultipartTextMessage(phone, null, parts, sent, delivered)
        Log.i(TAG, "SOS text ($kind) to contact $key: ${parts.size} parts")
        true
    } catch (e: Exception) {
        Log.w(TAG, "SOS text ($kind) to contact $key not sent: " + e.javaClass.simpleName)
        false
    }

    private var code = 1000
    private fun report(c: Context, what: String, batch: String, key: String, kind: String, part: Int, parts: Int): PendingIntent {
        val intent = Intent(c, SosSms::class.java).setAction("org.moqui.map.SOS_$what".uppercase(Locale.ROOT))
            .putExtra("batch", batch).putExtra("key", key).putExtra("kind", kind).putExtra("part", part).putExtra("parts", parts)
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or (if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0)
        return PendingIntent.getBroadcast(c, synchronized(this) { code++ }, intent, flags)
    }
}

/**
 * "Text my position" (plans/plan.md 2.2): one text, worded by the page, to the people the person picked. The page
 * cannot send by itself: with SEND_SMS this phone asks first in its own dialog (names, numbers and the words), else the
 * message app opens and the person taps Send there. The same SmsManager path and reports as SOS, kind "position".
 */
internal object PositionText {
    private val PHONE = Regex("^\\+?[0-9]{3,15}$")
    private const val MAX = 10

    fun ask(activity: MainActivity, m: JSONObject) {
        val batch = m.optString("batch").takeIf { it.matches(Regex("^pos-[0-9]{1,16}$")) } ?: return
        // printable ASCII only, at most 4 SMS parts: the page words it so
        val text = m.optString("text").filter { it in ' '..'~' }.take(600)
        val list = m.optJSONArray("contacts") ?: JSONArray()
        val people = (0 until minOf(list.length(), MAX)).mapNotNull { i ->
            val one = list.optJSONObject(i) ?: return@mapNotNull null
            val phone = one.optString("phone").replace(Regex("[\\s().-]"), "")
            if (!phone.matches(PHONE)) null else Triple(one.optString("key").take(40), one.optString("name").take(100), phone)
        }
        if (text.isBlank() || people.isEmpty()) {
            SosControl.send(JSONObject().put("type", "error").put("message", "Pick someone with a phone number.")); return
        }
        val keys = JSONArray(people.map { it.first })
        if (!SosRun.canText(activity)) {
            val separator = if (Build.MANUFACTURER.equals("samsung", true)) "," else ";"
            val intent = Intent(Intent.ACTION_SENDTO, Uri.parse("smsto:" + people.joinToString(separator) { Uri.encode(it.third) }))
                .putExtra("sms_body", text)
            runCatching { activity.startActivity(intent) }
                .onSuccess { SosControl.send(JSONObject().put("type", "position").put("batch", batch).put("state", "composer").put("keys", keys)) }
                .onFailure { SosControl.send(JSONObject().put("type", "error").put("message", "No text message app on this phone.")) }
            return
        }
        val who = people.joinToString("\n") { "${it.second.ifBlank { it.third }} · ${it.third}" }
        var answered = false
        val answer = { send: Boolean ->
            if (!answered) {
                answered = true
                if (!send) SosControl.send(JSONObject().put("type", "position").put("batch", batch).put("state", "cancelled"))
                else {
                    SosControl.send(JSONObject().put("type", "position").put("batch", batch).put("state", "sending").put("keys", keys))
                    for ((key, _, phone) in people) {
                        if (!Texts.send(activity, batch, key, phone, text, "position")) state(batch, key, "failed", -1)
                    }
                    Log.i(TAG, "Position text $batch to ${people.size} people")
                }
            }
        }
        val dialog = android.app.AlertDialog.Builder(activity)
            .setTitle("Text your position?")
            .setMessage("To:\n$who\n\n$text")
            .setPositiveButton("Send") { _, _ -> answer(true) }
            .setNegativeButton("Cancel") { _, _ -> answer(false) }
            .setOnDismissListener { answer(false) }
            .create()
        dialog.show()
        dialog.window?.let { if (Build.VERSION.SDK_INT >= 31) it.setHideOverlayWindows(true) }
        dialog.getButton(android.app.AlertDialog.BUTTON_POSITIVE)?.filterTouchesWhenObscured = true
    }

    fun state(batch: String, key: String, state: String, code: Int) {
        SosControl.send(JSONObject().put("type", "position-sms").put("batch", batch).put("key", key).put("state", state).put("code", code))
    }
}

/**
 * A text's reports: sent (or failed, with the network's code) when its last part leaves the phone, delivered only when
 * the network's delivery report says complete for each part. No report, no "delivered".
 */
class SosSms : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val batch = intent.getStringExtra("batch") ?: return
        val key = intent.getStringExtra("key") ?: return
        val kind = intent.getStringExtra("kind") ?: "sos"
        val parts = intent.getIntExtra("parts", 1)
        val prefs = context.getSharedPreferences("map-sos-parts", Context.MODE_PRIVATE)
        val tag = "$batch|$key|$kind|${intent.action}"
        if (kind == "update") { Log.i(TAG, "SOS update text to $key: ${intent.action} $resultCode"); return }
        // a "Text my position" text has no SOS run: its states go to the page only
        val mark = { state: String, code: Int ->
            if (kind == "position") PositionText.state(batch, key, state, code) else SosStore.state(context, batch, key, state, code, kind)
        }
        when (intent.action) {
            "ORG.MOQUI.MAP.SOS_SENT" -> {
                if (resultCode != Activity.RESULT_OK) {
                    prefs.edit().remove(tag).apply()
                    mark("failed", resultCode)
                    return
                }
                val n = prefs.getInt(tag, 0) + 1
                if (n >= parts) { prefs.edit().remove(tag).apply(); mark("sent", 0) }
                else prefs.edit().putInt(tag, n).apply()
            }
            "ORG.MOQUI.MAP.SOS_DELIVERED" -> {
                val pdu = intent.getByteArrayExtra("pdu") ?: return
                val format = intent.getStringExtra("format")
                val status = runCatching { SmsMessage.createFromPdu(pdu, format).status }.getOrNull() ?: return
                Log.i(TAG, "SOS delivery report for $key: status $status")
                // GSM TP-Status 0 (complete) or CDMA's 0; anything else is no proof
                if (status != 0) return
                val n = prefs.getInt(tag, 0) + 1
                if (n >= parts) { prefs.edit().remove(tag).apply(); mark("delivered", 0) }
                else prefs.edit().putInt(tag, n).apply()
            }
        }
    }
}

/** The hold screen: hold the round button down for 3 s. Lifting it earlier, or Cancel, sends nothing. */
internal object SosHold {
    fun show(activity: Activity, practice: Boolean, done: (Boolean) -> Unit) {
        val main = Handler(Looper.getMainLooper())
        var finished = false
        val density = activity.resources.displayMetrics.density
        val box = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER_HORIZONTAL
            setPadding((24 * density).toInt(), (16 * density).toInt(), (24 * density).toInt(), (8 * density).toInt())
            filterTouchesWhenObscured = true
        }
        val say = TextView(activity).apply {
            text = if (practice) "Practice: hold the button for 3 seconds. Your chosen contacts get a TEST text."
                else "Hold the button for 3 seconds. Your emergency contacts get a text with your position."
            textSize = 16f; gravity = Gravity.CENTER
        }
        val size = (180 * density).toInt()
        val ring = TextView(activity).apply {
            text = if (practice) "HOLD\nTEST" else "HOLD\nSOS"
            textSize = 30f; gravity = Gravity.CENTER; setTextColor(Color.WHITE)
            background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(if (practice) Color.rgb(0x8a, 0x5a, 0x00) else Color.rgb(0xc6, 0x28, 0x28)) }
            contentDescription = if (practice) "Hold for 3 seconds to send a practice SOS" else "Hold for 3 seconds to send SOS"
            filterTouchesWhenObscured = true
        }
        val count = TextView(activity).apply { textSize = 18f; gravity = Gravity.CENTER; text = " " }
        box.addView(say)
        box.addView(ring, LinearLayout.LayoutParams(size, size).apply { topMargin = (20 * density).toInt(); bottomMargin = (12 * density).toInt() })
        box.addView(count)
        val dialog = android.app.AlertDialog.Builder(activity)
            .setTitle(if (practice) "SOS practice" else "Send SOS?")
            .setView(box)
            .setNegativeButton("Cancel") { _, _ -> }
            .setOnDismissListener { if (!finished) { finished = true; done(false) } }
            .create()
        val vibrator = activity.getSystemService(Vibrator::class.java)
        var left = 3
        val tick = object : Runnable {
            override fun run() {
                left--
                runCatching { vibrator?.vibrate(VibrationEffect.createOneShot(60, VibrationEffect.DEFAULT_AMPLITUDE)) }
                if (left > 0) { count.text = "Sending in $left…"; main.postDelayed(this, 1000) }
                else {
                    count.text = "Sending…"
                    finished = true
                    Log.i(TAG, "SOS hold completed, practice=$practice")
                    dialog.dismiss()
                    done(true)
                }
            }
        }
        @Suppress("ClickableViewAccessibility")
        ring.setOnTouchListener { v, e ->
            when (e.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    if (e.flags and MotionEvent.FLAG_WINDOW_IS_OBSCURED != 0) return@setOnTouchListener false
                    left = 3; count.text = "Sending in 3…"; v.alpha = .8f
                    main.removeCallbacks(tick); main.postDelayed(tick, 1000)
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> if (!finished) {
                    main.removeCallbacks(tick); v.alpha = 1f
                    count.text = "Not sent. Hold for 3 seconds."
                }
            }
            true
        }
        dialog.show()
        dialog.window?.let { if (Build.VERSION.SDK_INT >= 31) it.setHideOverlayWindows(true) }
        dialog.getButton(android.app.AlertDialog.BUTTON_NEGATIVE)?.filterTouchesWhenObscured = true
    }
}

/**
 * A phone restart during an SOS: the SOS goes on when the app may read the location in the background; else a
 * notification says to open MR Map, which sends again from there. The texts already sent are not sent again.
 */
class SosBoot : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_BOOT_COMPLETED && intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
        val run = SosStore.run(context) ?: return
        if (run.has("endedAt") && !run.optBoolean("safe")) return
        val background = context.checkSelfPermission(Manifest.permission.ACCESS_BACKGROUND_LOCATION) == PackageManager.PERMISSION_GRANTED
        if (background && !run.has("endedAt")) { SosService.poke(context, "resume"); return }
        val nm = context.getSystemService(NotificationManager::class.java) ?: return
        if (nm.getNotificationChannel("map-sos") == null)
            nm.createNotificationChannel(NotificationChannel("map-sos", "SOS", NotificationManager.IMPORTANCE_HIGH))
        val open = context.packageManager.getLaunchIntentForPackage(context.packageName)?.let {
            PendingIntent.getActivity(context, 12, it, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        }
        val text = "Your SOS is still on. Open MR Map so it keeps sending your position."
        runCatching {
            nm.notify(7412, Notification.Builder(context, "map-sos").setSmallIcon(android.R.drawable.ic_dialog_alert)
                .setContentTitle("SOS on").setContentText(text).setStyle(Notification.BigTextStyle().bigText(text))
                .setCategory(Notification.CATEGORY_ALARM).apply { if (open != null) setContentIntent(open) }.setAutoCancel(true).build())
        }
        Log.i(TAG, "SOS after a restart: " + if (background) "resumed" else "notice shown")
    }
}
