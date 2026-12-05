import AVFoundation
import Foundation

struct OnDeviceSpeechError: LocalizedError {
    let status: Int
    let errorDescription: String?

    init(_ status: Int, _ message: String) {
        self.status = status
        self.errorDescription = message
    }
}

enum OnDeviceSpeech {
    private static let worker = SpeechWorker()

    static func transcribe(_ audio: Data, contentType: String) async throws -> Data {
        try await worker.transcribe(audio, contentType: contentType)
    }
}

private struct SpeechSegment: Encodable {
    let start: Double
    let end: Double
    let text: String
}

private struct SpeechTranscript: Encodable {
    let text: String
    let segments: [SpeechSegment]
}

// Keep CPU inference off the main actor and admit only one inference at a time.
// The model is released after each recording so the rest of the app can reclaim the memory.
private actor SpeechWorker {
    private let sampleRate = 16_000
    private let maxSeconds = 600
    private var busy = false

    func transcribe(_ audio: Data, contentType: String) async throws -> Data {
        guard !busy else { throw OnDeviceSpeechError(429, "另一段录音正在转写，请稍后重试。") }
        guard !audio.isEmpty, audio.count <= 32 * 1024 * 1024 else {
            throw OnDeviceSpeechError(413, "这份录音为空或超过 32 MB。")
        }
        busy = true
        defer { busy = false }
        let file = try temporaryRecording(audio, contentType: contentType)
        defer { try? FileManager.default.removeItem(at: file) }
        let samples = try await readSamples(file)
        let bounds = try speechBounds(samples)
        let segments = bounds.isEmpty ? [] : try recognize(samples, bounds: bounds)
        return try JSONEncoder().encode(SpeechTranscript(text: segments.map(\.text).joined(), segments: segments))
    }

    private func temporaryRecording(_ audio: Data, contentType: String) throws -> URL {
        let mime = contentType.components(separatedBy: ";")[0].trimmingCharacters(in: .whitespaces).lowercased()
        let suffix: String
        switch mime {
        case "audio/mp4", "video/mp4", "audio/m4a", "audio/x-m4a": suffix = "m4a"
        case "audio/webm", "video/webm": suffix = "webm"
        case "audio/wav", "audio/wave", "audio/x-wav": suffix = "wav"
        case "audio/aac": suffix = "aac"
        case "audio/mpeg": suffix = "mp3"
        case "audio/flac": suffix = "flac"
        case "audio/ogg", "application/ogg": suffix = "ogg"
        case "application/octet-stream", "": suffix = "audio"
        default: throw OnDeviceSpeechError(415, "暂时无法读取这种录音格式。")
        }
        let file = FileManager.default.temporaryDirectory.appendingPathComponent("speech-\(UUID().uuidString).\(suffix)")
        do {
            try audio.write(to: file, options: [.atomic, .completeFileProtection])
        } catch {
            throw OnDeviceSpeechError(503, "手机暂时无法读取已保存的录音。")
        }
        return file
    }

    // WebKit can emit fragmented MP4. AVAssetReader reads each fragment and
    // converts its audio packets to mono 16 kHz float samples for both models.
    private func readSamples(_ file: URL) async throws -> [Float] {
        let invalidAudio = OnDeviceSpeechError(422, "无法解码这段录音，请检查原声是否能播放。")
        let asset = AVURLAsset(url: file)
        guard let track = try? await asset.loadTracks(withMediaType: .audio).first,
              let reader = try? AVAssetReader(asset: asset) else { throw invalidAudio }
        let settings: [String: Any] = [
            AVFormatIDKey: kAudioFormatLinearPCM,
            AVSampleRateKey: sampleRate,
            AVNumberOfChannelsKey: 1,
            AVLinearPCMBitDepthKey: 32,
            AVLinearPCMIsFloatKey: true,
            AVLinearPCMIsBigEndianKey: false,
            AVLinearPCMIsNonInterleaved: false
        ]
        let output = AVAssetReaderTrackOutput(track: track, outputSettings: settings)
        output.alwaysCopiesSampleData = false
        guard reader.canAdd(output) else { throw invalidAudio }
        reader.add(output)
        guard reader.startReading() else { throw invalidAudio }
        var samples = [Float]()
        while let buffer = output.copyNextSampleBuffer() {
            guard let data = CMSampleBufferGetDataBuffer(buffer) else { throw invalidAudio }
            let bytes = CMBlockBufferGetDataLength(data)
            guard bytes.isMultiple(of: MemoryLayout<Float>.size) else { throw invalidAudio }
            let count = bytes / MemoryLayout<Float>.size
            // Decoders may supply untrimmed bytes beyond the valid frame count.
            let frameCount = min(count, CMSampleBufferGetNumSamples(buffer))
            guard frameCount > 0 else { continue }
            guard samples.count + frameCount <= sampleRate * maxSeconds else {
                reader.cancelReading()
                throw OnDeviceSpeechError(422, "这份录音超过单次可识别的十分钟。")
            }
            let oldCount = samples.count
            samples.append(contentsOf: repeatElement(0, count: frameCount))
            let status = samples.withUnsafeMutableBufferPointer { destination in
                CMBlockBufferCopyDataBytes(data, atOffset: 0, dataLength: frameCount * MemoryLayout<Float>.size,
                                           destination: destination.baseAddress! + oldCount)
            }
            guard status == noErr else { throw invalidAudio }
        }
        guard reader.status == .completed, !samples.isEmpty else { throw invalidAudio }
        return samples
    }

    private func modelPath(_ name: String, _ ext: String) throws -> String {
        guard let path = Bundle.main.path(forResource: name, ofType: ext, inDirectory: "SpeechModels") else {
            throw OnDeviceSpeechError(503, "未找到手机上的中文转写模型。")
        }
        return path
    }

    private func speechBounds(_ samples: [Float]) throws -> [Range<Int>] {
        let model = try modelPath("silero_vad", "onnx")
        guard let vad = KKLCreateSilero(model) else { throw OnDeviceSpeechError(503, "无法初始化分段识别。") }
        defer { SherpaOnnxDestroyVoiceActivityDetector(vad) }
        var bounds = [Range<Int>]()
        func collect() {
            while SherpaOnnxVoiceActivityDetectorEmpty(vad) == 0 {
                if let item = SherpaOnnxVoiceActivityDetectorFront(vad) {
                    let left = max(0, Int(item.pointee.start))
                    let right = min(samples.count, left + Int(item.pointee.n))
                    if right > left { bounds.append(left..<right) }
                    SherpaOnnxDestroySpeechSegment(item)
                }
                SherpaOnnxVoiceActivityDetectorPop(vad)
            }
        }
        samples.withUnsafeBufferPointer { buffer in
            let block = 512 * 16
            for start in stride(from: 0, to: buffer.count, by: block) {
                let count = min(block, buffer.count - start)
                SherpaOnnxVoiceActivityDetectorAcceptWaveform(vad, buffer.baseAddress! + start, Int32(count))
                collect()
            }
        }
        // A final quiet second flushes short answers ending right at the stop gesture.
        let silence = [Float](repeating: 0, count: sampleRate)
        SherpaOnnxVoiceActivityDetectorAcceptWaveform(vad, silence, Int32(silence.count))
        SherpaOnnxVoiceActivityDetectorFlush(vad)
        collect()
        return bounds
    }

    private func recognize(_ samples: [Float], bounds: [Range<Int>]) throws -> [SpeechSegment] {
        let model = try modelPath("model.int8", "onnx")
        let tokens = try modelPath("tokens", "txt")
        guard let recognizer = KKLCreateSenseVoice(model, tokens) else {
            throw OnDeviceSpeechError(503, "无法初始化手机上的中文转写模型。")
        }
        defer { SherpaOnnxDestroyOfflineRecognizer(recognizer) }
        var segments = [SpeechSegment]()
        try samples.withUnsafeBufferPointer { buffer in
            for (index, span) in bounds.enumerated() {
                let floor = index == 0 ? 0 : (bounds[index - 1].upperBound + span.lowerBound) / 2
                let ceiling = index + 1 == bounds.count ? buffer.count : (span.upperBound + bounds[index + 1].lowerBound) / 2
                var begin = max(floor, span.lowerBound - 8_800)
                let limit = min(ceiling, span.upperBound + 2_400)
                while begin < limit {
                    let end = nextBoundary(buffer, from: begin, limit: limit)
                    guard let stream = SherpaOnnxCreateOfflineStream(recognizer) else {
                        throw OnDeviceSpeechError(503, "转写未完成，请重试已保存的录音。")
                    }
                    defer { SherpaOnnxDestroyOfflineStream(stream) }
                    SherpaOnnxAcceptWaveformOffline(stream, Int32(sampleRate), buffer.baseAddress! + begin, Int32(end - begin))
                    SherpaOnnxDecodeOfflineStream(recognizer, stream)
                    guard let result = SherpaOnnxGetOfflineStreamResult(stream) else {
                        throw OnDeviceSpeechError(503, "转写未完成，请重试已保存的录音。")
                    }
                    defer { SherpaOnnxDestroyOfflineRecognizerResult(result) }
                    let text = result.pointee.text.map { String(cString: $0).trimmingCharacters(in: .whitespacesAndNewlines) } ?? ""
                    if !text.isEmpty {
                        let voiceStart = max(begin, span.lowerBound)
                        let tokenOffset = result.pointee.count > 0 ? result.pointee.timestamps.map { Double($0[0]) } : nil
                        var start = Double(voiceStart) / Double(sampleRate)
                        if let tokenOffset, tokenOffset.isFinite, tokenOffset >= 0 {
                            start = min(start, Double(begin) / Double(sampleRate) + tokenOffset)
                        }
                        let stop = Double(min(end, span.upperBound)) / Double(sampleRate)
                        segments.append(SpeechSegment(start: millisecond(start), end: millisecond(max(start, stop)), text: text))
                    }
                    begin = end
                }
            }
        }
        return segments
    }

    // Silero's max_speech_duration is a soft threshold. Bound the quadratic
    // attention memory even during uninterrupted speech. Prefer a low-energy
    // 20 ms interval in the last four seconds of each window for the split.
    private func nextBoundary(_ samples: UnsafeBufferPointer<Float>, from start: Int, limit: Int) -> Int {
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

    private func millisecond(_ seconds: Double) -> Double {
        (seconds * 1000).rounded() / 1000
    }
}
