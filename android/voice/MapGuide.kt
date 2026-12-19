package org.moqui.mobile

import android.annotation.SuppressLint
import android.app.*
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
import android.media.ToneGenerator
import android.speech.tts.UtteranceProgressListener
import android.os.*
import android.speech.tts.TextToSpeech
import android.webkit.WebView
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebViewCompat
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.Locale
import kotlin.math.*

private const val GUIDE_ORIGIN = "http://moqui-shell.localhost"
private const val GUIDE_CHANNEL = "walking-guidance"
private const val GUIDE_NOTICE = 8244
// Driving guidance shows the next turn and the arrival time on the lock screen, without a sound of its own.
private const val DRIVE_CHANNEL = "driving-guidance"

/** A route to follow, in degrees, with its spoken steps. */
internal class GuideRoute(val lat: DoubleArray, val lon: DoubleArray, val steps: List<JSONObject>, val metres: Double, val mode: String = "walk",
        val seconds: Double = 0.0, val cues: List<JSONObject> = emptyList(), val reroute: Boolean = false, val parts: JSONArray = JSONArray()) {
    @Volatile var alerts: List<JSONObject> = emptyList()
    // Local metres around the first point; good to well under 1 % over a day's walk.
    private val lat0 = lat[0]
    private val kx = 111320.0 * cos(lat0 * PI / 180)
    val x = DoubleArray(lat.size) { (lon[it] - lon[0]) * kx }
    val y = DoubleArray(lat.size) { (lat[it] - lat0) * 111110.0 }
    fun local(la: Double, lo: Double) = doubleArrayOf((lo - lon[0]) * kx, (la - lat0) * 111110.0)
    /** Gap to the route and distance along it, searched from `from - 30` m to `from + window` m. */
    fun progress(la: Double, lo: Double, from: Double, window: Double): DoubleArray {
        val (px, py) = local(la, lo).let { it[0] to it[1] }
        var along = 0.0; var bestGap = Double.MAX_VALUE; var bestAt = 0.0
        for (i in 1 until x.size) {
            val dx = x[i] - x[i - 1]; val dy = y[i] - y[i - 1]; val len = hypot(dx, dy)
            if (len > 0) {
                val t = (((px - x[i - 1]) * dx + (py - y[i - 1]) * dy) / (len * len)).coerceIn(0.0, 1.0)
                val gap = hypot(px - (x[i - 1] + t * dx), py - (y[i - 1] + t * dy)); val at = along + t * len
                if (at >= from - 30 && at <= from + window && gap < bestGap) { bestGap = gap; bestAt = at }
            }
            along += len
        }
        return doubleArrayOf(bestGap, bestAt)
    }
    companion object {
        fun parse(o: JSONObject): GuideRoute? {
            val line = o.optJSONArray("line") ?: return null
            if (line.length() < 2 || line.length() > 200000) return null
            val la = DoubleArray(line.length()); val lo = DoubleArray(line.length())
            for (i in 0 until line.length()) {
                val p = line.getJSONArray(i); la[i] = p.getDouble(0); lo[i] = p.getDouble(1)
                if (abs(la[i]) > 90 || abs(lo[i]) > 180) return null
            }
            val steps = o.optJSONArray("steps") ?: JSONArray()
            val mode = o.optString("mode").takeIf { it == "drive" || it == "bike" } ?: "walk"
            val cues = o.optJSONArray("cues") ?: JSONArray()
            return GuideRoute(la, lo, (0 until min(steps.length(), 5000)).map { steps.getJSONObject(it) }, o.optDouble("metres", 0.0), mode,
                o.optDouble("seconds", 0.0), (0 until min(cues.length(), 5000)).map { cues.getJSONObject(it) }, o.optBoolean("reroute"),
                o.optJSONArray("parts") ?: JSONArray())
        }
    }
}

/**
 * Decides which GPS fixes go into a recording. It drops a fix with poor accuracy, and a fix that needs an impossible
 * speed for the travel mode from the last kept fix. A part starts only when two fixes in a row agree, so one wrong
 * first fix (an old position after a reinstall) is never kept. After a dropped jump, three fixes in a row that agree
 * with one another start a new part: the last kept fix was the wrong one, or the phone really moved.
 */
internal class TrackFilter {
    /** One fix: latitude, longitude, accuracy in metres, time in milliseconds. */
    class Fix(val lat: Double, val lon: Double, val accuracy: Double, val time: Long)
    companion object {
        const val MAX_ACCURACY = 50.0
        /** Metres per second that the mode cannot pass. With no mode (recording only), the car limit. */
        fun maxSpeed(mode: String?) = when (mode) { "walk" -> 15.0; "bike" -> 35.0; else -> 70.0 }
        fun agree(a: Fix, b: Fix, mode: String?): Boolean {
            if (b.time < a.time) return false
            val r = FloatArray(1)
            Location.distanceBetween(a.lat, a.lon, b.lat, b.lon, r)
            val seconds = max(1.0, (b.time - a.time) / 1000.0)
            return max(0.0, r[0] - a.accuracy - b.accuracy) / seconds <= maxSpeed(mode)
        }
    }
    private var kept: Fix? = null
    private val pending = ArrayList<Fix>()
    /** Start again: the next fixes start a new part. */
    fun reset() { kept = null; pending.clear() }
    /** The fixes to append now, each with true when it starts a new part. Empty: the fix is dropped or waits. */
    fun accept(fix: Fix, mode: String?): List<Pair<Fix, Boolean>> {
        if (!fix.accuracy.isFinite() || fix.accuracy > MAX_ACCURACY || !fix.lat.isFinite() || !fix.lon.isFinite()) return emptyList()
        val k = kept
        if (k != null && agree(k, fix, mode)) {
            // After a dropped jump, go on from the kept fix in a new part.
            val jumped = pending.isNotEmpty()
            pending.clear(); kept = fix; return listOf(fix to jumped)
        }
        if (pending.isNotEmpty() && !agree(pending.last(), fix, mode)) pending.clear()
        pending.add(fix)
        if (pending.size < (if (k == null) 2 else 3)) return emptyList()
        val out = pending.mapIndexed { i, f -> f to (i == 0) }
        kept = pending.last(); pending.clear()
        return out
    }
}

