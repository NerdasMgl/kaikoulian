import AVFoundation
import Foundation
import SherpaOnnxC

private let sampleRate = 16_000
private let blockSize = 512 * 16

private enum SpeechFailure: LocalizedError {
  case audio, interval, model, recognition

  var errorDescription: String? {
    switch self {
    case .audio: return "无法读取这段已保存的录音，请检查原声是否能播放。"
    case .interval: return "答题时间范围与录音长度不符。"
    case .model: return "无法初始化手机上的中文转写模型。"
    case .recognition: return "转写未完成，请重试已保存的录音。"
    }
  }
}

private final class SpeechBundleMarker {}

// Serialize all model access while keeping file decoding and CPU inference off the main actor.
actor MeetingSpeech {
  struct Interval: Sendable {
    let itemId: String
    let startMs: Double
    let endMs: Double
  }

  private var recognizer: OpaquePointer?

  deinit {
    if let recognizer { SherpaOnnxDestroyOfflineRecognizer(recognizer) }
  }

  func releaseRecognizer() {
    if let recognizer { SherpaOnnxDestroyOfflineRecognizer(recognizer) }
    recognizer = nil
  }

  func prewarm() throws {
    _ = try loadRecognizer()
  }

  func transcribe(_ uri: String, intervals: [Interval]) async throws -> [String: Any] {
    guard let url = URL(string: uri), url.isFileURL else { throw SpeechFailure.audio }
    let asset = AVURLAsset(url: url)
    guard let track = try? await asset.loadTracks(withMediaType: .audio).first,
          let timeRange = try? await track.load(.timeRange),
          timeRange.end.seconds.isFinite, timeRange.end.seconds > 0,
          timeRange.end.seconds <= 3_600 else { throw SpeechFailure.audio }

    let durationFrames = frameIndex(timeRange.end)
    let ranges = try intervals.map { interval -> Range<Int> in
      let durationMs = Double(durationFrames) / 16
      guard !interval.itemId.isEmpty, interval.startMs.isFinite, interval.endMs.isFinite,
            interval.startMs >= 0, interval.startMs < durationMs, interval.endMs > interval.startMs else {
        throw SpeechFailure.interval
      }
      let start = Int((interval.startMs * 16).rounded())
      let end = Int((min(interval.endMs, durationMs) * 16).rounded())
      guard start < end else { throw SpeechFailure.interval }
      return start..<end
    }

    var timelines: [SpeechTimeline] = []
    var indexes: [String: Int] = [:]
    if !ranges.isEmpty {
      let recognizer = try loadRecognizer()
      let model = try Self.modelPath("silero_vad", extension: "onnx")
      guard let vad = KKLCreateSilero(model) else { throw SpeechFailure.model }
      defer { SherpaOnnxDestroyVoiceActivityDetector(vad) }
      for (interval, range) in zip(intervals, ranges) {
        try Task.checkCancellation()
        SherpaOnnxVoiceActivityDetectorReset(vad)
        var pass = SpeechPass(range: range, vad: vad, recognizer: recognizer)
        try pass.read(asset: asset, track: track)
        let index: Int
        if let existing = indexes[interval.itemId] {
          index = existing
        } else {
          index = timelines.count
          indexes[interval.itemId] = index
          timelines.append(SpeechTimeline(itemId: interval.itemId))
        }
        timelines[index].segments.append(contentsOf: pass.segments)
        timelines[index].unrecognized.append(contentsOf: pass.unrecognized)
      }
    }

    return [
      "durationMs": milliseconds(durationFrames),
      "items": timelines.map(\.result),
      "engine": [
        "provider": "sherpa-onnx", "model": "SenseVoice INT8", "language": "zh",
        "vad": "Silero", "sampleRate": sampleRate, "confidence": NSNull(),
        "device": "ios", "mode": "offline"
      ] as [String: Any]
    ]
  }

  private func loadRecognizer() throws -> OpaquePointer {
    if let recognizer { return recognizer }
    let model = try Self.modelPath("model.int8", extension: "onnx")
    let tokens = try Self.modelPath("tokens", extension: "txt")
    guard let created = KKLCreateSenseVoice(model, tokens) else { throw SpeechFailure.model }
    recognizer = created
    return created
  }

  private static func modelPath(_ name: String, extension fileExtension: String) throws -> String {
    let bundleName = "ProtectedRecordingSpeechModels"
    let owner = Bundle(for: SpeechBundleMarker.self)
    guard let bundleURL = owner.url(forResource: bundleName, withExtension: "bundle")
            ?? Bundle.main.url(forResource: bundleName, withExtension: "bundle"),
          let bundle = Bundle(url: bundleURL),
          let path = bundle.path(forResource: name, ofType: fileExtension) else { throw SpeechFailure.model }
    return path
  }
}

