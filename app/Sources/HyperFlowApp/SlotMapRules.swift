import Foundation

nonisolated public struct SlotEntry: Sendable, Equatable {
  public let apps: [String]
  public let grouping: String?
  public let processName: String?
}

nonisolated public enum SlotMapParse: Sendable, Equatable {
  case slots([String: SlotEntry])
  case unusable(reason: String)
}

nonisolated private let chromeProfiles = "chrome-profiles"
nonisolated private let groupingProviderApps = [chromeProfiles: "Google Chrome"]
nonisolated private let builtInProcessNames = [
  "Visual Studio Code": "Code",
  "Microsoft Teams": "MSTeams",
  "Ghostty": "ghostty",
  "Codex": "ChatGPT",
]

nonisolated public func slotMap(from data: Data) -> SlotMapParse {
  guard let parsed = try? JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed])
  else { return .unusable(reason: "The file is not valid JSON.") }
  let document = parsed as? [String: Any]
  guard let workspaces = document?["workspaces"] as? [String: Any] else {
    return .unusable(reason: "workspaces: The file has no \"workspaces\" object.")
  }
  var slots: [String: SlotEntry] = [:]
  for (id, raw) in workspaces {
    switch slotEntry(id, raw) {
    case .success(let entry): slots[id] = entry
    case .failure(let problem): return .unusable(reason: problem.reason)
    }
  }
  var processNames = builtInProcessNames
  if let raw = document?["processNames"] {
    switch mappedProcessNames(raw) {
    case .success(let mapped): processNames.merge(mapped) { _, mapped in mapped }
    case .failure(let problem): return .unusable(reason: problem.reason)
    }
  }
  return .slots(
    slots.mapValues { entry in
      SlotEntry(
        apps: entry.apps, grouping: entry.grouping, processName: processNames[entry.apps[0]])
    })
}

nonisolated private struct SlotProblem: Error {
  let reason: String
  init(_ path: String, _ reason: String) { self.reason = "\(path): \(reason)" }
}

nonisolated private func isBlank(_ text: String) -> Bool {
  text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
}

nonisolated private func isBoolean(_ value: Any) -> Bool {
  CFGetTypeID(value as CFTypeRef) == CFBooleanGetTypeID()
}

nonisolated private func appNames(_ value: Any?) -> [String]? {
  guard let items = value as? [Any], !items.isEmpty else { return nil }
  var names: [String] = []
  for item in items {
    guard let name = item as? String, !isBlank(name) else { return nil }
    names.append(name)
  }
  return names
}

nonisolated private func slotEntry(_ id: String, _ raw: Any) -> Result<SlotEntry, SlotProblem> {
  let path = "workspaces.\(id)"
  guard let entry = raw as? [String: Any] else {
    return .failure(SlotProblem(path, "Slot \(id) must be an object."))
  }
  guard let apps = appNames(entry["apps"]) else {
    return .failure(
      SlotProblem(path + ".apps", "Slot \(id) needs a non-empty \"apps\" list of names."))
  }
  if let description = entry["description"], !(description is String) {
    return .failure(
      SlotProblem(path + ".description", "Slot \(id) sets \"description\" to a non-string value."))
  }
  return slotGrouping(id, apps: apps, entry: entry).map {
    SlotEntry(apps: apps, grouping: $0, processName: nil)
  }
}

nonisolated private func slotGrouping(
  _ id: String, apps: [String], entry: [String: Any]
) -> Result<String?, SlotProblem> {
  let path = "workspaces.\(id)"
  var profiles: Bool?
  if let raw = entry["profiles"] {
    guard isBoolean(raw), let flag = raw as? Bool else {
      return .failure(
        SlotProblem(path + ".profiles", "Slot \(id) sets \"profiles\" to a non-boolean value."))
    }
    profiles = flag
  }
  var explicit: String?
  if let raw = entry["grouping"] {
    guard let name = raw as? String, !isBlank(name) else {
      return .failure(
        SlotProblem(
          path + ".grouping", "Slot \(id) sets \"grouping\" to a non-string or empty value."))
    }
    explicit = name
  }
  if let explicit, profiles == false || (profiles == true && explicit != chromeProfiles) {
    return .failure(
      SlotProblem(
        path + ".grouping",
        "Slot \(id) sets both \"profiles\" and \"grouping\" to conflicting values."))
  }
  guard let grouping = explicit ?? (profiles == true ? chromeProfiles : nil) else {
    return .success(nil)
  }
  let field = explicit == nil ? "profiles" : "grouping"
  guard let providerApp = groupingProviderApps[grouping] else {
    return .failure(
      SlotProblem(path + ".grouping", "Slot \(id) names unknown grouping provider \"\(grouping)\".")
    )
  }
  guard apps == [providerApp] else {
    return .failure(
      SlotProblem(
        "\(path).\(field)",
        "Slot \(id) sets \"\(field)\", which only works on a slot holding just \(providerApp)."))
  }
  return .success(grouping)
}

nonisolated private func mappedProcessNames(_ raw: Any) -> Result<[String: String], SlotProblem> {
  guard let names = raw as? [String: Any] else {
    return .failure(
      SlotProblem(
        "processNames", "\"processNames\" must be an object mapping app names to process names."))
  }
  var mapped: [String: String] = [:]
  for (app, process) in names {
    guard let process = process as? String, !isBlank(process) else {
      return .failure(
        SlotProblem(
          "processNames.\(app)", "Process name for \"\(app)\" must be a non-empty string."))
    }
    mapped[app] = process
  }
  return .success(mapped)
}
