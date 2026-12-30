import AppKit

let app = URL(fileURLWithPath: CommandLine.arguments[1])
let room = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
try FileManager.default.createDirectory(at: room, withIntermediateDirectories: true)
let presence = room.appendingPathComponent("task/window.json")

func open(_ arguments: [String]) throws {
    let open = Process()
    open.executableURL = URL(fileURLWithPath: "/usr/bin/open")
    open.arguments = arguments
    try open.run()
    open.waitUntilExit()
    precondition(open.terminationStatus == 0, "Launch Services could not open \(arguments.last ?? "app")")
}

let openPasse = ["--env", "RELAY_QUEUE_DIR=\(room.path)/queue", "--env", "PASSE_STEAL=1", app.path]

@discardableResult
func wait<T>(_ description: String, for value: () -> T?) -> T {
    let deadline = Date().addingTimeInterval(30)
    repeat {
        if let result = value() { return result }
        RunLoop.current.run(until: Date().addingTimeInterval(0.1))
    } while Date() < deadline
    fatalError(description)
}

struct Presence: Decodable { let pid: Int32 }
func holder() -> NSRunningApplication? {
    guard let data = try? Data(contentsOf: presence),
          let state = try? JSONDecoder().decode(Presence.self, from: data) else { return nil }
    return NSRunningApplication(processIdentifier: state.pid)
}

func windows(of app: NSRunningApplication) -> Set<Int> {
    let list = CGWindowListCopyWindowInfo(.optionOnScreenOnly, kCGNullWindowID) as? [[String: Any]] ?? []
    return Set(list.compactMap { window in
        guard window[kCGWindowOwnerPID as String] as? Int32 == app.processIdentifier,
              window[kCGWindowLayer as String] as? Int == 0 else { return nil }
        return window[kCGWindowNumber as String] as? Int
    })
}

try open(openPasse)
let passe = wait("The bundle did not start Passe", for: holder)
defer { passe.terminate() }
precondition(passe.localizedName == "Passe", "macOS identifies Passe as \(passe.localizedName ?? "an unnamed app")")
let original = wait("Passe did not show a window") { () -> Set<Int>? in
    let visible = windows(of: passe)
    return visible.isEmpty ? nil : visible
}
try open(["-a", "Finder", room.path])
wait("Finder did not take focus") { NSWorkspace.shared.frontmostApplication?.bundleIdentifier == "com.apple.finder" ? true : nil }
try open(openPasse)
wait("Reopening Passe did not focus the original window") {
    NSWorkspace.shared.frontmostApplication?.processIdentifier == passe.processIdentifier && windows(of: passe) == original ? true : nil
}
precondition(holder()?.processIdentifier == passe.processIdentifier, "A second process took the window")
print("Reopening the bundle brought the original Passe window forward (pid \(passe.processIdentifier)).")
