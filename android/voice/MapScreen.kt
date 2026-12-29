package org.moqui.mobile

import android.content.Intent
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.os.Handler
import android.os.Looper
import android.view.PixelCopy
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import android.widget.ImageView
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebViewCompat
import org.json.JSONObject
import java.io.File

/**
 * The map under the status bar ("mapScreen" port, main.js): while the map page is up the webview starts at the top of
 * the screen and the page keeps its own controls below the bar with the height this port gives. Another page (the
 * shell's own, a server's) asks for nothing and stays below the bar. `dark` picks the color of the clock and icons.
 *
 * The start: a picture of the map screen of the last visit stands until the page is ready, so the app opens on a map
 * and not on a blank page. The page asks for the picture at rest (`keep`) and says when it is drawn (`ready`). The
 * picture stays in the app's own files.
 */
internal class MapScreen(private val activity: MainActivity) {
    private var under = false
    private var reply: JavaScriptReplyProxy? = null
    private var told = -1
    private var cover: ImageView? = null
    private val main = Handler(Looper.getMainLooper())
    private val night get() = activity.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
    private fun picture(dark: Boolean) = File(activity.noBackupFilesDir, if (dark) "start-dark.jpg" else "start.jpg")

    fun attach(view: WebView) {
        val content = activity.findViewById<View>(android.R.id.content)
        showStart()
        ViewCompat.setOnApplyWindowInsetsListener(content) { v, insets ->
            val bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
            v.setPadding(bars.left, if (under) 0 else bars.top, bars.right, bars.bottom)
            tell(if (under) bars.top else 0)
            WindowInsetsCompat.CONSUMED
        }
        WebViewCompat.addWebMessageListener(view, "mapScreen", setOf("http://moqui-shell.localhost")) { _, msg, _, top, proxy ->
            if (!top) return@addWebMessageListener
            val m = runCatching { JSONObject(msg.data.orEmpty().take(60_000)) }.getOrNull() ?: return@addWebMessageListener
            // Share: the text and its link, in Android's own share sheet.
            m.optJSONObject("share")?.let { s ->
                val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, s.optString("text").take(50_000))
                    .putExtra(Intent.EXTRA_SUBJECT, s.optString("title").take(200)).putExtra(Intent.EXTRA_TITLE, s.optString("title").take(200))
                runCatching { activity.startActivity(Intent.createChooser(send, null)) }
                return@addWebMessageListener
            }
            if (m.optBoolean("ready")) { hideStart(); return@addWebMessageListener }
            if (m.optBoolean("keep")) { keepStart(m.optBoolean("dark")); return@addWebMessageListener }
            if (reply !== proxy) { reply = proxy; told = -1 }
            under = m.optBoolean("under")
            val dark = m.optBoolean("dark")
            WindowCompat.getInsetsController(activity.window, view).apply {
                isAppearanceLightStatusBars = !dark; isAppearanceLightNavigationBars = !dark
            }
            content.setBackgroundColor(if (dark) Color.rgb(27, 34, 37) else Color.WHITE)
            ViewCompat.requestApplyInsets(content)
        }
    }

    private fun showStart() {
        val decor = activity.window.decorView as? ViewGroup ?: return
        val image = runCatching { BitmapFactory.decodeFile(picture(night).path) }.getOrNull() ?: return
        // A picture of another screen size or direction would be stretched.
        val size = activity.resources.displayMetrics
        if ((image.width > image.height) != (size.widthPixels > size.heightPixels)) return
        cover = ImageView(activity).apply {
            setImageBitmap(image); scaleType = ImageView.ScaleType.FIT_XY
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO; elevation = 40f
        }
        decor.addView(cover, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        // A page that never says it is ready (a server's page, an error) is not hidden for long.
        main.postDelayed({ hideStart() }, 9000)
    }

    private fun hideStart() {
        val view = cover ?: return
        cover = null
        view.animate().alpha(0f).setDuration(160).withEndAction { (view.parent as? ViewGroup)?.removeView(view) }.start()
    }

    private fun keepStart(dark: Boolean) {
        if (cover != null || !activity.hasWindowFocus() || dark != night) return
        val decor = activity.window.decorView
        if (decor.width <= 0 || decor.height <= 0) return
        val image = Bitmap.createBitmap(decor.width / 2, decor.height / 2, Bitmap.Config.RGB_565)
        runCatching {
            PixelCopy.request(activity.window, image, { result ->
                if (result == PixelCopy.SUCCESS) Thread {
                    runCatching {
                        val file = picture(dark); val part = File(file.path + ".part")
                        part.outputStream().use { image.compress(Bitmap.CompressFormat.JPEG, 82, it) }
                        part.renameTo(file)
                    }
                }.start()
            }, main)
        }
    }

    /** The bar's height in the page's own pixels. */
    private fun tell(top: Int) {
        if (top == told) return
        told = top
        runCatching { reply?.postMessage(JSONObject().put("top", Math.round(top / activity.resources.displayMetrics.density)).toString()) }
    }
}
