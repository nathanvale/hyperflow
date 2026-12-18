import AppKit
import ApplicationServices

public final class PermissionAlert {
  private let activate: () -> Void
  private let present: (AccessibilityRepair) -> Void
  private var offered: Set<AccessibilityRepair> = []

  public init(
    activate: @escaping () -> Void,
    present: @escaping (AccessibilityRepair) -> Void
  ) {
    self.activate = activate
    self.present = present
  }

  public static func onScreen() -> PermissionAlert {
    PermissionAlert(
      activate: { NSApplication.shared.activate() },
      present: { repair in Task { presentOnScreen(repair) } })
  }

  public func offer(_ state: AccessibilityState) {
    guard let repair = state.repair, offered.insert(repair).inserted else { return }
    activate()
    present(repair)
  }
}

private let accessibilitySettings = URL(
  string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility")

private func presentOnScreen(_ repair: AccessibilityRepair) {
  switch repair {
  case .allowInSettings:
    let systemPrompt = ["AXTrustedCheckOptionPrompt": true] as CFDictionary
    _ = AXIsProcessTrustedWithOptions(systemPrompt)
  case .allowAgainInSettings:
    if alertChoseFirstButton(repair, button: "Open Accessibility Settings"),
      let accessibilitySettings
    {
      NSWorkspace.shared.open(accessibilitySettings)
    }
  case .reopen:
    if alertChoseFirstButton(repair, button: "Quit HyperFlow") {
      NSApplication.shared.terminate(nil)
    }
  }
}

private func alertChoseFirstButton(_ repair: AccessibilityRepair, button: String) -> Bool {
  let alert = NSAlert()
  alert.messageText = "HyperFlow needs one fix for Accessibility"
  alert.informativeText = repair.reason
  alert.addButton(withTitle: button)
  alert.addButton(withTitle: "Not Now")
  return alert.runModal() == .alertFirstButtonReturn
}
