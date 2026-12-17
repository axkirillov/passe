import CoreGraphics
import Foundation
let hz = Double(CommandLine.arguments.count > 1 ? Int(CommandLine.arguments[1]) ?? 10 : 10)
let only = CommandLine.arguments.count > 2 ? Int(CommandLine.arguments[2]) : nil
var last = ""
func snapshot() -> String {
  let opts: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
  guard let list = CGWindowListCopyWindowInfo(opts, kCGNullWindowID) as? [[String: Any]] else { return "" }
  var parts: [String] = []
  for w in list {
    let layer = (w[kCGWindowLayer as String] as? Int) ?? 0
    let owner = (w[kCGWindowOwnerName as String] as? String) ?? "?"
    let pid = (w[kCGWindowOwnerPID as String] as? Int) ?? 0
    if let only, pid != only { continue }
    let num = (w[kCGWindowNumber as String] as? Int) ?? 0
    let alpha = (w[kCGWindowAlpha as String] as? Double) ?? 1
    var b = "?"
    if let bd = w[kCGWindowBounds as String] as? [String: Any],
       let x = bd["X"] as? Double, let y = bd["Y"] as? Double,
       let ww = bd["Width"] as? Double, let hh = bd["Height"] as? Double {
      b = "\(Int(x)),\(Int(y)) \(Int(ww))x\(Int(hh))"
    }
    parts.append("\(owner)/\(pid)#\(num) L\(layer) a\(String(format: "%.1f", alpha)) [\(b)]")
  }
  if parts.isEmpty { parts.append("(nothing on screen)") }
  return parts.prefix(12).joined(separator: " | ")
}
while true {
  let s = snapshot()
  if s != last {
    print("\(Int(Date().timeIntervalSince1970 * 1000)) \(s)"); fflush(stdout); last = s
  }
  usleep(useconds_t(1_000_000 / hz))
}
