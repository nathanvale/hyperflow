import ApplicationServices

nonisolated public enum AccessibilityState: String, Sendable, Hashable {
  case granted
  case denied
  case trustedButBlind = "trusted-but-blind"
  case unknownUntilRelaunch = "unknown-until-relaunch"

  public var repair: AccessibilityRepair? {
    switch self {
    case .granted: nil
    case .denied: .allowInSettings
    case .trustedButBlind: .allowAgainInSettings
    case .unknownUntilRelaunch: .reopen
    }
  }
}

nonisolated public enum AccessibilityRepair: Sendable, Hashable {
  case allowInSettings
  case allowAgainInSettings
  case reopen

  public var reason: String {
    switch self {
    case .allowInSettings:
      """
      HyperFlow is not allowed to use Accessibility, so it cannot move windows.
      Repair: turn on HyperFlow in System Settings > Privacy & Security > Accessibility, then quit HyperFlow and open it again.
      """
    case .allowAgainInSettings:
      """
      HyperFlow is allowed to use Accessibility, but it cannot read any window.
      Repair: remove HyperFlow from System Settings > Privacy & Security > Accessibility, add it again, then quit HyperFlow and open it again.
      """
    case .reopen:
      """
      The Accessibility permission changed while HyperFlow was running, so HyperFlow cannot trust what it reads.
      Repair: quit HyperFlow and open it again.
      """
    }
  }
}

public final class AccessibilityPermission {
  private let trusted: () -> Bool
  private let readsWindows: (@Sendable @concurrent () async -> Bool)?
  private let trustedAtLaunch: Bool
  private var changedWhileRunning = false

  public init(
    trusted: @escaping () -> Bool = { AXIsProcessTrusted() },
    readsWindows: (@Sendable @concurrent () async -> Bool)? = nil
  ) {
    self.trusted = trusted
    self.readsWindows = readsWindows
    trustedAtLaunch = trusted()
  }

  public func state() async -> AccessibilityState {
    if changedSinceLaunch() { return .unknownUntilRelaunch }
    guard trustedAtLaunch else { return .denied }
    guard let readsWindows else { return .granted }
    let readable = await readsWindows()
    if changedSinceLaunch() { return .unknownUntilRelaunch }
    return readable ? .granted : .trustedButBlind
  }

  private func changedSinceLaunch() -> Bool {
    if trusted() != trustedAtLaunch { changedWhileRunning = true }
    return changedWhileRunning
  }
}
