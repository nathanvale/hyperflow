import Foundation
import HyperFlowApp
import Testing

struct FileCase: Decodable, Sendable, CustomTestStringConvertible {
  let name: String
  let made: [String: String]
  let selector: String?
  let picked: String?
  let unreadable: String?
  var testDescription: String { name }
}

struct TextCase: Decodable, Sendable, CustomTestStringConvertible {
  let name: String
  let text: String
  let outcome: String
  let apps: [String]?
  let grouping: String?
  let processName: String?
  var testDescription: String { name }
}

struct SlotMapParity: Decodable {
  let files: [FileCase]
  let texts: [TextCase]
}

let slotMapParity: SlotMapParity = {
  let tests = URL(fileURLWithPath: #filePath)
    .deletingLastPathComponent().deletingLastPathComponent()
    .deletingLastPathComponent().deletingLastPathComponent()
    .appendingPathComponent("tests/slot-map-parity.json")
  guard
    let data = try? Data(contentsOf: tests),
    let parity = try? JSONDecoder().decode(SlotMapParity.self, from: data)
  else { return SlotMapParity(files: [], texts: []) }
  return parity
}()

@MainActor
func pressSlotOne(root: String, home: String) async -> [String: Any] {
  let environment = [
    "HOME": home, "HYPERFLOW_CONFIG_HOME": root + "/c", "HYPERFLOW_STATE_HOME": root + "/s",
  ]
  guard case .success(let folders) = storageFolders(environment: environment) else {
    Issue.record("no storage folders for \(environment)")
    return [:]
  }
  try? FileManager.default.createDirectory(
    atPath: folders.state, withIntermediateDirectories: true)
  let answers = AppSocketRequests(
    folders: folders, testMode: false, windowSystem: QuietWindowSystem(), trusted: { true })
  return fields(await answers.answer(to: pressRequest(config: folders.config)))
}

@Suite("SlotMapParity", .serialized)
@MainActor
struct SlotMapParityTests {
  @Test("the shared parity cases loaded")
  func loaded() {
    #expect(slotMapParity.files.count > 5)
    #expect(slotMapParity.texts.count > 5)
  }

  @Test("the app picks the slot map file the CLI picks", arguments: slotMapParity.files)
  func picks(item: FileCase) async throws {
    let root = try temporaryFolder()
    defer { try? FileManager.default.removeItem(atPath: root) }
    let files = FileManager.default
    for (path, kind) in item.made {
      let full = root + "/c/" + path
      let folder = kind == "folder" ? full : (full as NSString).deletingLastPathComponent
      try files.createDirectory(atPath: folder, withIntermediateDirectories: true)
      if kind == "file" {
        try #"{"workspaces":{"1":{"apps":["\#(path)"]}}}"#.write(
          toFile: full, atomically: true, encoding: .utf8)
      }
    }
    if let selector = item.selector {
      try files.createDirectory(
        atPath: root + "/h/.dotfiles_state", withIntermediateDirectories: true)
      try selector.write(
        toFile: root + "/h/.dotfiles_state/work-profile", atomically: true, encoding: .utf8)
    }
    let press = await pressSlotOne(root: root, home: root + "/h")
    if let picked = item.picked {
      #expect(press["ok"] as? Bool == true)
      #expect(press["line"] as? String == "Slot 1: \(picked)")
    } else {
      #expect(press["error"] as? String == "config-unusable")
    }
  }

  @Test("the app reads each slot map as the CLI does", arguments: slotMapParity.texts)
  func reads(item: TextCase) async throws {
    let root = try temporaryFolder()
    defer { try? FileManager.default.removeItem(atPath: root) }
    try FileManager.default.createDirectory(
      atPath: root + "/c/nathanvale/hyperflow", withIntermediateDirectories: true)
    try item.text.write(
      toFile: root + "/c/nathanvale/hyperflow/workspaces.json", atomically: true, encoding: .utf8)
    let press = await pressSlotOne(root: root, home: root + "/h")
    switch item.outcome {
    case "unusable":
      #expect(press["error"] as? String == "config-unusable")
    case "unknown":
      #expect(press["error"] as? String == "unknown-slot")
    default:
      let apps = item.apps ?? []
      let ownProcessName = item.processName.map { $0 != apps.first } ?? false
      if item.grouping != nil || apps.first == "Google Chrome" || ownProcessName {
        #expect(press["error"] as? String == "not-served")
      } else {
        #expect(press["ok"] as? Bool == true)
        #expect(press["line"] as? String == apps.first.map { "Slot 1: \($0)" })
      }
    }
  }
}
