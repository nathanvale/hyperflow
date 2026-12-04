nonisolated public struct StorageFolders: Sendable, Equatable {
  public let config: String
  public let state: String

  public init(config: String, state: String) {
    self.config = config
    self.state = state
  }
}

nonisolated public enum StorageProblem: Error, Equatable {
  case invalidSetting(variable: String, reason: String)
  case missingBase
}

nonisolated private let namespace = "nathanvale/hyperflow"

nonisolated public func storageFolders(
  environment: [String: String]
) -> Result<StorageFolders, StorageProblem> {
  let config = baseFolder(
    environment, setting: "HYPERFLOW_CONFIG_HOME", xdg: "XDG_CONFIG_HOME", home: ".config")
  let state = baseFolder(
    environment, setting: "HYPERFLOW_STATE_HOME", xdg: "XDG_STATE_HOME", home: ".local/state")
  switch (config, state) {
  case (.failure(let problem), _), (_, .failure(let problem)):
    return .failure(problem)
  case (.success(let config), .success(let state)):
    return .success(
      StorageFolders(
        config: joined(config, namespace),
        state: joined(state, namespace)
      ))
  }
}

nonisolated private func baseFolder(
  _ environment: [String: String],
  setting: String,
  xdg: String,
  home: String
) -> Result<String, StorageProblem> {
  if let value = environment[setting] {
    if value.isEmpty {
      return .failure(
        .invalidSetting(
          variable: setting,
          reason: "\(setting) must not be empty; set it to an absolute path or unset it."))
    }
    if !value.hasPrefix("/") {
      return .failure(
        .invalidSetting(
          variable: setting, reason: "\(setting) must be an absolute path, got \"\(value)\"."))
    }
    return .success(normalised(value))
  }
  if let value = absolute(environment[xdg]) { return .success(value) }
  if let value = absolute(environment["HOME"]) { return .success(joined(value, home)) }
  return .failure(.missingBase)
}

nonisolated private func absolute(_ value: String?) -> String? {
  guard let value, value.hasPrefix("/") else { return nil }
  return normalised(value)
}

nonisolated private func normalised(_ path: String) -> String {
  var parts: [Substring] = []
  for part in path.split(separator: "/") where part != "." {
    if part == ".." {
      _ = parts.popLast()
    } else {
      parts.append(part)
    }
  }
  return "/" + parts.joined(separator: "/")
}

nonisolated private func joined(_ base: String, _ rest: String) -> String {
  normalised(base + "/" + rest)
}
