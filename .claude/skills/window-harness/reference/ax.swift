import ApplicationServices
import Cocoa


func str(_ e: AXUIElement, _ attr: String) -> String? {
  var v: CFTypeRef?
  guard AXUIElementCopyAttributeValue(e, attr as CFString, &v) == .success else { return nil }
  return v as? String
}
func num(_ e: AXUIElement, _ attr: String) -> Int? {
  var v: CFTypeRef?
  guard AXUIElementCopyAttributeValue(e, attr as CFString, &v) == .success else { return nil }
  return (v as? NSNumber)?.intValue
}
func children(_ e: AXUIElement) -> [AXUIElement] {
  var v: CFTypeRef?
  guard AXUIElementCopyAttributeValue(e, kAXChildrenAttribute as CFString, &v) == .success else { return [] }
  return (v as? [AXUIElement]) ?? []
}
func rect(_ e: AXUIElement) -> CGRect? {
  var pv: CFTypeRef?, sv: CFTypeRef?
  guard AXUIElementCopyAttributeValue(e, kAXPositionAttribute as CFString, &pv) == .success,
        AXUIElementCopyAttributeValue(e, kAXSizeAttribute as CFString, &sv) == .success
  else { return nil }
  var p = CGPoint.zero, s = CGSize.zero
  AXValueGetValue(pv as! AXValue, .cgPoint, &p)
  AXValueGetValue(sv as! AXValue, .cgSize, &s)
  return CGRect(origin: p, size: s)
}
func label(_ e: AXUIElement) -> String {
  let role = str(e, kAXRoleAttribute as String) ?? "?"
  var bits = [role]
  for a in [kAXTitleAttribute, kAXValueAttribute, kAXDescriptionAttribute] as [String] {
    if let s = str(e, a), !s.isEmpty { bits.append("\(a.dropFirst(2))=\(s.replacingOccurrences(of: "\n", with: "⏎"))") }
  }
  if let m = str(e, "AXMenuItemMarkChar"), !m.isEmpty { bits.append("MARK=\(m)") }
  if let en = num(e, kAXEnabledAttribute as String) { bits.append(en == 1 ? "enabled" : "DISABLED") }
  if let r = rect(e) {
    bits.append("@\(Int(r.midX)),\(Int(r.midY)) [\(Int(r.minX)),\(Int(r.minY)) \(Int(r.width))x\(Int(r.height))]")
  }
  return bits.joined(separator: " ")
}

let args = CommandLine.arguments
guard args.count >= 3, let pid = Int32(args[2]) else {
  print("usage: ax tree|menu <pid> [depth]"); exit(2)
}
let app = AXUIElementCreateApplication(pid)
AXUIElementSetAttributeValue(app, "AXManualAccessibility" as CFString, kCFBooleanTrue)
AXUIElementSetAttributeValue(app, "AXEnhancedUserInterface" as CFString, kCFBooleanTrue)

let maxDepth = args.count > 3 ? (Int(args[3]) ?? 6) : 6
var lines = 0
func walk(_ e: AXUIElement, _ d: Int, menusOnly: Bool) {
  if lines > 4000 { return }
  let role = str(e, kAXRoleAttribute as String) ?? "?"
  if menusOnly {
    if role == "AXMenu", let r = rect(e), r.width > 0 {
      print("AXMenu [\(Int(r.minX)),\(Int(r.minY)) \(Int(r.width))x\(Int(r.height))]")
      for c in children(e) { print("  · \(label(c))"); lines += 1 }
      return
    }
    if d < 3 { for c in children(e) { walk(c, d + 1, menusOnly: true) } }
    return
  }
  print(String(repeating: "  ", count: d) + label(e)); lines += 1
  if d >= maxDepth { return }
  for c in children(e) { walk(c, d + 1, menusOnly: false) }
}
walk(app, 0, menusOnly: args[1] == "menu")
if args[1] == "menu" && lines == 0 { print("(no AXMenu up)") }
