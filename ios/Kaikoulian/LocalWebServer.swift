import Foundation
import Network
import UniformTypeIdentifiers

/// A fixed loopback origin keeps recordings in the same WebKit database across launches.
final class LocalWebServer {
    static let port: UInt16 = 49682
    static let origin = URL(string: "http://127.0.0.1:\(port)")!
    typealias Forward = (String, String, String?, Data, String?, @escaping (Int, String, Data) -> Void) -> Void

    let sessionToken = UUID().uuidString
    private let queue = DispatchQueue(label: "com.brason.kaikoulian.web")
    private let root: URL
    private let forward: Forward
    private var listener: NWListener?

    init(root: URL, forward: @escaping Forward) {
        self.root = root.standardizedFileURL
        self.forward = forward
    }

    func start(ready: @escaping (Result<URL, Error>) -> Void) throws {
        let parameters = NWParameters.tcp
        parameters.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: NWEndpoint.Port(rawValue: Self.port)!)
        let listener = try NWListener(using: parameters)
        self.listener = listener
        listener.stateUpdateHandler = { state in
            switch state {
            case .ready: DispatchQueue.main.async { ready(.success(Self.origin)) }
            case .failed(let error): DispatchQueue.main.async { ready(.failure(error)) }
            default: break
            }
        }
        listener.newConnectionHandler = { [weak self] connection in
            guard let self else { connection.cancel(); return }
            let request = HTTPRequest(connection: connection, server: self)
            connection.start(queue: self.queue)
            request.receive()
        }
        listener.start(queue: queue)
    }

    deinit { listener?.cancel() }

    fileprivate func respond(to request: HTTPRequest, body: Data) {
        guard request.headers["host"]?.lowercased() == Self.origin.authorityWithPort else {
            request.finish(403); return
        }
        let path = String(request.target.prefix(while: { $0 != "?" }))
        if path == "/evaluate" || path == "/api/transcribe" || path.hasPrefix("/api/app/") {
            guard request.method == "POST" || (request.method == "GET" && path.hasPrefix("/api/app/practices/")) else { request.finish(405); return }
            guard request.headers["x-practice-session"] == sessionToken else {
                request.finish(403); return
            }
            if path == "/api/transcribe" {
                let contentType = request.headers["content-type"] ?? "application/octet-stream"
                Task {
                    do {
                        let text = try await OnDeviceSpeech.transcribe(body, contentType: contentType)
                        request.finish(200, contentType: "application/json; charset=utf-8", data: text)
                    } catch {
                        let data = (try? JSONSerialization.data(withJSONObject: ["error": error.localizedDescription])) ?? Data()
                        request.finish((error as? OnDeviceSpeechError)?.status ?? 500,
                                       contentType: "application/json; charset=utf-8", data: data)
                    }
                }
            } else {
                forward(path, request.method, request.headers["content-type"], body, request.headers["x-practice-cloud"]) { status, type, data in
                    request.finish(status, contentType: type, data: data)
                }
            }
            return
        }
        guard request.method == "GET" || request.method == "HEAD" else {
            request.finish(405); return
        }
        guard path.first == "/", let decoded = path.removingPercentEncoding else {
            request.finish(400); return
        }
        let components = decoded.split(separator: "/")
        guard !components.contains(where: { $0.hasPrefix(".") || $0.contains("\\") }) else {
            request.finish(404); return
        }
        let name = components.isEmpty ? "index.html" : components.joined(separator: "/")
        let file = root.appendingPathComponent(name)
        guard let bytes = try? Data(contentsOf: file, options: .mappedIfSafe) else {
            request.finish(404); return
        }
        let contentType: String
        switch file.pathExtension.lowercased() {
        case "js": contentType = "application/javascript; charset=utf-8"
        case "m4a": contentType = "audio/mp4"
        case "woff": contentType = "font/woff"
        case "html": contentType = "text/html; charset=utf-8"
        case "css": contentType = "text/css; charset=utf-8"
        default: contentType = UTType(filenameExtension: file.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
        }
        if let header = request.headers["range"] {
            guard let range = Self.byteRange(header, length: bytes.count) else {
                request.finish(416, extra: ["Content-Range": "bytes */\(bytes.count)"]); return
            }
            request.finish(206, contentType: contentType, data: bytes[range],
                           extra: ["Content-Range": "bytes \(range.lowerBound)-\(range.upperBound - 1)/\(bytes.count)",
                                   "Accept-Ranges": "bytes"])
        } else {
            request.finish(200, contentType: contentType, data: bytes, extra: ["Accept-Ranges": "bytes"])
        }
    }

    private static func byteRange(_ header: String, length: Int) -> Range<Int>? {
        guard length > 0, header.hasPrefix("bytes=") else { return nil }
        let parts = header.dropFirst(6).split(separator: "-", omittingEmptySubsequences: false)
        guard parts.count == 2 else { return nil }
        if parts[0].isEmpty {
            guard let endLength = Int(parts[1]), endLength > 0 else { return nil }
            return (length - min(length, endLength))..<length
        }
        guard let start = Int(parts[0]), (0..<length).contains(start) else { return nil }
        if parts[1].isEmpty { return start..<length }
        guard let end = Int(parts[1]), end >= start else { return nil }
        return start..<(min(end, length - 1) + 1)
    }
}

