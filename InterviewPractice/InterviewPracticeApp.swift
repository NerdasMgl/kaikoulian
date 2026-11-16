import SwiftUI
import Observation

@main struct InterviewPracticeApp: App {
    var body: some Scene { WindowGroup { InterviewShell() } }
}
enum Studio {
    static let purple = Color(red: 0.35, green: 0.25, blue: 0.76)
    static let ink = Color.primary
    static let canvas = Color(uiColor: .systemGroupedBackground)
    static let paper = Color(uiColor: .secondarySystemGroupedBackground)
}
@Observable final class PracticeHistory {
    static let shared = PracticeHistory()
    static func forPractice() -> PracticeHistory {
        #if DEBUG
        if ProcessInfo.processInfo.arguments.contains("--ui-stage") { return PracticeHistory() }
        #endif
        return shared
    }
    var attempts: [Attempt] = []
}
struct InterviewShell: View {
    @State private var tab = 0
    @State private var practice = false
    @State private var history = PracticeHistory.shared
    var body: some View {
        TabView(selection: $tab) {
            NavigationStack { home }.tabItem { Label("练习", systemImage: "waveform") }.tag(0)
            NavigationStack { questions }.tabItem { Label("题库", systemImage: "square.stack") }.tag(1)
            NavigationStack { records }.tabItem { Label("记录", systemImage: "folder") }.tag(2)
        }.tint(Studio.purple)
        .fullScreenCover(isPresented: $practice) { PracticeView() }
        .onAppear {
            #if DEBUG
            if let index = ProcessInfo.processInfo.arguments.firstIndex(of: "--ui-tab"), ProcessInfo.processInfo.arguments.count > index + 1 { tab = Int(ProcessInfo.processInfo.arguments[index + 1]) ?? 0 }
            if ProcessInfo.processInfo.arguments.contains("--ui-stage") { practice = true }
            #endif
        }
    }
    private var home: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 28) {
                HStack(spacing: 10) {
                    Image(systemName: "waveform").font(.title3.weight(.bold)).foregroundStyle(Studio.purple)
                        .frame(width: 38, height: 38).background(Studio.purple.opacity(0.10), in: RoundedRectangle(cornerRadius: 12))
                    Text("开口练").font(.title3.bold())
                    Spacer()
                    Text("结构化面试").font(.caption).foregroundStyle(.secondary)
                }
                VStack(alignment: .leading, spacing: 9) {
                    Text("把想法，说清楚。").font(.largeTitle.bold()).fixedSize(horizontal: false, vertical: true)
                    Text("从一道题开始，练出自己的表达。").font(.subheadline).foregroundStyle(.secondary)
                }
                VStack(alignment: .leading, spacing: 22) {
                    HStack { Label("今日练习", systemImage: "mic.fill"); Spacer(); Text("组织管理") }.font(.caption.weight(.medium)).foregroundStyle(.white.opacity(0.85))
                    Text("社区活动\n参与度不高，\n怎么办？").font(.title.bold()).lineSpacing(4).fixedSize(horizontal: false, vertical: true)
                    Button { practice = true } label: {
                        HStack { Image(systemName: "mic"); Text("开始这道练习"); Spacer(); Image(systemName: "arrow.right") }
                            .font(.headline).foregroundStyle(Studio.purple).padding(18).frame(maxWidth: .infinity)
                            .background(.white, in: RoundedRectangle(cornerRadius: 18))
                    }.buttonStyle(.plain)
                }.padding(24).foregroundStyle(.white).background(Studio.purple, in: RoundedRectangle(cornerRadius: 28))
                HStack { Text("一次完整的练习").font(.headline); Spacer(); Text("约 5 分钟").font(.caption).foregroundStyle(.secondary) }
                HStack(alignment: .top, spacing: 12) {
                    phase("想一想", "整理思路", "lightbulb")
                    phase("说出来", "录音与转写", "waveform")
                    phase("再进步", "点评后重练", "arrow.clockwise")
                }
                Button { tab = 2 } label: {
                    HStack { Image(systemName: "folder").font(.title2); VStack(alignment: .leading, spacing: 5) { Text("本轮练习").font(.headline); Text(history.attempts.isEmpty ? "完成第一遍，留下你的练习记录。" : "已完成 \(history.attempts.count) 遍点评，回看每次进步。").font(.caption).foregroundStyle(.secondary) }; Spacer(); Image(systemName: "chevron.right").font(.caption) }.padding(20).background(Studio.paper, in: RoundedRectangle(cornerRadius: 22))
                }.buttonStyle(.plain)
            }.padding(24)
        }.background(Studio.canvas).toolbar(.hidden, for: .navigationBar)
    }
    private func phase(_ title: String, _ detail: String, _ icon: String) -> some View {
        VStack(spacing: 9) { Image(systemName: icon).font(.title2).foregroundStyle(Studio.purple).frame(height: 34); Text(title).font(.subheadline.bold()); Text(detail).font(.caption2).foregroundStyle(.secondary) }.frame(maxWidth: .infinity)
    }
    private var questions: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                Text("把不同情境，\n练成清楚的回答。").font(.title.bold()).fixedSize(horizontal: false, vertical: true)
                HStack { Label("组织管理", systemImage: "person.3"); Spacer(); Text("1 题") }.font(.subheadline.weight(.medium)).foregroundStyle(Studio.purple)
                Button { practice = true } label: {
                    VStack(alignment: .leading, spacing: 16) {
                        Text(PracticeQuestion().title).font(.title3.bold()).foregroundStyle(.primary)
                        Text(PracticeQuestion().prompt).font(.subheadline).lineSpacing(6).foregroundStyle(.secondary)
                        HStack { Text("原创练习").font(.caption); Spacer(); Label("开始练习", systemImage: "arrow.right").font(.subheadline.bold()) }.foregroundStyle(Studio.purple)
                    }.padding(24).background(Studio.paper, in: RoundedRectangle(cornerRadius: 24))
                }.buttonStyle(.plain)
                Label("当前开放 1 道已接入点评的练习题。", systemImage: "info.circle").font(.footnote).foregroundStyle(.secondary)
            }.padding(24)
        }.background(Studio.canvas).navigationTitle("题库")
    }
    private var records: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                Text("每一次开口，\n都留下进步。").font(.title.bold()).fixedSize(horizontal: false, vertical: true)
                RecordFolder(count: history.attempts.count, latest: history.attempts.last?.feedback.nextPracticeGoal)
                Text(history.attempts.isEmpty ? "还没有完成的点评" : "本轮回答").font(.headline)
                if history.attempts.isEmpty {
                    Text("完成一次作答并获取点评后，回答和建议会出现在这里。").font(.subheadline).foregroundStyle(.secondary).lineSpacing(5)
                    Button("开始第一遍练习") { practice = true }.buttonStyle(.borderedProminent).controlSize(.large)
                } else {
                    ForEach(Array(history.attempts.enumerated().reversed()), id: \.element.id) { index, attempt in
                        NavigationLink {
                            ScrollView { VStack(alignment: .leading, spacing: 24) { Text("你的回答").font(.title2.bold()); Text(attempt.transcript).lineSpacing(6).textSelection(.enabled); Divider(); FeedbackContent(feedback: attempt.feedback) }.padding(24) }.background(Studio.canvas).navigationTitle("第 \(index + 1) 遍")
                        } label: {
                            HStack(spacing: 14) {
                                Image(systemName: "waveform").font(.title2).foregroundStyle(Studio.purple).frame(width: 46, height: 52).background(Studio.purple.opacity(0.08), in: RoundedRectangle(cornerRadius: 14))
                                VStack(alignment: .leading, spacing: 7) { Text("第 \(index + 1) 遍 · 组织管理").font(.headline); Text(attempt.feedback.nextPracticeGoal).font(.caption).foregroundStyle(.secondary).lineLimit(2) }
                                Spacer(); Image(systemName: "chevron.right").font(.caption).foregroundStyle(.secondary)
                            }.padding(18).background(Studio.paper, in: RoundedRectangle(cornerRadius: 22))
                        }.buttonStyle(.plain)
                    }
                }
                Label("当前仅保留本次使用期间的文字和点评，退出 App 后不保留。录音不是历史档案。", systemImage: "lock.shield").font(.caption).foregroundStyle(.secondary).lineSpacing(4)
            }.padding(24)
        }.background(Studio.canvas).navigationTitle("练习记录")
    }
}
struct RecordFolder: View {
    @Environment(\.dynamicTypeSize) private var dynamicType
    let count: Int
    let latest: String?
    @ViewBuilder var body: some View {
        if dynamicType.isAccessibilitySize {
            VStack(alignment: .leading, spacing: 16) { Label("本轮练习", systemImage: "folder").font(.title2.bold()); Text("\(count) 条记录").font(.body); Text(latest ?? "等待你的第一遍练习").font(.body).foregroundStyle(.secondary) }.studioCard()
        } else { ZStack(alignment: .bottom) {
            RoundedRectangle(cornerRadius: 23).fill(Studio.purple.opacity(0.32)).frame(height: 190).rotationEffect(.degrees(-5)).offset(y: -25)
            VStack(alignment: .leading, spacing: 12) {
                Label(count == 0 ? "等待你的第一遍" : "下一遍的目标", systemImage: "waveform").font(.caption.weight(.medium)).foregroundStyle(Studio.purple)
                Text(latest ?? "你的练习，将收在这里。").font(.headline).lineLimit(2)
                Spacer()
            }.padding(22).frame(maxWidth: .infinity, minHeight: 190, maxHeight: 190, alignment: .topLeading)
                .background(Studio.paper, in: RoundedRectangle(cornerRadius: 20)).rotationEffect(.degrees(4)).padding(.horizontal, 18).offset(y: -27)
            FolderOutline().fill(.ultraThinMaterial).overlay(FolderOutline().stroke(.white.opacity(0.8), lineWidth: 1)).frame(height: 145)
                .overlay(alignment: .bottomLeading) { VStack(alignment: .leading, spacing: 6) { Text("本轮练习").font(.title2.bold()); Text("\(count) 条记录").font(.subheadline).foregroundStyle(.secondary) }.padding(24) }
        }.frame(height: 235).shadow(color: .black.opacity(0.08), radius: 14, y: 12).padding(.vertical, 8).accessibilityElement(children: .combine)
    }
}
}
struct FolderOutline: Shape {
    func path(in r: CGRect) -> Path {
        var p = Path(); let w = r.width, h = r.height
        p.move(to: .init(x: 23, y: 0)); p.addLine(to: .init(x: w * 0.32, y: 0))
        p.addQuadCurve(to: .init(x: w * 0.38, y: 8), control: .init(x: w * 0.35, y: 0))
        p.addLine(to: .init(x: w * 0.45, y: 27)); p.addQuadCurve(to: .init(x: w * 0.50, y: 32), control: .init(x: w * 0.47, y: 32))
        p.addLine(to: .init(x: w - 23, y: 32)); p.addQuadCurve(to: .init(x: w, y: 55), control: .init(x: w, y: 32)); p.addLine(to: .init(x: w, y: h - 24)); p.addQuadCurve(to: .init(x: w - 24, y: h), control: .init(x: w, y: h)); p.addLine(to: .init(x: 24, y: h)); p.addQuadCurve(to: .init(x: 0, y: h - 24), control: .init(x: 0, y: h)); p.addLine(to: .init(x: 0, y: 23)); p.addQuadCurve(to: .init(x: 23, y: 0), control: .init(x: 0, y: 0)); return p
    }
}
struct FeedbackContent: View {
    let feedback: CoachingFeedback
    var body: some View {
        VStack(alignment: .leading, spacing: 20) {
            VStack(alignment: .leading, spacing: 12) { Label("整体反馈", systemImage: "text.bubble").font(.headline); Text(feedback.summary).font(.body).lineSpacing(6) }.studioCard()
            ForEach(feedback.points) { point in
                VStack(alignment: .leading, spacing: 14) { Text("你说的").font(.caption).foregroundStyle(.secondary); Text("“\(point.quote)”").font(.body).foregroundStyle(Studio.purple).lineSpacing(5); Divider(); Text(point.issue).font(.headline); Text(point.suggestion).font(.subheadline).lineSpacing(5) }.studioCard()
            }
            VStack(alignment: .leading, spacing: 12) { Label("下一遍只练这个", systemImage: "scope").font(.subheadline.bold()); Text(feedback.nextPracticeGoal).font(.title3.weight(.semibold)).lineSpacing(5) }.padding(24).frame(maxWidth: .infinity, alignment: .leading).foregroundStyle(.white).background(Studio.purple, in: RoundedRectangle(cornerRadius: 24))
        }
    }
}
extension View {
    func studioCard() -> some View { self.padding(22).frame(maxWidth: .infinity, alignment: .leading).background(Studio.paper, in: RoundedRectangle(cornerRadius: 24)) }
}
