import Darwin
import Foundation
import HyperFlowApp
import PressRules
import Synchronization
import Testing

struct SlotLockCase: Decodable, Sendable, CustomTestStringConvertible {
  let slot: String
  let file: String
  var testDescription: String { "slot \(slot)" }
}

struct SlotLockParity: Decodable {
  let locks: [SlotLockCase]
}

let slotLockParity: SlotLockParity = {
  let tests = URL(fileURLWithPath: #filePath)
    .deletingLastPathComponent().deletingLastPathComponent()
    .deletingLastPathComponent().deletingLastPathComponent()
    .appendingPathComponent("tests/slot-lock-parity.json")
  guard
    let data = try? Data(contentsOf: tests),
    let parity = try? JSONDecoder().decode(SlotLockParity.self, from: data)
  else { return SlotLockParity(locks: []) }
  return parity
}()

func holdLock(_ path: String) -> Int32 {
  unsafe open(path, O_RDWR | O_CREAT | O_NONBLOCK | O_EXLOCK, 0o600)
}

final class LockWatchingWindowSystem: WindowSystem, Sendable {
  let lockPath: String
  let seen = Mutex<[Int32]>([])

  init(lockPath: String) { self.lockPath = lockPath }

  func frontmostApp() async -> String? { "Terminal" }
  func isRunning(app: String) async -> Bool { true }
  func perform(_ step: FocusStep) async -> FocusStepResult {
    let attempt = holdLock(lockPath)
    let code = attempt >= 0 ? 0 : errno
    if attempt >= 0 { close(attempt) }
    seen.withLock { $0.append(code) }
    return .landed(windowNumber: 7)
  }
}

func slotLockPlace(_ item: SlotLockCase) throws -> (root: String, lock: String) {
  let root = try temporaryFolder()
  let map = ["workspaces": [item.slot: ["apps": ["TextEdit"]]]]
  try JSONSerialization.data(withJSONObject: map).write(
    to: URL(fileURLWithPath: root + "/workspaces.json"))
  try FileManager.default.createDirectory(
    atPath: root + "/coordination", withIntermediateDirectories: true)
  return (root, root + "/" + item.file)
}

@Suite("SlotLock", .serialized)
@MainActor
struct SlotLockTests {
  @Test("the shared slot lock cases loaded")
  func loaded() {
    #expect(slotLockParity.locks.count > 2)
  }

  @Test(
    "a press while the CLI holds the slot lock is not served, and once it is free the press is served",
    arguments: slotLockParity.locks)
  func heldThenFree(item: SlotLockCase) async throws {
    let place = try slotLockPlace(item)
    defer { try? FileManager.default.removeItem(atPath: place.root) }
    let answers = AppSocketRequests(
      folders: testFolders(config: place.root, state: place.root), testMode: false,
      windowSystem: QuietWindowSystem(), trusted: { true })
    let held = holdLock(place.lock)
    #expect(held >= 0)
    let refused = fields(
      await answers.answer(to: pressRequest(slot: item.slot, config: place.root)))
    close(held)
    #expect(refused["error"] as? String == "not-served")
    #expect((refused["reason"] as? String)?.contains("slot lock") == true)
    let served = fields(
      await answers.answer(to: pressRequest(slot: item.slot, config: place.root)))
    #expect(served["line"] as? String == "Slot \(item.slot): TextEdit")
  }

  @Test(
    "a served press holds the slot lock while its steps run and frees it after",
    arguments: slotLockParity.locks)
  func heldDuringPress(item: SlotLockCase) async throws {
    let place = try slotLockPlace(item)
    defer { try? FileManager.default.removeItem(atPath: place.root) }
    let windows = LockWatchingWindowSystem(lockPath: place.lock)
    let answers = AppSocketRequests(
      folders: testFolders(config: place.root, state: place.root), testMode: false,
      windowSystem: windows, trusted: { true })
    let served = fields(
      await answers.answer(to: pressRequest(slot: item.slot, config: place.root)))
    #expect(served["ok"] as? Bool == true)
    #expect(windows.seen.withLock { $0 } == [EWOULDBLOCK])
    let after = holdLock(place.lock)
    #expect(after >= 0)
    close(after)
  }

  @Test("a press whose slot lock cannot be opened is not served and names the lock")
  func lockUnavailable() async throws {
    let place = try slotLockPlace(slotLockParity.locks[0])
    defer { try? FileManager.default.removeItem(atPath: place.root) }
    let missing = place.root + "/missing"
    let answers = AppSocketRequests(
      folders: testFolders(config: place.root, state: missing), testMode: false,
      windowSystem: QuietWindowSystem(), trusted: { true })
    let refused = fields(await answers.answer(to: pressRequest(config: place.root)))
    #expect(refused["error"] as? String == "not-served")
    #expect((refused["reason"] as? String)?.contains(missing + "/coordination") == true)
  }
}