/** The private track store: the active recording as lines of JSON, and finished tracks as files. */
internal object TrackStore {
    fun dir(context: Context) = File(context.filesDir, "tracks").apply { mkdirs() }
    fun active(context: Context) = File(dir(context), "active.jsonl")
    fun state(context: Context) = File(dir(context), "active.json")
    fun status(context: Context): JSONObject {
        val file = active(context)
        val o = JSONObject().put("type", "status").put("recording", file.exists())
        if (file.exists()) {
            val st = runCatching { JSONObject(state(context).readText()) }.getOrDefault(JSONObject())
            o.put("paused", st.optBoolean("paused", true) || MapGuide.instance?.recording != true)
                .put("startedAt", st.optLong("startedAt")).put("points", file.useLines { it.count() })
        }
        restart(context)?.let { o.put("restart", it) }
        return o.put("guiding", MapGuide.instance?.route != null).put("background", background(context))
    }
    /** Location "Allow all the time": the condition to resume a recording after a phone restart. */
    fun background(context: Context) = Build.VERSION.SDK_INT < 29 ||
        (context.checkSelfPermission(android.Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED &&
            context.checkSelfPermission(android.Manifest.permission.ACCESS_BACKGROUND_LOCATION) == PackageManager.PERMISSION_GRANTED)
    /** What happened to a recording at the last phone restart: "resumed" or "paused", until the page reads it. */
    private fun restartFile(context: Context) = File(dir(context), "restart.json")
    fun restart(context: Context): String? = runCatching { JSONObject(restartFile(context).readText()).optString("state") }.getOrNull()
        ?.takeIf { it == "resumed" || it == "paused" }
    fun restart(context: Context, value: String?) {
        if (value == null) restartFile(context).delete()
        else restartFile(context).writeText(JSONObject().put("state", value).put("at", System.currentTimeMillis()).toString())
    }
    fun running(context: Context) = active(context).exists() &&
        runCatching { !JSONObject(state(context).readText()).optBoolean("paused", true) }.getOrDefault(false)
    /** Keep the points and mark the recording paused. */
    fun pause(context: Context) {
        val started = runCatching { JSONObject(state(context).readText()).optLong("startedAt") }.getOrDefault(0L)
        state(context).writeText(JSONObject().put("paused", true).put("startedAt", started).toString())
    }
    fun points(file: File): JSONArray {
        val out = JSONArray()
        file.forEachLine { line -> runCatching { out.put(JSONArray(line)) } }
        return out
    }
    fun list(context: Context): JSONArray {
        val out = JSONArray()
        dir(context).listFiles { f -> f.name.matches(Regex("\\d+\\.json")) }?.sortedByDescending { it.name }?.forEach { f ->
            runCatching {
                val o = JSONObject(f.readText())
                out.put(JSONObject().put("id", f.name.removeSuffix(".json")).put("name", o.optString("name"))
                    .put("points", o.getJSONArray("points").length()).put("metres", o.optDouble("metres")))
            }
        }
        return out
    }
    fun finish(context: Context): String? {
        val file = active(context)
        if (!file.exists()) return null
        val points = points(file)
        val st = runCatching { JSONObject(state(context).readText()) }.getOrDefault(JSONObject())
        val started = st.optLong("startedAt", System.currentTimeMillis())
        var metres = 0.0
        for (i in 1 until points.length()) {
            val a = points.getJSONArray(i - 1); val b = points.getJSONArray(i)
            if (b.optBoolean(5, false)) continue
            val r = FloatArray(1)
            Location.distanceBetween(a.getDouble(0), a.getDouble(1), b.getDouble(0), b.getDouble(1), r); metres += r[0]
        }
        if (points.length() > 0) File(dir(context), "$started.json").writeText(JSONObject().put("name", "Track")
            .put("startedAt", started).put("metres", metres).put("points", points).toString())
        file.delete(); state(context).delete()
        return if (points.length() > 0) started.toString() else null
    }
    fun read(context: Context, id: String): JSONObject? {
        if (!id.matches(Regex("\\d+"))) return null
        val f = File(dir(context), "$id.json")
        return if (f.exists()) JSONObject(f.readText()) else null
    }
    fun delete(context: Context, id: String) { if (id.matches(Regex("\\d+"))) File(dir(context), "$id.json").delete() }
}

/** The words of the guidance notification: a turn ("Turn left onto Main Street") and a distance ("120 m", "1.2 km"). */
internal object GuideNotice {
    private val generic = Regex("(?i)footway|path|pedestrian|residential|unclassified|tertiary|secondary|primary|trunk|cycleway|track|bridleway|service|living_street|unknown")
    fun turn(label: String, name: String): String {
        val l = label.replace(Regex("[<>\\p{Cntrl}]"), " ").trim().take(60).ifEmpty { "Continue" }
        val n = name.replace(Regex("[<>\\p{Cntrl}]"), " ").trim().take(60)
        return if (n.isEmpty() || n.matches(generic) || l.contains(n)) l else "$l onto $n"
    }
    fun distance(m: Double): String = if (m >= 1000) String.format(Locale.US, "%.1f km", m / 1000) else "${max(0, (m / 10).roundToInt() * 10)} m"
}

// The page controls guidance and recording. The service owns the GPS while the map is hidden or the screen is locked.
internal object GuideControl {
    var listener: JavaScriptReplyProxy? = null
    @Volatile var visible = true
    @Volatile var muted = false
    var pending: GuideRoute? = null
    fun send(value: JSONObject) { runCatching { listener?.postMessage(value.toString()) } }
    private fun launch(activity: MainActivity, action: String) {
        try {
            activity.startForegroundService(Intent(activity, MapGuide::class.java).setAction(action))
        } catch (e: Exception) {
            android.util.Log.w("MapGuide", "Could not start: " + e.javaClass.simpleName)
            send(JSONObject().put("type", "error").put("message", "Background guidance unavailable. Keep the map open."))
        }
    }
    // Save an exported GPX file (or a KML file of a bookmark list) in Downloads, where file managers and other apps
    // can open it.
    private fun export(activity: MainActivity, name: String, gpx: String, ext: String = "gpx"): String? {
        if (gpx.isEmpty() || !gpx.startsWith("<?xml")) return null
        val kml = ext == "kml"
        val file = name.replace(Regex("[^A-Za-z0-9 ._-]"), "").trim().take(60).ifEmpty { "track" } + if (kml) ".kml" else ".gpx"
        return runCatching {
            if (Build.VERSION.SDK_INT >= 29) {
                val values = android.content.ContentValues().apply {
                    put(android.provider.MediaStore.Downloads.DISPLAY_NAME, file)
                    put(android.provider.MediaStore.Downloads.MIME_TYPE, if (kml) "application/vnd.google-earth.kml+xml" else "application/gpx+xml")
                }
                val uri = activity.contentResolver.insert(android.provider.MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)!!
                activity.contentResolver.openOutputStream(uri)!!.use { it.write(gpx.toByteArray()) }
            } else File(activity.getExternalFilesDir(null), file).writeText(gpx)
            file
        }.getOrNull()
    }
    // Ask for location "Allow all the time" after the page has explained why. From Android 11 the request opens
    // the app's location setting. When Android no longer shows the request, open the app settings instead.
    private fun background(activity: MainActivity) {
        val bg = android.Manifest.permission.ACCESS_BACKGROUND_LOCATION
        val prefs = activity.getSharedPreferences("map.guide", Context.MODE_PRIVATE)
        try {
            when {
                TrackStore.background(activity) -> {}
                activity.checkSelfPermission(android.Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED ->
                    send(JSONObject().put("type", "error").put("message", "Allow precise location while using MR Map first."))
                !prefs.getBoolean("asked", false) || activity.shouldShowRequestPermissionRationale(bg) -> {
                    prefs.edit().putBoolean("asked", true).apply()
                    activity.requestPermissions(arrayOf(bg), GUIDE_NOTICE)
                }
                else -> activity.startActivity(Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    android.net.Uri.fromParts("package", activity.packageName, null)))
            }
        } catch (e: Exception) {
            android.util.Log.w("MapGuide", "Background request failed: " + e.javaClass.simpleName)
            send(JSONObject().put("type", "error").put("message", "Open Android settings → Apps → MR Map → Location → Allow all the time."))
        }
    }
    fun attach(view: WebView, activity: MainActivity) {
        WebViewCompat.addWebMessageListener(view, "mapGuide", setOf(GUIDE_ORIGIN)) { _, msg, _, top, reply ->
            if (!top) return@addWebMessageListener
            listener = reply
            val data = msg.data.orEmpty()
            if (data.length > 8_000_000) return@addWebMessageListener
            val m = runCatching { JSONObject(data) }.getOrNull() ?: return@addWebMessageListener
            val service = MapGuide.instance
            when (m.optString("type")) {
                "visible" -> visible = m.optBoolean("value", true)
                "guide" -> {
                    val route = GuideRoute.parse(m.optJSONObject("route") ?: JSONObject())
                    if (route == null) send(JSONObject().put("type", "error").put("message", "Route not sent to guidance"))
                    else { pending = route; if (service != null) service.guide(route) else launch(activity, "guide") }
                }
                "stop-guide" -> { pending = null; service?.stopGuide() }
                // The page's own log lines (drive events, errors), for a test device.
                "log" -> android.util.Log.i("MapPage", m.optString("text").take(3000))
                "alerts" -> { val a = m.optJSONArray("alerts") ?: JSONArray()
                    service?.route?.alerts = (0 until min(a.length(), 200)).map { a.getJSONObject(it) } }
                "mute" -> { muted = m.optBoolean("value"); service?.voice?.muted = muted }
                "record" -> if (service != null) service.record(true) else launch(activity, "record")
                "pause" -> service?.record(false) ?: TrackStore.pause(activity)
                "restart-read" -> { TrackStore.restart(activity, null); send(TrackStore.status(activity)) }
                "background" -> background(activity)
                "finish" -> { service?.record(false); val id = TrackStore.finish(activity); service?.idle()
                    send(JSONObject().put("type", "finished").put("id", id ?: JSONObject.NULL)) }
                "status" -> send(TrackStore.status(activity))
                "share-waiting" -> send(JSONObject().put("type", "share-waiting")
                    .put("counts", LocationShare.waiting(activity, m.optString("account"))))
                "tracks" -> send(JSONObject().put("type", "tracks").put("tracks", TrackStore.list(activity)))
                "track" -> send(JSONObject().put("type", "track").put("id", m.optString("id"))
                    .put("track", TrackStore.read(activity, m.optString("id")) ?: JSONObject.NULL))
                "active" -> send(JSONObject().put("type", "active").put("points",
                    if (TrackStore.active(activity).exists()) TrackStore.points(TrackStore.active(activity)) else JSONArray()))
                "export" -> send(JSONObject().put("type", "exported").put("name", export(activity, m.optString("name"), m.optString("gpx"), m.optString("ext"))
                    ?: JSONObject.NULL))
                "delete" -> { TrackStore.delete(activity, m.optString("id"))
                    send(JSONObject().put("type", "tracks").put("tracks", TrackStore.list(activity))) }
            }
        }
    }
}

/** When to speak a turn, by travel mode and speed: the advance warnings in metres and the "now" distance. */
internal object CueDistances {
    fun advance(mode: String, speed: Double): List<Int> = when (mode) {
        "drive" -> if (speed > 22) listOf(1000, 300) else if (speed > 14) listOf(500, 200) else listOf(300, 100)
        "bike" -> listOf(200, 50)
        else -> listOf(50)
    }
    fun now(mode: String, speed: Double) = when (mode) { "drive" -> max(25.0, speed * 2.5); "bike" -> 15.0; else -> 10.0 }
    fun words(metres: Int) = if (metres >= 1000) "In ${metres / 1000} kilometer${if (metres >= 2000) "s" else ""}" else "In $metres meters"
    /** The bundled clip for a distance; 50 m is the original "ahead" cue. */
    fun clip(metres: Int) = if (metres == 50) "ahead" else "ahead$metres"
}

/**
 * When to speak a driving cue, as android/offline/drive.js (after Organic Maps turns_notification_manager.cpp): the
 * first cue about 24 s before the turn (60 m to 2 km), said with the distance rounded down to a spoken step; the second
 * about 7 s before it (30 to 150 m); an exit's early cue 2 km before it. The page sends each cue's words: `act`
 * ("turn right onto Main Street", with the lanes), `now` (with "then ..." for a close next turn) and `early`.
 * Between fixes the position is the expected one from the speed, so a late fix never makes a cue late.
 */
internal class DriveCues(private val cues: List<JSONObject>) {
    companion object {
        const val FIRST = 24.0; const val FIRST_MIN = 60.0; const val FIRST_MAX = 2000.0
        const val NOW = 6.0; const val NOW_MIN = 30.0; const val NOW_MAX = 150.0; const val THEN = 400.0; const val EARLY = 2000.0
        const val LEAD = 1.2
        private val SPOKEN = intArrayOf(50, 100, 150, 200, 250, 300, 400, 500, 600, 700, 800, 900, 1000, 1500, 2000, 2500, 3000)
        fun floorSpoken(m: Double) = SPOKEN.lastOrNull { it <= m } ?: 0
        fun words(m: Int) = if (m >= 1000) { val km = m / 1000.0
            (if (km % 1.0 == 0.0) km.toInt().toString() else String.format(Locale.US, "%.1f", km)) + if (km == 1.0) " kilometer" else " kilometers" } else "$m meters"
    }
    private val first = BooleanArray(cues.size); private val now = BooleanArray(cues.size); private val early = BooleanArray(cues.size)
    var cursor = 0; private set
    private var along = 0.0; private var speed = 0.0; private var at = 0L
    fun update(a: Double, v: Double, time: Long): List<String> { along = a; speed = max(0.0, v); at = time; return due(a + max(3.0, speed) * LEAD, max(3.0, speed)) }
    fun predict(time: Long) = along + speed * ((time - at) / 1000.0).coerceIn(0.0, 3.0)
    fun tick(time: Long): List<String> = if (speed <= 0 || at == 0L) emptyList() else due(predict(time) + speed * LEAD, speed)
    val next: JSONObject? get() = cues.getOrNull(cursor)
    private fun due(ahead: Double, v: Double): List<String> {
        val out = ArrayList<String>()
        while (cursor < cues.size && cues[cursor].optDouble("offset") < ahead - v * LEAD - 20) {
            android.util.Log.i("MapGuide", "Turn passed: ${cursor} at ${System.currentTimeMillis()} offset ${cues[cursor].optDouble("offset").roundToInt()}")
            cursor++
        }
        val c = cues.getOrNull(cursor) ?: return out
        val i = cursor; val offset = c.optDouble("offset"); val remaining = offset - ahead
        val firstAt = (v * FIRST).coerceIn(FIRST_MIN, FIRST_MAX); val nowAt = (v * NOW).coerceIn(NOW_MIN, NOW_MAX)
        if (c.optString("early").isNotEmpty() && !early[i] && remaining <= EARLY && remaining > firstAt + 300) {
            early[i] = true
            out.add("In ${words(floorSpoken(remaining + v * LEAD))}, ${c.optString("act")}.${c.optString("lanes")}")
        }
        val combined = i > 0 && now[i - 1] && offset - cues[i - 1].optDouble("offset") < THEN
        if (!first[i] && !now[i] && !combined && remaining <= firstAt && remaining > nowAt + v * 4) {
            first[i] = true
            val d = floorSpoken(remaining + v * LEAD)
            if (d >= 50) out.add("In ${words(d)}, ${c.optString("act")}.${c.optString("lanes")}")
        }
        // A turn within 50 m of the last one, said with it ("then"), is not said again.
        if (!now[i] && combined && offset - cues[i - 1].optDouble("offset") < 50 && c.optString("act").startsWith("your destination").not()) now[i] = true
        if (!now[i] && remaining <= nowAt && remaining > -10) { now[i] = true; out.add(c.optString("now")) }
        return out
    }
}

/**
 * Spoken guidance from the service, with the screen locked. The phone's system voice speaks full sentences with
 * street names when it is present. Without it, the bundled offline clips (assets/cues/voice.json) speak the cue.
 * Audio uses the navigation guidance stream and asks for transient, ducking audio focus, so it plays over
 * Bluetooth and lowers music while it speaks.
 */
internal class GuideVoice(private val context: Context) : TextToSpeech.OnInitListener {
    @Volatile var muted = false
    @Volatile private var system = false
    private val tts = TextToSpeech(context, this)
    private val audio = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    private val attributes = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ASSISTANCE_NAVIGATION_GUIDANCE)
        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()
    private val focus = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK).setAudioAttributes(attributes).build()
    private val main = Handler(Looper.getMainLooper())
    private var track: AudioTrack? = null
    private val clips: JSONObject? by lazy {
        runCatching { JSONObject(context.assets.open("cues/voice.json").bufferedReader().use { it.readText() }) }
            .onFailure { android.util.Log.w("MapGuide", "Offline clips unavailable: " + it.javaClass.simpleName) }.getOrNull()
    }
    override fun onInit(status: Int) {
        system = status == TextToSpeech.SUCCESS && (tts.setLanguage(Locale.getDefault()) >= 0 || tts.setLanguage(Locale.US) >= 0)
        if (system) {
            tts.setAudioAttributes(attributes)
            tts.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                override fun onStart(id: String?) {}
                override fun onDone(id: String?) { audio.abandonAudioFocusRequest(focus) }
                @Deprecated("Deprecated in Java") override fun onError(id: String?) { audio.abandonAudioFocusRequest(focus) }
            })
        }
        android.util.Log.i("MapGuide", if (system) "Voice: system speech" else "Voice: offline clips")
    }
    /** Speak `text`, or play the clips `keys` in order without system speech. Answers what spoke. */
    fun say(text: String, keys: List<String>): String {
        if (muted) return "muted"
        if (system) {
            audio.requestAudioFocus(focus)
            tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, "guide")
            return "system"
        }
        val pcm = keys.map { clip(it) ?: return tone() }
        if (pcm.isEmpty()) return tone()
        return if (play(pcm)) "clips" else tone()
    }
    private fun tone(): String {
        runCatching { ToneGenerator(AudioManager.STREAM_NOTIFICATION, 90).startTone(ToneGenerator.TONE_PROP_BEEP2, 400) }
        return "tone"
    }
    // A 16-bit mono PCM WAV clip: its sample rate and samples.
    private fun clip(key: String): Pair<Int, ByteArray>? = runCatching {
        val wav = android.util.Base64.decode(clips?.optString(key).orEmpty(), android.util.Base64.DEFAULT)
        val b = java.nio.ByteBuffer.wrap(wav).order(java.nio.ByteOrder.LITTLE_ENDIAN)
        require(wav.size > 44 && String(wav, 0, 4) == "RIFF" && String(wav, 8, 4) == "WAVE")
        var at = 12; var rate = 0; var data: ByteArray? = null
        while (at + 8 <= wav.size) {
            val id = String(wav, at, 4); val size = b.getInt(at + 4)
            if (id == "fmt ") { require(b.getShort(at + 8).toInt() == 1 && b.getShort(at + 10).toInt() == 1 && b.getShort(at + 22).toInt() == 16); rate = b.getInt(at + 12) }
            if (id == "data") data = wav.copyOfRange(at + 8, min(wav.size, at + 8 + size))
            at += 8 + size + (size and 1)
        }
        require(rate in 8000..48000 && data != null)
        rate to data!!
    }.getOrNull()
    private fun play(parts: List<Pair<Int, ByteArray>>): Boolean = runCatching {
        val rate = parts[0].first
        val out = java.io.ByteArrayOutputStream()
        for ((r, d) in parts) if (r == rate) out.write(d)
        val bytes = out.toByteArray()
        track?.release()
        val t = AudioTrack.Builder().setAudioAttributes(attributes)
            .setAudioFormat(AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT).setSampleRate(rate)
                .setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build())
            .setTransferMode(AudioTrack.MODE_STATIC).setBufferSizeInBytes(bytes.size).build()
        t.write(bytes, 0, bytes.size)
        audio.requestAudioFocus(focus)
        t.play()
        track = t
        main.postDelayed({ audio.abandonAudioFocusRequest(focus) }, bytes.size * 1000L / (rate * 2) + 300)
        true
    }.getOrDefault(false)
    fun shutdown() { tts.shutdown(); track?.release(); track = null; audio.abandonAudioFocusRequest(focus) }
}

