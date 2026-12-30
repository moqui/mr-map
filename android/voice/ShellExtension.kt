package org.moqui.mobile

import org.moqui.models.ModelJob
import android.Manifest
import android.annotation.SuppressLint
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.Handler
import android.os.Looper
import android.util.Base64
import android.webkit.WebView
import androidx.activity.result.contract.ActivityResultContracts
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.k2fsa.sherpa.onnx.*
import org.json.JSONObject
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.Executors
import kotlin.concurrent.thread

/** Only the local top-level page can start a single, bounded search. */
internal class ShellExtension(private val activity: MainActivity) : DefaultLifecycleObserver {
    private val main = Handler(Looper.getMainLooper())
    private val sos = MapSos(activity)
    private val compass = MapCompass(activity)
    private val shareMore = MapShareMore(activity)
    private val screen = MapScreen(activity)
    private val worker = Executors.newSingleThreadExecutor()
    @Volatile private var current: Request? = null
    private var asking = false
    private class Request(val id: Int, val reply: JavaScriptReplyProxy) {
        @Volatile var recording = true
        fun send(state: String, text: String = "") {
            reply.postMessage(JSONObject().put("id", id).put("state", state).put("text", text).toString())
        }
    }
    private val permission = activity.registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        asking = false
        val request = current ?: return@registerForActivityResult
        if (!granted) complete(request, "denied")
        else worker.execute { recognize(request) }
    }

    // Only the synthesis thread owns the model. Its replies use the same WAV format as the device speech API.
    private val directions = Executors.newSingleThreadExecutor()
    private var synthesizer: OfflineTts? = null
    private var speaking = false

    // Open the model and its auxiliary dictionary together from private storage.
    private fun speechFile(name: String): String {
        val file = java.io.File(activity.cacheDir, name)
        activity.assets.open("directions/$name").use { source ->
            file.outputStream().use { sink -> source.copyTo(sink) }
        }
        return file.absolutePath
    }

    private fun synthesize(text: String): String {
        if (!ModelJob.ready("directions/")) return ""
        val engine = synthesizer ?: OfflineTts(null, OfflineTtsConfig(
            model = OfflineTtsModelConfig(vits = OfflineTtsVitsModelConfig(
                model = ModelJob.path("directions/en_US-ljspeech-medium.onnx"),
                tokens = speechFile("tokens.txt"),
                lexicon = speechFile("lexicon.txt")
            ), numThreads = 2)
        )).also { synthesizer = it }
        val audio = engine.generate(text, 0, 1f)
        val rate = audio.sampleRate
        require(rate in 8000..48000 && audio.samples.size in 1..(rate * 25))
        val size = audio.samples.size * 2
        val wav = ByteBuffer.allocate(size + 44).order(ByteOrder.LITTLE_ENDIAN)
        wav.put("RIFF".toByteArray()).putInt(36 + size).put("WAVEfmt ".toByteArray()).putInt(16)
        wav.putShort(1).putShort(1).putInt(rate).putInt(rate * 2).putShort(2).putShort(16)
        wav.put("data".toByteArray()).putInt(size)
        for (sample in audio.samples) wav.putShort((sample.coerceIn(-1f, 1f) * 32767).toInt().toShort())
        return Base64.encodeToString(wav.array(), Base64.NO_WRAP)
    }

    fun attach(view: WebView) {
        ModelJob.schedule(activity)
        activity.lifecycle.addObserver(this)
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return
        TransferControl.attach(view,activity)
        GuideControl.attach(view,activity)
        sos.attach(view)
        compass.attach(view)
        shareMore.attach(view)
        screen.attach(view)
        WebViewCompat.addWebMessageListener(view, "localDirections", setOf("http://moqui-shell.localhost")) {
            _, message, _, top, reply ->
            if (!top) return@addWebMessageListener
            val parts = message.data?.split(':', limit = 2) ?: return@addWebMessageListener
            val id = parts.first().toIntOrNull() ?: return@addWebMessageListener
            val text = parts.getOrNull(1) ?: return@addWebMessageListener
            if (speaking || text.isBlank() || text.length > 320 ||
                !activity.lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) {
                reply.postMessage("$id:")
                return@addWebMessageListener
            }
            speaking = true
            directions.execute {
                val wav = try { synthesize(text) }
                    catch (e: Exception) { android.util.Log.w("Directions", "Synthesis failed: "+e.javaClass.simpleName); "" }
                    catch (e: LinkageError) { android.util.Log.w("Directions", "Native voice unavailable: "+e.javaClass.simpleName); "" }
                main.post {
                    speaking = false
                    if (!activity.isDestroyed) reply.postMessage("$id:$wav")
                }
            }
        }
        WebViewCompat.addWebMessageListener(view, "localVoice", setOf("http://moqui-shell.localhost")) {
            _, message, _, top, reply ->
            if (!top) return@addWebMessageListener
            val parts = message.data?.split(':') ?: return@addWebMessageListener
            val id = parts.getOrNull(1)?.toIntOrNull() ?: return@addWebMessageListener
            when (parts.first()) {
                "status" -> {
                    ModelJob.schedule(activity)
                    run {
                        val request = Request(id, reply)
                        request.send("status", "Directions: " + ModelJob.status("directions/") +
                            "\nVoice search: " + ModelJob.status("voice/"))
                    }
                }
                "cancel" -> if (current?.id == id) current = null
                "start" -> {
                    val request = Request(id, reply)
                    if (!ModelJob.ready("voice/")) {
                        ModelJob.schedule(activity)
                        request.send("preparing")
                    } else if (asking || current != null || !activity.lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) {
                        request.send("busy")
                    } else {
                        current = request
                        asking = true
                        permission.launch(Manifest.permission.RECORD_AUDIO)
                    }
                }
            }
        }
    }

    override fun onStop(owner: LifecycleOwner) {
        current?.let { complete(it, "cancelled") }
        worker.execute { listener?.release(); listener = null }
    }
    override fun onDestroy(owner: LifecycleOwner) {
        TransferControl.listener=null
        GuideControl.listener=null
        worker.execute { listener?.release(); listener = null }
        worker.shutdown()
        directions.execute { synthesizer?.release() }
        directions.shutdown()
    }

    private fun complete(request: Request, state: String, text: String = "") {
        if (current !== request) return
        current = null
        request.send(state, text)
    }

    // Record while the model loads. The queue holds at most 15 seconds of mono PCM.
    @SuppressLint("MissingPermission")
    private fun capture(request: Request, frames: LinkedBlockingQueue<FloatArray>) {
        try {
            val channel = AudioFormat.CHANNEL_IN_MONO
            val format = AudioFormat.ENCODING_PCM_16BIT
            val mic = AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, 16000, channel, format,
                maxOf(16000, AudioRecord.getMinBufferSize(16000, channel, format)))
            try {
                mic.startRecording()
                check(mic.recordingState == AudioRecord.RECORDSTATE_RECORDING)
                main.post { if (current === request) request.send("listening") }
                val buffer = ShortArray(1600)
                var left = 240000
                while (current === request && request.recording && left > 0) {
                    val n = mic.read(buffer, 0, minOf(buffer.size, left))
                    check(n > 0)
                    frames.put(FloatArray(n) { buffer[it] / 32768f })
                    left -= n
                }
            } finally { mic.release() }
        } catch (_: Exception) {
            main.post { complete(request, "microphone") }
        } finally { frames.offer(FloatArray(0)) }
    }

    private var listener: OnlineRecognizer? = null   // used only on `worker`

    private fun recognize(request: Request) {
        if (current !== request) return
        val frames = LinkedBlockingQueue<FloatArray>()
        val recorder = thread(name = "Voice capture") { capture(request, frames) }
        try {
            // the model stays loaded while the app is open: the next voice search starts at once
            val recognizer = listener ?: OnlineRecognizer(null, OnlineRecognizerConfig(
                modelConfig = OnlineModelConfig(
                    transducer = OnlineTransducerModelConfig(encoder = ModelJob.path("voice/encoder.int8.onnx"),
                        decoder = ModelJob.path("voice/decoder.int8.onnx"), joiner = ModelJob.path("voice/joiner.int8.onnx")),
                    tokens = ModelJob.tokens(activity),
                    numThreads = (Runtime.getRuntime().availableProcessors() / 2).coerceIn(2, 4)), enableEndpoint = true)).also { listener = it }
            val stream = recognizer.createStream()
            try {
                var text = ""
                var heard = 0
                // the model loses a word at the very start of its sound: "Fifty West Broadway" became "West Broadway"
                stream.acceptWaveform(FloatArray(8000), 16000)
                while (current === request) {
                    val frame = frames.take()
                    if (frame.isEmpty()) {
                        stream.acceptWaveform(FloatArray(19200), 16000)
                        stream.inputFinished()
                    } else stream.acceptWaveform(frame, 16000)
                    while (current === request && recognizer.isReady(stream)) recognizer.decode(stream)
                    val next = recognizer.getResult(stream).text.trim()
                    if (next.isNotBlank() && text != next) {
                        text = next
                        main.post { if (current === request) request.send("partial", next) }
                    }
                    if (frame.isEmpty()) break
                    heard += frame.size
                    // a pause after the words ends it; so do 8 seconds with no words
                    if (if (text.isEmpty()) heard >= 128000 else recognizer.isEndpoint(stream)) request.recording = false
                }
                main.post { complete(request, "done", text) }
            } finally { stream.release() }
        } catch (_: Exception) {
            main.post { complete(request, "failed") }
        } catch (_: LinkageError) {
            main.post { complete(request, "failed") }
        } finally {
            request.recording = false
            recorder.join()
        }
    }
}
