// A fixed suite mined from the engine's earlier games. Replay the entire
// move history so castling rights, repetition and en passant are accurate.
const path = require("node:path");
const { Chess } = require("chess.js");
const { Player } = require("./tournament");

async function run() {
    const root = path.resolve(process.argv[2] ?? path.join(__dirname, ".."));
    const ms = Number(process.argv[3] ?? 100);
    if (!Number.isInteger(ms) || ms <= 0) throw Error("Expected a positive move budget");
    const tasks = require("./puzzles.json");
    const workers = Number(process.argv[4] ?? 3);
    const timing = process.argv[5] ?? "adaptive";
    if (!Number.isInteger(workers) || workers<1 || workers>6 || !["adaptive","fixed"].includes(timing))
        throw Error("Expected 1 to 6 workers and fixed or adaptive timing");
    const engine = new Player("Candidate", ["--no-turbofan", path.join(__dirname,"engine-uci.js"), root, String(workers), timing]);
    let solved = 0, elapsed = 0;
    const misses = [];
    try {
        await engine.command("uci","uciok");
        for (const [i, task] of tasks.entries()) {
            const board = new Chess();
            const moves = task.moves.split(" ");
            for (const move of moves) board.move(move);
            const legal = board.moves({ verbose: true }).map(move => move.lan);
            if (!legal.includes(task.best)) throw Error("Invalid solution to puzzle " + (i + 1));
            await engine.newGame(null);
            const start = performance.now();
            const move = await engine.move(moves, ms);
            elapsed += performance.now() - start;
            if (!legal.includes(move)) throw Error("Illegal response " + move);
            if (move === task.best) solved++;
            else misses.push((i + 1) + ":" + move);
        }
    } finally {
        engine.stop();
    }
    console.log(root, solved + "/" + tasks.length, "solved", Math.round(elapsed/tasks.length), "ms per position");
    console.log("Missed", misses.join(" "));
}

run().catch(error => { console.error(error); process.exitCode = 1; });
