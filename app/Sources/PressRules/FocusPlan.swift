public enum FocusStep: Sendable, Equatable {
  case activate(app: String)
}

public enum FocusPlan: Sendable, Equatable {
  case steps([FocusStep])
  case notServed(reason: String)
}

public struct SlotReading: Sendable, Equatable {
  public let apps: [String]
  public let grouping: String?
  public let processName: String?
  public let frontmost: String?
  public let running: Bool

  public init(
    apps: [String], grouping: String?, processName: String?, frontmost: String?, running: Bool
  ) {
    self.apps = apps
    self.grouping = grouping
    self.processName = processName
    self.frontmost = frontmost
    self.running = running
  }
}

public func planFocus(_ reading: SlotReading) -> FocusPlan {
  guard reading.apps.count == 1, let app = reading.apps.first else {
    return .notServed(reason: "only one-app slots are served by the app yet")
  }
  if reading.grouping != nil {
    return .notServed(reason: "grouping providers are not served by the app yet")
  }
  if app == "Google Chrome" {
    return .notServed(reason: "Google Chrome presses are not served by the app yet")
  }
  if app == "Finder" {
    return .notServed(reason: "Finder restores are not served by the app yet")
  }
  if let processName = reading.processName, processName != app {
    return .notServed(reason: "apps with their own process name are not served by the app yet")
  }
  if !reading.running {
    return .notServed(reason: "\(app) is not running")
  }
  if reading.frontmost == app {
    return .notServed(reason: "window cycles are not served by the app yet")
  }
  return .steps([.activate(app: app)])
}
