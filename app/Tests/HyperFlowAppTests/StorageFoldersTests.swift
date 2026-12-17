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
    let found = storageFolders(environment: environment).map { [$0.config, $0.state] }
    #expect(found == .success([config, state]))
  }

  @Test("the app finds the legacy config folder and the work profile selector as the CLI does")
  func legacyAndSelector() {
    #expect(
      storageFolders(environment: ["HOME": "/Users/n/", "XDG_CONFIG_HOME": "/x/c"])
        == .success(
          StorageFolders(
            config: "/x/c/nathanvale/hyperflow", legacyConfig: "/x/c/hyperflow",
            state: "/Users/n/.local/state/nathanvale/hyperflow",
            workProfileSelector: "/Users/n/.dotfiles_state/work-profile")))
    let homeless = storageFolders(environment: [
      "HYPERFLOW_CONFIG_HOME": "/h/c", "HYPERFLOW_STATE_HOME": "/h/s", "HOME": "relative",
    ])
    #expect(homeless.map(\.workProfileSelector) == .success(nil))
    #expect(homeless.map(\.legacyConfig) == .success("/h/c/hyperflow"))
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

  @Test(
    "an invalid storage setting is reported before a missing base",
    arguments: [
      ["HYPERFLOW_STATE_HOME": "relative"], ["HYPERFLOW_STATE_HOME": ""],
      ["HYPERFLOW_CONFIG_HOME": "relative"],
      ["HYPERFLOW_CONFIG_HOME": "/c", "HYPERFLOW_STATE_HOME": ""],
    ])
  func invalidBeforeMissing(environment: [String: String]) {
    guard case .failure(.invalidSetting) = storageFolders(environment: environment) else {
      Issue.record("\(environment) was not refused as an invalid setting")
      return
    }
  }
}