private struct SpeechTimeline {
  let itemId: String
  var segments: [[String: Any]] = []
  var unrecognized: [[String: Int]] = []

  var result: [String: Any] {
    ["itemId": itemId, "text": segments.compactMap { $0["text"] as? String }.joined(),
     "segments": segments, "unrecognizedSpeech": unrecognized]
  }
}

private struct SpeechPass {
  let range: Range<Int>
  let vad: OpaquePointer
  let recognizer: OpaquePointer
  private(set) var segments: [[String: Any]] = []
  private(set) var unrecognized: [[String: Int]] = []

  // Keep the detector's 32 seconds of lookbehind and the word-start context.
  // A long recording can stream through this buffer without keeping all its PCM in memory.
  private var recent: [Float] = []
  private var recentStart = 0
  private var framesReceived = 0
  private var previousSpeechEnd = 0
  private let silence = [Float](repeating: 0, count: blockSize)

  init(range: Range<Int>, vad: OpaquePointer, recognizer: OpaquePointer) {
    self.range = range
    self.vad = vad
    self.recognizer = recognizer
  }

  mutating func read(asset: AVAsset, track: AVAssetTrack) throws {
    let reader = try AVAssetReader(asset: asset)
    reader.timeRange = CMTimeRange(start: CMTime(value: Int64(range.lowerBound), timescale: Int32(sampleRate)),
                                   duration: CMTime(value: Int64(range.count), timescale: Int32(sampleRate)))
    let pcm: [String: Any] = [
      AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: sampleRate, AVNumberOfChannelsKey: 1,
      AVLinearPCMBitDepthKey: 32, AVLinearPCMIsFloatKey: true, AVLinearPCMIsBigEndianKey: false,
      AVLinearPCMIsNonInterleaved: false
    ]
    let output = AVAssetReaderTrackOutput(track: track, outputSettings: pcm)
    output.alwaysCopiesSampleData = false
    guard reader.canAdd(output) else { throw SpeechFailure.audio }
    reader.add(output)
    guard reader.startReading() else { throw SpeechFailure.audio }
    defer { if reader.status == .reading { reader.cancelReading() } }

    var scratch = [Float](repeating: 0, count: blockSize)
    while let buffer = output.copyNextSampleBuffer() {
      try Task.checkCancellation()
      let time = CMSampleBufferGetPresentationTimeStamp(buffer)
      guard time.isNumeric, let data = CMSampleBufferGetDataBuffer(buffer) else { throw SpeechFailure.audio }
      let frame = frameIndex(time)
      let bytes = CMBlockBufferGetDataLength(data)
      let sampleBytes = MemoryLayout<Float>.size
      guard bytes.isMultiple(of: sampleBytes) else { throw SpeechFailure.audio }
      // A decoder can leave bytes beyond the valid sample count at the end of a packet.
      let packetEnd = frame + min(bytes / sampleBytes, CMSampleBufferGetNumSamples(buffer))
      let start = max(frame, range.lowerBound + framesReceived)
      let end = min(packetEnd, range.upperBound)
      guard start < end else { continue }

      try fillGap(until: start - range.lowerBound)
      var cursor = start
      while cursor < end {
        let count = min(blockSize, end - cursor)
        let status = scratch.withUnsafeMutableBytes { destination in
          CMBlockBufferCopyDataBytes(data, atOffset: (cursor - frame) * sampleBytes,
                                     dataLength: count * sampleBytes, destination: destination.baseAddress!)
        }
        guard status == noErr else { throw SpeechFailure.audio }
        try scratch.withUnsafeBufferPointer { try accept(UnsafeBufferPointer(start: $0.baseAddress!, count: count)) }
        cursor += count
      }
    }
    guard reader.status == .completed else { throw SpeechFailure.audio }

    // Flush a short final utterance when the source ends mid-packet or mid-word.
    let vad = self.vad
    silence.withUnsafeBufferPointer { buffer in
      SherpaOnnxVoiceActivityDetectorAcceptWaveform(vad, buffer.baseAddress!, Int32(buffer.count))
      SherpaOnnxVoiceActivityDetectorAcceptWaveform(vad, buffer.baseAddress!, Int32(buffer.count))
    }
    SherpaOnnxVoiceActivityDetectorFlush(vad)
    try collectSpeech()
  }

