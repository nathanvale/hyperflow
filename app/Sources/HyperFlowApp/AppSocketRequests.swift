import ApplicationServices
import Foundation
import PressRules

public let appSocketVersion = 1

public struct AppSocketRequests {
  let folders: StorageFolders
  let testMode: Bool
  let windowSystem: any WindowSystem
  public let accessibility: AccessibilityPermission
  let whenPermissionMissing: (AccessibilityState) -> Void

  public init(
    folders: StorageFolders,
    testMode: Bool,
    windowSystem: any WindowSystem,
    trusted: @escaping () -> Bool = { AXIsProcessTrusted() },
    readsWindows: (@Sendable @concurrent () async -> Bool)? = nil,
    whenPermissionMissing: @escaping (AccessibilityState) -> Void = { _ in }
  ) {
    self.folders = folders
    self.testMode = testMode
    self.windowSystem = windowSystem
    accessibility = AccessibilityPermission(trusted: trusted, readsWindows: readsWindows)
    self.whenPermissionMissing = whenPermissionMissing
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
      return ["ok": true, "accessibility": await accessibility.state().rawValue, "test": testMode]
    case "press":
      guard let slot = request["slot"] as? String else { return refusal("unknown-slot") }
      return await press(slot, config: request["config"] as? String)
    default:
      return refusal("not-served")
    }
  }

  private func servesConfig(_ config: String?) -> Bool {
    guard let config, config.hasPrefix("/") else { return false }
    return normalised(config) == folders.config
  }

  private func press(_ slot: String, config: String?) async -> [String: Any] {
    let permission = await accessibility.state()
    if let repair = permission.repair {
      whenPermissionMissing(permission)
      return refusal("permission-missing", reason: repair.reason)
    }
    guard servesConfig(config) else {
      return refusal(
        "not-served", reason: "the press names another config folder than \(folders.config)")
    }
    let entry: SlotEntry
    switch lookUpSlot(slot, folders: folders) {
    case .found(let found): entry = found
    case .unknownSlot: return refusal("unknown-slot")
    case .configUnusable(let reason): return refusal("config-unusable", reason: reason)
    }
    let lock: Int32
    switch takeSlotLock(slot, in: folders.state) {
    case .held(let descriptor): lock = descriptor
    case .busy: return refusal("not-served", reason: "another press holds the slot lock")
    case .unavailable(let reason): return refusal("not-served", reason: reason)
    }
    defer { close(lock) }
    let reading = SlotReading(
      apps: entry.apps,
      grouping: entry.grouping,
      processName: entry.processName,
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
