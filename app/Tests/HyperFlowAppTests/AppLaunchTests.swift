import Darwin
import HyperFlowApp
import Testing

@Suite("AppLaunch")
struct AppLaunchTests {
  @Test("an invalid storage setting names the setting and its repair")
  func invalidSetting() {
    #expect(
      stopMessage(
        for: .invalidSetting(
          variable: "HYPERFLOW_STATE_HOME",
          reason: "HYPERFLOW_STATE_HOME must be an absolute path, got \"rel\"."))
          == """
          HYPERFLOW_STATE_HOME must be an absolute path, got "rel".
          Repair: set HYPERFLOW_STATE_HOME to an absolute path or unset it, then open HyperFlow again.
          """)
  }

  @Test("a missing HOME names its repair")
  func missingBase() {
    #expect(
      stopMessage(for: .missingBase) == """
        HOME is not set, so HyperFlow has no storage folders.
        Repair: open HyperFlow from Finder or with open, which set HOME, or set HYPERFLOW_CONFIG_HOME and HYPERFLOW_STATE_HOME to absolute paths.
        """)
  }

  @Test("a second instance names the running one and its repair")
  func secondInstance() {
    #expect(
      stopMessage(for: .secondInstance(path: "/s/app.socket"), stateFolder: "/s") == """
        HyperFlow is already running and serving /s/app.socket.
        Repair: use the HyperFlow that is running, or quit it before opening another.
        """)
  }

  @Test("an overlong socket path names its repair")
  func pathTooLong() {
    #expect(
      stopMessage(for: .pathTooLong(path: "/long/app.socket"), stateFolder: "/long") == """
        The app socket path is longer than 103 bytes: /long/app.socket.
        Repair: set HYPERFLOW_STATE_HOME to a shorter absolute path, then open HyperFlow again.
        """)
  }

  @Test("a socket setup error names the call, the state folder and its repair")
  func socketSystem() {
    #expect(
      stopMessage(for: .system(call: "bind", code: EACCES), stateFolder: "/s") == """
        The app socket could not start: bind failed with errno 13.
        Repair: make /s a folder you own and can write, then open HyperFlow again.
        """)
  }
}