class MapGuide : Service(), LocationListener {
    companion object { @Volatile var instance: MapGuide? = null }
    @Volatile internal var route: GuideRoute? = null
    @Volatile var recording = false
    internal var voice: GuideVoice? = null
    private var warnedAt = Int.MAX_VALUE
    private var lock: PowerManager.WakeLock? = null
    private var along = 0.0
    private var misses = 0
    private var off = false
    private var lastWarning = 0L
    private var cursor = 1
    private var warned = -1
    private var last: Location? = null
    private val notifications get() = getSystemService(NOTIFICATION_SERVICE) as NotificationManager
    override fun onBind(intent: Intent?) = null

    private fun notice(text: String, title: String? = null): Notification {
        val flags = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        val open = PendingIntent.getActivity(this, GUIDE_NOTICE, Intent(this, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP), flags)
        val stop = PendingIntent.getService(this, GUIDE_NOTICE, Intent(this, MapGuide::class.java).setAction("stop"), flags)
        val driving = route?.mode == "drive"
        // on a walk or hike the battery shows on the lock screen too, with a warning at 20 %
        val power = if (driving) "" else SosRun.battery(this)?.let { if (it <= 20) " · Battery $it%, low" else " · Battery $it%" } ?: ""
        return Notification.Builder(this, if (driving) DRIVE_CHANNEL else GUIDE_CHANNEL)
            .setContentTitle(title ?: if (route != null) (if (driving) "Driving guidance" else "Walking guidance") else "Recording track")
            .setContentText(text + power).setSmallIcon(android.R.drawable.ic_menu_directions)
            .setCategory(Notification.CATEGORY_NAVIGATION).setVisibility(Notification.VISIBILITY_PUBLIC)
            .setContentIntent(open).setOngoing(true).setOnlyAlertOnce(true)
            .addAction(Notification.Action.Builder(null, if (driving) "Exit" else "Stop", stop).build()).build()
    }
    private var drive: DriveCues? = null
    private val ticker = Handler(Looper.getMainLooper())
    // Between fixes, speak the cues due at the expected position.
    private val tick = object : Runnable {
        override fun run() {
            val d = drive ?: return
            for (text in d.tick(System.currentTimeMillis())) cue(text)
            ticker.postDelayed(this, 250)
        }
    }
    private fun cue(text: String) {
        val by = voice?.say(text, listOf("ahead")) ?: "none"
        android.util.Log.i("MapGuide", "Cue at ${System.currentTimeMillis()} ($by): $text")
    }
    /**
     * The lock-screen line on a walk or a bike ride: the next turn and its distance as the title, then what is left.
     * Off the route it says so first.
     */
    private fun walkNotice(r: GuideRoute, along: Double) {
        val left = max(0.0, r.metres - along)
        val step = r.steps.drop(1).firstOrNull { it.optDouble("offset") > along + 2 }
        val title = when {
            off -> "Off route · check the map"
            step == null -> "Arriving"
            else -> GuideNotice.turn(step.optString("label"), step.optString("name")) + " · " + GuideNotice.distance(step.optDouble("offset") - along)
        }
        notifications.notify(GUIDE_NOTICE, notice(GuideNotice.distance(left) + " to go", title))
    }
    /** The lock-screen line for driving: the next turn and its distance, then the arrival time and what is left. */
    private fun driveNotice(r: GuideRoute, along: Double) {
        val d = drive ?: return
        val next = d.next
        val left = max(0.0, r.metres - along)
        val seconds = if (r.metres > 0) r.seconds * left / r.metres else 0.0
        val arrive = java.text.DateFormat.getTimeInstance(java.text.DateFormat.SHORT).format(java.util.Date(System.currentTimeMillis() + (seconds * 1000).toLong()))
        val title = if (next == null) "Arriving" else next.optString("title").ifEmpty { "Continue" } + " · " +
            (next.optDouble("offset") - along).let { if (it >= 1000) String.format(Locale.US, "%.1f km", it / 1000) else "${max(0, (it / 10).roundToInt() * 10)} m" }
        notifications.notify(GUIDE_NOTICE, notice("Arrive $arrive · ${max(1, (seconds / 60).roundToInt())} min · " +
            String.format(Locale.US, "%.1f km", left / 1000), title))
    }

