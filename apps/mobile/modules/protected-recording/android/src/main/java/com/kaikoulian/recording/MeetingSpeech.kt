package com.kaikoulian.recording

import android.content.Context
import android.net.Uri
import android.system.Os
import com.k2fsa.sherpa.onnx.OfflineModelConfig
import com.k2fsa.sherpa.onnx.OfflineRecognizer
import com.k2fsa.sherpa.onnx.OfflineRecognizerConfig
import com.k2fsa.sherpa.onnx.OfflineSenseVoiceModelConfig
import com.k2fsa.sherpa.onnx.SileroVadModelConfig
import com.k2fsa.sherpa.onnx.Vad
import com.k2fsa.sherpa.onnx.VadModelConfig
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import expo.modules.kotlin.records.Required
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.io.File
import kotlin.math.roundToInt

internal const val SPEECH_SAMPLE_RATE = 16_000
private const val VAD_BLOCK = 512 * 16
private const val MAX_CHUNK = 22 * SPEECH_SAMPLE_RATE
private const val MODEL_ASSETS = "meeting-speech"

internal class SpeechInterval : Record {
  @Field("itemId") @Required var itemId: String = ""
  @Field("startMs") @Required var startMs: Double = -1.0
  @Field("endMs") @Required var endMs: Double = -1.0
}

internal object MeetingSpeech {
  // One worker owns the native sessions, so parallel requests do not duplicate
  // the large model in memory or touch the mutable VAD state at the same time.
  private val mutex = Mutex()
  private var engine: SpeechEngine? = null

  suspend fun prewarm(context: Context) {
    withContext(Dispatchers.IO) { mutex.withLock { engine(context) } }
  }

  suspend fun transcribe(context: Context, uri: String, intervals: List<SpeechInterval>): Map<String, Any> {
    return withContext(Dispatchers.IO) {
      mutex.withLock {
        val recording = recordingFile(context, uri)
        val coroutine = currentCoroutineContext()
        withMeetingPcm(recording, context.cacheDir, coroutine::ensureActive) { audio ->
          val items = linkedMapOf<String, ItemSpeech>()
          for (interval in intervals) {
            coroutine.ensureActive()
            val bounds = interval.sampleSpan(audio.sampleCount)
            val item = items.getOrPut(interval.itemId) { ItemSpeech(interval.itemId) }
            engine(context).recognize(audio, bounds, item) { coroutine.ensureActive() }
          }
          mapOf(
            "durationMs" to milliseconds(audio.sampleCount),
            "items" to items.values.map(ItemSpeech::result),
            "engine" to mapOf(
              "provider" to "sherpa-onnx",
              "model" to "SenseVoice INT8",
              "language" to "zh",
              "vad" to "Silero",
              "sampleRate" to SPEECH_SAMPLE_RATE,
              "confidence" to null,
            ),
          )
        }
      }
    }
  }

  private fun engine(context: Context): SpeechEngine = engine ?: SpeechEngine(context).also { engine = it }

  private fun recordingFile(context: Context, source: String): File {
    val uri = Uri.parse(source)
    val path = uri.path
    require(uri.scheme == "file" && uri.authority.isNullOrEmpty() && path != null) { "请使用本机保存的原音。" }
    val file = File(path).canonicalFile
    val recordings = File(context.filesDir, "meeting").canonicalFile
    require(file.path.startsWith(recordings.path + File.separator) && file.isFile) { "找不到本机保存的原音。" }
    return file
  }
}

private data class SampleSpan(val start: Int, val end: Int) {
  fun times() = mapOf("startMs" to milliseconds(start), "endMs" to milliseconds(end))
}

private fun SpeechInterval.sampleSpan(count: Int): SampleSpan {
  val samplesPerMs = SPEECH_SAMPLE_RATE / 1000.0
  val duration = count / samplesPerMs
  require(itemId.isNotBlank() && startMs >= 0 && startMs < duration && endMs.isFinite() && endMs > startMs) {
    "答题时间范围与录音长度不符。"
  }
  val start = (startMs * samplesPerMs).roundToInt()
  val end = (endMs.coerceAtMost(duration) * samplesPerMs).roundToInt()
  require(start < end) { "答题时间范围与录音长度不符。" }
  return SampleSpan(start, end)
}

private fun milliseconds(samples: Int) = (samples.toLong() * 1000 + SPEECH_SAMPLE_RATE / 2).div(SPEECH_SAMPLE_RATE).toInt()

private class ItemSpeech(private val itemId: String) {
  private val text = StringBuilder()
  private val segments = mutableListOf<Map<String, Any>>()
  private val missing = mutableListOf<Map<String, Int>>()

  fun add(span: SampleSpan, recognized: String) {
    val times = span.times()
    if (times.getValue("startMs") == times.getValue("endMs")) return
    if (recognized.isEmpty()) {
      missing += times
    } else {
      text.append(recognized)
      segments += times + ("text" to recognized)
    }
  }

