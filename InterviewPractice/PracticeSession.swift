import Foundation
import Observation
import AVFoundation
import Speech
import Security

struct PracticeQuestion {
    let id = "community-event-001"
    let title = "社区活动参与度不高，怎么办？"
    let prompt = "你负责组织一场社区便民服务活动。前期宣传已经完成，但报名人数远低于预期。距离活动还有一周，你会怎么办？"
    let rubric = ["先调查报名不足的原因，不预设所有居民的需求", "措施与原因对应，考虑时间、内容与触达", "行动具体可执行，说明责任与时间节点", "有检查与调整机制，兼顾居民体验"]
}
struct CoachingPoint: Codable, Identifiable {
    var id: String { quote + issue }
    let quote: String
    let issue: String
    let suggestion: String
}
struct CoachingFeedback: Codable {
    let summary: String
    let points: [CoachingPoint]
    let nextPracticeGoal: String
}
struct Attempt: Identifiable {
    let id = UUID()
    let transcript: String
    let feedback: CoachingFeedback
}
struct EvaluationRequest: Encodable {
    let questionID: String
    let question: String
    let rubric: [String]
    let transcript: String
    let previousTranscript: String?
}
protocol CoachingService {
    func evaluate(_ request: EvaluationRequest) async throws -> CoachingFeedback
}
struct DeveloperConnection: Decodable {
    let endpoint: String
    let token: String
    let certificate: String
    static var current: DeveloperConnection? {
        #if DEBUG
        guard let url = Bundle.main.url(forResource: "dev-connection", withExtension: "json"),
              let data = try? Data(contentsOf: url) else { return nil }
        return try? JSONDecoder().decode(Self.self, from: data)
        #else
        return nil
        #endif
    }
}
final class NoRedirectDelegate: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, didReceive challenge: URLAuthenticationChallenge, completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
        guard challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodServerTrust,
              let config = DeveloperConnection.current,
              URL(string: config.endpoint)?.host == challenge.protectionSpace.host,
              let trust = challenge.protectionSpace.serverTrust,
              let data = Data(base64Encoded: config.certificate),
              let certificate = SecCertificateCreateWithData(nil, data as CFData) else {
            completionHandler(.performDefaultHandling, nil); return
        }
        SecTrustSetPolicies(trust, SecPolicyCreateSSL(true, challenge.protectionSpace.host as CFString))
        SecTrustSetAnchorCertificates(trust, [certificate] as CFArray)
        SecTrustSetAnchorCertificatesOnly(trust, true)
        guard SecTrustEvaluateWithError(trust, nil) else {
            completionHandler(.cancelAuthenticationChallenge, nil); return
        }
        completionHandler(.useCredential, URLCredential(trust: trust))
    }
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil) // Never forward a private answer or token to another destination.
    }
}
struct CoachingHTTPService: CoachingService {
    let endpoint: URL
    let accessToken: String
    func evaluate(_ payload: EvaluationRequest) async throws -> CoachingFeedback {
        guard endpoint.scheme == "https", endpoint.host != nil else { throw PracticeError.message("点评服务必须使用 HTTPS。") }
        var request = URLRequest(url: endpoint)
        request.httpMethod = "POST"
        request.timeoutInterval = 60
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("Bearer " + accessToken, forHTTPHeaderField: "Authorization")
        request.httpBody = try JSONEncoder().encode(payload)
        let session = URLSession(configuration: .ephemeral, delegate: NoRedirectDelegate(), delegateQueue: nil)
        defer { session.invalidateAndCancel() }
        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse else {
            throw PracticeError.message("没有收到有效的点评响应，作答已保留。")
        }
        guard (200..<300).contains(http.statusCode) else {
            struct Failure: Decodable { let error: String }
            if http.statusCode == 401 { throw PracticeError.message("连接信息校验失败，请先检查服务连接。作答已保留。") }
            if let failure = try? JSONDecoder().decode(Failure.self, from: data),
               [400, 429, 503].contains(http.statusCode), !failure.error.isEmpty {
                throw PracticeError.message(String(failure.error.prefix(200)) + " 作答已保留。")
            }
            throw PracticeError.message("点评服务暂时返回 \(http.statusCode)，作答已保留，可稍后重试。")
        }
        let feedback = try JSONDecoder().decode(CoachingFeedback.self, from: data)
        guard !feedback.summary.isEmpty, !feedback.nextPracticeGoal.isEmpty, (1...3).contains(feedback.points.count),
              feedback.points.allSatisfy({ !$0.quote.isEmpty && payload.transcript.contains($0.quote) && !$0.issue.isEmpty && !$0.suggestion.isEmpty }) else {
            throw PracticeError.message("反馈校验未通过：引用必须来自本次作答，且需要 1–3 条具体建议。")
        }
        return feedback
    }
}
enum PracticeError: LocalizedError {
    case message(String)
    var errorDescription: String? { if case .message(let text) = self { return text }; return nil }
}

