// EsperCoin token GPU search worker for Apple Silicon (Metal).
//
// Searches for a nonce such that keccak256(challenge ‖ minerAddress ‖ nonce) < target,
// which is what EsperCoin.mint() checks. It only searches: scripts/mine.ts feeds it
// jobs, verifies what it finds, and sends the transaction. No keys ever reach this program.
//
// Protocol (line-based):
//   stdin:   job <challenge: 64 hex> <address: 40 hex> <target: 64 hex>
//   stdout:  found <nonce: 64 hex> <challenge: 64 hex>      (then idles until the next job)
//            rate <MH/s>
//
// Build:  swiftc -O gpu-miner/main.swift -o gpu-miner/esper-token-miner

import Foundation
import Metal

setvbuf(stdout, nil, _IOLBF, 0)

let kernelSource = """
#include <metal_stdlib>
using namespace metal;

struct Params {
    ulong lanes[17];   // the padded 136-byte Keccak block, as little-endian 64-bit lanes
    ulong target[4];   // big-endian 256-bit target, most significant word first
    ulong base;        // value of the searched lane for thread 0
};

constant ulong RC[24] = {
    0x0000000000000001ul, 0x0000000000008082ul, 0x800000000000808aul, 0x8000000080008000ul,
    0x000000000000808bul, 0x0000000080000001ul, 0x8000000080008081ul, 0x8000000000008009ul,
    0x000000000000008aul, 0x0000000000000088ul, 0x0000000080008009ul, 0x000000008000000aul,
    0x000000008000808bul, 0x800000000000008bul, 0x8000000000008089ul, 0x8000000000008003ul,
    0x8000000000008002ul, 0x8000000000000080ul, 0x000000000000800aul, 0x800000008000000aul,
    0x8000000080008081ul, 0x8000000000008080ul, 0x0000000080000001ul, 0x8000000080008008ul
};
static inline ulong rotl(ulong x, uint n) { return (x << n) | (x >> (64 - n)); }

static inline ulong bswap(ulong x) {
    x = ((x & 0x00ff00ff00ff00fful) << 8) | ((x >> 8) & 0x00ff00ff00ff00fful);
    x = ((x & 0x0000ffff0000fffful) << 16) | ((x >> 16) & 0x0000ffff0000fffful);
    return (x << 32) | (x >> 32);
}

kernel void mine(constant Params &p [[buffer(0)]],
                 device atomic_uint *result [[buffer(1)]],
                 uint gid [[thread_position_in_grid]]) {
    ulong DECLARE_STATE;
    ulong c0, c1, c2, c3, c4, d, t, k;
LOAD_STATE
    s8 = p.base + gid; // the 8 nonce bytes this thread is responsible for

    for (uint round = 0; round < 24; round++) {
ROUND_BODY
        s0 ^= RC[round];
    }

    ulong out[4] = { s0, s1, s2, s3 };
    bool below = false;
    for (uint i = 0; i < 4; i++) {
        ulong word = bswap(out[i]);
        if (word != p.target[i]) { below = word < p.target[i]; break; }
    }
    if (below) {
        atomic_store_explicit(&result[1], gid, memory_order_relaxed);
        atomic_store_explicit(&result[0], 1, memory_order_relaxed);
    }
}
"""

// The Keccak round is generated with every state lane as its own scalar and every index
// and rotation a literal, so the compiler keeps the whole state in registers. Written as
// loops over arrays, the same kernel runs several times slower.
let rot = [1, 3, 6, 10, 15, 21, 28, 36, 45, 55, 2, 14, 27, 41, 56, 8, 25, 43, 62, 18, 39, 61, 20, 44]
let pi = [10, 7, 11, 17, 18, 3, 5, 16, 8, 21, 24, 4, 15, 23, 19, 13, 12, 2, 20, 14, 22, 9, 6, 1]

func roundBody() -> String {
    var body: [String] = []
    for x in 0..<5 { body.append("c\(x) = s\(x) ^ s\(x + 5) ^ s\(x + 10) ^ s\(x + 15) ^ s\(x + 20);") }
    for x in 0..<5 {
        body.append("d = c\((x + 4) % 5) ^ rotl(c\((x + 1) % 5), 1);")
        body.append(stride(from: 0, to: 25, by: 5).map { "s\(x + $0) ^= d;" }.joined(separator: " "))
    }
    body.append("t = s1;")
    for i in 0..<24 { body.append("k = s\(pi[i]); s\(pi[i]) = rotl(t, \(rot[i])); t = k;") }
    for y in stride(from: 0, to: 25, by: 5) {
        body.append((0..<5).map { "c\($0) = s\(y + $0);" }.joined(separator: " "))
        for x in 0..<5 { body.append("s\(y + x) = c\(x) ^ (~c\((x + 1) % 5) & c\((x + 2) % 5));") }
    }
    return body.map { "        " + $0 }.joined(separator: "\n")
}

let generatedKernel = kernelSource
    .replacingOccurrences(of: "DECLARE_STATE", with: (0..<25).map { "s\($0)" }.joined(separator: ", "))
    .replacingOccurrences(of: "LOAD_STATE", with: (0..<25).map { "    s\($0) = \($0 < 17 ? "p.lanes[\($0)]" : "0");" }.joined(separator: "\n"))
    .replacingOccurrences(of: "ROUND_BODY", with: roundBody())

func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data("gpu-miner: \(message)\n".utf8))
    exit(1)
}

