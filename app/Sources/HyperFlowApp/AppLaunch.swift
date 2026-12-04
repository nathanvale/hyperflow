import AppKit
import Foundation
import NativeWindowSystem

public enum AppLaunch {
  public static func run() -> Never {
    signal(SIGPIPE, SIG_IGN)
    let environment = ProcessInfo.processInfo.environment
    let folders: StorageFolders
    switch storageFolders(environment: environment) {
    case .success(let found): folders = found
    case .failure(.invalidSetting(_, let reason)): stop(reason)
    case .failure(.missingBase): stop("HOME is not set, so HyperFlow has no storage folders.")
    }
    let socket: AppSocket
    let listening = Result { () throws(AppSocketProblem) in
      try AppSocket.listen(in: folders.state)
    }
    switch listening {
    case .success(let listening): socket = listening
    case .failure(.secondInstance(let path)):
      stop("HyperFlow is already running and serving \(path).")
    case .failure(.pathTooLong(let path)):
      stop("The app socket path is longer than \(appSocketPathLimit) bytes: \(path).")
    case .failure(.system(let call, let code)):
      stop("The app socket could not start: \(call) failed with errno \(code).")
    }
    let answers = AppSocketRequests(
      folders: folders,
      testMode: environment["HYPERFLOW_APP_TEST"] == "1",
      windowSystem: NativeWindowSystem()
    )
    let connections = socket.connections()
    Task {
      for await connection in connections {
        connection.reply(await answers.answer(to: connection.line))
      }
    }
    NSApplication.shared.setActivationPolicy(.accessory)
    NSApplication.shared.run()
    exit(0)
  }

  private static func stop(_ reason: String) -> Never {
    FileHandle.standardError.write(Data((reason + "\n").utf8))
    exit(1)
  }
}
