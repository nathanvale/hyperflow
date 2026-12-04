nonisolated public struct StorageFolders: Sendable, Equatable {
  public let config: String
  public let legacyConfig: String
  public let state: String
  public let workProfileSelector: String?

  public init(config: String, legacyConfig: String, state: String, workProfileSelector: String?) {
    self.config = config
    self.legacyConfig = legacyConfig
    self.state = state
    self.workProfileSelector = workProfileSelector
  }
}

nonisolated public enum StorageProblem: Error, Equatable {
  case invalidSetting(variable: String, reason: String)
  case missingBase
}

nonisolated private let namespace = "nathanvale/hyperflow"
nonisolated private let legacyApp = "hyperflow"
nonisolated private let workProfileSelectorPath = ".dotfiles_state/work-profile"

nonisolated public func storageFolders(
  environment: [String: String]
) -> Result<StorageFolders, StorageProblem> {
  let configSetting = storageSetting(environment, "HYPERFLOW_CONFIG_HOME")
  let stateSetting = storageSetting(environment, "HYPERFLOW_STATE_HOME")
  if case .failure(let problem) = configSetting { return .failure(problem) }
  if case .failure(let problem) = stateSetting { return .failure(problem) }
  let home = absolute(environment["HOME"])
  guard
    let configHome = (try? configSetting.get()) ?? absolute(environment["XDG_CONFIG_HOME"])
      ?? home.map({ joined($0, ".config") }),
    let stateHome = (try? stateSetting.get()) ?? absolute(environment["XDG_STATE_HOME"])
      ?? home.map({ joined($0, ".local/state") })
  else {
    return .failure(.missingBase)
  }
  return .success(
    StorageFolders(
      config: joined(configHome, namespace),
      legacyConfig: joined(configHome, legacyApp),
      state: joined(stateHome, namespace),
      workProfileSelector: home.map { joined($0, workProfileSelectorPath) }
    ))
}

nonisolated private func storageSetting(
  _ environment: [String: String],
  _ variable: String
) -> Result<String?, StorageProblem> {
  guard let value = environment[variable] else { return .success(nil) }
  if value.isEmpty {
    return .failure(
      .invalidSetting(
        variable: variable,
        reason: "\(variable) must not be empty; set it to an absolute path or unset it."))
  }
  if !value.hasPrefix("/") {
    return .failure(
      .invalidSetting(
        variable: variable, reason: "\(variable) must be an absolute path, got \"\(value)\"."))
  }
  return .success(normalised(value))
}

nonisolated private func absolute(_ value: String?) -> String? {
  guard let value, value.hasPrefix("/") else { return nil }
  return normalised(value)
}

nonisolated func normalised(_ path: String) -> String {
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

nonisolated func joined(_ base: String, _ rest: String) -> String {
  normalised(base + "/" + rest)
}