// BEGIN PLAYBACK_POLICY
struct PlaybackRoutingPolicy {
    enum Output: Equatable { case receiver, speaker, external }
    static func needsSpeakerFallback(_ outputs: [Output]) -> Bool {
        !outputs.isEmpty && outputs.allSatisfy { $0 == .receiver }
    }
}
// END PLAYBACK_POLICY

// BEGIN TRANSCRIPT_MERGER
struct TranscriptMerger {
    struct Segment {
        var prefix = ""
        var text = ""
        var lastEnd: TimeInterval = 0
    }
    private var segments: [Int: Segment] = [:]
    mutating func update(id: Int, text: String, end: TimeInterval) {
        let clean = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty else { return } // Empty final/error results must not erase speech.
        var value = segments[id] ?? Segment()
        // Some recognizers restart timestamps after a pause even within one request.
        // Preserve the previous hypothesis when the time axis clearly resets.
        if end + 2 < value.lastEnd {
            if value.text.hasPrefix(clean) { return } // A reset may repeat just the opening words.
            if !clean.hasPrefix(value.text) { value.prefix += value.text + "\n" }
        } else if value.text.count >= 12 && clean.count * 3 < value.text.count * 2 {
            // An anomalously truncated hypothesis is less trustworthy than the saved fuller one.
            // Preserve it for human correction rather than deleting a large part of this segment.
            return
        }
        value.text = clean
        value.lastEnd = max(0, end)
        segments[id] = value
    }
    var text: String {
        segments.keys.sorted().compactMap { segments[$0].map { $0.prefix + $0.text } }.joined(separator: "\n")
    }
}
// END TRANSCRIPT_MERGER

/// Audio callbacks are not on the UI actor. The lock makes request rotation atomic.
private final class RecordingSink: @unchecked Sendable {
    private let lock = NSLock()
    private var request: SFSpeechAudioBufferRecognitionRequest?
    private let file: AVAudioFile
    private var pending: [AVAudioPCMBuffer] = []
    private var recent: [AVAudioPCMBuffer] = []
    private var recentFrames: AVAudioFramePosition = 0
    private var bufferingEnabled = true
    private let overlapSeconds: Double
    init(file: AVAudioFile, overlapSeconds: Double = 0) { self.file = file; self.overlapSeconds = overlapSeconds }
    var hasPendingAudio: Bool {
        lock.lock(); defer { lock.unlock() }; return !pending.isEmpty
    }
    func connect(_ value: SFSpeechAudioBufferRecognitionRequest) {
        lock.lock(); defer { lock.unlock() }
        bufferingEnabled = true
        request = value
        for buffer in pending { value.append(buffer) }
        pending = []
    }
    func endSegment() {
        lock.lock(); defer { lock.unlock() }
        request?.endAudio(); request = nil
        pending = recent
    }
    func finishInput() {
        lock.lock(); defer { lock.unlock() }
        request?.endAudio(); request = nil
    }
    func suspendRecognition() {
        lock.lock(); defer { lock.unlock() }
        request?.endAudio(); request = nil
        pending = []; recent = []; recentFrames = 0; bufferingEnabled = false
    }
    private func copy(_ buffer: AVAudioPCMBuffer) throws -> AVAudioPCMBuffer {
        guard let clone = AVAudioPCMBuffer(pcmFormat: buffer.format, frameCapacity: buffer.frameLength) else {
            throw PracticeError.message("无法保留语音分段缓存。")
        }
        clone.frameLength = buffer.frameLength
        let source = UnsafeMutableAudioBufferListPointer(buffer.mutableAudioBufferList)
        let destination = UnsafeMutableAudioBufferListPointer(clone.mutableAudioBufferList)
        for (a, b) in zip(source, destination) {
            if let sourceData = a.mData, let destinationData = b.mData {
                memcpy(destinationData, sourceData, Int(a.mDataByteSize))
            }
        }
        return clone
    }
    func append(_ buffer: AVAudioPCMBuffer) throws {
        lock.lock(); defer { lock.unlock() }
        try file.write(from: buffer) // Exactly once, irrespective of recognition overlap.
        let saved = (bufferingEnabled && (request == nil || overlapSeconds > 0)) ? try copy(buffer) : nil
        if let request { request.append(buffer) } else if let saved { pending.append(saved) }
        if overlapSeconds > 0, let saved {
            recent.append(saved); recentFrames += AVAudioFramePosition(saved.frameLength)
            let maximum = AVAudioFramePosition(buffer.format.sampleRate * overlapSeconds)
            while recent.count > 1 && recentFrames - AVAudioFramePosition(recent[0].frameLength) >= maximum {
                recentFrames -= AVAudioFramePosition(recent.removeFirst().frameLength)
            }
        }
    }
}

