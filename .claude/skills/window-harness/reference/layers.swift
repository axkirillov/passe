import CoreGraphics
import Foundation

let interest = ["Electron", "Ghostty", "passe", "relay"]
let hz = Double(CommandLine.arguments.count > 1 ? Int(CommandLine.arguments[1]) ?? 10 : 10)
var last = ""

func snapshot() -> String {
  let opts: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
  guard let list = CGWindowListCopyWindowInfo(opts, kCGNullWindowID) as? [[String: Any]] else { return "" }
  var parts: [String] = []
  for w in list {
    let owner = (w[kCGWindowOwnerName as String] as? String) ?? "?"
    guard interest.contains(where: { owner.contains($0) }) else { continue }
    let pid = (w[kCGWindowOwnerPID as String] as? Int) ?? 0
    let num = (w[kCGWindowNumber as String] as? Int) ?? 0
    let layer = (w[kCGWindowLayer as String] as? Int) ?? 0
    let alpha = (w[kCGWindowAlpha as String] as? Double) ?? 1
    var b = "?"
    if let bd = w[kCGWindowBounds as String] as? [String: Any],
       let x = bd["X"] as? Double, let y = bd["Y"] as? Double,
       let ww = bd["Width"] as? Double, let hh = bd["Height"] as? Double {
      b = "\(Int(x)),\(Int(y)) \(Int(ww))x\(Int(hh))"
    }
    parts.append("\(owner)/\(pid)#\(num) L\(layer) a\(String(format: "%.1f", alpha)) [\(b)]")
  }
  return parts.joined(separator: " | ")
}

while true {
  let s = snapshot()
  if s != last {
    let ms = Int(Date().timeIntervalSince1970 * 1000)
    print("\(ms) \(s)")
    fflush(stdout)
    last = s
  }
  usleep(useconds_t(1_000_000 / hz))
}