func hexBytes(_ hex: String, count: Int) -> [UInt8]? {
    guard hex.count == count * 2 else { return nil }
    var out: [UInt8] = []
    var i = hex.startIndex
    while i < hex.endIndex {
        let j = hex.index(i, offsetBy: 2)
        guard let b = UInt8(hex[i..<j], radix: 16) else { return nil }
        out.append(b)
        i = j
    }
    return out
}

func toHex(_ bytes: [UInt8]) -> String { bytes.map { String(format: "%02x", $0) }.joined() }

struct Job {
    var id = 0
    var challenge: [UInt8] = []
    var address: [UInt8] = []
    var target: [UInt8] = []
}

// Jobs arrive on stdin; the newest one always wins.
let lock = NSLock()
nonisolated(unsafe) var latest = Job()
Thread.detachNewThread {
    while let line = readLine() {
        let parts = line.split(separator: " ").map(String.init)
        guard parts.count == 4, parts[0] == "job",
              let challenge = hexBytes(parts[1], count: 32), let address = hexBytes(parts[2], count: 20), let target = hexBytes(parts[3], count: 32)
        else {
            FileHandle.standardError.write(Data("gpu-miner: ignoring malformed line\n".utf8))
            continue
        }
        lock.lock()
        latest = Job(id: latest.id + 1, challenge: challenge, address: address, target: target)
        lock.unlock()
    }
    exit(0) // parent went away
}

guard let device = MTLCreateSystemDefaultDevice(), let queue = device.makeCommandQueue() else { fail("no Metal GPU available") }
let pipeline: MTLComputePipelineState
do {
    let library = try device.makeLibrary(source: generatedKernel, options: nil)
    guard let function = library.makeFunction(name: "mine") else { fail("kernel function missing") }
    pipeline = try device.makeComputePipelineState(function: function)
} catch {
    fail("could not compile the Metal kernel: \(error)")
}
guard let paramBuffer = device.makeBuffer(length: 22 * 8, options: .storageModeShared),
      let resultBuffer = device.makeBuffer(length: 2 * 4, options: .storageModeShared)
else { fail("could not allocate GPU buffers") }
let params = paramBuffer.contents().bindMemory(to: UInt64.self, capacity: 22)
let result = resultBuffer.contents().bindMemory(to: UInt32.self, capacity: 2)
print("gpu \(device.name)")

func loadLE(_ bytes: [UInt8], _ offset: Int) -> UInt64 {
    (0..<8).reduce(UInt64(0)) { $0 | UInt64(bytes[offset + $1]) << UInt64(8 * $1) }
}

var active = Job()
var block = [UInt8](repeating: 0, count: 136)
var base: UInt64 = 0
var batch = 1 << 20
var idle = true
var hashes: Double = 0
var windowStart = Date()

while true {
    lock.lock()
    let job = latest
    lock.unlock()

    if job.id != active.id {
        active = job
        idle = false
        // Message = challenge (32) ‖ address (20) ‖ nonce (32), then Keccak padding.
        // The nonce is 12 random bytes, 8 bytes searched by the GPU (lane 8), 12 zero bytes.
        block = [UInt8](repeating: 0, count: 136)
        block.replaceSubrange(0..<32, with: job.challenge)
        block.replaceSubrange(32..<52, with: job.address)
        for i in 52..<64 { block[i] = UInt8.random(in: 0...255) }
        block[84] = 0x01
        block[135] = 0x80
        for i in 0..<17 { params[i] = loadLE(block, i * 8) }
        for i in 0..<4 { params[17 + i] = UInt64(bigEndian: job.target.withUnsafeBytes { $0.loadUnaligned(fromByteOffset: i * 8, as: UInt64.self) }) }
        base = 0
    }
    if idle {
        usleep(20_000)
        windowStart = Date()
        hashes = 0
        continue
    }

    params[21] = base
    result[0] = 0
    guard let commands = queue.makeCommandBuffer(), let encoder = commands.makeComputeCommandEncoder() else { fail("could not encode GPU work") }
    encoder.setComputePipelineState(pipeline)
    encoder.setBuffer(paramBuffer, offset: 0, index: 0)
    encoder.setBuffer(resultBuffer, offset: 0, index: 1)
    encoder.dispatchThreads(MTLSize(width: batch, height: 1, depth: 1),
                            threadsPerThreadgroup: MTLSize(width: pipeline.maxTotalThreadsPerThreadgroup, height: 1, depth: 1))
    encoder.endEncoding()
    let started = Date()
    commands.commit()
    commands.waitUntilCompleted()
    if let error = commands.error { fail("GPU error: \(error)") }
    let elapsed = Date().timeIntervalSince(started)
    hashes += Double(batch)

    if result[0] == 1 {
        let lane = base + UInt64(result[1])
        var nonce = Array(block[52..<84])
        for i in 0..<8 { nonce[12 + i] = UInt8(truncatingIfNeeded: lane >> UInt64(8 * i)) }
        print("found \(toHex(nonce)) \(toHex(active.challenge))")
        idle = true // wait for the next job instead of re-solving the same challenge
    }
    base &+= UInt64(batch)

    // Aim for ~0.2s per dispatch so a new job is picked up quickly.
    batch = max(1 << 16, min(1 << 27, Int(Double(batch) * 0.2 / max(elapsed, 0.001)))) & ~0xffff

    let window = Date().timeIntervalSince(windowStart)
    if window >= 5 {
        print(String(format: "rate %.1f", hashes / window / 1e6))
        hashes = 0
        windowStart = Date()
    }
}
