import ApplicationServices
import Cocoa
func str(_ e: AXUIElement, _ a: String) -> String? {
  var v: CFTypeRef?
  guard AXUIElementCopyAttributeValue(e, a as CFString, &v) == .success else { return nil }
  return v as? String
}
func kids(_ e: AXUIElement) -> [AXUIElement] {
  var v: CFTypeRef?
  guard AXUIElementCopyAttributeValue(e, kAXChildrenAttribute as CFString, &v) == .success else { return [] }
  return (v as? [AXUIElement]) ?? []
}
func rect(_ e: AXUIElement) -> CGRect? {
  var pv: CFTypeRef?, sv: CFTypeRef?
  guard AXUIElementCopyAttributeValue(e, kAXPositionAttribute as CFString, &pv) == .success,
        AXUIElementCopyAttributeValue(e, kAXSizeAttribute as CFString, &sv) == .success else { return nil }
  var p = CGPoint.zero, s = CGSize.zero
  AXValueGetValue(pv as! AXValue, .cgPoint, &p)
  AXValueGetValue(sv as! AXValue, .cgSize, &s)
  return CGRect(origin: p, size: s)
}
let args = CommandLine.arguments
guard args.count >= 3, let pid = Int32(args[1]) else { print("usage: axpress <pid> <item title>"); exit(2) }
let want = args[2]
let app = AXUIElementCreateApplication(pid)
AXUIElementSetAttributeValue(app, "AXManualAccessibility" as CFString, kCFBooleanTrue)
var found: AXUIElement?
func hunt(_ e: AXUIElement, _ d: Int) {
  if found != nil || d > 3 { return }
  if (str(e, kAXRoleAttribute as String) ?? "") == "AXMenu", let r = rect(e), r.width > 0 {
    for c in kids(e) where str(c, kAXTitleAttribute as String) == want { found = c; return }
    return
  }
  for c in kids(e) { hunt(c, d + 1) }
}
hunt(app, 0)
guard let item = found else { print("no menu item titled \(want) in any menu that is up"); exit(1) }
var actions: CFArray?
AXUIElementCopyActionNames(item, &actions)
print("actions: \((actions as? [String] ?? []).joined(separator: ", "))")
let err = AXUIElementPerformAction(item, kAXPressAction as CFString)
print("AXPress -> \(err == .success ? "success" : "err\(err.rawValue)")")