  fun result() = mapOf(
    "itemId" to itemId,
    "text" to text.toString(),
    "segments" to segments,
    "unrecognizedSpeech" to missing,
  )
}

private class SpeechEngine(context: Context) {
  private val recognizer: OfflineRecognizer
  private val vad: Vad

  init {
    val model = prepareModel(context, "model.int8.onnx", 239_233_841)
    val tokens = prepareModel(context, "tokens.txt", 315_894)
    val config = OfflineRecognizerConfig(
      modelConfig = OfflineModelConfig(
        senseVoice = OfflineSenseVoiceModelConfig(
          model = model,
          language = "zh",
          useInverseTextNormalization = true,
        ),
        tokens = tokens,
        numThreads = 2,
      ),
    )
    recognizer = OfflineRecognizer(config = config)
    try {
      vad = Vad(context.assets, VadModelConfig(
        sileroVadModelConfig = SileroVadModelConfig(
          model = "$MODEL_ASSETS/silero_vad.onnx",
          minSilenceDuration = .55f,
          minSpeechDuration = .16f,
          maxSpeechDuration = 24f,
        ),
      ))
    } catch (failure: Throwable) {
      recognizer.release()
      throw failure
    }
  }

  fun recognize(audio: MeetingPcm, interval: SampleSpan, item: ItemSpeech, checkActive: () -> Unit) {
    val spans = detectSpeech(audio, interval, checkActive)
    for ((index, span) in spans.withIndex()) {
      val floor = if (index == 0) interval.start else (spans[index - 1].end + span.start) / 2
      val ceiling = if (index == spans.lastIndex) interval.end else (span.end + spans[index + 1].start) / 2
      var begin = maxOf(floor, span.start - 8_800)
      val limit = minOf(ceiling, span.end + 2_400)
      while (begin < limit) {
        checkActive()
        val end = chunkEnd(audio, begin, limit)
        val voice = SampleSpan(maxOf(span.start, begin), minOf(span.end, end))
        if (voice.end > voice.start) {
          item.add(voice, decode(audio.read(begin, end)))
        }
        begin = end
      }
    }
  }

  private fun detectSpeech(audio: MeetingPcm, interval: SampleSpan, checkActive: () -> Unit): List<SampleSpan> {
    val spans = mutableListOf<SampleSpan>()
    fun collect() {
      while (!vad.empty()) {
        val segment = vad.front()
        vad.pop()
        val start = interval.start + segment.start.coerceAtLeast(0).toInt()
        val end = minOf(interval.end, start + segment.samples.size)
        if (end > start) spans += SampleSpan(start, end)
      }
    }
    vad.reset()
    for (start in interval.start until interval.end step VAD_BLOCK) {
      checkActive()
      vad.acceptWaveform(audio.read(start, minOf(interval.end, start + VAD_BLOCK)))
      collect()
    }
    vad.acceptWaveform(FloatArray(SPEECH_SAMPLE_RATE))
    vad.flush()
    collect()
    return spans
  }

  private fun decode(samples: FloatArray): String {
    val stream = recognizer.createStream()
    try {
      stream.acceptWaveform(samples, SPEECH_SAMPLE_RATE)
      recognizer.decode(stream)
      return recognizer.getResult(stream).text.trim()
    } finally {
      stream.release()
    }
  }
}

// Cap SenseVoice's attention window during sustained speech. Split near a quiet
// 20 ms frame in the last four seconds of the window to avoid cutting a word.
private fun chunkEnd(audio: MeetingPcm, begin: Int, limit: Int): Int {
  val maximum = begin + MAX_CHUNK
  if (maximum >= limit) return limit
  val lookupStart = maximum - 4 * SPEECH_SAMPLE_RATE
  val tail = audio.read(lookupStart, maximum)
  val frame = SPEECH_SAMPLE_RATE / 50
  var best = maximum
  var quietest = Float.POSITIVE_INFINITY
  for (offset in tail.indices step frame) {
    var energy = 0f
    for (index in offset until offset + frame) energy += tail[index] * tail[index]
    if (energy <= quietest) {
      best = lookupStart + offset + frame / 2
      quietest = energy
    }
  }
  return best
}

private fun prepareModel(context: Context, name: String, bytes: Long): String {
  // Loading from a path avoids allocating another complete model buffer in JNI.
  val directory = File(context.noBackupFilesDir, "meeting-speech-c71f0ce0")
  check(directory.isDirectory || directory.mkdirs()) { "无法准备本机转写模型目录。" }
  val destination = File(directory, name)
  if (destination.length() == bytes) return destination.path
  val staging = File(directory, "$name.tmp")
  try {
    context.assets.open("$MODEL_ASSETS/$name").use { input ->
      staging.outputStream().use { output -> input.copyTo(output) }
    }
    check(staging.length() == bytes) { "本机转写模型文件不完整。" }
    Os.rename(staging.path, destination.path)
  } finally {
    staging.delete()
  }
  return destination.path
}
