import SwiftUI
import UIKit

private enum PracticeStage: String { case question, prepare, answer, review, feedback }
private enum SettingsInput: Hashable { case endpoint, token }
private enum PracticeSheet: String, Identifiable { case settings, comparison; var id: String { rawValue } }

struct PracticeView: View {
    @FocusState private var answerFocused: Bool
    @FocusState private var settingsFocused: SettingsInput?
    @State private var recorder = SpeechRecorder()
    @State private var stage = PracticeStage.question
    @State private var sheet: PracticeSheet?
    @State private var transcript = ""
    @State private var endpoint = DeveloperConnection.current?.endpoint ?? ""
    @State private var accessToken = DeveloperConnection.current?.token ?? ""
    @State private var evaluationID = UUID()
    @State private var transcriptReviewed = false
    @State private var consent = false
    @State private var connectionStatus = ""
    @State private var isCheckingConnection = false
    @State private var history = PracticeHistory.forPractice()
    private var attempts: [Attempt] { get { history.attempts } nonmutating set { history.attempts = newValue } }
    @Environment(\.dynamicTypeSize) private var dynamicType
    @Environment(\.dismiss) private var dismiss
    @State private var confirmLeave = false
    @State private var uiPreview = false
    @State private var error: String?
    @State private var isStarting = false
    @State private var isEvaluating = false
    @State private var preparationSeconds = 60
    @State private var confirmDiscard = false
    @State private var confirmClear = false
    @State private var requestTask: Task<Void, Never>?
    @Environment(\.scenePhase) private var scenePhase
    private let question = PracticeQuestion()
    private let accent = Studio.purple

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 24) {
                    if uiPreview { Text("界面预览 · 示例内容，不会调用模型").font(.caption).foregroundStyle(.orange) }
                    progressHeader
                    stageContent
                    if let message = error ?? recorder.errorMessage {
                        Label(message, systemImage: "exclamationmark.circle")
                            .font(.subheadline).foregroundStyle(.orange).padding(16)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(.orange.opacity(0.08), in: RoundedRectangle(cornerRadius: 16))
                    }
                }.padding(22)
            }
            .scrollDismissesKeyboard(.interactively)
            .background(Studio.canvas)
            .navigationTitle("面试练习")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button { if stage != .feedback && (!transcript.isEmpty || recorder.audioURL != nil) { confirmLeave = true } else { leavePractice() } } label: { Image(systemName: "chevron.down") }
                        .accessibilityLabel("返回首页").disabled(isStarting || recorder.isRecording || recorder.isFinalizing || isEvaluating)
                }
                ToolbarItemGroup(placement: .keyboard) {
                    Spacer()
                    Button("完成") { dismissKeyboard() }.accessibilityLabel("完成校对并收起键盘")
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button { sheet = .settings } label: { Image(systemName: "slider.horizontal.3") }
                        .accessibilityLabel("练习设置").disabled(isStarting || recorder.isRecording || recorder.isFinalizing || isEvaluating)
                }
            }
            .safeAreaInset(edge: .bottom) { actionBar }
            .sheet(item: $sheet) { selected in
                NavigationStack {
                    Group {
                        switch selected {
                        case .settings: settingsContent
                        case .comparison: comparisonContent
                        }
                    }
                    .toolbar {
                        ToolbarItem(placement: .confirmationAction) { Button("完成") { dismissKeyboard(); sheet = nil } }
                        ToolbarItemGroup(placement: .keyboard) {
                            Spacer()
                            Button("收起键盘") { dismissKeyboard() }.accessibilityLabel("结束设置输入并收起键盘")
                        }
                    }
                }.tint(accent)
            }
            .alert("返回首页？", isPresented: $confirmLeave) {
                Button("继续练习", role: .cancel) { }
                Button("返回首页") { leavePractice() }
            } message: { Text("本遍未提交的文字和录音将不再显示。已完成的点评仍可在本轮记录中查看。") }
            .alert("重新录制这遍回答？", isPresented: $confirmDiscard) {
                Button("保留当前回答", role: .cancel) { }
                Button("重新录制", role: .destructive) { resetForRetry() }
            } message: { Text("会清除本遍录音和未提交文字。此前的点评仍会保留。") }
            .alert("清除本轮练习？", isPresented: $confirmClear) {
                Button("取消", role: .cancel) { }
                Button("清除", role: .destructive) {
                    cancelEvaluation(); recorder.clear(); transcript = ""; attempts = []; error = nil
                    stage = .question; sheet = nil
                }
            } message: { Text("本机的本轮录音、文字和反馈将被清除。") }
        }
        .tint(accent)
        .onAppear { configureUIPreview() }
        .task(id: stage) {
            guard stage == .prepare else { return }
            while preparationSeconds > 0 && !Task.isCancelled {
                do { try await Task.sleep(for: .seconds(1)) } catch { return }
                if scenePhase == .active { preparationSeconds -= 1 }
            }
        }
        .onChange(of: scenePhase) { _, phase in
            if phase != .active && recorder.isRecording { stopRecording() }
        }
        .onChange(of: recorder.isRecording) { old, new in
            if old && !new && !recorder.isFinalizing { finishReview() }
        }
        .onChange(of: recorder.isFinalizing) { old, new in
            if old && !new { finishReview() }
        }
        .onChange(of: stage) { _, _ in answerFocused = false; settingsFocused = nil }
        .onChange(of: sheet) { _, _ in answerFocused = false; settingsFocused = nil }
        .onChange(of: endpoint) { _, _ in consent = false; connectionStatus = "" }
        .onChange(of: transcript) { _, _ in transcriptReviewed = false }
    }

    @ViewBuilder private var progressHeader: some View {
        if dynamicType.isAccessibilitySize { Text(["审题", "作答", "校对", "反馈"][progressIndex] + " · 第 \(attempts.count + (stage == .feedback ? 0 : 1)) 遍").font(.headline).foregroundStyle(accent) } else { VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("组织管理 · 原创练习").font(.caption.weight(.medium)).foregroundStyle(.secondary)
                Spacer()
                Text("第 \(attempts.count + (stage == .feedback ? 0 : 1)) 遍").font(.caption.monospacedDigit()).foregroundStyle(accent)
            }
            HStack(spacing: 6) {
                ForEach(Array(["审题", "作答", "校对", "反馈"].enumerated()), id: \.offset) { index, title in
                    VStack(spacing: 7) {
                        Capsule().fill(index <= progressIndex ? accent : Color.secondary.opacity(0.15)).frame(height: 3)
                        Text(title).font(.caption2.weight(index == progressIndex ? .semibold : .regular))
                            .foregroundStyle(index == progressIndex ? accent : .secondary)
                    }
                }
            }.accessibilityElement(children: .combine)
        }
    }
    }
    private var progressIndex: Int {
        switch stage { case .question, .prepare: return 0; case .answer: return 1; case .review: return 2; case .feedback: return 3 }
    }
    @ViewBuilder private var stageContent: some View {
        switch stage {
        case .question:
            heading("先想清楚，再开口", detail: "审题、准备，再把想法完整地说出来。")
            questionCard
            card {
                Label("练习节奏", systemImage: "clock").font(.headline)
                Text("准备 1 分钟 · 作答最多 3 分钟").font(.subheadline)
                Text("录音在设备上转写。校对后才会把文字发给 AI 点评，音频不会上传。")
                    .font(.footnote).foregroundStyle(.secondary)
            }
            Button("暂时不方便说话？改用文字作答") { stage = .review }
                .font(.subheadline).frame(maxWidth: .infinity)
        case .prepare:
            heading("整理你的回答思路", detail: "不必写完整句子，先想清楚先后顺序。")
            questionCard
            card {
                HStack(alignment: .firstTextBaseline) {
                    Text(timeString(preparationSeconds)).font(.system(size: 52, weight: .light, design: .rounded)).monospacedDigit()
                    Spacer()
                    Text(preparationSeconds == 0 ? "准备时间到" : "准备倒计时").font(.subheadline).foregroundStyle(.secondary)
                }
                Text(preparationSeconds == 0 ? "准备好了就开始，录音不会自动开启。" : "想好调查什么、怎么行动、如何检查效果。")
                    .font(.subheadline).foregroundStyle(.secondary)
            }
            if let goal = attempts.last?.feedback.nextPracticeGoal {
                card { Label("这一遍只练一个重点", systemImage: "scope").font(.headline); Text(goal) }
            }
        case .answer:
            heading(recorder.isFinalizing ? "正在整理最后一句" : "把你的想法说出来", detail: "先完整说一遍，之后可以回听、校对。")
            VStack(spacing: 18) {
                Image(systemName: "waveform").font(.system(size: 48, weight: .light)).foregroundStyle(accent).accessibilityHidden(true)
                Text(timeString(Int(recorder.elapsedSeconds))).font(.system(.largeTitle, design: .rounded).weight(.medium)).monospacedDigit()
                Text(recorder.isFinalizing ? "转写收尾中" : "录音进行中").font(.caption).foregroundStyle(.secondary)
            }.frame(maxWidth: .infinity).padding(.vertical, 16)
            card {
                Text("实时转写").font(.subheadline.weight(.semibold)).foregroundStyle(.secondary)
                if recorder.isFinalizing { ProgressView().frame(maxWidth: .infinity) }
                Text(recorder.transcript.isEmpty ? "你的回答会显示在这里…" : recorder.transcript)
                    .font(.body).lineSpacing(7).frame(maxWidth: .infinity, minHeight: 120, alignment: .topLeading)
                    .foregroundStyle(recorder.transcript.isEmpty ? .secondary : .primary)
                    .textSelection(.enabled)
                Text("文字可能有同音错字，结束后再校对。").font(.caption).foregroundStyle(.secondary)
            }
            DisclosureGroup("再看一眼题目") { Text(question.prompt).padding(.top, 10) }.font(.subheadline)
        case .review:
            heading("先确认，这是你的意思", detail: "重点核对同音字、数字和否定词。AI 只会看到你确认后的文字。")
            card {
                HStack {
                    Text("本遍回答").font(.headline)
                    if answerFocused { Button("收起键盘") { dismissKeyboard() }.font(.caption).accessibilityLabel("收起键盘，保留文字") }
                    Spacer()
                    if recorder.audioURL != nil {
                        Button { do { try recorder.play() } catch { self.error = error.localizedDescription } } label: { Label("回听", systemImage: "play.circle") }
                            .disabled(isEvaluating)
                    }
                }
                TextEditor(text: $transcript).focused($answerFocused).frame(minHeight: 230).scrollContentBackground(.hidden)
                    .disabled(isEvaluating).accessibilityLabel("校对你的回答")
                HStack {
                    Text("\(transcript.count) 字").font(.caption).foregroundStyle(.secondary).onTapGesture { answerFocused = false }
                    Spacer()
                    Button("重新录制") { confirmDiscard = true }.font(.caption).disabled(isEvaluating)
                }
            }
            VStack(alignment: .leading, spacing: 16) {
                Toggle("我已校对，文字表达的是我的回答", isOn: $transcriptReviewed)
                Toggle("同意发送文字获取 AI 点评", isOn: $consent)
                Text("经加密后端向 DeepSeek 发送题目、本遍文字及上一遍文字（如有），不发送音频。测试次数以当前授权为准。")
                    .font(.caption).foregroundStyle(.secondary)
            }.font(.subheadline).disabled(isEvaluating)
            if isEvaluating {
                card {
                    ProgressView("正在结合题目分析你的回答…")
                    Text("请稍候，文字仍保留在这里。").font(.caption).foregroundStyle(.secondary)
                    Button("取消等待") { cancelEvaluation() }.font(.subheadline)
                    Text("取消等待不保证服务端已经停止，可能仍计入一次调用。")
                        .font(.caption2).foregroundStyle(.secondary)
                }
            }
        case .feedback:
            if let feedback = attempts.last?.feedback {
                heading("下一遍，比这一遍更清楚", detail: "这是训练建议，不是考试评分。")
                FeedbackContent(feedback: feedback)
                if attempts.count >= 2 { Button("对比最近两遍回答") { sheet = .comparison }.frame(maxWidth: .infinity) }
            }
        }
    }
    private var questionCard: some View {
        VStack(alignment: .leading, spacing: 18) {
            Label("组织管理 · 原创练习", systemImage: "square.stack").font(.caption.weight(.medium)).foregroundStyle(accent)
            Text(question.title).font(.system(.title2, design: .default).weight(.semibold))
            Text(question.prompt).font(.body).lineSpacing(7)
            DisclosureGroup("评价会关注什么") {
                VStack(alignment: .leading, spacing: 10) {
                    ForEach(question.rubric, id: \.self) { Text("• " + $0) }
                    Text("练习要点待教师校准，不是唯一作答方式。").font(.caption).foregroundStyle(.secondary)
                }.font(.subheadline).padding(.top, 12)
            }.font(.subheadline).padding(.top, 6)
        }.studioCard()
    }
    private var actionBar: some View {
        VStack(spacing: 0) {
            Divider()
            Group {
                switch stage {
                case .question: primary("开始这一题", icon: "arrow.right") { preparationSeconds = 60; stage = .prepare }
                case .prepare: primary(isStarting ? "正在准备录音…" : "准备好了，开始作答", icon: "mic.fill") { startRecording() }.disabled(isStarting)
                case .answer: primary(recorder.isFinalizing ? "正在完成转写…" : "结束作答，校对文字", icon: "stop.fill") { stopRecording() }.disabled(recorder.isFinalizing || !recorder.isRecording)
                case .review: primary(isEvaluating ? "正在获取点评…" : "获取本遍点评", icon: "sparkles") { evaluate() }.disabled(!canEvaluate || uiPreview)
                case .feedback: primary("带着建议，再答一遍", icon: "arrow.clockwise") { resetForRetry() }
                }
            }.padding(.horizontal, 22).padding(.vertical, 12)
        }.background(.regularMaterial)
    }
    private var canEvaluate: Bool {
        !isEvaluating && !isStarting && !recorder.isRecording && !recorder.isFinalizing && transcriptReviewed && consent && !transcript.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !endpoint.isEmpty && !accessToken.isEmpty
    }
    private func primary(_ text: String, icon: String, action: @escaping () -> Void) -> some View {
        Button(action: action) { Label(dynamicType.isAccessibilitySize ? compactAction(text) : text, systemImage: icon).font(.headline).frame(maxWidth: .infinity).padding(.vertical, 9) }
            .buttonStyle(.borderedProminent).buttonBorderShape(.roundedRectangle(radius: 16))
    }
    private func compactAction(_ text: String) -> String {
        switch stage { case .question: return "开始练习"; case .prepare: return isStarting ? "准备中" : "开始作答"; case .answer: return recorder.isFinalizing ? "转写收尾" : "结束作答"; case .review: return isEvaluating ? "点评中" : "获取点评"; case .feedback: return "再答一遍" }
    }
    private func heading(_ title: String, detail: String) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(title).font(.title.bold()).fixedSize(horizontal: false, vertical: true)
            Text(detail).font(.subheadline).foregroundStyle(.secondary).lineSpacing(4)
        }
    }
    private func card<Content: View>(@ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 16, content: content).frame(maxWidth: .infinity, alignment: .leading)
            .padding(22).background(Studio.paper, in: RoundedRectangle(cornerRadius: 24))
    }
    private func configureUIPreview() {
        #if DEBUG
        let args = ProcessInfo.processInfo.arguments
        guard let i = args.firstIndex(of: "--ui-stage"), args.count > i + 1, let selected = PracticeStage(rawValue: args[i + 1]) else { return }
        uiPreview = true; stage = selected
        if selected == .review {
            transcript = "我会先了解报名不足的原因，通过社区走访和电话反馈确认居民的时间安排，再调整活动时间和宣传方式。活动结束后收集反馈，为下一次服务做准备。"
        }
        if selected == .feedback {
            attempts = [Attempt(transcript: "我会先了解报名不足的原因。", feedback: CoachingFeedback(summary: "你先调查原因，再提出措施，回答有清楚的先后顺序。下一遍可以把调查和分工说得更具体。", points: [CoachingPoint(quote: "先了解报名不足的原因", issue: "调查方向有了，还缺执行细节", suggestion: "说明向谁了解、用什么方式，以及什么时候收回反馈。")], nextPracticeGoal: "把调查安排说清楚：对象、方式、时限。"))]
        }
        #endif
    }
    private func timeString(_ seconds: Int) -> String { String(format: "%02d:%02d", max(0, seconds) / 60, max(0, seconds) % 60) }

    private var settingsContent: some View {
        Form {
            Section("连接状态") {
                Text("开发测试需手机与 Mac 在同一局域网，且 Mac 测试服务正在运行。").font(.footnote)
                Button(isCheckingConnection ? "正在检查…" : "检查连接（不调用 AI）") { checkConnection() }.disabled(isCheckingConnection || endpoint.isEmpty)
                if !connectionStatus.isEmpty { Text(connectionStatus).font(.footnote) }
            }
            Section("开发连接") {
                DisclosureGroup("高级设置") {
                    TextField("HTTPS 点评后端地址", text: $endpoint).keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled().focused($settingsFocused, equals: .endpoint).submitLabel(.done).onSubmit { dismissKeyboard() }
                    SecureField("开发访问令牌，不是模型密钥", text: $accessToken).textInputAutocapitalization(.never).autocorrectionDisabled().focused($settingsFocused, equals: .token).submitLabel(.done).onSubmit { dismissKeyboard() }
                }
            }
            Section("关于练习") {
                Text("音频只在设备上保存和转写。文字经确认后才发往 DeepSeek。没有考试预测分。")
                Text("当前开发版退出进程不保留文字和反馈；请勿把本版当作长期记录工具。")
                Button("清除本轮练习", role: .destructive) { confirmClear = true }
            }.font(.subheadline)
        }.scrollDismissesKeyboard(.interactively).navigationTitle("练习设置").navigationBarTitleDisplayMode(.inline)
    }
    private var comparisonContent: some View {
        List {
            ForEach(Array(attempts.suffix(2).enumerated()), id: \.element.id) { index, attempt in
                Section(index == 0 ? "上一遍" : "这一遍") {
                    Text(attempt.transcript)
                    Text(attempt.feedback.summary)
                    Text("练习目标：" + attempt.feedback.nextPracticeGoal)
                }
            }
        }.navigationTitle("两遍对比").navigationBarTitleDisplayMode(.inline)
    }
    private func leavePractice() {
        // Discard only the current audio/draft presentation, never completed shared attempts.
        cancelEvaluation()
        recorder.clear()
        dismiss()
    }
    private func dismissKeyboard() {
        answerFocused = false
        settingsFocused = nil
        // Also resign the UIKit editor hosted inside a sheet or hardware-keyboard session.
        UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
    }
    private func checkConnection() {
        guard let target = URL(string: endpoint), target.scheme == "https", target.host != nil else { connectionStatus = "请检查服务地址。"; return }
        isCheckingConnection = true; connectionStatus = ""
        Task { @MainActor in
            defer { isCheckingConnection = false }
            let session = URLSession(configuration: .ephemeral, delegate: NoRedirectDelegate(), delegateQueue: nil)
            defer { session.invalidateAndCancel() }
            var request = URLRequest(url: target.deletingLastPathComponent().appendingPathComponent("health")); request.timeoutInterval = 8
            do {
                let (_, response) = try await session.data(for: request)
                guard let http = response as? HTTPURLResponse, http.statusCode == 200 else { throw PracticeError.message("服务未就绪。") }
                connectionStatus = "加密连接成功，没有调用 AI。"
            } catch { connectionStatus = "未连通。请确认同一 Wi-Fi、Mac 服务开启，并允许本地网络权限。" }
        }
    }
    private func startRecording() {
        guard !uiPreview else { return }; isStarting = true; error = nil
        Task { @MainActor in
            defer { isStarting = false }
            do {
                try await recorder.start()
                guard scenePhase == .active else { recorder.finish(); error = "请回到 App 后再开始录音。"; return }
                transcript = ""; transcriptReviewed = false; stage = .answer
            } catch { self.error = error.localizedDescription }
        }
    }
    private func stopRecording() { recorder.finish() }
    private func finishReview() {
        // Never let a late empty recognizer callback erase an already editable answer.
        guard stage == .answer else { return }
        if !recorder.transcript.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { transcript = recorder.transcript }
        stage = .review
    }
    private func resetForRetry() {
        recorder.clear(); transcript = ""; transcriptReviewed = false; error = nil
        preparationSeconds = 60; stage = .prepare
    }
    private func cancelEvaluation() {
        evaluationID = UUID(); requestTask?.cancel(); requestTask = nil; isEvaluating = false
    }
    private func evaluate() {
        answerFocused = false
        guard !uiPreview else { return }
        guard canEvaluate, let url = URL(string: endpoint), url.scheme == "https", url.host != nil else { error = "请在练习设置中检查连接。"; return }
        let text = transcript.trimmingCharacters(in: .whitespacesAndNewlines)
        let payload = EvaluationRequest(questionID: question.id, question: question.prompt, rubric: question.rubric, transcript: text, previousTranscript: attempts.last?.transcript)
        isEvaluating = true; error = nil
        let id = UUID(); evaluationID = id
        requestTask = Task { @MainActor in
            defer { if evaluationID == id { isEvaluating = false } }
            do {
                let feedback = try await CoachingHTTPService(endpoint: url, accessToken: accessToken).evaluate(payload)
                try Task.checkCancellation(); guard evaluationID == id else { return }
                attempts.append(Attempt(transcript: text, feedback: feedback)); stage = .feedback
            } catch is CancellationError { }
            catch { if !Task.isCancelled { self.error = error.localizedDescription } }
        }
    }
}

#Preview { PracticeView() }
