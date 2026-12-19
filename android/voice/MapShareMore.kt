package org.moqui.mobile

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationManager
import android.os.Build
import android.os.CancellationSignal
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.webkit.WebView
import androidx.webkit.WebViewCompat
import org.json.JSONArray
import org.json.JSONObject

private const val ZONES_TAG = "MapZones"

/**
 * More for shared locations on the phone (people.js), on the "mapShareNative" port:
 * - "zones": the person's privacy zones for an account, kept in this app's storage. [MapZoneFilter] applies them to
 *   each fix the location service keeps for a share, before it leaves the phone, also after a phone restart with no
 *   page open. The server applies them again.
 * - "fixNow": a friend asked where the person is. One fresh fix goes now to the shares named that are sent from here,
 *   through the same queue and filter as every fix.
 * No position is logged.
 */
internal class MapShareMore(private val activity: MainActivity) {
    private val main = Handler(Looper.getMainLooper())

    fun attach(view: WebView) {
        WebViewCompat.addWebMessageListener(view, "mapShareNative", setOf("http://moqui-shell.localhost")) { _, msg, _, top, reply ->
            if (!top) return@addWebMessageListener
            val m = runCatching { JSONObject(msg.data.orEmpty().take(50_000)) }.getOrNull() ?: return@addWebMessageListener
            val account = m.optString("account")
            when (m.optString("type")) {
                "zones" -> {
                    val count = MapZones.save(activity, account, m.optJSONArray("zones") ?: JSONArray())
                    reply.postMessage(JSONObject().put("type", "zones").put("count", count).toString())
                }
                "fixNow" -> {
                    val ids = m.optJSONArray("shareIds") ?: JSONArray()
                    val wanted = (0 until ids.length()).map { ids.optString(it) }.filter { it.isNotBlank() }.toSet()
                    MapZones.fixNow(activity, account, wanted) { state ->
                        main.post { runCatching { reply.postMessage(JSONObject().put("type", "fixNow").put("state", state).toString()) } }
                    }
                }
            }
        }
    }
}

/** The privacy zones of each account here, and the rule that hides a fix in one. */
internal object MapZones {
    private const val PREFS = "map-zones"
    private fun prefs(c: Context) = c.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    class Zone(val lat: Double, val lon: Double, val radius: Double, val shownLat: Double, val shownLon: Double, val shownAccuracy: Double)

    fun save(c: Context, account: String, zones: JSONArray): Int {
        val clean = JSONArray()
        for (i in 0 until minOf(zones.length(), 20)) {
            val z = zones.optJSONObject(i) ?: continue
            if (!z.has("latitude") || !z.has("shownLatitude")) continue
            clean.put(JSONObject().put("latitude", z.optDouble("latitude")).put("longitude", z.optDouble("longitude"))
                .put("radiusMeters", z.optDouble("radiusMeters")).put("shownLatitude", z.optDouble("shownLatitude"))
                .put("shownLongitude", z.optDouble("shownLongitude")).put("shownAccuracy", z.optDouble("shownAccuracy", 500.0)))
        }
        prefs(c).edit().putString("zones:$account", clean.toString()).commit()
        Log.i(ZONES_TAG, "Privacy zones on this phone: ${clean.length()}")
        return clean.length()
    }

    fun zones(c: Context, account: String): List<Zone> = runCatching {
        val a = JSONArray(prefs(c).getString("zones:$account", "[]"))
        (0 until a.length()).mapNotNull { i ->
            a.optJSONObject(i)?.let {
                Zone(it.getDouble("latitude"), it.getDouble("longitude"), it.getDouble("radiusMeters"),
                    it.getDouble("shownLatitude"), it.getDouble("shownLongitude"), it.optDouble("shownAccuracy", 500.0))
            }
        }
    }.getOrDefault(emptyList())