private extension URL {
    var authorityWithPort: String { "\(host ?? ""):\(port ?? 80)" }
}

private final class HTTPRequest {
    let connection: NWConnection
    let server: LocalWebServer
    private(set) var method = ""
    private(set) var target = ""
    private(set) var headers: [String: String] = [:]
    private var buffer = Data()
    private var bodyLength: Int?
    private static let separator = Data("\r\n\r\n".utf8)

    init(connection: NWConnection, server: LocalWebServer) {
        self.connection = connection
        self.server = server
    }

    func receive() {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 65536) { data, _, ended, error in
            if let data { self.buffer.append(data) }
            if error != nil { self.connection.cancel(); return }
            if self.bodyLength == nil {
                if let separator = self.buffer.range(of: Self.separator) {
                    guard separator.lowerBound <= 16384, self.parseHeader(self.buffer[..<separator.lowerBound]) else {
                        self.finish(400); return
                    }
                    self.buffer = Data(self.buffer[separator.upperBound...])
                    if self.headers["expect"]?.lowercased() == "100-continue" && self.buffer.count < (self.bodyLength ?? 0) {
                        self.connection.send(content: Data("HTTP/1.1 100 Continue\r\n\r\n".utf8), completion: .idempotent)
                    }
                } else if self.buffer.count > 16384 { self.finish(431); return }
            }
            if let length = self.bodyLength, self.buffer.count >= length {
                self.server.respond(to: self, body: Data(self.buffer.prefix(length)))
            } else if ended {
                self.connection.cancel()
            } else {
                self.receive()
            }
        }
    }

    private func parseHeader(_ bytes: Data) -> Bool {
        guard let text = String(data: bytes, encoding: .utf8) else { return false }
        let lines = text.components(separatedBy: "\r\n")
        let parts = lines[0].split(separator: " ")
        guard parts.count == 3, parts[1].first == "/" else { return false }
        method = String(parts[0])
        target = String(parts[1])
        for line in lines.dropFirst() {
            guard let colon = line.firstIndex(of: ":") else { return false }
            let key = line[..<colon].lowercased()
            guard headers[key] == nil else { return false }
            headers[key] = line[line.index(after: colon)...].trimmingCharacters(in: .whitespaces)
        }
        guard headers["transfer-encoding"] == nil,
              let length = Int(headers["content-length"] ?? "0"), (0...(33 * 1024 * 1024)).contains(length) else { return false }
        bodyLength = length
        return true
    }

    func finish(_ status: Int, contentType: String = "text/plain", data: Data = Data(), extra: [String: String] = [:]) {
        let reasons = [200:"OK", 206:"Partial Content", 400:"Bad Request", 401:"Unauthorized", 403:"Forbidden",
                       404:"Not Found", 405:"Method Not Allowed", 416:"Range Not Satisfiable",
                       429:"Too Many Requests", 431:"Request Header Fields Too Large", 500:"Internal Server Error",
                       502:"Bad Gateway", 503:"Service Unavailable", 504:"Gateway Timeout"]
        var header = "HTTP/1.1 \(status) \(reasons[status] ?? "Response")\r\nConnection: close\r\n"
        header += "Content-Length: \(data.count)\r\nContent-Type: \(contentType)\r\nCache-Control: no-store\r\n"
        header += "X-Content-Type-Options: nosniff\r\n"
        for (name, value) in extra { header += "\(name): \(value)\r\n" }
        var response = Data((header + "\r\n").utf8)
        if method != "HEAD" { response.append(data) }
        connection.send(content: response, contentContext: .finalMessage, isComplete: true,
                        completion: .contentProcessed { _ in self.connection.cancel() })
    }
}
