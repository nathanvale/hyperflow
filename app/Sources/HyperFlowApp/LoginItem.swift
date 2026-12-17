import ServiceManagement

nonisolated public enum LoginItemStatus: Sendable, Equatable {
  case notRegistered
  case enabled
  case requiresApproval
  case notFound
}

nonisolated public enum LoginItemOutcome: Sendable, Equatable {
  case enabled
  case needsApproval
  case notFound
  case failed(reason: String)
}

public protocol LoginItemService {
  var status: LoginItemStatus { get }
  func register() throws
  func openLoginItemsSettings()
}

public func startAtLogin(_ service: any LoginItemService) -> LoginItemOutcome {
  switch service.status {
  case .enabled:
    return .enabled
  case .notFound:
    return .notFound
  case .requiresApproval:
    service.openLoginItemsSettings()
    return .needsApproval
  case .notRegistered:
    do {
      try service.register()
    } catch {
      return .failed(reason: String(describing: error))
    }
    switch service.status {
    case .enabled:
      return .enabled
    case .notFound:
      return .notFound
    case .requiresApproval:
      service.openLoginItemsSettings()
      return .needsApproval
    case .notRegistered:
      return .failed(reason: "macOS still reports HyperFlow as not registered after register()")
    }
  }
}

public struct MainAppLoginItem: LoginItemService {
  public init() {}

  public var status: LoginItemStatus {
    switch SMAppService.mainApp.status {
    case .notRegistered: .notRegistered
    case .enabled: .enabled
    case .requiresApproval: .requiresApproval
    case .notFound: .notFound
    @unknown default: .notFound
    }
  }

  public func register() throws {
    try SMAppService.mainApp.register()
  }

  public func openLoginItemsSettings() {
    SMAppService.openSystemSettingsLoginItems()
  }
}

nonisolated public func loginItemMessage(for outcome: LoginItemOutcome) -> String? {
  switch outcome {
  case .enabled:
    nil
  case .needsApproval:
    """
    HyperFlow will not start at login until you allow it.
    Repair: turn on HyperFlow in System Settings > General > Login Items & Extensions, which HyperFlow opened.
    """
  case .notFound:
    """
    macOS cannot find HyperFlow to start it at login.
    Repair: move HyperFlow.app to /Applications, then open it from there.
    """
  case .failed(let reason):
    """
    HyperFlow could not register to start at login: \(reason).
    Repair: add HyperFlow in System Settings > General > Login Items & Extensions, or move it to /Applications and open it again.
    """
  }
}