  private mutating func fillGap(until target: Int) throws {
    let quiet = silence
    while framesReceived < target {
      try Task.checkCancellation()
      let count = min(blockSize, target - framesReceived)
      try quiet.withUnsafeBufferPointer { try accept(UnsafeBufferPointer(start: $0.baseAddress!, count: count)) }
    }
  }

  private mutating func accept(_ buffer: UnsafeBufferPointer<Float>) throws {
    recent.append(contentsOf: buffer)
    framesReceived += buffer.count
    SherpaOnnxVoiceActivityDetectorAcceptWaveform(vad, buffer.baseAddress!, Int32(buffer.count))
    try collectSpeech()

    let excess = recent.count - 34 * sampleRate
    if excess >= 4 * sampleRate {
      recent.removeFirst(excess)
      recentStart += excess
    }
  }

  private mutating func collectSpeech() throws {
    while SherpaOnnxVoiceActivityDetectorEmpty(vad) == 0 {
      guard let detected = SherpaOnnxVoiceActivityDetectorFront(vad) else { throw SpeechFailure.recognition }
      defer { SherpaOnnxDestroySpeechSegment(detected) }
      SherpaOnnxVoiceActivityDetectorPop(vad)
      let start = Int(detected.pointee.start)
      let end = min(framesReceived, start + Int(detected.pointee.n))
      guard start >= 0, start < end else { continue }
      // Preserve up to .55 seconds of real lead-in at word boundaries, within this answer.
      let begin = max(recentStart, previousSpeechEnd, start - 8_800)
      guard begin <= start else { throw SpeechFailure.recognition }
      previousSpeechEnd = end
      try recognize(begin: begin, speechStart: start, end: end)
    }
  }

  private mutating func recognize(begin: Int, speechStart: Int, end: Int) throws {
    let origin = recentStart
    let recognizer = self.recognizer
    let chunks = try recent.withUnsafeBufferPointer { buffer in
      var chunks: [(text: String, start: Int, end: Int)] = []
      var start = begin - origin
      let limit = end - origin
      while start < limit {
        try Task.checkCancellation()
        let stop = nextSpeechBoundary(buffer, from: start, limit: limit)
        guard let stream = SherpaOnnxCreateOfflineStream(recognizer) else { throw SpeechFailure.recognition }
        defer { SherpaOnnxDestroyOfflineStream(stream) }
        SherpaOnnxAcceptWaveformOffline(stream, Int32(sampleRate), buffer.baseAddress! + start, Int32(stop - start))
        SherpaOnnxDecodeOfflineStream(recognizer, stream)
        guard let result = SherpaOnnxGetOfflineStreamResult(stream) else { throw SpeechFailure.recognition }
        defer { SherpaOnnxDestroyOfflineRecognizerResult(result) }
        let text = result.pointee.text.map { String(cString: $0).trimmingCharacters(in: .whitespacesAndNewlines) } ?? ""
        chunks.append((text, max(speechStart, start + origin), stop + origin))
        start = stop
      }
      return chunks
    }
    for chunk in chunks {
      let startMs = milliseconds(range.lowerBound + chunk.start)
      let endMs = milliseconds(range.lowerBound + chunk.end)
      guard startMs < endMs else { continue }
      if chunk.text.isEmpty {
        unrecognized.append(["startMs": startMs, "endMs": endMs])
      } else {
        segments.append(["text": chunk.text, "startMs": startMs, "endMs": endMs])
      }
    }
  }
}

// Bound the recognizer's attention memory as in the existing iOS transcription flow.
// For uninterrupted speech, choose a quiet 20 ms interval near the 22-second limit.
private func nextSpeechBoundary(_ samples: UnsafeBufferPointer<Float>, from start: Int, limit: Int) -> Int {
  let maxEnd = start + 22 * sampleRate
  guard maxEnd < limit else { return limit }
  let window = sampleRate / 50
  var bestEnergy = Float.infinity
  var best = maxEnd
  for offset in stride(from: maxEnd - 4 * sampleRate, through: maxEnd - window, by: window) {
    var energy: Float = 0
    for index in offset..<(offset + window) { energy += samples[index] * samples[index] }
    if energy < bestEnergy { bestEnergy = energy; best = offset + window / 2 }
  }
  return best
}

private func frameIndex(_ time: CMTime) -> Int {
  Int(CMTimeConvertScale(time, timescale: Int32(sampleRate), method: .roundHalfAwayFromZero).value)
}

private func milliseconds(_ frames: Int) -> Int {
  Int((Double(frames) * 1_000 / Double(sampleRate)).rounded())
}
