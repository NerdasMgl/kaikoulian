import Foundation
import Security
import UIKit

private struct ServiceAccount: Codable {
    let baseURL: URL
    let token: String

    static func address(_ input: String) -> URL? {
        guard let parts = URLComponents(string: input.trimmingCharacters(in: .whitespacesAndNewlines)),
              parts.scheme?.lowercased() == "https", let host = parts.host, !host.isEmpty,
              parts.user == nil, parts.password == nil, parts.query == nil, parts.fragment == nil,
              !parts.path.split(separator: "/").contains(where: { $0 == ".." || $0 == "." }) else { return nil }
        return parts.url
    }

    static func validToken(_ token: String) -> Bool {
        token.range(of: #"^kk1_[A-Za-z0-9_-]{40,96}$"#, options: .regularExpression) != nil
    }

    private static let query: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "com.brason.kaikoulian.services",
        kSecAttrAccount as String: "practice-server"
    ]

    private static let importLock = NSLock()

    static func importFromPairedComputer() {
        importLock.lock()
        defer { importLock.unlock() }
        let manager = FileManager.default
        let file = manager.temporaryDirectory.appendingPathComponent("kaikoulian-device.json")
        guard let attributes = try? manager.attributesOfItem(atPath: file.path),
              attributes[.type] as? FileAttributeType == .typeRegular,
              let size = attributes[.size] as? NSNumber,
              size.intValue > 0, size.intValue < 4096 else { return }
        try? manager.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: file.path)
        guard let data = try? Data(contentsOf: file),
              let entry = try? JSONDecoder().decode(Self.self, from: data),
              Self.address(entry.baseURL.absoluteString) == entry.baseURL,
              Self.validToken(entry.token), entry.save() else { return }
        try? manager.removeItem(at: file)
    }

    static func read() -> Self? {
        importFromPairedComputer()
        var search = query
        search[kSecReturnData as String] = true
        search[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        guard SecItemCopyMatching(search as CFDictionary, &item) == errSecSuccess,
              let data = item as? Data else { return nil }
        return try? JSONDecoder().decode(Self.self, from: data)
    }

    func save() -> Bool {
        guard let data = try? JSONEncoder().encode(self) else { return false }
        let attributes: [String: Any] = [
            kSecValueData as String: data,
            kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        ]
        let status = SecItemUpdate(Self.query as CFDictionary, attributes as CFDictionary)
        if status == errSecItemNotFound {
            return SecItemAdd(Self.query.merging(attributes) { _, value in value } as CFDictionary, nil) == errSecSuccess
        }
        return status == errSecSuccess
    }
}

private final class ServiceTransport: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

final class DeviceServices {
    init() {
        ServiceAccount.importFromPairedComputer()
    }

