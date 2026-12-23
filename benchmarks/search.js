// node benchmarks/search.js [rounds] [engine-directory] [extra-plies] [milliseconds]
// One thread, no book, fresh history and cold caches per sample.
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { performance } = require("node:perf_hooks");

const rounds = Number(process.argv[2] ?? 3);
const extra = Number(process.argv[4] ?? 0);
const budget = Number(process.argv[5] ?? 0);
if (!Number.isSafeInteger(budget) || budget < 0 || (budget && extra))
    throw Error("Use a positive millisecond budget with zero extra plies, or omit it for fixed depth");
if (!Number.isSafeInteger(extra) || extra < 0) throw Error("Use a nonnegative integer for extra plies");
if (!Number.isSafeInteger(rounds) || rounds < 1) throw Error("Use a positive integer for rounds");
const context = vm.createContext({ console, performance });
const engineDir = process.argv[3] ? path.resolve(process.argv[3]) : path.join(__dirname, "..");
for (const file of ["chess.js", "bitboard.js", "ai.js", "getcapture.js"]) {
    vm.runInContext(fs.readFileSync(path.join(engineDir, file), "utf8"), context, { filename: file });
}
const run = vm.runInContext(`
    (fen, white, maxDepth, budget) => {
        boardPosition.fill(0);
        pieceCount = 0;
        generatePieces(fen);
        whiteToMove = white;
        positionHistory.clear();
        positionHistory.set(computeHash(boardPosition, white, lastMove), 1);
        transpositionTable.fill(null);
        evalBoards.fill(0);
        if (typeof pawnCache !== "undefined") pawnCache.fill(null);
        const start = performance.now();
        const deadline = budget ? Date.now() + budget : Infinity;
        const best = playAi2({ skipBook: true, maxDepth: budget ? 40 : maxDepth,
            deadline, hardDeadline: deadline, shortClock: !!budget });
        const ms = performance.now() - start;
        if (!best || (!budget && lastSearchDepth !== maxDepth)) throw Error("Incomplete benchmark search");
        return { move: sqName(best.pos) + sqName(best.posTo), score: lastSearchScore,
            nodes: lastSearchNodes, depth: lastSearchDepth, ms };
    }
`, context);

const cases = [
    ["Opening", "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR", true, 5 + extra],
    ["Middlegame", "r1bq1rk1/ppp2ppp/2np1n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1", false, 4 + extra],
    ["Endgame", "8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8", true, 6 + extra],
];
const samples = cases.map(() => []);
for (let round = 0; round <= rounds; round++) {
    cases.forEach(([, fen, white, depth], i) => {
        const result = run(fen, white, depth, budget);
        if (round) samples[i].push(result); // first pass warms up the runtime
    });
}
console.log(process.version, rounds, "measured rounds");
console.table(samples.map((runs, i) => {
    if (budget) {
        const sorted = runs.slice().sort((a,b) => a.depth-b.depth || a.nodes-b.nodes);
        const sample = sorted[Math.floor(sorted.length / 2)];
        return { position: cases[i][0], budget, depths: runs.map(r => r.depth).join(","),
            depth: sample.depth, move: sample.move, nodes: sample.nodes, ms: Math.round(sample.ms) };
    }
    const { move, score, nodes } = runs[0];
    if (runs.some(r => r.nodes !== nodes || r.move !== move || r.score !== score)) {
        throw Error("Inconsistent search results for " + cases[i][0]);
    }
    const times = runs.map(r => r.ms).sort((a, b) => a - b);
    const ms = (times[Math.floor(rounds / 2)] + times[Math.floor((rounds - 1) / 2)]) / 2;
    return { position: cases[i][0], depth: cases[i][3], move, score: score.toFixed(3),
        nodes, medianMs: Math.round(ms), nodesPerSecond: Math.round(nodes * 1000 / ms) };
}));
