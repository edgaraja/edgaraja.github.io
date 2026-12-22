// node --no-turbofan benchmarks/throughput.js <engine-directory> [rounds]
const { Chess } = require("chess.js");
const timedSearch = require("./engine-uci");
const rounds = Number(process.argv[3] || 5);
if (!Number.isSafeInteger(rounds) || rounds < 1) throw Error("Expected a positive round count");
const game = new Chess();
game.loadPgn(require("node:fs").readFileSync(require("node:path").join(__dirname, "reti.pgn"), "utf8"));
const line = game.history({ verbose: true }).map(m => m.lan);
const positions = [0, 12, 13, 15, 16, 24, 25].map(turn => ({
    name: turn || "Start", moves: line.slice(0, turn ? 2 * turn - 2 : 0)
}));
for (const [name, opening] of require("./openings.json").slice(0, 3)) {
    const board = new Chess();
    positions.push({ name, moves: opening.split(" ").map(san => board.move(san).lan) });
}
for (const { moves } of positions) timedSearch(moves, 100);
for (const ms of [100, 200]) {
    const data = positions.map(() => []);
    for (let r = 0; r < rounds; r++) {
        for (const [i, p] of positions.entries()) data[i].push(timedSearch(p.moves, ms));
    }
    const rows = data.map((samples, i) => {
        const sum = key => samples.reduce((s, run) => s + run[key], 0);
        return { position: positions[i].name, nodes: Math.round(sum("nodes") / rounds),
            ms: +(sum("elapsed") / rounds).toFixed(2), nps: Math.round(1000 * sum("nodes") / sum("elapsed")),
            depth: sum("depth") / rounds };
    });
    console.table(rows);
    const mean = key => rows.reduce((s, row) => s + row[key], 0) / rows.length;
    console.log(process.argv[2], ms, "ms", rounds, "rounds", mean("nodes"), "nodes",
        mean("ms").toFixed(2), "ms actual", Math.round(1000 * mean("nodes") / mean("ms")), "nps",
        mean("depth").toFixed(2), "depth");
}