    @SuppressLint("MissingPermission", "WakelockTimeout")
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == "stop") { route = null; record(false); idle(); return START_NOT_STICKY }
        instance = this
        notifications.createNotificationChannel(NotificationChannel(GUIDE_CHANNEL, "Walking guidance", NotificationManager.IMPORTANCE_LOW))
        notifications.createNotificationChannel(NotificationChannel(DRIVE_CHANNEL, "Driving guidance", NotificationManager.IMPORTANCE_DEFAULT).apply {
            setSound(null, null); enableVibration(false); lockscreenVisibility = Notification.VISIBILITY_PUBLIC })
        val first = notice("Waiting for GPS…")
        try {
            if (Build.VERSION.SDK_INT >= 29) startForeground(GUIDE_NOTICE, first, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION)
            else startForeground(GUIDE_NOTICE, first)
        } catch (e: Exception) {
            android.util.Log.w("MapGuide", "Foreground refused: " + e.javaClass.simpleName)
            if (intent?.action == "boot") MapBoot.paused(this)
            stopSelf(); return START_NOT_STICKY
        }
        if (voice == null) voice = GuideVoice(this).also { it.muted = GuideControl.muted }
        if (lock == null) lock = (getSystemService(POWER_SERVICE) as PowerManager)
            .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Map:Guide").apply { acquire(12 * 60 * 60 * 1000L) }
        try {
            (getSystemService(LOCATION_SERVICE) as LocationManager)
                .requestLocationUpdates(LocationManager.GPS_PROVIDER, 1000L, 0f, this, Looper.getMainLooper())
        } catch (e: Exception) {
            android.util.Log.w("MapGuide", "GPS unavailable: " + e.javaClass.simpleName)
            GuideControl.send(JSONObject().put("type", "error").put("message", "GPS unavailable for background guidance."))
        }
        when (intent?.action) {
            "guide" -> GuideControl.pending?.let { guide(it) }
            "record" -> record(true)
            "boot" -> { record(true); TrackStore.restart(this, "resumed")
                notifications.notify(GUIDE_NOTICE, notice("Recording resumed after the phone restarted")) }
            // Restarted by Android after the process was stopped: continue an unpaused recording.
            null -> if (TrackStore.active(this).exists() && runCatching {
                    !JSONObject(TrackStore.state(this).readText()).optBoolean("paused", true) }.getOrDefault(false)) record(true)
        }
        return START_STICKY
    }

    private var reroutedAt = 0L
    internal fun guide(next: GuideRoute) {
        val replaced = route != null
        route = next; along = 0.0; misses = 0; off = false; cursor = 1; warned = -1; warnedAt = Int.MAX_VALUE
        drive = if (next.mode == "drive") DriveCues(next.cues) else null
        ticker.removeCallbacks(tick)
        if (drive != null) ticker.postDelayed(tick, 250)
        android.util.Log.i("MapGuide", "Guidance started, ${next.lat.size} points, ${next.mode}")
        // The route and its cues in the log, in lines the log holds: for a simulated drive or hike on a test device.
        run {
            val text = JSONObject().put("metres", next.metres).put("cues", JSONArray((if (next.cues.isEmpty()) next.steps else next.cues).map { it.optDouble("offset") })).put("parts", next.parts)
                .put("line", JSONArray((next.lat.indices).map { JSONArray().put(next.lat[it]).put(next.lon[it]) })).toString()
            val id = System.currentTimeMillis(); val n = (text.length + 2999) / 3000
            for (i in 0 until n) android.util.Log.i("MapGuideRoute", "$id ${i + 1}/$n " + text.substring(i * 3000, min(text.length, (i + 1) * 3000)))
        }
        if (next.reroute && replaced && System.currentTimeMillis() - reroutedAt > 10_000) { reroutedAt = System.currentTimeMillis(); cue("Rerouting.") }
        notifications.notify(GUIDE_NOTICE, notice("Guidance on"))
    }
    fun stopGuide() { route = null; drive = null; ticker.removeCallbacks(tick); android.util.Log.i("MapGuide", "Guidance stopped"); idle() }
    fun record(on: Boolean) {
        val state = TrackStore.state(this)
        val started = runCatching { JSONObject(state.readText()).optLong("startedAt") }.getOrDefault(0L)
            .takeIf { it > 0 && TrackStore.active(this).exists() } ?: System.currentTimeMillis()
        recording = on
        if (on || TrackStore.active(this).exists()) {
            if (on && !TrackStore.active(this).exists()) TrackStore.active(this).createNewFile()
            state.writeText(JSONObject().put("startedAt", started).put("paused", !on).toString())
            gapNext = true
        }
        filter.reset()
        android.util.Log.i("MapGuide", if (on) "Recording" else "Recording paused")
        GuideControl.send(TrackStore.status(this))
    }
    private var gapNext = true
    private val filter = TrackFilter()
    /** Stop the service when there is nothing left to do. */
    fun idle() {
        if (route != null || recording) return
        (getSystemService(LOCATION_SERVICE) as LocationManager).removeUpdates(this)
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    private fun alert(text: String, keys: List<String>, pattern: LongArray) {
        val vibrator = if (Build.VERSION.SDK_INT >= 31) (getSystemService(VIBRATOR_MANAGER_SERVICE) as VibratorManager).defaultVibrator
            else @Suppress("DEPRECATION") (getSystemService(VIBRATOR_SERVICE) as Vibrator)
        runCatching { vibrator.vibrate(VibrationEffect.createWaveform(pattern, -1)) }
        val by = voice?.say(text, keys) ?: "none"
        android.util.Log.i("MapGuide", "Cue ($by): $text")
    }

    override fun onLocationChanged(fix: Location) {
        val previous = last
        last = fix
        val r = route
        val update = JSONObject().put("type", "fix").put("lat", fix.latitude).put("lon", fix.longitude)
            .put("accuracy", fix.accuracy.toDouble()).put("time", fix.time)
        if (recording) {
            val kept = filter.accept(TrackFilter.Fix(fix.latitude, fix.longitude,
                if (fix.hasAccuracy()) fix.accuracy.toDouble() else Double.NaN, fix.time), r?.mode)
            runCatching {
                // Altitude of this fix only; a fix that waited for others to agree is written without it.
                val text = kept.joinToString("") { (f, part) ->
                    JSONArray().put(f.lat).put(f.lon).put(if (f.time == fix.time && fix.hasAltitude()) fix.altitude else JSONObject.NULL)
                        .put(f.accuracy).put(f.time).put(gapNext || part).toString().also { gapNext = false } + "\n"
                }
                if (text.isNotEmpty()) TrackStore.active(this).appendText(text)
            }
            if (kept.isEmpty()) android.util.Log.i("MapGuide", "Fix not recorded: accuracy ${fix.accuracy.roundToInt()} m or an impossible jump")
            // The page draws the fixes the track keeps, and starts a new part where the track does.
            update.put("recorded", kept.isNotEmpty()).put("part", kept.any { it.second })
        }
        if (r != null && r.mode == "drive" && fix.accuracy <= 30) driveFix(r, fix, previous, update)
        else if (r != null && fix.accuracy <= 30) {
            val (gap, at) = r.progress(fix.latitude, fix.longitude, along, min(150.0, max(80.0, r.metres * .4))).let { it[0] to it[1] }
            val speak = !GuideControl.visible
            if (gap > max(25.0, fix.accuracy * 1.5)) {
                misses++
                if (misses >= 3 && (!off || System.currentTimeMillis() - lastWarning > 60_000)) {
                    off = true; lastWarning = System.currentTimeMillis()
                    if (speak) alert("Off route. Check the map.", listOf("lost"), longArrayOf(0, 500, 250, 500, 250, 500))
                }
            } else {
                misses = 0
                if (off) { off = false; if (speak) alert("Back on route.", listOf("onRoute"), longArrayOf(0, 150)) }
                along = max(along, at)
                if (r.metres - along < 10 && hypot(r.local(fix.latitude, fix.longitude)[0] - r.x.last(),
                        r.local(fix.latitude, fix.longitude)[1] - r.y.last()) < 18) {
                    if (speak) alert("End of the route.", listOf("end"), longArrayOf(0, 300, 150, 300))
                    route = null; update.put("ended", true)
                } else {
                    while (cursor < r.steps.size && r.steps[cursor].optDouble("offset") < along - 15) cursor++
                    val step = r.steps.getOrNull(cursor)
                    if (step != null) {
                        // Advance warnings at distances for the travel mode and speed, then the turn itself.
                        val remaining = step.optDouble("offset") - along
                        val speed = if (fix.hasSpeed()) fix.speed.toDouble() else 1.4
                        val action = step.optString("label").take(60) + street(step.optString("name"))
                        val turn = step.optString("cue").takeIf { it.matches(Regex("[A-Za-z]{2,20}")) } ?: "straight"
                        if (warned != cursor) { warned = cursor; warnedAt = Int.MAX_VALUE }
                        if (remaining <= CueDistances.now(r.mode, speed)) {
                            cursor++; if (speak) alert("$action now.", listOf(turn), longArrayOf(0, 200, 100, 200))
                        } else {
                            val due = CueDistances.advance(r.mode, speed).filter { it < warnedAt && remaining <= it * 1.1 && remaining >= it * .6 }.maxOrNull()
                            if (due != null) {
                                warnedAt = due
                                if (speak) alert("${CueDistances.words(due)}, ${action.replaceFirstChar { it.lowercase() }}.",
                                    listOf(CueDistances.clip(due), turn), longArrayOf(0, 120))
                            }
                        }
                    }
                }
            }
            update.put("gap", gap).put("along", along).put("off", off)
            if (route != null) walkNotice(r, along) else notifications.notify(GUIDE_NOTICE, notice("Arrived"))
        } else if (recording && previous == null) notifications.notify(GUIDE_NOTICE, notice("Recording"))
        GuideControl.send(update)
    }
    private val alerted = HashSet<String>()
    /**
     * Driving: the service speaks with the map open too, so cues duck other audio and play over Bluetooth. Off the
     * route it says "Rerouting" and the page sends the new route. Reports ahead are said once, about 30 s before.
     */
    private fun driveFix(r: GuideRoute, fix: Location, previous: Location?, update: JSONObject) {
        val speed = if (fix.hasSpeed()) fix.speed.toDouble() else previous?.let {
            fix.distanceTo(it) / max(0.5, (fix.time - it.time) / 1000.0) }?.toDouble() ?: 0.0
        val window = max(200.0, speed * 12 + 60)
        val (gap, at) = r.progress(fix.latitude, fix.longitude, along, window).let { it[0] to it[1] }
        if (gap > max(30.0, fix.accuracy * 1.5)) {
            misses++
            if (misses >= 2 && !off) {
                off = true
                if (System.currentTimeMillis() - reroutedAt > 10_000) { reroutedAt = System.currentTimeMillis(); cue("Rerouting.") }
            }
        } else {
            misses = 0; off = false
            along = max(along, at)
            val d = drive
            if (d != null) for (text in d.update(along, speed, System.currentTimeMillis())) cue(text)
            val v = max(3.0, speed)
            for (a in r.alerts) {
                val id = a.optString("id"); val remaining = a.optDouble("along", -1.0) - along
                if (id.isEmpty() || id in alerted || remaining < 0 || remaining > (v * 35).coerceIn(200.0, 1500.0)) continue
                alerted.add(id)
                val dist = DriveCues.floorSpoken(remaining)
                cue(a.optString("text").take(80) + if (dist >= 100) ", ${DriveCues.words(dist)}." else ".")
            }
            if (r.metres - along < 15) { android.util.Log.i("MapGuide", "Arrived at ${System.currentTimeMillis()}"); route = null; drive = null
                ticker.removeCallbacks(tick); update.put("ended", true) }
        }
        update.put("gap", gap).put("along", along).put("off", off).put("speed", speed)
        if (route != null) driveNotice(r, along)
    }
    private fun street(name: String): String {
        val n = name.replace(Regex("[<>\\p{Cntrl}]"), " ").trim().take(80)
        return if (n.isEmpty() || n.matches(Regex("(?i)footway|path|pedestrian|residential|unclassified|tertiary|secondary|primary|trunk|cycleway|track|bridleway|service|living_street|unknown"))) ""
            else " onto $n"
    }
    @Deprecated("Deprecated in Java") override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {}
    override fun onProviderDisabled(provider: String) {
        if (route != null && !GuideControl.visible) alert("GPS is off. Guidance paused.", listOf("pause"), longArrayOf(0, 600))
    }
    override fun onProviderEnabled(provider: String) {}
    override fun onDestroy() {
        if (instance === this) instance = null
        ticker.removeCallbacks(tick)
        runCatching { (getSystemService(LOCATION_SERVICE) as LocationManager).removeUpdates(this) }
        voice?.shutdown(); voice = null
        lock?.let { if (it.isHeld) it.release() }
        super.onDestroy()
    }
}

