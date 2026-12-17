import Darwin
import Foundation
import HyperFlowApp
import PressRules
import Testing

struct QuietWindowSystem: WindowSystem {
  func frontmostApp() async -> String? { "Terminal" }
  func isRunning(app: String) async -> Bool { true }
  func perform(_ step: FocusStep) async -> FocusStepResult { .landed(windowNumber: 7) }
}

func temporaryFolder() throws -> String {
  let base = FileManager.default.temporaryDirectory.resolvingSymlinksInPath().path
  let folder = (base as NSString).appendingPathComponent("hf-\(UUID().uuidString.prefix(8))")
  try FileManager.default.createDirectory(atPath: folder, withIntermediateDirectories: true)
  return folder
}

func testFolders(config: String, state: String) -> StorageFolders {
  StorageFolders(
    config: config, legacyConfig: config + "/legacy", state: state, workProfileSelector: nil)
}

func mode(of path: String) -> mode_t {
  var info = stat()
  #expect(unsafe lstat(path, &info) == 0)
  return info.st_mode & 0o777
}

func ask(_ path: String, _ line: String) -> String? {
  let client = socket(AF_UNIX, SOCK_STREAM, 0)
  defer { close(client) }
  var address = sockaddr_un()
  address.sun_family = sa_family_t(AF_UNIX)
  let bytes = Array(path.utf8)
  withUnsafeMutableBytes(of: &address.sun_path) { raw in
    unsafe raw.copyBytes(from: bytes.prefix(raw.count - 1))
  }
  let connected = withUnsafePointer(to: &address) { pointer in
    unsafe pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) {
      unsafe connect(client, $0, socklen_t(MemoryLayout<sockaddr_un>.size))
    }
  }
  guard connected == 0 else { return nil }
  let request = Array((line + "\n").utf8)
  _ = request.withUnsafeBytes { raw -> Int in
    guard let base = raw.baseAddress else { return -1 }
    return unsafe write(client, base, raw.count)
  }
  var answer = [UInt8](repeating: 0, count: 4096)
  let count = answer.withUnsafeMutableBytes { raw -> Int in
    guard let base = raw.baseAddress else { return -1 }
    return unsafe read(client, base, raw.count)
  }
  guard count > 0 else { return nil }
  return String(decoding: answer[0..<count], as: UTF8.self)
    .trimmingCharacters(in: .newlines)
}

func pressRequest(slot: String = "1", config: String) -> String {
  let request: [String: Any] = ["v": 1, "request": "press", "slot": slot, "config": config]
  guard let data = try? JSONSerialization.data(withJSONObject: request) else { return "" }
  return String(decoding: data, as: UTF8.self)
}

func fields(_ answer: String?) -> [String: Any] {
  guard
    let answer, let data = answer.data(using: .utf8),
    let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
  else { return [:] }
  return object
}

@MainActor
func serve(_ socket: AppSocket, answers: AppSocketRequests) {
  let connections = socket.connections()
  Task {
    for await connection in connections {
      connection.reply(await answers.answer(to: connection.line))
    }
  }
}

