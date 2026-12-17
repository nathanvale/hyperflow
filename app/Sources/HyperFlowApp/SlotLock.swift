import CryptoKit
import Darwin
import Foundation

nonisolated public func slotLockFile(_ slot: String) -> String {
  let digest = SHA256.hash(data: Data("key:\(slot)".utf8))
  let hex = digest.map { byte in
    let digits = String(byte, radix: 16)
    return byte < 16 ? "0" + digits : digits
  }.joined()
  return "coordination/k-\(hex.prefix(32)).lock"
}

nonisolated enum SlotLockTake {
  case held(descriptor: Int32)
  case busy
  case unavailable(reason: String)
}

nonisolated func takeSlotLock(_ slot: String, in stateFolder: String) -> SlotLockTake {
  let coordination = stateFolder + "/coordination"
  if unsafe mkdir(coordination, 0o700) != 0 && errno != EEXIST {
    return .unavailable(reason: "the slot lock folder \(coordination) cannot be made")
  }
  let path = stateFolder + "/" + slotLockFile(slot)
  let flags = O_RDWR | O_CREAT | O_NONBLOCK | O_NOFOLLOW | O_EXLOCK | O_CLOEXEC
  let descriptor = unsafe open(path, flags, 0o600)
  if descriptor >= 0 { return .held(descriptor: descriptor) }
  let code = errno
  return code == EWOULDBLOCK
    ? .busy
    : .unavailable(reason: "the slot lock \(path) cannot be opened (errno \(code))")
}
