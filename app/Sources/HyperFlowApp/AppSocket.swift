import Darwin
import Foundation

nonisolated public let appSocketName = "app.socket"
nonisolated public let appSocketPathLimit = 103

nonisolated public enum AppSocketProblem: Error, Equatable {
  case pathTooLong(path: String)
  case secondInstance(path: String)
  case system(call: String, code: Int32)
}

nonisolated public func peerAllowed(peer: uid_t?, own: uid_t) -> Bool {
  peer == own
}

nonisolated public struct AppSocketConnection: Sendable {
  let descriptor: Int32
  public let line: String?

  public func reply(_ answer: String) {
    let bytes = Array((answer + "\n").utf8)
    var sent = 0
    while sent < bytes.count {
      let wrote = bytes.withUnsafeBytes { raw -> Int in
        guard let base = raw.baseAddress else { return -1 }
        return unsafe write(descriptor, base + sent, bytes.count - sent)
      }
      if wrote < 0 && errno == EINTR { continue }
      if wrote <= 0 { break }
      sent += wrote
    }
    close(descriptor)
  }
}

nonisolated public final class AppSocket: Sendable {
  public let path: String
  private let descriptor: Int32

  private init(path: String, descriptor: Int32) {
    self.path = path
    self.descriptor = descriptor
  }

  public static func listen(in stateFolder: String) throws(AppSocketProblem) -> AppSocket {
    let path = stateFolder + "/" + appSocketName
    guard path.utf8.count <= appSocketPathLimit else { throw .pathTooLong(path: path) }
    try makePrivateFolder(stateFolder)
    try removeDeadSocket(path)
    let descriptor = socket(AF_UNIX, SOCK_STREAM, 0)
    guard descriptor >= 0 else { throw .system(call: "socket", code: errno) }
    var address = socketAddress(path)
    let previous = umask(0o177)
    let bound = withUnsafePointer(to: &address) { pointer in
      unsafe pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) { address in
        unsafe bind(descriptor, address, socklen_t(MemoryLayout<sockaddr_un>.size))
      }
    }
    let bindError = errno
    umask(previous)
    guard bound == 0 else {
      close(descriptor)
      throw .system(call: "bind", code: bindError)
    }
    guard unsafe chmod(path, 0o600) == 0, Darwin.listen(descriptor, 16) == 0 else {
      let code = errno
      close(descriptor)
      throw .system(call: "listen", code: code)
    }
    return AppSocket(path: path, descriptor: descriptor)
  }

  public func connections() -> AsyncStream<AppSocketConnection> {
    let (stream, continuation) = AsyncStream.makeStream(of: AppSocketConnection.self)
    let descriptor = self.descriptor
    let thread = Thread {
      acceptEach(descriptor, into: continuation)
    }
    thread.name = "HyperFlow app socket"
    thread.start()
    return stream
  }
}

nonisolated private func acceptEach(
  _ descriptor: Int32,
  into continuation: AsyncStream<AppSocketConnection>.Continuation
) {
  while true {
    let client = accept(descriptor, nil, nil)
    if client < 0 {
      if errno == EINTR || errno == ECONNABORTED { continue }
      continuation.finish()
      return
    }
    var peer: uid_t = 0
    var group: gid_t = 0
    let read = unsafe getpeereid(client, &peer, &group)
    guard peerAllowed(peer: read == 0 ? peer : nil, own: getuid()) else {
      close(client)
      continue
    }
    var on: Int32 = 1
    var wait = timeval(tv_sec: 1, tv_usec: 0)
    unsafe setsockopt(client, SOL_SOCKET, SO_NOSIGPIPE, &on, socklen_t(MemoryLayout<Int32>.size))
    unsafe setsockopt(client, SOL_SOCKET, SO_RCVTIMEO, &wait, socklen_t(MemoryLayout<timeval>.size))
    unsafe setsockopt(client, SOL_SOCKET, SO_SNDTIMEO, &wait, socklen_t(MemoryLayout<timeval>.size))
    continuation.yield(AppSocketConnection(descriptor: client, line: readLine(client)))
  }
}

nonisolated private func readLine(_ descriptor: Int32) -> String? {
  var line: [UInt8] = []
  var chunk = [UInt8](repeating: 0, count: 1024)
  while line.count < 16_384 {
    let count = chunk.withUnsafeMutableBytes { raw -> Int in
      guard let base = raw.baseAddress else { return -1 }
      return unsafe read(descriptor, base, raw.count)
    }
    if count < 0 && errno == EINTR { continue }
    if count <= 0 { break }
    if let end = chunk[0..<count].firstIndex(of: UInt8(ascii: "\n")) {
      line.append(contentsOf: chunk[0..<end])
      return String(decoding: line, as: UTF8.self)
    }
    line.append(contentsOf: chunk[0..<count])
  }
  return line.isEmpty ? nil : String(decoding: line, as: UTF8.self)
}

nonisolated private func makePrivateFolder(_ folder: String) throws(AppSocketProblem) {
  var built = ""
  for part in folder.split(separator: "/") {
    built += "/" + part
    if unsafe mkdir(built, 0o700) != 0 && errno != EEXIST {
      throw .system(call: "mkdir", code: errno)
    }
  }
  guard unsafe chmod(folder, 0o700) == 0 else { throw .system(call: "chmod", code: errno) }
}

nonisolated private func removeDeadSocket(_ path: String) throws(AppSocketProblem) {
  let probe = socket(AF_UNIX, SOCK_STREAM, 0)
  guard probe >= 0 else { throw .system(call: "socket", code: errno) }
  defer { close(probe) }
  var address = socketAddress(path)
  let connected = withUnsafePointer(to: &address) { pointer in
    unsafe pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) { address in
      unsafe connect(probe, address, socklen_t(MemoryLayout<sockaddr_un>.size))
    }
  }
  if connected == 0 { throw .secondInstance(path: path) }
  switch errno {
  case ENOENT: return
  case ECONNREFUSED:
    guard unsafe unlink(path) == 0 else { throw .system(call: "unlink", code: errno) }
  default: throw .system(call: "connect", code: errno)
  }
}

nonisolated private func socketAddress(_ path: String) -> sockaddr_un {
  var address = sockaddr_un()
  address.sun_family = sa_family_t(AF_UNIX)
  address.sun_len = UInt8(MemoryLayout<sockaddr_un>.size)
  let bytes = Array(path.utf8)
  withUnsafeMutableBytes(of: &address.sun_path) { raw in
    unsafe raw.copyBytes(from: bytes.prefix(raw.count - 1))
  }
  return address
}