@Suite("AppSocket", .serialized)
@MainActor
struct AppSocketTests {
  @Test("the state folder is 0700 and the socket 0600, and hello names both folders")
  func modesAndHello() async throws {
    let root = try temporaryFolder()
    defer { try? FileManager.default.removeItem(atPath: root) }
    let state = root + "/state/nathanvale/hyperflow"
    let socket = try AppSocket.listen(in: state)
    #expect(mode(of: state) == 0o700)
    #expect(mode(of: socket.path) == 0o600)
    let folders = testFolders(config: root + "/config", state: state)
    serve(
      socket,
      answers: AppSocketRequests(
        folders: folders, testMode: true, windowSystem: QuietWindowSystem(), trusted: { false }))
    let hello = await Task.detached { ask(socket.path, #"{"v":1,"request":"hello"}"#) }.value
    let seen = fields(hello)
    #expect(seen["ok"] as? Bool == true)
    #expect(seen["v"] as? Int == 1)
    #expect(seen["state"] as? String == state)
    #expect(seen["config"] as? String == root + "/config")
  }

  @Test("a request with another version is refused by name")
  func versionRefused() async throws {
    let root = try temporaryFolder()
    defer { try? FileManager.default.removeItem(atPath: root) }
    let answers = AppSocketRequests(
      folders: testFolders(config: root, state: root), testMode: false,
      windowSystem: QuietWindowSystem(), trusted: { true })
    let answer = fields(await answers.answer(to: #"{"v":2,"request":"hello"}"#))
    #expect(answer["error"] as? String == "version")
  }

  @Test(
    "only the app's own user may ask",
    arguments: [(uid_t?.some(501), true), (.some(502), false), (.some(0), false), (nil, false)])
  func peerCheck(peer: uid_t?, allowed: Bool) {
    #expect(peerAllowed(peer: peer, own: 501) == allowed)
  }

  @Test("a second instance leaves the live socket and names it")
  func secondInstance() async throws {
    let root = try temporaryFolder()
    defer { try? FileManager.default.removeItem(atPath: root) }
    let first = try AppSocket.listen(in: root)
    #expect(throws: AppSocketProblem.secondInstance(path: first.path)) {
      try AppSocket.listen(in: root)
    }
    #expect(FileManager.default.fileExists(atPath: first.path))
  }

  @Test("a socket longer than 103 bytes is refused before anything is made")
  func pathTooLong() throws {
    let root = try temporaryFolder()
    defer { try? FileManager.default.removeItem(atPath: root) }
    let deep = root + "/" + String(repeating: "d", count: 110)
    #expect(throws: AppSocketProblem.pathTooLong(path: deep + "/app.socket")) {
      try AppSocket.listen(in: deep)
    }
    #expect(!FileManager.default.fileExists(atPath: deep))
  }

  @Test("accessibility names the state and test mode, and a press without trust is refused")
  func accessibilityAndPermission() async throws {
    let root = try temporaryFolder()
    defer { try? FileManager.default.removeItem(atPath: root) }
    let answers = AppSocketRequests(
      folders: testFolders(config: root, state: root), testMode: true,
      windowSystem: QuietWindowSystem(), trusted: { false })
    let state = fields(await answers.answer(to: #"{"v":1,"request":"accessibility"}"#))
    #expect(state["accessibility"] as? String == "denied")
    #expect(state["test"] as? Bool == true)
    let press = fields(await answers.answer(to: pressRequest(config: root)))
    #expect(press["error"] as? String == "permission-missing")
  }

  @Test("a one-app slot press lands and answers the CLI's press line, never a title")
  func oneAppPress() async throws {
    let root = try temporaryFolder()
    defer { try? FileManager.default.removeItem(atPath: root) }
    try #"{"workspaces":{"1":{"apps":["TextEdit"]}}}"#.write(
      toFile: root + "/workspaces.json", atomically: true, encoding: .utf8)
    let answers = AppSocketRequests(
      folders: testFolders(config: root, state: root), testMode: false,
      windowSystem: QuietWindowSystem(), trusted: { true })
    let press = fields(await answers.answer(to: pressRequest(config: root)))
    #expect(press["ok"] as? Bool == true)
    #expect(press["line"] as? String == "Slot 1: TextEdit")
    #expect(press["window"] as? Int == 7)
    let unknown = fields(await answers.answer(to: pressRequest(slot: "9", config: root)))
    #expect(unknown["error"] as? String == "unknown-slot")
  }

  @Test("snapshot and perform are not served", arguments: ["snapshot", "perform", "anything"])
  func notServed(request: String) async throws {
    let answers = AppSocketRequests(
      folders: testFolders(config: "/nowhere", state: "/nowhere"), testMode: false,
      windowSystem: QuietWindowSystem(), trusted: { true })
    let answer = fields(await answers.answer(to: #"{"v":1,"request":"\#(request)"}"#))
    #expect(answer["error"] as? String == "not-served")
  }

  @Test(
    "a press names the config folder the app serves, written in any form that resolves to it",
    arguments: ["/", "//", "/./", "/x/../"])
  func configMatches(separator: String) async throws {
    let root = try temporaryFolder()
    defer { try? FileManager.default.removeItem(atPath: root) }
    try #"{"workspaces":{"1":{"apps":["TextEdit"]}}}"#.write(
      toFile: root + "/workspaces.json", atomically: true, encoding: .utf8)
    let answers = AppSocketRequests(
      folders: testFolders(config: root, state: root), testMode: false,
      windowSystem: QuietWindowSystem(), trusted: { true })
    let base = (root as NSString).deletingLastPathComponent
    let named = base + separator + (root as NSString).lastPathComponent
    let press = fields(await answers.answer(to: pressRequest(config: named)))
    #expect(press["line"] as? String == "Slot 1: TextEdit")
  }

  @Test(
    "a press that names another config folder, a relative one or none is not served, so the CLI runs with the script's config",
    arguments: [.some("/elsewhere"), .some("relative"), .some(""), nil] as [String?])
  func configDiffers(config: String?) async throws {
    let root = try temporaryFolder()
    defer { try? FileManager.default.removeItem(atPath: root) }
    try #"{"workspaces":{"1":{"apps":["TextEdit"]}}}"#.write(
      toFile: root + "/workspaces.json", atomically: true, encoding: .utf8)
    let answers = AppSocketRequests(
      folders: testFolders(config: root, state: root), testMode: false,
      windowSystem: QuietWindowSystem(), trusted: { true })
    let request =
      config.map { pressRequest(config: $0) } ?? #"{"v":1,"request":"press","slot":"1"}"#
    let press = fields(await answers.answer(to: request))
    #expect(press["ok"] as? Bool == false)
    #expect(press["error"] as? String == "not-served")
  }
}
