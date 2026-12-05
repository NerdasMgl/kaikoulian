# Serve the same local origin used by saved practice records and the review service.
require "webrick"

root = File.expand_path("../../outputs", __dir__)
media = WEBrick::HTTPUtils::DefaultMimeTypes.merge(
  "webp" => "image/webp", "mp4" => "video/mp4",
  "m4a" => "audio/mp4", "json" => "application/json", "woff" => "font/woff"
)
server = WEBrick::HTTPServer.new(
  BindAddress: "127.0.0.1", Port: 45389, MimeTypes: media,
  DoNotReverseLookup: true, AccessLog: []
)
server.mount("/slipcase", WEBrick::HTTPServlet::FileHandler, File.join(root, "slipcase"), FancyIndexing: false)
trap("TERM") { server.shutdown }
trap("INT") { server.shutdown }
server.start
