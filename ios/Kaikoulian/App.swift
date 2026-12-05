import AVFoundation
import UIKit
import WebKit

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    func application(_ application: UIApplication, configurationForConnecting session: UISceneSession,
                     options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let configuration = UISceneConfiguration(name: nil, sessionRole: session.role)
        configuration.delegateClass = PracticeSceneDelegate.self
        return configuration
    }
}

final class PracticeSceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
        guard let scene = scene as? UIWindowScene else { return }
        let window = UIWindow(windowScene: scene)
        window.rootViewController = PracticeViewController()
        window.makeKeyAndVisible()
        self.window = window
    }

    func sceneWillResignActive(_ scene: UIScene) {
        (window?.rootViewController as? PracticeViewController)?.endRailFeedback()
    }
}

final class PracticeViewController: UIViewController, WKUIDelegate, WKNavigationDelegate,
                                    WKScriptMessageHandler, WKScriptMessageHandlerWithReply {
    private let services = DeviceServices()
    private var server: LocalWebServer?
    private var browser: WKWebView?
    private var inInterview = false
    private lazy var railFeedback: UISelectionFeedbackGenerator = {
        if #available(iOS 17.5, *) { return UISelectionFeedbackGenerator(view: view) }
        return UISelectionFeedbackGenerator()
    }()
    private var railGestureActive = false
    private var lastRailTick = -Double.infinity
    private let paper = UIColor(red: 0.96, green: 0.93, blue: 0.87, alpha: 1)
    private let status = UILabel()
    private var downloadFolder: URL { FileManager.default.temporaryDirectory.appendingPathComponent("PracticeExports", isDirectory: true) }

    override var preferredStatusBarStyle: UIStatusBarStyle { .darkContent }
    override var prefersStatusBarHidden: Bool { inInterview }
    override var supportedInterfaceOrientations: UIInterfaceOrientationMask {
        if traitCollection.userInterfaceIdiom == .pad { return .all }
        return inInterview ? .landscape : .allButUpsideDown
    }
    override var canBecomeFirstResponder: Bool { true }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = paper
        overrideUserInterfaceStyle = .light
        status.translatesAutoresizingMaskIntoConstraints = false
        status.numberOfLines = 0
        status.textAlignment = .center
        status.textColor = .secondaryLabel
        status.font = .preferredFont(forTextStyle: .body)
        view.addSubview(status)
        NSLayoutConstraint.activate([
            status.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            status.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 28),
            status.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -28)
        ])
        try? FileManager.default.removeItem(at: downloadFolder)
        guard let root = Bundle.main.url(forResource: "slipcase", withExtension: nil),
              let scriptURL = Bundle.main.url(forResource: "DeviceLayout", withExtension: "js"),
              let script = try? String(contentsOf: scriptURL, encoding: .utf8) else {
            status.text = "没有找到题架资源，请重新安装开口练。"
            return
        }
        let server = LocalWebServer(root: root, forward: services.forward)
        self.server = server
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.allowsAirPlayForMediaPlayback = false
        config.allowsPictureInPictureMediaPlayback = false
        let content = config.userContentController
        content.addUserScript(WKUserScript(source: script.replacingOccurrences(of: "__SESSION__", with: server.sessionToken),
                                           injectionTime: .atDocumentStart, forMainFrameOnly: true))
        content.add(self, name: "orientation")
        content.add(self, name: "examAwake")
        content.add(self, name: "settings")
        content.add(self, name: "railHaptic")
        content.addScriptMessageHandler(self, contentWorld: .page, name: "shareFile")
        let browser = WKWebView(frame: .zero, configuration: config)
        browser.uiDelegate = self
        browser.navigationDelegate = self
        browser.allowsBackForwardNavigationGestures = false
        browser.scrollView.bounces = false
        browser.scrollView.contentInsetAdjustmentBehavior = .never
        browser.isOpaque = false
        browser.backgroundColor = paper
        browser.translatesAutoresizingMaskIntoConstraints = false
        browser.isHidden = true
        view.insertSubview(browser, at: 0)
        self.browser = browser
        let guide = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            browser.leadingAnchor.constraint(equalTo: guide.leadingAnchor), browser.trailingAnchor.constraint(equalTo: guide.trailingAnchor),
            browser.topAnchor.constraint(equalTo: guide.topAnchor), browser.bottomAnchor.constraint(equalTo: guide.bottomAnchor)
        ])
        do {
            try server.start { [weak self] result in
                guard let self else { return }
                switch result {
                case .success(let url):
                    self.services.preparePracticeLibrary { script in
                        if let script {
                            content.addUserScript(WKUserScript(source: script, injectionTime: .atDocumentStart, forMainFrameOnly: true))
                        }
                        self.browser?.load(URLRequest(url: url))
                    }
                case .failure: self.showFailure()
                }
            }
        } catch { showFailure() }
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        becomeFirstResponder()
    }

    private func showFailure() {
        browser?.isHidden = true
        status.text = "题架暂时没有打开，请关闭后重新进入。"
    }

    override func motionEnded(_ motion: UIEvent.EventSubtype, with event: UIEvent?) {
        super.motionEnded(motion, with: event)
        if motion == .motionShake, presentedViewController == nil {
            browser?.evaluateJavaScript("document.querySelector('#book-app[data-screen=\"shelf\"]:not([inert]) #shelf-screen:not([inert]):not([hidden]) #draw-book:not(:disabled)')?.click()")
        }
    }

    private func changeOrientation(_ landscape: Bool) {
        guard landscape != inInterview else { return }
        endRailFeedback()
        inInterview = landscape
        view.backgroundColor = landscape ? .black : paper
        setNeedsStatusBarAppearanceUpdate()
        setNeedsUpdateOfSupportedInterfaceOrientations()
        guard traitCollection.userInterfaceIdiom != .pad else { return }
        view.window?.windowScene?.requestGeometryUpdate(.iOS(interfaceOrientations: supportedInterfaceOrientations))
    }

    private func trusted(_ origin: WKSecurityOrigin) -> Bool {
        origin.protocol == "http" && origin.host == "127.0.0.1" && origin.port == Int(LocalWebServer.port)
    }

    fileprivate func endRailFeedback() {
        railGestureActive = false
    }

    private func handleRailFeedback(_ phase: String) {
        guard view.window?.windowScene?.activationState == .foregroundActive,
              presentedViewController == nil, !inInterview else {
            endRailFeedback()
            return
        }
        switch phase {
        case "begin":
            railGestureActive = true
            railFeedback.prepare()
        case "change" where railGestureActive:
            let now = ProcessInfo.processInfo.systemUptime
            // Drop closely spaced ticks during a fast scrub, without a trailing vibration.
            guard now - lastRailTick >= 0.055 else { return }
            lastRailTick = now
            railFeedback.selectionChanged()
            railFeedback.prepare()
        case "end", "cancel": endRailFeedback()
        default: break
        }
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, trusted(message.frameInfo.securityOrigin) else { return }
        switch message.name {
        case "examAwake":
            if let active = message.body as? Bool { UIApplication.shared.isIdleTimerDisabled = active }
        case "orientation":
            if let landscape = message.body as? Bool { changeOrientation(landscape) }
        case "settings":
            endRailFeedback()
            if presentedViewController == nil { services.presentSettings(from: self) }
        case "railHaptic":
            if let phase = message.body as? String { handleRailFeedback(phase) }
        default: break
        }
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        guard message.name == "shareFile", message.frameInfo.isMainFrame, trusted(message.frameInfo.securityOrigin),
              presentedViewController == nil, let fields = message.body as? [String: String],
              let filename = fields["filename"], !filename.isEmpty, !filename.hasPrefix("."), !filename.contains("/"),
              let encoded = fields["base64"], encoded.count < 44_000_000, let data = Data(base64Encoded: encoded) else {
            replyHandler(nil, "无法导出这份文件。"); return
        }
        let folder = downloadFolder.appendingPathComponent(UUID().uuidString, isDirectory: true)
        let url = folder.appendingPathComponent(filename)
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            try data.write(to: url, options: [.atomic, .completeFileProtection])
            let share = UIActivityViewController(activityItems: [url], applicationActivities: nil)
            share.popoverPresentationController?.sourceView = view
            share.popoverPresentationController?.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.maxY - 48, width: 1, height: 1)
            share.completionWithItemsHandler = { _, _, _, _ in try? FileManager.default.removeItem(at: folder) }
            present(share, animated: true)
            replyHandler(true, nil)
        } catch { replyHandler(nil, "无法导出这份文件。") }
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let url = navigationAction.request.url
        let isOurs = url?.scheme == "http" && url?.host == "127.0.0.1" && url?.port == Int(LocalWebServer.port)
        decisionHandler(isOurs ? .allow : .cancel)
    }

    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo,
                 type: WKMediaCaptureType, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        guard frame.isMainFrame, trusted(origin), type == .microphone else { decisionHandler(.deny); return }
        AVAudioApplication.requestRecordPermission { allowed in
            DispatchQueue.main.async {
                if allowed {
                    try? AVAudioSession.sharedInstance().setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker, .allowBluetoothHFP])
                }
                decisionHandler(allowed ? .grant : .deny)
            }
        }
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        UIApplication.shared.isIdleTimerDisabled = false
        endRailFeedback()
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        status.text = nil
        webView.isHidden = false
    }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code != NSURLErrorCancelled { showFailure() }
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        endRailFeedback()
        changeOrientation(false)
        webView.reload()
    }
}
