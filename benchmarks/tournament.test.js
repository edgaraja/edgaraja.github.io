const test = require("node:test");
const assert = require("node:assert/strict");
const { Chess } = require("chess.js");
const { fit, summarize } = require("./report");
const { play, players, termination } = require("./tournament");
const openings = [...require("./openings.json"), ...require("./validation.json")];

test("simultaneous tournaments get independent result directories", t => {
    const fs = require("node:fs");
    const { reserveRunDirectory } = require("./elo-test");
    const root = fs.mkdtempSync(require("node:path").join(require("node:os").tmpdir(), "elo-"));
    t.after(() => fs.rmSync(root, { recursive: true }));
    const started = new Date().toISOString();
    const first = reserveRunDirectory(root, started);
    const second = reserveRunDirectory(root, started);
    assert.notEqual(first, second);
    assert.equal(fs.readdirSync(root).length, 2);
});

test("ratings invert expected scores and distinguish baseline differences", () => {
    assert.equal(fit([1400, 1800], 0.5), 1600);
    assert.equal(fit([null], 0.5), 0);
    assert.equal(fit([null], 10 / 11), 400);
    assert.equal(fit([1400], 1), null);
    assert.equal(fit([1400], 0), null);
    const pair = [{ elo: 1600, score: 1, color: "w" }, { elo: 1600, score: 0, color: "b" }];
    const result = summarize(pair);
    assert.equal(result.rating, 1600);
    assert.ok(result.low < 1600 && result.high > 1600);
    assert.ok(summarize([...pair, ...pair]).low > result.low);
    assert.throws(() => summarize(pair.slice(0, 1)));
    assert.throws(() => summarize([pair[0], pair[0]]));
});

test("all openings are distinct legal starting positions", () => {
    const positions = new Set();
    for (const [, line] of openings) {
        const board = new Chess();
        for (const san of line.split(" ")) board.move(san);
        assert.equal(termination(board), null);
        positions.add(board.fen().split(" ").slice(0,4).join(" "));
    }
    assert.equal(positions.size, openings.length);
});

test("full and tactical move generation agree with chess.js during seeded games", () => {
    const fs = require("node:fs");
    const path = require("node:path");
    const vm = require("node:vm");
    const context = vm.createContext({ console });
    for (const file of ["chess.js", "bitboard.js", "ai.js", "getcapture.js"]) {
        vm.runInContext(fs.readFileSync(path.join(__dirname, "..", file), "utf8"), context, { filename: file });
    }
    const generate = vm.runInContext(`(fen, last) => {
        const [layout, side, rights] = fen.split(" ");
        boardPosition.fill(0);
        pieceCount = 0;
        generatePieces(layout);
        for (const [right, sq] of [["K",7], ["Q",0], ["k",63], ["q",56]]) {
            if (!rights.includes(right) && pieceType(boardPosition[sq]) === Rook) boardPosition[sq] |= MOVED_BIT;
        }
        const lm = last && last.piece === "p"
            ? {piece: Pawn | (side === "w" ? Black : White), pos: sqFromAlgebraic(last.from), posTo: sqFromAlgebraic(last.to)}
            : {piece: 0, pos: -1, posTo: -1};
        const args = [side === "w", boardPosition, lm, WhiteKingPos, BlackKingPos];
        const uci = m => sqName(m.pos) + sqName(m.posTo) + (m.isPromoted ? "  nbrq"[m.promotedTo & 7] : "");
        return [getAllMoves(...args).map(uci), getAllCaptureMoves(...args, 0).map(uci)];
    }`, context);
    let seed = 1729;
    for (const [, opening] of openings) {
        const board = new Chess();
        let last;
        for (const san of opening.split(" ")) last = board.move(san);
        for (let ply = 0; ply < 12; ply++) {
            const moves = board.moves({verbose: true});
            const [legal, tactical] = generate(board.fen(), last);
            assert.deepEqual(Array.from(legal).sort(), moves.map(m => m.lan).sort(), board.fen());
            assert.deepEqual(Array.from(tactical).sort(),
                moves.filter(m => m.captured || m.promotion).map(m => m.lan).sort(), board.fen());
            if (!moves.length) break;
            seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
            last = board.move(moves[seed % moves.length].lan);
        }
    }
});

test("tactical positions have distinct legal histories and legal solutions", () => {
    const puzzles = require("./puzzles.json");
    const positions = new Set();
    for (const {moves, best, score, second} of puzzles) {
        const board = new Chess();
        for (const move of moves.split(" ")) board.move(move);
        positions.add(board.fen().split(" ").slice(0,4).join(" "));
        assert.ok(score - second >= 85);
        assert.equal(board.move(best).lan, best);
    }
    assert.equal(positions.size, puzzles.length);
});

test("the referee scores from the candidate's side and exports replayable PGN", async () => {
    const scripted = move => ({ newGame: async () => {}, move: async () => move });
    const opening = ["Fool's mate", "f3 e5 g4"];
    for (const color of ["w", "b"]) {
        const game = await play(1, opening, color, 1500, [scripted("d8h4"), scripted("d8h4")], 100, 1);
        assert.equal(game.result, "0-1");
        assert.equal(game.score, color === "w" ? 0 : 1);
        const replay = new Chess();
        replay.loadPgn(game.pgn);
        assert.ok(replay.isCheckmate());
    }
    await assert.rejects(play(1, opening, "b", 1500, [scripted("a1a8"), scripted("a1a8")], 100, 1), /returned a1a8/);
});

test("the referee recognizes repetition", () => {
    const board = new Chess();
    for (let i = 0; i < 2; i++) {
        for (const move of ["Nf3", "Nf6", "Ng1", "Ng8"]) board.move(move);
    }
    assert.equal(termination(board), "threefold repetition");
});

test("adaptive UCI uses the worker pool and resets between games", async () => {
    const engines = players(null, 2);
    const candidate = engines[0];
    try {
        await candidate.command("uci", "uciok");
        assert.match(candidate.id, /adaptive x2/);
        for (const line of ["e4 e5 Nf3", "d4 d5"]) {
            await candidate.newGame(null);
            const board = new Chess();
            const moves = line.split(" ").map(san => board.move(san).lan);
            const reply = await candidate.move(moves, 100);
            assert.ok(board.moves({ verbose: true }).some(m => m.lan === reply));
        }
    } finally {
        engines.forEach(engine => engine.stop());
    }
});

test("both UCI engines return legal moves after castling and en passant", async () => {
    const engines = players(null);
    try {
        await Promise.all(engines.map(e => e.command("uci", "uciok")));
        await assert.rejects(engines[1].newGame(100), /Unsupported/);
        for (const line of ["e4 e5 Nf3 Nc6 Bc4 Bc5 O-O", "e4 a6 e5 d5 exd6", "a4 h5 a5 h4 a6 h3 axb7 hxg2 bxa8=N"]) {
            const board = new Chess();
            const moves = line.split(" ").map(san => board.move(san).lan);
            for (const [i, engine] of engines.entries()) {
                await engine.newGame(i ? 1400 : null);
                const reply = await engine.move(moves, 50);
                assert.ok(board.moves({ verbose: true }).some(m => m.lan === reply));
            }
        }
    } finally {
        engines.forEach(e => e.stop());
    }
});
