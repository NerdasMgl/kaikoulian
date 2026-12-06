package com.kaikoulian.recording

import android.media.AudioFormat
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import android.os.SystemClock
import java.io.File
import java.io.FileInputStream
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.min

private const val MAX_RECORDING_SAMPLES = SPEECH_SAMPLE_RATE * 60 * 60

internal class MeetingPcm(private val pcm: RandomAccessFile, val sampleCount: Int) {
  fun read(from: Int, until: Int): FloatArray {
    val bytes = ByteArray((until - from) * Short.SIZE_BYTES)
    pcm.seek(from.toLong() * Short.SIZE_BYTES)
    pcm.readFully(bytes)
    val samples = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer()
    return FloatArray(until - from) { samples.get() / 32768f }
  }
}

internal fun <T> withMeetingPcm(recording: File, cacheDir: File, checkActive: () -> Unit, block: (MeetingPcm) -> T): T {
  val scratch = File.createTempFile("meeting-speech-", ".pcm", cacheDir)
  try {
    return RandomAccessFile(scratch, "rw").use { pcm ->
      // Keep the scratch file reachable only via its open descriptor, even if the process dies.
      check(scratch.delete()) { "无法准备本机转写的临时空间。" }
      val count = FileInputStream(recording).use { source ->
        decodeMeetingAudio(source, pcm, checkActive)
      }
      require(count > 0) { "录音里没有可读取的音频。" }
      block(MeetingPcm(pcm, count))
    }
  } finally {
    scratch.delete()
  }
}

private fun decodeMeetingAudio(source: FileInputStream, pcm: RandomAccessFile, checkActive: () -> Unit): Int {
  val extractor = MediaExtractor()
  try {
    extractor.setDataSource(source.fd)
    val audioTrack = (0 until extractor.trackCount).firstOrNull {
      extractor.getTrackFormat(it).getString(MediaFormat.KEY_MIME)?.startsWith("audio/") == true
    } ?: error("录音里没有可读取的音频。")
    val inputFormat = extractor.getTrackFormat(audioTrack)
    extractor.selectTrack(audioTrack)
    val decoder = MediaCodec.createDecoderByType(requireNotNull(inputFormat.getString(MediaFormat.KEY_MIME)))
    try {
      decoder.configure(inputFormat, null, null, 0)
      decoder.start()
      return drainMeetingAudio(extractor, decoder, pcm, checkActive)
    } finally {
      decoder.release()
    }
  } finally {
    extractor.release()
  }
}

private fun drainMeetingAudio(
  extractor: MediaExtractor,
  decoder: MediaCodec,
  pcm: RandomAccessFile,
  checkActive: () -> Unit,
): Int {
  val info = MediaCodec.BufferInfo()
  var inputFinished = false
  var outputFinished = false
  var resampler: MeetingResampler? = null
  var lastProgress = SystemClock.elapsedRealtime()
  while (!outputFinished) {
    checkActive()
    if (!inputFinished) {
      val index = decoder.dequeueInputBuffer(10_000)
      if (index >= 0) {
        val buffer = requireNotNull(decoder.getInputBuffer(index))
        buffer.clear()
        val count = extractor.readSampleData(buffer, 0)
        if (count < 0) {
          decoder.queueInputBuffer(index, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
          inputFinished = true
        } else {
          decoder.queueInputBuffer(index, 0, count, extractor.sampleTime, 0)
          extractor.advance()
        }
        lastProgress = SystemClock.elapsedRealtime()
      }
    }
    when (val index = decoder.dequeueOutputBuffer(info, 10_000)) {
      MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> {
        check(resampler == null || resampler.sampleCount == 0) { "录音在中途改变了音频格式。" }
        resampler = MeetingResampler(decoder.outputFormat, pcm)
        lastProgress = SystemClock.elapsedRealtime()
      }
      MediaCodec.INFO_TRY_AGAIN_LATER -> {
        check(SystemClock.elapsedRealtime() - lastProgress < 15_000) { "读取录音时等待超时。" }
      }
      else -> if (index >= 0) {
        try {
          if (info.size > 0 && info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG == 0) {
            val converter = resampler ?: MeetingResampler(decoder.getOutputFormat(index), pcm).also { resampler = it }
            val buffer = requireNotNull(decoder.getOutputBuffer(index))
            buffer.limit(info.offset + info.size)
            buffer.position(info.offset)
            converter.append(buffer.order(ByteOrder.nativeOrder()))
          }
        } finally {
          decoder.releaseOutputBuffer(index, false)
        }
        outputFinished = info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0
        lastProgress = SystemClock.elapsedRealtime()
      }
    }
  }
  return resampler?.finish() ?: 0
}

// Average source frames over each output frame. Carry the fractional frame
// across MediaCodec buffers so 44.1 kHz recordings keep their original clock.
private class MeetingResampler(format: MediaFormat, private val output: RandomAccessFile) {
  private val sourceRate = format.getInteger(MediaFormat.KEY_SAMPLE_RATE)
  private val channels = format.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
  private val encoding = if (format.containsKey(MediaFormat.KEY_PCM_ENCODING)) {
    format.getInteger(MediaFormat.KEY_PCM_ENCODING)
  } else {
    AudioFormat.ENCODING_PCM_16BIT
  }
  private val floatPcm = encoding == AudioFormat.ENCODING_PCM_FLOAT
  private val frameBytes = channels * if (floatPcm) Float.SIZE_BYTES else Short.SIZE_BYTES
  private val staged = ByteBuffer.allocate(32 * 1024).order(ByteOrder.LITTLE_ENDIAN)
  private var occupied = 0
  private var weightedSample = 0.0
  var sampleCount = 0
    private set

  init {
    require(sourceRate > 0 && channels > 0 && (floatPcm || encoding == AudioFormat.ENCODING_PCM_16BIT)) {
      "暂时无法读取这种录音格式。"
    }
  }

  fun append(buffer: ByteBuffer) {
    require(buffer.remaining() % frameBytes == 0) { "录音的音频数据不完整。" }
    while (buffer.hasRemaining()) {
      var frame = 0.0
      repeat(channels) {
        frame += if (floatPcm) buffer.float.toDouble() * 32768 else buffer.short.toDouble()
      }
      frame /= channels
      var left = SPEECH_SAMPLE_RATE
      while (left > 0) {
        val portion = min(left, sourceRate - occupied)
        occupied += portion
        weightedSample += frame * portion
        left -= portion
        if (occupied == sourceRate) {
          write(weightedSample / sourceRate)
          weightedSample = 0.0
          occupied = 0
        }
      }
    }
  }

  fun finish(): Int {
    if (occupied > 0) write(weightedSample / occupied)
    flush()
    return sampleCount
  }

  private fun write(value: Double) {
    require(sampleCount < MAX_RECORDING_SAMPLES) { "这份录音超过单次可识别的一小时。" }
    if (!staged.hasRemaining()) flush()
    staged.putShort(value.toInt().coerceIn(Short.MIN_VALUE.toInt(), Short.MAX_VALUE.toInt()).toShort())
    sampleCount++
  }

  private fun flush() {
    output.write(staged.array(), 0, staged.position())
    staged.clear()
  }
}
