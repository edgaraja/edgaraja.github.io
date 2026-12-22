// Reconstruct scores and finish conditions without using the engine under test.
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const { Chess } = require("chess.js");
const { termination } = require("./tournament");
const { summarize } = require("./report");

function verify(dir) {
    const read = file => fs.readFileSync(path.join(dir, file), "utf8").trim();
    const config = JSON.parse(read("config.json"));
    const games = read("games.jsonl").split("\n").map(JSON.parse);
    const pgn = read("games.pgn").split(/\r?\n\r?\n(?=\[Event )/);
    assert.equal(games.length, config.total);
    assert.equal(pgn.length, games.length);
    const openings = config.validation ? require("./validation.json") : require("./openings.json");
    for (const [i, g] of games.entries()) {
        const board = new Chess();
        board.loadPgn(pgn[i]);
        const h = board.getHeaders();
        const pair = Math.floor(i / 2);
        const opening = openings[(Math.floor(pair / config.levels.length) + (config.offset ?? 0)) % openings.length];
        const moves = board.history();
        const bookPlies = opening[1].split(" ").length;
        assert.equal(g.pair, pair + 1);
        assert.equal(g.round, i + 1);
        assert.equal(g.elo, config.levels[pair % config.levels.length]);
        assert.equal(g.opening, opening[0]);
        assert.equal(h.Opening, g.opening);
        assert.equal(Number(h.Round), g.round);
        assert.equal(Number(h.MoveTimeMs), config.ms);
        assert.equal(h[g.color === "w" ? "White" : "Black"], "Candidate");
        assert.equal(h[g.color === "w" ? "Black" : "White"], g.elo === null ? "Baseline" : "Stockfish " + g.elo);
        assert.equal(moves.length, g.plies);
        assert.equal(moves.slice(0, bookPlies).join(" "), opening[1]);
        const turns = [0, 0];
        for (let ply = bookPlies; ply < moves.length; ply++) {
            const side = ply % 2 ? "b" : "w";
            turns[side === g.color ? 0 : 1]++;
        }
        assert.deepEqual(g.turns, turns);
        assert.ok(g.elapsed.every(t => Number.isFinite(t) && t >= 0));
        const reason = termination(board);
        assert.ok(reason);
        assert.equal(reason, g.reason);
        assert.equal(h.Termination, reason);
        const result = board.isCheckmate() ? (board.turn() === "w" ? "0-1" : "1-0") : "1/2-1/2";
        assert.equal(h.Result, result);
        assert.equal(g.result, result);
        assert.equal(g.score, board.isCheckmate() ? Number(board.turn() !== g.color) : 0.5);
    }
    const summary = summarize(games);
    const report = JSON.parse(read("ratings.json"));
    assert.deepEqual(summary, report.summary);
    assert.deepEqual(report.config, config);
    assert.equal(report.played, games.length);
    assert.deepEqual(report.meanMs, [0, 1].map(i => {
        const total = field => games.reduce((sum, game) => sum + game[field][i], 0);
        return Math.round(total("elapsed") / total("turns"));
    }));
    return { engine: config.candidateId, against: config.baselineId ?? config.levels.join("/"),
        games: games.length, ...summary, ms: report.meanMs.join("/") };
}

if (require.main === module) {
    if (process.argv.length < 3) throw Error("Pass one or more completed match directories");
    console.table(process.argv.slice(2).map(verify));
}
module.exports = { verify };
