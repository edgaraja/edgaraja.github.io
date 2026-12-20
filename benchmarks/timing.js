// Exercise the browser coordinator and worker scripts without a DOM.
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { startWorkers } = require("./worker-pool");

const root = path.resolve(process.argv[4] || path.join(__dirname, ".."));
for (const file of ["chess.js", "bitboard.js", "ai.js", "getcapture.js"]) {
    vm.runInThisContext(fs.readFileSync(path.join(root, file), "utf8"), { filename: file });
}
benchmark().catch(err => { console.error(err); process.exitCode = 1; });

async function benchmark() {
    const seconds = Number(process.argv[2] || 3);
    const count = Number(process.argv[3] || 3);
    if (!Number.isInteger(count) || count < 1 || count > 6 || !Number.isInteger(seconds) || seconds < 1 || seconds > 30) {
        throw Error("Expected seconds (1–30) and workers (1–6)");
    }
    setThinkTimeSeconds(seconds);
    const positions = [
        ["Opening", defaultFEN, true],
        ["Middlegame", "r1bq1rk1/ppp2ppp/2np1n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1", false],
        ["Central tension", "rnbqkbnr/ppp2ppp/8/3p4/3Pp3/2N5/PPP2PPP/R1BQKBNR", true],
        ["Endgame", "8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8", true],
        ["Mate", "7k/8/5KQ1/8/8/8/8/8", true],
    ];
    getBookMove = () => null;
    const stop = await startWorkers(root, count);
    try {
        for (const [name, fen, white] of positions) {
            boardPosition.fill(0);
            pieceCount = 0;
            generatePieces(fen);
            whiteToMove = white;
            positionHistory = new Map([[computeHash(boardPosition, white, lastMove), 1]]);
            const legal = getAllMoves(white, boardPosition, lastMove, WhiteKingPos, BlackKingPos);
            const r = await requestAiMove();
            if (!legal.some(m => moveEquals(m, r.move))) throw Error("Illegal move: " + name);
            console.log(name, sqName(r.move.pos) + sqName(r.move.posTo), "depth", r.lastSearchDepth,
                r.lastSearchTimeMs + "ms", r.reason || "");
        }
    } finally {
        await stop();
    }
}
