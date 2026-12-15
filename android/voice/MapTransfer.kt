package org.moqui.mobile

import android.annotation.SuppressLint
import android.app.*
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.*
import android.webkit.*
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebViewCompat
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.net.URL
import javax.net.ssl.HttpsURLConnection

private const val ORIGIN = "http://moqui-shell.localhost"
private const val CHANNEL = "offline-regions"
private const val NOTICE = 8243
// Copernicus GLO-30 elevation, one public Cloud Optimized GeoTIFF per degree square.
private const val DEM_HOST = "copernicus-dem-30m.s3.amazonaws.com"
private val DEM_PATH = Regex("/Copernicus_DSM_COG_10_[NS][0-9]{2}_00_[EW][0-9]{3}_00_DEM/Copernicus_DSM_COG_10_[NS][0-9]{2}_00_[EW][0-9]{3}_00_DEM\\.tif")

// The screen controls the service, but never owns the active download or its WebView.
internal object TransferControl {
    var listener: JavaScriptReplyProxy? = null
    var service: MapTransfer? = null
    var state = JSONObject().put("state","idle")
    fun send(value: JSONObject) {
        state = value
        runCatching { listener?.postMessage(value.toString()) }
    }
    fun attach(view: WebView, activity: MainActivity) {
        WebViewCompat.addWebMessageListener(view, "mapTransfer", setOf(ORIGIN)) { _, msg, _, top, reply ->
            if (!top) return@addWebMessageListener
            listener = reply
            val data = msg.data.orEmpty()
            when {
                data == "status" -> send(state)
                data == "pause" -> service?.finish("paused")
                data.length <= 80000 && state.optString("state") != "running" && activity.hasWindowFocus() -> {
                    send(JSONObject().put("state","running").put("label","Preparing…"))
                    try {
                        activity.startForegroundService(Intent(activity, MapTransfer::class.java).putExtra("job",data))
                    } catch (_: Exception) { send(JSONObject().put("state","failed")) }
                }
                else -> send(state)
            }
        }
    }
}

