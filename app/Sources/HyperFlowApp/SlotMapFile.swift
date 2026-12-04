import Foundation

nonisolated public struct SlotEntry: Sendable, Equatable {
  public let apps: [String]
  public let grouping: String?
}

nonisolated public enum SlotLookup: Sendable, Equatable {
  case found(SlotEntry)
  case unknownSlot
  case configUnusable(reason: String)
}

nonisolated public func lookUpSlot(_ slot: String, configFolder: String) -> SlotLookup {
  let path = (configFolder as NSString).appendingPathComponent("workspaces.json")
  guard let data = FileManager.default.contents(atPath: path) else {
    return .configUnusable(reason: "the slot map file cannot be read")
  }
  guard
    let document = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
    let workspaces = document["workspaces"] as? [String: Any]
  else {
    return .configUnusable(reason: "the slot map file has no \"workspaces\" object")
  }
  guard let raw = workspaces[slot] else { return .unknownSlot }
  guard
    let entry = raw as? [String: Any],
    let apps = entry["apps"] as? [String],
    !apps.isEmpty
  else {
    return .configUnusable(reason: "slot \(slot) has no apps list")
  }
  return .found(SlotEntry(apps: apps, grouping: entry["grouping"] as? String))
}
