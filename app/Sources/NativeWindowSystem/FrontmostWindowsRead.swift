import AppKit
import ApplicationServices

@concurrent
public func readsFrontmostAppWindows(messagingTimeout: Float) async -> Bool {
  guard
    let frontmost = NSWorkspace.shared.frontmostApplication,
    frontmost.activationPolicy == .regular
  else { return windowsReadable(after: nil) }
  let element = AXUIElementCreateApplication(frontmost.processIdentifier)
  AXUIElementSetMessagingTimeout(element, messagingTimeout)
  var windows: CFTypeRef?
  let read = unsafe AXUIElementCopyAttributeValue(
    element, kAXWindowsAttribute as CFString, &windows)
  return windowsReadable(after: read)
}

nonisolated public func windowsReadable(after read: AXError?) -> Bool {
  read != .apiDisabled
}
