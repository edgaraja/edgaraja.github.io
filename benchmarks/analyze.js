// Offline Stockfish analysis of local benchmark games. No game engine imports.
const fs = require("node:fs");
const path = require("node:path");
const { Chess } = require("chess.js");
const { Player } = require("./tournament");

function positions(pgn) {
    const board = new Chess();
    board.loadPgn(pgn);
    const candidate = board.getHeaders().White === "Candidate" ? "w" : "b";
    const history = board.history({ verbose: true });
    return history.map(({ before, lan, color }, ply) => ({
        fen: before, played: lan, candidate: candidate === color, ply
    }));
}

async function analyze(engine, fen, nodes) {
    const board = new Chess(fen);
    engine.score = null;
    const line = await engine.command("position fen " + fen + "\ngo nodes " + nodes, "bestmove ");
    const best = line.split(/\s+/)[1];
    const { unit, value } = engine.score || {};
    if (!unit) return null;
    const check = board.isCheck();
    const move = board.move(best);
    return {
        best, unit, value: board.turn() === "b" ? value : -value,
        quiet: !check && !move.captured && !move.promotion && !/[+#]/.test(move.san)
    };
}

async function main([output, budget, ...files]) {
    const nodes = Number(budget);
    if (!files.length || !Number.isSafeInteger(nodes) || nodes < 1) {
        throw Error("Use node benchmarks/analyze.js output.jsonl nodes games.pgn [...]");
    }
    // Resume a partially completed analysis without duplicating game positions.
    const cache = new Map(), done = new Set();
    if (fs.existsSync(output)) {
        for (const line of fs.readFileSync(output, "utf8").trim().split("\n").filter(Boolean)) {
            const record = JSON.parse(line);
            if (record.nodes !== nodes) throw Error("Use a separate file for each node budget");
            cache.set(record.fen, record.analysis);
            done.add(record.game + ":" + record.ply);
        }
    }
    const engine = new Player("Stockfish", [path.join(__dirname, "node_modules/stockfish/bin/stockfish-19-single.js")]);
    try {
        await engine.command("uci", "uciok");
        for (const file of files) {
            const pgn = fs.readFileSync(file, "utf8").trim().split(/\r?\n\r?\n(?=\[Event )/);
            for (const [i, text] of pgn.entries()) {
                const game = path.basename(path.dirname(file)) + "/" + path.basename(file) + ":" + (i + 1);
                const pending = positions(text).filter(p => !done.has(game + ":" + p.ply));
                if (!pending.length) continue;
                await engine.newGame(null);
                for (const p of pending) {
                    if (!cache.has(p.fen)) cache.set(p.fen, await analyze(engine, p.fen, nodes));
                    fs.appendFileSync(output, JSON.stringify({ game, nodes, ...p, analysis: cache.get(p.fen) }) + "\n");
                    done.add(game + ":" + p.ply);
                }
                console.log(game, cache.size, "distinct positions");
            }
        }
    } finally {
        engine.stop();
    }
}

if (require.main === module) main(process.argv.slice(2)).catch(error => {
    console.error(error);
    process.exitCode = 1;
});
module.exports = { positions, analyze };
