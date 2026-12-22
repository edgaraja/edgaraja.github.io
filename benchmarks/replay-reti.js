// Replay the critical decisions from Edgar Chess vs Stockfish Lite, 2026-12-22.
// Run with node benchmarks/replay-reti.js [engine-directory] [ms] [depth].
const path = require("node:path");
const fs = require("node:fs");
const { Chess } = require("chess.js");
const { Player } = require("./tournament");

const game = new Chess();
game.loadPgn(fs.readFileSync(path.join(__dirname, "reti.pgn"), "utf8"));
const history = game.history({ verbose: true });

async function run() {
    const root = path.resolve(process.argv[2] || path.join(__dirname, ".."));
    const ms = Number(process.argv[3] || 100);
    const depth = Number(process.argv[4] || 16);
    if (![ms, depth].every(x => Number.isSafeInteger(x) && x > 0)) throw Error("Use positive integers");
    const dir = path.join(__dirname, "..", "stockfish");
    const script = fs.readdirSync(dir).find(name => /^stockfish-17\.1-lite-single-.*\.js$/.test(name));
    const sf = new Player("Stockfish", [path.join(dir, script)]);
    const engine = new Player("Edgar", ["--no-turbofan", path.join(__dirname, "engine-uci.js"), root]);
    const rows = [];
    try {
        await Promise.all([sf.command("uci", "uciok"), engine.command("uci", "uciok")]);
        for (const turn of [12, 13, 15, 16, 24, 25]) {
            const ply = 2 * (turn - 1);
            const moves = history.slice(0, ply).map(m => m.lan);
            const board = new Chess(history[ply].before);
            const san = lan => board.moves({verbose: true}).find(m => m.lan === lan).san;
            await engine.newGame(null);
            const choice = await engine.move(moves, ms);
            async function analyze(position) {
                await sf.newGame(null);
                sf.score = null;
                const result = await sf.command("position startpos moves " + position.join(" ") +
                    "\ngo depth " + depth, "bestmove ", 120000);
                if (!sf.score) throw Error("Missing Stockfish score");
                const value = sf.score.value * (position.length % 2 ? -1 : 1);
                return { move: result.split(" ")[1], score: sf.score.unit === "cp" ? value / 100 : "#" + value };
            }
            const best = await analyze(moves);
            const after = await analyze([...moves, choice]);
            rows.push({ turn, played: history[ply].san, Edgar: san(choice), Stockfish: san(best.move),
                before: best.score, after: after.score });
        }
        console.log(root, ms, "ms, Stockfish 17.1 Lite depth", depth, "from White's perspective");
        console.table(rows);
    } finally {
        engine.stop();
        sf.stop();
    }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
