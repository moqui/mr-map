package org.moqui.mobile

import android.content.Context
import android.hardware.GeomagneticField
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.Build
import android.view.Surface
import android.webkit.WebView
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebViewCompat
import org.json.JSONObject

/**
 * The walking compass (compass.js): the phone's heading for the page, on the "mapHeading" port. It uses the rotation
 * vector sensor, else the accelerometer with the magnetometer, turned to true north by the magnetic declination at
 * the position the page gives. With no magnetometer it says "none" and the page uses the GPS course. It reads the
 * sensors only while the page asks and the app is in front, at most 10 headings a second, and passes the
 * magnetometer's accuracy so the page can ask for a figure-8 calibration.
 */
internal class MapCompass(private val activity: MainActivity) : SensorEventListener, DefaultLifecycleObserver {
    // the activity is made before onCreate, when its system services are not there yet: read them at first use
    private val sensors by lazy { activity.getSystemService(Context.SENSOR_SERVICE) as? SensorManager }
    private val rotation by lazy { sensors?.getDefaultSensor(Sensor.TYPE_ROTATION_VECTOR) }
    private val gravity by lazy { sensors?.getDefaultSensor(Sensor.TYPE_ACCELEROMETER) }
    private val magnet by lazy { sensors?.getDefaultSensor(Sensor.TYPE_MAGNETIC_FIELD) }
    private var reply: JavaScriptReplyProxy? = null
    private var wanted = false
    private var listening = false
    private var declination = 0f
    private var accuracy = -1
    private var lastAt = 0L
    private var lastHeading = -1000.0
    private var field = 0f
    private val g = FloatArray(3)
    private val b = FloatArray(3)
    private var haveG = false
    private var haveB = false

    fun attach(view: WebView) {
        activity.lifecycle.addObserver(this)
        WebViewCompat.addWebMessageListener(view, "mapHeading", setOf("http://moqui-shell.localhost")) { _, msg, _, top, proxy ->
            if (!top) return@addWebMessageListener
            val m = runCatching { JSONObject(msg.data.orEmpty().take(2000)) }.getOrNull() ?: return@addWebMessageListener
            reply = proxy
            when (m.optString("type")) {
                "start" -> {
                    if (m.has("latitude") && m.has("longitude")) runCatching {
                        declination = GeomagneticField(m.getDouble("latitude").toFloat(), m.getDouble("longitude").toFloat(), 0f,
                            System.currentTimeMillis()).declination
                    }
                    wanted = true
                    if (magnet == null) post(JSONObject().put("type", "none"))
                    else listen()
                }
                "stop" -> { wanted = false; quiet() }
            }
        }
    }

    private fun post(value: JSONObject) { runCatching { reply?.postMessage(value.toString()) } }

    private fun listen() {
        val manager = sensors ?: return
        val mag = magnet ?: return
        if (listening) return
        listening = true
        val turn = rotation
        if (turn != null) manager.registerListener(this, turn, SensorManager.SENSOR_DELAY_UI)
        else gravity?.let { manager.registerListener(this, it, SensorManager.SENSOR_DELAY_UI) }
        // the magnetometer itself too: its accuracy and its field strength
        manager.registerListener(this, mag, SensorManager.SENSOR_DELAY_UI)
    }

    private fun quiet() {
        if (!listening) return
        listening = false; haveG = false; haveB = false
        sensors?.unregisterListener(this)
    }

    override fun onResume(owner: LifecycleOwner) { if (wanted) listen() }
    override fun onPause(owner: LifecycleOwner) { quiet() }

    override fun onAccuracyChanged(sensor: Sensor, value: Int) {
        if (sensor.type != Sensor.TYPE_MAGNETIC_FIELD || value == accuracy) return
        accuracy = value
        post(JSONObject().put("type", "accuracy").put("accuracy", value))
    }

    override fun onSensorChanged(event: SensorEvent) {
        val matrix = FloatArray(9)
        when (event.sensor.type) {
            Sensor.TYPE_MAGNETIC_FIELD -> {
                System.arraycopy(event.values, 0, b, 0, 3); haveB = true
                field = Math.sqrt((b[0] * b[0] + b[1] * b[1] + b[2] * b[2]).toDouble()).toFloat()
                if (rotation != null || !haveG) return
                if (!SensorManager.getRotationMatrix(matrix, null, g, b)) return
            }
            Sensor.TYPE_ACCELEROMETER -> {
                System.arraycopy(event.values, 0, g, 0, 3); haveG = true
                if (!haveB || !SensorManager.getRotationMatrix(matrix, null, g, b)) return
            }
            Sensor.TYPE_ROTATION_VECTOR -> SensorManager.getRotationMatrixFromVector(matrix, event.values)
            else -> return
        }
        val now = System.currentTimeMillis()
        if (now - lastAt < 100) return
        val heading = azimuth(matrix)
        val change = Math.abs(((heading - lastHeading + 540) % 360) - 180)
        if (change < 1 && now - lastAt < 1000) return
        lastAt = now; lastHeading = heading
        // Earth's field is 25 to 65 µT: far outside, something near the phone bends it
        val interference = haveB && (field < 15f || field > 85f)
        post(JSONObject().put("type", "heading").put("heading", Math.round(heading * 10) / 10.0)
            .put("accuracy", if (accuracy >= 0) accuracy else JSONObject.NULL).put("interference", interference))
    }

    /** Degrees clockwise from true north of the top of the screen, as the person holds the phone. */
    private fun azimuth(matrix: FloatArray): Double {
        val turned = FloatArray(9)
        val display = if (Build.VERSION.SDK_INT >= 30) activity.display?.rotation else @Suppress("DEPRECATION") activity.windowManager.defaultDisplay.rotation
        val (x, y) = when (display) {
            Surface.ROTATION_90 -> SensorManager.AXIS_Y to SensorManager.AXIS_MINUS_X
            Surface.ROTATION_180 -> SensorManager.AXIS_MINUS_X to SensorManager.AXIS_MINUS_Y
            Surface.ROTATION_270 -> SensorManager.AXIS_MINUS_Y to SensorManager.AXIS_X
            else -> SensorManager.AXIS_X to SensorManager.AXIS_Y
        }
        SensorManager.remapCoordinateSystem(matrix, x, y, turned)
        val angles = FloatArray(3)
        SensorManager.getOrientation(turned, angles)
        return ((Math.toDegrees(angles[0].toDouble()) + declination) % 360 + 360) % 360
    }
}