class MapTransfer : Service() {
    private var worker: WebView? = null
    private var last = 0L
    private var lock: PowerManager.WakeLock? = null
    private var ended = false
    private val notifications get() = getSystemService(NOTIFICATION_SERVICE) as NotificationManager
    override fun onBind(intent: Intent?) = null
    private fun notice(label: String, percent: Int, active: Boolean): Notification {
        val flags = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        val open = PendingIntent.getActivity(this, NOTICE, Intent(this, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP),flags)
        val builder = Notification.Builder(this,CHANNEL)
            .setContentTitle(if (active) "Downloading offline maps" else "Offline maps")
            .setContentText(label).setSmallIcon(android.R.drawable.stat_sys_download)
            .setContentIntent(open).setOngoing(active).setOnlyAlertOnce(true).setAutoCancel(!active)
        if (active) {
            val stop = PendingIntent.getService(this,NOTICE,Intent(this,MapTransfer::class.java).setAction("pause"),flags)
            builder.setProgress(100,percent,percent<0)
                .addAction(Notification.Action.Builder(null,"Pause",stop).build())
        }
        return builder.build()
    }
    @SuppressLint("SetJavaScriptEnabled","WakelockTimeout")
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action=="pause") { finish("paused"); return START_NOT_STICKY }
        if (worker!=null) return START_REDELIVER_INTENT
        TransferControl.service=this
        notifications.createNotificationChannel(NotificationChannel(CHANNEL,"Offline maps",NotificationManager.IMPORTANCE_LOW))
        val initial=notice("Preparing…",-1,true)
        if (Build.VERSION.SDK_INT>=29) startForeground(NOTICE,initial,ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        else startForeground(NOTICE,initial)
        val job=intent?.getStringExtra("job")
        if (job==null) { finish("failed");return START_NOT_STICKY }
        try {
            lock=(getSystemService(POWER_SERVICE) as PowerManager).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK,"Map:Transfer")
            lock?.acquire(6*60*60*1000L)
            TransferControl.send(JSONObject().put("state","running").put("label","Preparing…"))
            val view=WebView(this)
            worker=view
            view.settings.apply {
                javaScriptEnabled=true
                domStorageEnabled=true
                allowFileAccess=false
                allowContentAccess=false
            }
            // The one WebView renderer is shared with the map. Keep it important while the map is hidden.
            view.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT,false)
            view.webChromeClient=object: WebChromeClient(){
                override fun onConsoleMessage(m: ConsoleMessage):Boolean {
                    android.util.Log.i("MapTransfer","Worker: "+m.message().take(300))
                    return true
                }
            }
            view.webViewClient=object: WebViewClient(){
                override fun onPageFinished(v:WebView,url:String?) { android.util.Log.i("MapTransfer","Worker page loaded") }
                override fun shouldOverrideUrlLoading(v:WebView,r:WebResourceRequest)=true
                override fun shouldInterceptRequest(v:WebView,r:WebResourceRequest):WebResourceResponse {
                    try {
                        val u=r.url
                        require(u.scheme=="http" && u.authority=="moqui-shell.localhost")
                        if (u.path=="/range") return range(u)
                        val file=u.lastPathSegment
                        // A data document with an http base URL fails to load. Serve the page like the map's own.
                        if (file=="transfer.html") return WebResourceResponse("text/html","utf-8",
                            ByteArrayInputStream("<!doctype html><script src='/transfer.js'></script>".toByteArray()))
                        require(file in listOf("tiles.js","regions.js","stream.js","reader.js","engine.js","download.js","dem.js","transfer.js"))
                        return WebResourceResponse("application/javascript","utf-8",assets.open("transfer/$file"))
                    } catch (e:Exception) {
                        android.util.Log.w("MapTransfer","Request refused: ${r.url.path} ${e.javaClass.simpleName}")
                        return WebResourceResponse("text/plain","utf-8",503,"Unavailable",emptyMap(),ByteArrayInputStream(byteArrayOf()))
                    }
                }
                override fun onRenderProcessGone(v:WebView,detail:RenderProcessGoneDetail):Boolean {
                    finish("failed");return true
                }
            }
            WebViewCompat.addWebMessageListener(view,"transferPort",setOf(ORIGIN)){ _, message, _, top, reply ->
                if (!top || ended) return@addWebMessageListener
                val value=message.data.orEmpty()
                when(value){
                    "ready" -> { android.util.Log.i("MapTransfer","Worker ready"); reply.postMessage(job) }
                    "done","failed" -> finish(value)
                    else -> {
                        val now=SystemClock.elapsedRealtime()
                        if (now-last>=1000) {
                            last=now
                            val status=JSONObject(value)
                            TransferControl.send(status)
                            val percent=status.optInt("percent",-1)
                            android.util.Log.i("MapTransfer","Saved batch, progress $percent%")
                            notifications.notify(NOTICE,notice(status.getString("label"),percent,true))
                        }
                    }
                }
            }
            view.loadUrl("$ORIGIN/transfer.html")
        } catch (_:Exception) { finish("failed") }
        return START_REDELIVER_INTENT
    }
    private fun range(uri: android.net.Uri): WebResourceResponse {
        val url=URL(requireNotNull(uri.getQueryParameter("url")))
        require(url.protocol=="https" && url.port == -1 && url.userInfo==null && url.query==null && url.ref==null)
        val json=url.host=="stac.overturemaps.org" && url.path.endsWith(".json")
        val conn=url.openConnection() as HttpsURLConnection
        val limit=if(json) 16777216 else {
            require((url.host=="overturemaps-extras-us-west-2.s3.us-west-2.amazonaws.com" &&
                url.path.matches(Regex("/tiles/[0-9.-]+/(base|places|addresses|transportation)\\.pmtiles"))) ||
                (url.host=="overturemaps-us-west-2.s3.us-west-2.amazonaws.com" &&
                    url.path.startsWith("/release/") && url.path.endsWith(".parquet")) ||
                (url.host==DEM_HOST && url.path.matches(DEM_PATH)))
            val a=requireNotNull(uri.getQueryParameter("start")).toLong()
            val b=requireNotNull(uri.getQueryParameter("end")).toLong()
            require(a>=0 && b>a && b-a<=2097152)
            conn.setRequestProperty("Range","bytes=$a-${b-1}")
            (b-a).toInt()
        }
        try {
            conn.instanceFollowRedirects=false
            conn.connectTimeout=15000
            conn.readTimeout=30000
            conn.setRequestProperty("User-Agent","MRMoqui/1.0 (offline maps)")
            conn.setRequestProperty("Accept-Encoding","identity")
            // An elevation tile is missing over open sea. Say so, so the section is saved without that part.
            if(url.host==DEM_HOST && conn.responseCode in listOf(403,404))
                return WebResourceResponse("application/octet-stream",null,404,"Not Found",emptyMap(),ByteArrayInputStream(byteArrayOf()))
            require(conn.responseCode==(if(json) 200 else 206))
            val data=java.io.ByteArrayOutputStream()
            conn.inputStream.use { input ->
                val buf=ByteArray(32768)
                while(true){
                    val n=input.read(buf)
                    if(n<0)break
                    require(data.size()+n<=limit)
                    data.write(buf,0,n)
                }
            }
            require(json || data.size()==limit)
            return WebResourceResponse("application/octet-stream",null,ByteArrayInputStream(data.toByteArray()))
        } finally { conn.disconnect() }
    }
    override fun onTimeout(startId:Int,fgsType:Int) { finish("paused") }
    fun finish(state:String) {
        if(ended)return
        ended=true
        val label=when(state) {
            "done" -> "Map saved offline"
            "paused" -> "Download paused"
            else -> "Download interrupted. Check storage and connection."
        }
        android.util.Log.i("MapTransfer",state)
        TransferControl.send(JSONObject().put("state",state).put("label",label))
        stopForeground(STOP_FOREGROUND_REMOVE)
        runCatching { notifications.notify(NOTICE,notice(label,0,false)) }
        stopSelf()
    }
    override fun onDestroy(){
        if (TransferControl.service===this) TransferControl.service=null
        worker?.destroy();worker=null
        lock?.let { if(it.isHeld)it.release() }
        super.onDestroy()
    }
}
