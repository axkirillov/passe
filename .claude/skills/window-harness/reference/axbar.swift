import ApplicationServices
import Cocoa

func str(_ e: AXUIElement, _ a: String) -> String? {
  var v: CFTypeRef?
  guard AXUIElementCopyAttributeValue(e, a as CFString, &v) == .success else { return nil }
  return v as? String
}
func num(_ e: AXUIElement, _ a: String) -> Int? {
  var v: CFTypeRef?
  guard AXUIElementCopyAttributeValue(e, a as CFString, &v) == .success else { return nil }
  return (v as? NSNumber)?.intValue
}
func kids(_ e: AXUIElement) -> [AXUIElement] {
  var v: CFTypeRef?
  guard AXUIElementCopyAttributeValue(e, kAXChildrenAttribute as CFString, &v) == .success else { return [] }
  return (v as? [AXUIElement]) ?? []
}
func chord(_ e: AXUIElement) -> String {
  let mods = num(e, "AXMenuItemCmdModifiers") ?? 0
  var key = str(e, "AXMenuItemCmdChar") ?? ""
  if key.isEmpty, let vk = num(e, "AXMenuItemCmdVirtualKey") { key = "vk\(vk)" }
  if key.isEmpty { return "-" }
  var out = ""
  if mods & 4 != 0 { out += "ctrl+" }
  if mods & 2 != 0 { out += "alt+" }
  if mods & 1 != 0 { out += "shift+" }
  if mods & 8 == 0 { out = "cmd+" + out }
  return out + key.lowercased()
}

let args = CommandLine.arguments
guard args.count >= 4, let pid = Int32(args[2]) else {
  print("usage: axbar read|press <pid> <menu title | -> [item title]")
  print("       read - dumps every menu: <menu>\\t<item>\\t<chord>\\t<enabled>[\\tMARK=x]")
  exit(2)
}
let mode = args[1], menuWanted = args[3]
let app = AXUIElementCreateApplication(pid)
AXUIElementSetAttributeValue(app, "AXManualAccessibility" as CFString, kCFBooleanTrue)

var barRef: CFTypeRef?
guard AXUIElementCopyAttributeValue(app, "AXMenuBar" as CFString, &barRef) == .success,
      let bar = (barRef as! AXUIElement?)
else { print("no AXMenuBar on pid \(pid)"); exit(1) }

let bars = kids(bar)
func menuOf(_ title: String) -> AXUIElement? {
  guard let item = bars.first(where: { str($0, kAXTitleAttribute as String) == title }) else { return nil }
  return kids(item).first
}

if mode == "read" {
  let titles = menuWanted == "-" ? bars.compactMap { str($0, kAXTitleAttribute as String) } : [menuWanted]
  var any = false
  for t in titles {
    guard let menu = menuOf(t) else { continue }
    any = true
    func dump(_ m: AXUIElement, _ path: String) {
      for item in kids(m) {
        let title = str(item, kAXTitleAttribute as String) ?? ""
        if title.isEmpty { continue }
        let on = (num(item, kAXEnabledAttribute as String) ?? 1) == 1 ? "enabled" : "disabled"
        var line = "\(path)\t\(title)\t\(chord(item))\t\(on)"
        if let m = str(item, "AXMenuItemMarkChar"), !m.isEmpty { line += "\tMARK=\(m)" }
        print(line)
        if let sub = kids(item).first { dump(sub, "\(path) > \(title)") }
      }
    }
    dump(menu, t)
  }
  if !any {
    print("no menu titled \(menuWanted); the bar has: \(bars.compactMap { str($0, kAXTitleAttribute as String) }.joined(separator: ", "))")
    exit(1)
  }
  exit(0)
}

guard args.count >= 5, let menu = menuOf(menuWanted) else {
  print("press needs a menu that exists and an item title"); exit(2)
}
let want = args[4]
guard let item = kids(menu).first(where: { str($0, kAXTitleAttribute as String) == want }) else {
  print("no item titled \(want) in \(menuWanted)"); exit(1)
}
print("pressing \(menuWanted) > \(want) (\(chord(item)))")
let err = AXUIElementPerformAction(item, kAXPressAction as CFString)
print("AXPress -> \(err == .success ? "success" : "err\(err.rawValue)")")
exit(err == .success ? 0 : 1)
