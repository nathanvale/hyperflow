import ApplicationServices
import Foundation
import PressRules

public let appSocketVersion = 1

nonisolated public enum AccessibilityState: String, Sendable {
  case granted
  case denied
}

public struct AppSocketRequests {
  let folders: StorageFolders
  let testMode: Bool
  let windowSystem: any WindowSystem
  let trusted: () -> Bool

  public init(
    folders: StorageFolders,
    testMode: Bool,
    windowSystem: any WindowSystem,
    trusted: @escaping () -> Bool = { AXIsProcessTrusted() }
  ) {
    self.folders = folders
    self.testMode = testMode
    self.windowSystem = windowSystem
    self.trusted = trusted
  }

  public func answer(to line: String?) async -> String {
    encoded(await fields(for: line))
  }

  private func fields(for line: String?) async -> [String: Any] {
    guard
      let line,
      let data = line.data(using: .utf8),
      let request = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
    else {
      return refusal("not-served")
    }
    guard (request["v"] as? Int) == appSocketVersion else { return refusal("version") }
    switch request["request"] as? String {
    case "hello":
      return [
        "ok": true, "config": folders.config, "state": folders.state,
        "pid": Int(ProcessInfo.processInfo.processIdentifier),
      ]
    case "accessibility":
      return ["ok": true, "accessibility": accessibility().rawValue, "test": testMode]
    case "press":
      guard let slot = request["slot"] as? String else { return refusal("unknown-slot") }
      return await press(slot)
    default:
      return refusal("not-served")
    }
  }

  private func accessibility() -> AccessibilityState {
    trusted() ? .granted : .denied
  }

  private func press(_ slot: String) async -> [String: Any] {
    guard accessibility() == .granted else { return refusal("permission-missing") }
    let entry: SlotEntry
    switch lookUpSlot(slot, folders: folders) {
    case .found(let found): entry = found
    case .unknownSlot: return refusal("unknown-slot")
    case .configUnusable(let reason): return refusal("config-unusable", reason: reason)
    }
    let reading = SlotReading(
      apps: entry.apps,
      grouping: entry.grouping,
      frontmost: await windowSystem.frontmostApp(),
      running: await windowSystem.isRunning(app: entry.apps[0])
    )
    switch planFocus(reading) {
    case .notServed(let reason):
      return refusal("not-served", reason: reason)
    case .steps(let steps):
      var windowNumber: UInt32?
      for step in steps {
        switch await windowSystem.perform(step) {
        case .landed(let number): windowNumber = number
        case .failed(let reason): return refusal("press-failed", reason: reason)
        }
      }
      var answer: [String: Any] = [
        "ok": true, "line": "Slot \(slot): \(entry.apps[0])", "test": testMode,
      ]
      if let windowNumber { answer["window"] = Int(windowNumber) }
      return answer
    }
  }
}

private func refusal(_ error: String, reason: String? = nil) -> [String: Any] {
  var fields: [String: Any] = ["ok": false, "error": error]
  if let reason { fields["reason"] = reason }
  return fields
}

private func encoded(_ fields: [String: Any]) -> String {
  var versioned = fields
  versioned["v"] = appSocketVersion
  guard
    let data = try? JSONSerialization.data(
      withJSONObject: versioned, options: [.sortedKeys, .withoutEscapingSlashes])
  else {
    return "{\"error\":\"not-served\",\"ok\":false,\"v\":\(appSocketVersion)}"
  }
  return String(decoding: data, as: UTF8.self)
}