    /**
     * The fix as a share may send it: in a zone (at most its radius, plus the fix's accuracy up to the radius; the
     * smallest such zone), the zone's shown point with an accuracy that covers the zone, and no heading or speed; else
     * the fix as it is. During an SOS every fix goes exact: the person asked for help.
     */
    fun apply(c: Context, account: String, fix: JSONObject): JSONObject {
        if (SosStore.active(c)) return fix
        val list = zones(c, account)
        if (list.isEmpty()) return fix
        val lat = fix.optDouble("latitude")
        val lon = fix.optDouble("longitude")
        val accuracy = fix.optDouble("accuracy", 0.0).takeIf { !it.isNaN() } ?: 0.0
        val zone = list.filter { LocationRules.metres(lat, lon, it.lat, it.lon) <= it.radius + minOf(accuracy, it.radius) }
            .minByOrNull { it.radius } ?: return fix
        val out = JSONObject(fix.toString())
        out.put("latitude", zone.shownLat).put("longitude", zone.shownLon).put("accuracy", maxOf(zone.shownAccuracy, accuracy))
        out.remove("heading")
        out.remove("speed")
        return out
    }

    /** One fresh fix for the shares named (all sent from here for the account, when none), through the share queue. */
    @SuppressLint("MissingPermission")
    fun fixNow(c: Context, account: String, shareIds: Set<String>, answer: (String) -> Unit) {
        // the outcome in the log too (never the position): a friend's ask is checked on a test device by it
        val done: (String) -> Unit = { state -> Log.i(ZONES_TAG, "Fresh fix for an ask: $state"); answer(state) }
        val shares = LocationShare.sent().filter { (account.isBlank() || it.account == account) && (shareIds.isEmpty() || it.shareId in shareIds) }
        if (shares.isEmpty()) return done("notSharing")
        val fine = c.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
        val coarse = c.checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
        val lm = c.getSystemService(LocationManager::class.java)
        if (lm == null || (!fine && !coarse)) return done("noPermission")
        val provider = when {
            fine && lm.isProviderEnabled(LocationManager.GPS_PROVIDER) -> LocationManager.GPS_PROVIDER
            Build.VERSION.SDK_INT >= 31 && lm.allProviders.contains(LocationManager.FUSED_PROVIDER) -> LocationManager.FUSED_PROVIDER
            lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER) -> LocationManager.NETWORK_PROVIDER
            else -> return done("noProvider")
        }
        val keep: (Location?) -> Unit = keep@{ location ->
            if (location == null) return@keep done("noFix")
            val fix = JSONObject().put("latitude", location.latitude).put("longitude", location.longitude).put("time", location.time)
            if (location.hasAccuracy()) fix.put("accuracy", location.accuracy.toDouble())
            if (location.hasBearing()) fix.put("heading", location.bearing.toDouble())
            if (location.hasSpeed()) fix.put("speed", location.speed.toDouble())
            MapSosBattery.level(c)?.let { fix.put("battery", it) }
            for (share in shares) {
                val kept = LocationShare.filtered(c, share, fix.toString()) ?: continue
                LocationQueue.add(c, share.key, location.time, kept)
            }
            // the running service sends what waits at once
            runCatching { c.startService(Intent(c, LocationShareService::class.java)) }
                .onFailure { Log.w(ZONES_TAG, "The share service did not take the fix: ${it.javaClass.simpleName}") }
            done("sent")
        }
        try {
            if (Build.VERSION.SDK_INT >= 30) {
                val cancel = CancellationSignal()
                Handler(Looper.getMainLooper()).postDelayed({ cancel.cancel() }, 30_000)
                lm.getCurrentLocation(provider, cancel, c.mainExecutor) { keep(it) }
            } else {
                @Suppress("DEPRECATION")
                lm.requestSingleUpdate(provider, { keep(it) }, Looper.getMainLooper())
            }
        } catch (err: Exception) {
            Log.w(ZONES_TAG, "No fresh fix: ${err.javaClass.simpleName}")
            done("noFix")
        }
    }
}

/** The battery now, a whole percent, as the share service gives it. */
internal object MapSosBattery {
    fun level(c: Context): Int? = runCatching {
        c.getSystemService(android.os.BatteryManager::class.java)?.getIntProperty(android.os.BatteryManager.BATTERY_PROPERTY_CAPACITY)
    }.getOrNull()?.takeIf { it in 0..100 }
}

/** The framework's fix filter (string location_fix_filter): privacy zones before a fix is kept for a share. */
class MapZoneFilter : LocationFixFilter {
    override fun filter(context: Context, account: String, shareId: String, fix: JSONObject): JSONObject? =
        MapZones.apply(context, account, fix)
}
