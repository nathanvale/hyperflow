import AppKit
import ApplicationServices
import Foundation
import NativeWindowSystem
import PressRules

public enum AppLaunch {
  public static func run() -> Never {
    signal(SIGPIPE, SIG_IGN)
    let environment = ProcessInfo.processInfo.environment
    let folders: StorageFolders
    switch storageFolders(environment: environment) {
    case .success(let found): folders = found
    case .failure(let problem): stop(stopMessage(for: problem))
    }
    let socket: AppSocket
    let listening = Result { () throws(AppSocketProblem) in
      try AppSocket.listen(in: folders.state)
    }
    switch listening {
    case .success(let listening): socket = listening
    case .failure(let problem): stop(stopMessage(for: problem, stateFolder: folders.state))
    }
    let testMode = environment["HYPERFLOW_APP_TEST"] == "1"
    let messagingTimeout: Float = 0.25
    let alert = PermissionAlert.onScreen()
    let answers = requests(
      folders: folders,
      testMode: testMode,
      windowSystem: NativeWindowSystem(messagingTimeout: messagingTimeout),
      readsWindows: { await readsFrontmostAppWindows(messagingTimeout: messagingTimeout) },
      alert: alert
    )
    let connections = socket.connections()
    Task {
      for await connection in connections {
        connection.reply(await answers.answer(to: connection.line))
      }
    }
    NSApplication.shared.setActivationPolicy(.accessory)
    Task {
      let outcome = await begin(
        testMode: testMode, answers: answers, loginItem: MainAppLoginItem(), alert: alert)
      if let outcome, let message = loginItemMessage(for: outcome) {
        FileHandle.standardError.write(Data((message + "\n").utf8))
      }
    }
    NSApplication.shared.run()
    exit(0)
  }

  public static func requests(
    folders: StorageFolders,
    testMode: Bool,
    windowSystem: any WindowSystem,
    trusted: @escaping () -> Bool = { AXIsProcessTrusted() },
    readsWindows: @escaping @Sendable @concurrent () async -> Bool,
    alert: PermissionAlert
  ) -> AppSocketRequests {
    AppSocketRequests(
      folders: folders,
      testMode: testMode,
      windowSystem: windowSystem,
      trusted: trusted,
      readsWindows: readsWindows,
      whenPermissionMissing: { state in
        if !testMode { alert.offer(state) }
      }
    )
  }

  public static func begin(
    testMode: Bool, answers: AppSocketRequests, loginItem: any LoginItemService,
    alert: PermissionAlert
  ) async -> LoginItemOutcome? {
    guard !testMode else { return nil }
    let outcome = startAtLogin(loginItem)
    alert.offer(await answers.accessibility.state())
    return outcome
  }

  private static func stop(_ reason: String) -> Never {
    FileHandle.standardError.write(Data((reason + "\n").utf8))
    exit(1)
  }
}

nonisolated public func stopMessage(for problem: StorageProblem) -> String {
  switch problem {
  case .invalidSetting(let variable, let reason):
    """
    \(reason)
    Repair: set \(variable) to an absolute path or unset it, then open HyperFlow again.
    """
  case .missingBase:
    """
    HOME is not set, so HyperFlow has no storage folders.
    Repair: open HyperFlow from Finder or with open, which set HOME, or set HYPERFLOW_CONFIG_HOME and HYPERFLOW_STATE_HOME to absolute paths.
    """
  }
}

nonisolated public func stopMessage(
  for problem: AppSocketProblem, stateFolder: String
) -> String {
  switch problem {
  case .secondInstance(let path):
    """
    HyperFlow is already running and serving \(path).
    Repair: use the HyperFlow that is running, or quit it before opening another.
    """
  case .pathTooLong(let path):
    """
    The app socket path is longer than \(appSocketPathLimit) bytes: \(path).
    Repair: set HYPERFLOW_STATE_HOME to a shorter absolute path, then open HyperFlow again.
    """
  case .system(let call, let code):
    """
    The app socket could not start: \(call) failed with errno \(code).
    Repair: make \(stateFolder) a folder you own and can write, then open HyperFlow again.
    """
  }
}