/** After a phone restart, resume a recording that was on. Without background location, pause it and say so. */
class MapBoot : BroadcastReceiver() {
    companion object {
        private const val CHANNEL = "recording-restart"
        fun paused(context: Context) {
            TrackStore.pause(context)
            TrackStore.restart(context, "paused")
            android.util.Log.i("MapGuide", "Recording paused by a phone restart")
            runCatching {
                val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
                manager.createNotificationChannel(NotificationChannel(CHANNEL, "Recording after restart", NotificationManager.IMPORTANCE_DEFAULT))
                val open = PendingIntent.getActivity(context, GUIDE_NOTICE + 1, Intent(context, MainActivity::class.java),
                    PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
                manager.notify(GUIDE_NOTICE + 1, Notification.Builder(context, CHANNEL)
                    .setContentTitle("Recording paused by a phone restart")
                    .setContentText("Open MR Map to resume it. Your points are saved.")
                    .setSmallIcon(android.R.drawable.ic_menu_mylocation).setContentIntent(open).setAutoCancel(true).build())
            }
        }
    }
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_BOOT_COMPLETED || !TrackStore.running(context)) return
        if (TrackStore.background(context)) {
            try {
                context.startForegroundService(Intent(context, MapGuide::class.java).setAction("boot"))
                android.util.Log.i("MapGuide", "Resuming the recording after a phone restart")
                return
            } catch (e: Exception) {
                android.util.Log.w("MapGuide", "Could not resume after restart: " + e.javaClass.simpleName)
            }
        }
        paused(context)
    }
}
