import HyperFlowApp
import Testing

@Suite("StorageFolders")
struct StorageFoldersTests {
  @Test(
    "the app resolves storage as the CLI does",
    arguments: [
      (
        ["HOME": "/Users/n"], "/Users/n/.config/nathanvale/hyperflow",
        "/Users/n/.local/state/nathanvale/hyperflow"
      ),
      (
        ["HOME": "/Users/n", "XDG_CONFIG_HOME": "/x/c", "XDG_STATE_HOME": "/x/s"],
        "/x/c/nathanvale/hyperflow", "/x/s/nathanvale/hyperflow"
      ),
      (
        ["HOME": "/private/var/n/./a/../"], "/private/var/n/.config/nathanvale/hyperflow",
        "/private/var/n/.local/state/nathanvale/hyperflow"
      ),
      (
        ["HOME": "/Users/n", "XDG_STATE_HOME": "relative"], "/Users/n/.config/nathanvale/hyperflow",
        "/Users/n/.local/state/nathanvale/hyperflow"
      ),
      (
        [
          "HOME": "/Users/n", "XDG_CONFIG_HOME": "/x/c", "HYPERFLOW_CONFIG_HOME": "/h/c",
          "HYPERFLOW_STATE_HOME": "/h/s/",
        ], "/h/c/nathanvale/hyperflow", "/h/s/nathanvale/hyperflow"
      ),
    ])
  func resolves(environment: [String: String], config: String, state: String) {
    #expect(
      storageFolders(environment: environment)
        == .success(StorageFolders(config: config, state: state)))
  }

  @Test("a relative or empty storage setting is refused, and no HOME is a missing base")
  func refusals() {
    guard
      case .failure(.invalidSetting(let variable, _)) = storageFolders(environment: [
        "HOME": "/h", "HYPERFLOW_STATE_HOME": "s",
      ])
    else {
      Issue.record("a relative setting was not refused")
      return
    }
    #expect(variable == "HYPERFLOW_STATE_HOME")
    guard
      case .failure(.invalidSetting(let empty, _)) = storageFolders(environment: [
        "HOME": "/h", "HYPERFLOW_CONFIG_HOME": "",
      ])
    else {
      Issue.record("an empty setting was not refused")
      return
    }
    #expect(empty == "HYPERFLOW_CONFIG_HOME")
    #expect(storageFolders(environment: [:]) == .failure(.missingBase))
  }
}
