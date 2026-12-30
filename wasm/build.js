// Run from the repository root. See README.md for the pinned compiler.
const fs = require("node:fs");
const { execFileSync } = require("node:child_process");
const out = "benchmarks/results/engine.wasm";
execFileSync(process.execPath, [
    "benchmarks/results/compiler/node_modules/assemblyscript/bin/asc.js",
    "wasm/engine.ts", "-O3", "--runtime", "stub", "--initialMemory", "83", "--enable", "simd",
    "--noAssert", "-o", out
], { stdio: "inherit" });

const bytes = fs.readFileSync(out);
const { exports: api } = new WebAssembly.Instance(new WebAssembly.Module(bytes), {
    env: { now: Date.now, probeMove: () => 0, publishMove: () => {} }
});
if (!api.iterate || !api.attacker || api.memory.buffer.byteLength < 83 * 65536)
    throw Error("Engine exports or memory layout changed");

const source = fs.readFileSync("bitboard.js", "utf8");
const marker = /const attackBytes = .*;/g;
if (source.match(marker)?.length !== 1) throw Error("Expected one embedded WASM module");
const updated = source.replace(marker, "const attackBytes = new Uint8Array([" + bytes.join(",") + "]);");
if (updated !== source) fs.writeFileSync("bitboard.js", updated);
console.log("Embedded", bytes.length, "bytes in bitboard.js");