    private static let mime = "application/json; charset=utf-8"
    private let session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.httpCookieStorage = nil
        config.urlCredentialStorage = nil
        config.urlCache = nil
        config.timeoutIntervalForRequest = 90
        config.timeoutIntervalForResource = 90
        return URLSession(configuration: config, delegate: ServiceTransport(), delegateQueue: nil)
    }()

    private static func error(_ code: String, _ message: String) -> Data {
        (try? JSONSerialization.data(withJSONObject: ["code": code, "error": message])) ?? Data()
    }

    func forward(path: String, method: String, contentType: String?, body: Data,
                 completion: @escaping (Int, String, Data) -> Void) {
        guard (method == "POST" && path == "/evaluate") ||
                (method == "GET" && path == "/health") else {
            completion(404, Self.mime, Self.error("not_found", "练习服务没有这个入口。"))
            return
        }
        guard let account = ServiceAccount.read() else {
            completion(503, Self.mime, Self.error("not_configured", "请在「服务设置」连接练习点评服务。"))
            return
        }
        send(account: account, path: path, method: method, contentType: contentType, body: body, completion: completion)
    }

    private func send(account: ServiceAccount, path: String, method: String, contentType: String?, body: Data,
                      completion: @escaping (Int, String, Data) -> Void) {
        let url = account.baseURL.appendingPathComponent(String(path.dropFirst()))
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.timeoutInterval = path == "/api/session" ? 12 : 80
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue("Bearer " + account.token, forHTTPHeaderField: "Authorization")
        if method == "POST" {
            request.setValue(contentType, forHTTPHeaderField: "Content-Type")
            request.httpBody = body
        }
        session.dataTask(with: request) { data, response, error in
            if let error = error as? URLError, error.code == .timedOut {
                completion(504, Self.mime, Self.error("timeout", "等待练习服务超时，请稍后重试。"))
                return
            }
            guard error == nil, let http = response as? HTTPURLResponse else {
                completion(503, Self.mime, Self.error("unavailable", "连接练习服务失败，请检查网络和服务地址。"))
                return
            }
            if http.statusCode == 401 || http.statusCode == 403 {
                completion(http.statusCode, Self.mime, Self.error("not_configured", "设备口令无效，请打开服务设置重新连接。"))
                return
            }
            guard !(300..<400).contains(http.statusCode), http.mimeType == "application/json",
                  let data, data.count <= 512 * 1024 else {
                completion(502, Self.mime, Self.error("invalid_service", "服务返回异常，请核对练习服务地址。"))
                return
            }
            completion(http.statusCode, Self.mime, data)
        }.resume()
    }

    @MainActor func presentSettings(from presenter: UIViewController) {
        editSettings(from: presenter, address: ServiceAccount.read()?.baseURL.absoluteString ?? "", note: nil)
    }

    @MainActor private func editSettings(from presenter: UIViewController, address: String, note: String?) {
        let previous = ServiceAccount.read()
        let help = "录音保存在 iPhone，逐字稿在本机生成。连接后，手机会将本次作答文字交给 DeepSeek 点评。"
        let form = UIAlertController(title: "练习服务", message: note ?? help, preferredStyle: .alert)
        form.addTextField { field in
            field.placeholder = "HTTPS 服务地址"
            field.text = address
            field.keyboardType = .URL
            field.autocapitalizationType = .none
            field.autocorrectionType = .no
        }
        form.addTextField { field in
            field.placeholder = previous == nil ? "设备口令（kk1_ 开头）" : "设备口令（同一地址可留空）"
            field.isSecureTextEntry = true
            field.autocapitalizationType = .none
            field.autocorrectionType = .no
        }
        form.addAction(UIAlertAction(title: "取消", style: .cancel))
        form.addAction(UIAlertAction(title: "验证并保存", style: .default) { [weak self, weak presenter] _ in
            guard let self, let presenter else { return }
            let typedAddress = form.textFields?.first?.text ?? ""
            let entered = (form.textFields?.last?.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            func editAgain(_ message: String) {
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
                    self.editSettings(from: presenter, address: typedAddress, note: message)
                }
            }
            guard let base = ServiceAccount.address(typedAddress) else {
                editAgain("请输入完整的 HTTPS 练习服务地址。")
                return
            }
            let token = entered.isEmpty && previous?.baseURL == base ? (previous?.token ?? "") : entered
            guard ServiceAccount.validToken(token) else {
                editAgain("请填写这个服务签发的设备口令，以 kk1_ 开头。")
                return
            }
            let account = ServiceAccount(baseURL: base, token: token)
            self.send(account: account, path: "/api/session", method: "GET", contentType: nil, body: Data()) { status, _, data in
                let result = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
                    guard status == 200, result?["service"] as? String == "kaikoulian", result?["authenticated"] as? Bool == true else {
                        self.editSettings(from: presenter, address: typedAddress, note: result?["error"] as? String ?? "这个地址没有返回有效的练习服务。")
                        return
                    }
                    let saved = account.save()
                    let done = UIAlertController(title: saved ? "已连接练习服务" : "未能保存设备口令",
                                                 message: saved ? "这台 iPhone 已可使用题目点评。" : "请解锁手机后重试。",
                                                 preferredStyle: .alert)
                    done.addAction(UIAlertAction(title: "好", style: .default))
                    presenter.present(done, animated: true)
                }
            }
        })
        presenter.present(form, animated: true)
    }
}
