import Foundation
import PDFKit

for path in CommandLine.arguments.dropFirst() {
    let url = URL(fileURLWithPath: path)
    guard let doc = PDFDocument(url: url) else { print("FAIL \(path)"); continue }
    var out = ""
    for i in 0..<doc.pageCount {
        if let page = doc.page(at: i), let s = page.string {
            out += "===== Page \(i+1) =====\n" + s + "\n"
        }
    }
    let outURL = url.deletingPathExtension().appendingPathExtension("pdf.txt")
    try? out.write(to: outURL, atomically: true, encoding: .utf8)
    print("OK \(path) pages=\(doc.pageCount) chars=\(out.count)")
}