private final class AudioObservers {
    var tokens: [NSObjectProtocol] = []
    deinit { for token in tokens { NotificationCenter.default.removeObserver(token) } }
}

@MainActor @Observable
final class SpeechRecorder {
    private(set) var transcript = ""
    private(set) var isRecording = false
    private(set) var isFinalizing = false
    private(set) var elapsedSeconds = 0
    private(set) var audioURL: URL?
    private(set) var errorMessage: String?
    private let engine = AVAudioEngine()
    private var recognizer: SFSpeechRecognizer?
    private var recognitionTasks: [Int: SFSpeechRecognitionTask] = [:]
    private var timeouts: [Int: Task<Void, Never>] = [:]
    private var clockTask: Task<Void, Never>?
    private var sink: RecordingSink?
    private var hasTap = false
    private var player: AVAudioPlayer?
    private var generation = UUID()
    private var merger = TranscriptMerger()
    private var segmentID = 0
    private var waitingForNextSegment = false
    private var recognitionSuspended = false
    private var completed: Set<Int> = []
    private var consecutiveErrors = 0
    @ObservationIgnored private let observers = AudioObservers()

    private func observeAudioSession(for token: UUID) {
        let center = NotificationCenter.default
        observers.tokens.append(center.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] note in
            guard let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
                  raw == AVAudioSession.InterruptionType.began.rawValue else { return }
            Task { @MainActor in
                guard let self, self.generation == token else { return }
                self.handleInterruption()
            }
        })
        observers.tokens.append(center.addObserver(forName: AVAudioSession.routeChangeNotification, object: nil, queue: .main) { [weak self] note in
            guard let raw = note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt,
                  raw == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue else { return }
            Task { @MainActor in
                guard let self, self.generation == token else { return }
                self.handleInterruption()
            }
        })
        observers.tokens.append(center.addObserver(forName: .AVAudioEngineConfigurationChange, object: engine, queue: .main) { [weak self] _ in
            Task { @MainActor in
                guard let self, self.generation == token, !self.engine.isRunning else { return }
                self.handleInterruption()
            }
        })
    }
    private func handleInterruption() {
        guard isRecording else { return }
        errorMessage = "录音被系统或音频设备变化中断，已保留文字与录音，请回听后继续。"
        finish()
    }

    func start() async throws {
        player?.stop(); player = nil
        stop()
        generation = UUID()
        let token = generation
        let microphone = await withCheckedContinuation { continuation in
            AVAudioApplication.requestRecordPermission { allowed in continuation.resume(returning: allowed) }
        }
        guard generation == token else { throw CancellationError() }
        guard microphone else { throw PracticeError.message("请在系统设置允许麦克风，才能录制作答。") }
        let permission = await withCheckedContinuation { continuation in
            SFSpeechRecognizer.requestAuthorization { value in continuation.resume(returning: value) }
        }
        guard generation == token else { throw CancellationError() }
        guard permission == .authorized else { throw PracticeError.message("请在系统设置允许语音识别，或先用文字作答。") }
        guard let recognizer = SFSpeechRecognizer(locale: Locale(identifier: "zh-CN")), recognizer.isAvailable,
              recognizer.supportsOnDeviceRecognition else {
            throw PracticeError.message("这台设备暂时无法使用中文离线识别。可以先输入作答，音频不会转交云端。")
        }
        player?.stop()
        errorMessage = nil; consecutiveErrors = 0; self.recognizer = recognizer
        let previousTranscript = transcript, previousMerger = merger, previousAudio = audioURL
        let previousElapsed = elapsedSeconds
        var committed = false
        let session = AVAudioSession.sharedInstance()
        defer {
            if !committed {
                stop()
                if let failedAudio = audioURL, failedAudio != previousAudio { try? FileManager.default.removeItem(at: failedAudio) }
                transcript = previousTranscript; merger = previousMerger; audioURL = previousAudio; elapsedSeconds = previousElapsed
            }
        }
        try session.setCategory(.playAndRecord, mode: .measurement, options: [.defaultToSpeaker])
        try session.setActive(true)
        let input = engine.inputNode
        let format = input.outputFormat(forBus: 0)
        guard format.sampleRate > 0, format.channelCount > 0 else { throw PracticeError.message("没有可用的音频输入。") }
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("practice-\(UUID().uuidString).caf")
        let file = try AVAudioFile(forWriting: url, settings: format.settings)
        let sink = RecordingSink(file: file)
        self.sink = sink; audioURL = url
        transcript = ""; merger = TranscriptMerger(); completed = []; segmentID = 0; waitingForNextSegment = false; recognitionSuspended = false; elapsedSeconds = 0
        isRecording = true
        beginSegment()
        input.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in
            do { try sink.append(buffer) } catch {
                Task { @MainActor [weak self] in
                    guard let self, self.generation == token else { return }
                    self.errorMessage = "音频保存中断，已保留识别文字。"
                    self.finish()
                }
            }
        }
        hasTap = true
        do {
            engine.prepare(); try engine.start()
            committed = true
            observeAudioSession(for: token)
            clockTask = Task { @MainActor [weak self] in
                while !Task.isCancelled {
                    do { try await Task.sleep(for: .seconds(1)) } catch { return }
                    guard let self, self.generation == token, self.isRecording else { return }
                    self.elapsedSeconds += 1
                    if self.elapsedSeconds >= 180 { self.finish(); return }
                    if self.elapsedSeconds % 20 == 0 { self.rotateSegment() }
                }
            }
        } catch { stop(); throw error }
    }
    private func beginSegment() {
        guard !recognitionSuspended, (isRecording || isFinalizing), let recognizer else { return }
        segmentID += 1
        let id = segmentID, token = generation
        let request = SFSpeechAudioBufferRecognitionRequest()
        request.shouldReportPartialResults = true
        request.requiresOnDeviceRecognition = true
        request.contextualStrings = ["网格员", "楼栋群", "便民服务", "社区居民"]
        recognitionTasks[id] = recognizer.recognitionTask(with: request) { [weak self] result, error in
            Task { @MainActor in
                guard let self, self.generation == token, !self.completed.contains(id) else { return }
                if let result {
                    let end = result.bestTranscription.segments.last.map { $0.timestamp + $0.duration } ?? 0
                    self.merger.update(id: id, text: result.bestTranscription.formattedString, end: end)
                    self.transcript = self.merger.text
                    if !result.bestTranscription.formattedString.isEmpty { self.consecutiveErrors = 0 }
                }
                if result?.isFinal == true || error != nil {
                    if error != nil {
                        self.consecutiveErrors += 1
                        self.errorMessage = "部分语音未能完整转写，已保留前文与录音；结束后请回听校正。"
                    }
                    if self.isRecording && id == self.segmentID && !self.waitingForNextSegment {
                        self.waitingForNextSegment = true
                        self.sink?.endSegment()
                    }
                    self.complete(id)
                }
            }
        }
        sink?.connect(request)
        if isFinalizing { sink?.finishInput(); scheduleCompletion(id) }
    }
    private func rotateSegment() {
        guard isRecording, !recognitionSuspended, !waitingForNextSegment else { return }
        waitingForNextSegment = true
        sink?.endSegment() // Cache following frames while the old task obtains its final result.
        scheduleCompletion(segmentID)
    }
    private func scheduleCompletion(_ id: Int) {
        guard !completed.contains(id), timeouts[id] == nil else { return }
        let token = generation
        timeouts[id] = Task { @MainActor [weak self] in
            do { try await Task.sleep(for: .seconds(4)) } catch { return }
            guard !Task.isCancelled, let self, self.generation == token, !self.completed.contains(id) else { return }
            // cancel() is asynchronous: never immediately start another recognizer on this timeout path.
            self.recognitionSuspended = true
            self.waitingForNextSegment = false
            self.errorMessage = self.isRecording
                ? "语音转写暂时中断，已有文字保留；录音仍在继续，结束后请回听补充。"
                : "转写收尾超时，文字与完整录音已保留，请回听核对末句。"
            self.sink?.suspendRecognition()
            self.completed.formUnion(self.recognitionTasks.keys)
            for task in self.recognitionTasks.values { task.cancel() }; self.recognitionTasks = [:]
            for timeout in self.timeouts.values { timeout.cancel() }; self.timeouts = [:]
            if self.isFinalizing { self.finishCleanup() }
        }
    }
    private func complete(_ id: Int) {
        completed.insert(id)
        timeouts.removeValue(forKey: id)?.cancel()
        recognitionTasks.removeValue(forKey: id)?.cancel()
        if waitingForNextSegment && id == segmentID {
            waitingForNextSegment = false
            if consecutiveErrors >= 3 && isRecording { finish(); return }
            if isRecording || (isFinalizing && sink?.hasPendingAudio == true) { beginSegment(); return }
        }
        if isFinalizing && recognitionTasks.isEmpty { finishCleanup() }
    }
    func finish() {
        guard isRecording else { return }
        isFinalizing = true; isRecording = false
        clockTask?.cancel(); clockTask = nil
        if engine.isRunning { engine.stop() }
        if hasTap { engine.inputNode.removeTap(onBus: 0); hasTap = false }
        sink?.finishInput()
        for id in Array(recognitionTasks.keys) { scheduleCompletion(id) }
        if recognitionTasks.isEmpty {
            if sink?.hasPendingAudio == true { waitingForNextSegment = false; beginSegment() }
            else { finishCleanup() }
        }
    }
    private func finishCleanup() {
        sink = nil
        waitingForNextSegment = false
        isFinalizing = false
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }
    /// Cancel pending work without deleting text or audio.
    func stop() {
        generation = UUID()
        for observer in observers.tokens { NotificationCenter.default.removeObserver(observer) }
        observers.tokens = []
        clockTask?.cancel(); clockTask = nil
        if engine.isRunning { engine.stop() }
        if hasTap { engine.inputNode.removeTap(onBus: 0); hasTap = false }
        sink?.finishInput(); sink = nil
        for task in recognitionTasks.values { task.cancel() }; recognitionTasks = [:]
        for task in timeouts.values { task.cancel() }; timeouts = [:]
        isRecording = false; isFinalizing = false
        finishCleanup()
    }
    func play() throws {
        guard !isRecording && !isFinalizing else { throw PracticeError.message("请先结束作答，待转写收尾后再回听。") }
        guard let audioURL else { throw PracticeError.message("没有可播放的录音。") }
        player?.stop(); player = nil
        let session = AVAudioSession.sharedInstance()
        // Fully leave recording/measurement mode before entering music-style playback.
        try session.setActive(false, options: .notifyOthersOnDeactivation)
        try session.setCategory(.playback, mode: .default, options: [])
        try session.setActive(true)
        let outputs: [PlaybackRoutingPolicy.Output] = session.currentRoute.outputs.map {
            if $0.portType == .builtInReceiver { return .receiver }
            if $0.portType == .builtInSpeaker { return .speaker }
            return .external
        }
        if PlaybackRoutingPolicy.needsSpeakerFallback(outputs) {
            // Default-to-speaker respects headphones/Bluetooth; never force an output override.
            try session.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker, .allowBluetoothA2DP, .allowBluetooth])
            try session.setActive(true)
        }
        do {
            player = try AVAudioPlayer(contentsOf: audioURL)
            player?.prepareToPlay()
            guard player?.play() == true else { throw PracticeError.message("暂时无法回放，录音仍已保留。") }
        } catch {
            try? session.setActive(false, options: .notifyOthersOnDeactivation)
            throw error
        }
    }
    func clear() {
        stop(); player?.stop(); player = nil
        if let audioURL { try? FileManager.default.removeItem(at: audioURL) }
        audioURL = nil; transcript = ""; merger = TranscriptMerger(); errorMessage = nil; elapsedSeconds = 0
    }
}
