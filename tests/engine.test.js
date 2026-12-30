const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

// Separate scripts match the page and worker loading order.
function createEngine(page = false, search = "") {
    const engine = vm.createContext({ assert, console, setTimeout });
    for (const file of ["chess.js", "bitboard.js", "ai.js", "getcapture.js"]) {
        // Supply a minimal page after skipping chess.js's visual setup.
        if (page && file === "ai.js") {
            engine.document = {};
            engine.window = { location: { search } };
            engine.URLSearchParams = URLSearchParams;
        }
        vm.runInContext(fs.readFileSync(path.join(__dirname, "..", file), "utf8"), engine, { filename: file });
    }
    return engine;
}
const engine = createEngine();

test("the opening position is recorded before the first turn", () => {
    vm.runInContext(`
        assert.equal(positionHistory.size, 1);
        assert.equal(positionHistory.get(computeHash(boardPosition, true, lastMove)), 1);
    `, createEngine(true));
});

test("checkmate takes precedence on the hundredth half-move", () => {
    return vm.runInContext(`
        (async () => {
            document.getElementById = () => ({ getAttribute() {}, classList: { add() {} } });
            removeShowedMove2 = showPiece = renderMoveHistory = () => {};
            let outcome, result;
            showGameOver = (message, score) => { outcome = message; result = score; };
            boardPosition.fill(0);
            pieceCount = 0;
            generatePieces("7k/8/5KQ1/8/8/8/8/8");
            halfMoveClock = 99;
            const mate = getMoves(46, boardPosition[46]).find(move => move.posTo === 54);
            await movePiece(mate);
            assert.match(outcome, /^Checkmate/);
            assert.equal(halfMoveClock, 100);
            assert.equal(result, "1-0");
        })()
    `, createEngine(true));
});

test("Copy PGN saves the full game and offers manual copying on denial", async () => {
    const page = createEngine(true);
    const buttons = [];
    page.document.body = { appendChild() {} };
    page.document.createElement = tag => {
        const element = { appendChild() {}, addEventListener(event, fn) { this[event] = fn; } };
        if (tag === "textarea") Object.assign(element, { setAttribute() {}, select() { fallback = this.value; } });
        if (tag === "button") buttons.push(element);
        return element;
    };
    let copied, fallback;
    page.navigator = { clipboard: { async writeText(value) { copied = value; } } };
    vm.runInContext(`
        moveHistorySAN.push("f3", "e5", "g4", "Qh4#");
        showGameOver("Checkmate", "0-1");
    `, page);
    const copy = buttons.find(button => button.textContent === "Copy PGN");
    await copy.click();
    assert.ok(copied.endsWith('[Result "0-1"]\n\n1. f3 e5 2. g4 Qh4# 0-1'));
    assert.equal(copy.textContent, "PGN copied!");
    page.navigator.clipboard.writeText = async () => { throw Error("Denied"); };
    await copy.click();
    assert.equal(fallback, copied);
});

function check(name, source) {
    test(name, () => vm.runInContext("(() => {" + source + "})()", engine));
}

test("the default clock starts at one second and allows a two-second extension limit", () => {
    vm.runInContext(`
        assert.equal(AI_BASE_TIME_MS, 1000);
        assert.equal(AI_MAX_TIME_MS, 2000);
        setThinkTimeMs(375);
        assert.equal(AI_BASE_TIME_MS, 375);
        assert.equal(AI_MAX_TIME_MS, 750);
    `, createEngine());
});

check("the adaptive clock requires stable scores and honors the maximum budget", `
    const a = { pos: 1, posTo: 18 }, b = { pos: 6, posTo: 21 };
    const history = [
        { move: a, depth: 4, elapsed: 120, score: 0.1 },
        { move: a, depth: 5, elapsed: 300, score: 0.2 },
        { move: a, depth: 6, elapsed: 800, score: 0.1 }
    ];
    const decide = prediction => searchTiming(history, 3000, 6000, prediction);
    assert.equal(decide().stop, "stable");
    history[2].elapsed = 450;
    assert.equal(decide().deadline, 3000);
    assert.equal(decide({ reply: a, depth: 7, score: 0.2 }).stop, "prediction confirmed");
    assert.equal(decide({ reply: b, depth: 7, score: 0.2 }).deadline, 3000);
    history[2].elapsed = 1250;
    history[2].score = -1.1;
    assert.equal(decide().deadline, 6000);
    history[2].elapsed = 6000;
    assert.equal(decide().stop, "limit");
    history[2].score = -MATE_SCORE + 3;
    assert.equal(decide().stop, "mate");
`);

test("fixed timing skips the book, ignores stability and never extends", () => {
    return vm.runInContext(`
        (async () => {
            assert.equal(adaptiveTiming, false);
            assert.equal(AI_MAX_TIME_MS, 600);
            setThinkTimeMs(1000);
            assert.equal(AI_MAX_TIME_MS, 1000);
            let now = 0;
            Date.now = () => now;
            const book = {};
            getBookMove = () => book;
            aiWorkerPool = [{
                postMessage(message) {
                    if (message.type === "stop") return;
                    assert.equal(message.deadline, 1000);
                    if (!message.type) {
                        this.move = message.rootMoveSubset[0];
                        assert.equal(message.hardDeadline, 1000);
                    }
                    now += 100;
                    this.onmessage({data:{type:"depth",depth:now/100,move:this.move,score:0,nodes:now}});
                }
            }];
            const result = await requestAiMove();
            assert.equal(result.lastSearchTimeMs,1000);
            assert.equal(result.lastSearchDepth,10);
            setTimingMode("adaptive");
            assert.equal(AI_MAX_TIME_MS,2000);
            assert.equal((await requestAiMove()).move,book);
        })()
    `, createEngine(true, "?timing=fixed&ms=600"));
});

test("independent searches cover every root and keep the deepest completed result", () => {
    return vm.runInContext(`
        (async () => {
            setTimingMode("fixed");
            const legal = getAllMoves(true, boardPosition, lastMove, WhiteKingPos, BlackKingPos);
            const stops = [];
            aiWorkerPool = [0, 1, 2].map(i => ({
                depth: 0,
                postMessage(message) {
                    if (message.type === "stop") { stops.push(i); return; }
                    if (!message.type) {
                        assert.equal(message.rootMoveSubset.length, legal.length);
                        assert.equal(message.lane, i);
                    }
                    const depth = ++this.depth;
                    const data = depth > (i===1 ? 4 : 2)
                        ? {type:"done",nodes:depth*100}
                        : {type:"depth",depth,nodes:100*depth,score:i,move:legal[i===1 ? 1 : 0]};
                    this.onmessage({data});
                }
            }));
            const result = await requestAiMove();
            assert.equal(result.move,legal[1]);
            assert.equal(result.lastSearchDepth,4);
            assert.equal(result.lastSearchNodes,1100);
            assert.deepEqual(stops.sort(),[0,1,2]);
        })()
    `, createEngine());
});

test("balancing transfers one alternative without dropping the principal move", () => {
    vm.runInContext(`
        const moves = getAllMoves(true,boardPosition,lastMove,WhiteKingPos,BlackKingPos);
        const sets = [moves.slice(0,4),moves.slice(4)];
        const ticks = [6000,2500].map((nodes,i)=>({
            depth:6,nodes,canRebalance:true,move:sets[i].at(-1),
            // Measured nodes per root move decide which alternative to transfer.
            costs:sets[i].flatMap(m=>[rootMoveKey(m),nodes/sets[i].length])
        }));
        assert.equal(balanceRootMoves(sets,ticks,[4500,1000]),false);
        assert.equal(balanceRootMoves(sets,ticks,[1000,2000]),true);
        assert.equal(sets[0].length,3);
        assert.ok(sets[0].includes(ticks[0].move));
        assert.deepEqual(new Set(sets.flat()),new Set(moves));
        assert.equal(sets.flat().length,moves.length);
    `,createEngine());
});

test("workers retry an unconfirmed bound and discard it on timeout", () => {
    return vm.runInContext(`
        (async () => {
            getBookMove = () => null;
            for (const white of [true, false]) for (const outcome of ["hold", "fall", "interrupt"]) {
                whiteToMove = white;
                const sign = white ? 1 : -1;
                let retries = 0;
                aiWorkerPool = [0, 1].map(i => ({
                    depth: 0,
                    postMessage(message) {
                        if (message.type === "stop") return;
                        if (!message.type) this.move = message.rootMoveSubset[0];
                        if (!message.retry) this.depth++;
                        const depth = this.depth;
                        const send = data => this.onmessage({ data: { type: "depth", depth, nodes: 10, ...data } });
                        if (depth > 4) return send({ type: "done" });
                        if (depth < 4) return send({ move: this.move, score: sign * (i ? 0 : 1) });
                        if (!i) {
                            assert.equal(message.floor, null);
                            return send({ move: this.move, score: sign * (outcome === "hold" ? 1 : -2) });
                        }
                        if (!message.retry) {
                            assert.equal(message.floor, 0.65);
                            return send({ upper: message.floor });
                        }
                        retries++;
                        return send(outcome === "interrupt" ? { type: "done" } : { move: this.move, score: 0 });
                    }
                }));
                const result = await requestAiMove();
                assert.equal(result.move, aiWorkerPool[outcome === "fall" ? 1 : 0].move);
                assert.equal(result.lastSearchDepth, outcome === "interrupt" ? 3 : 4);
                assert.equal(retries, outcome === "hold" ? 0 : 1);
            }
        })()
    `, createEngine());
});

check("a worker reopens its current depth after a failed floor probe", `
    loadPosition(defaultFEN);
    const rootMoveSubset = getAllMoves(true, boardPosition, lastMove, WhiteKingPos, BlackKingPos).slice(0,2);
    const search = searchIterations({ rootMoveSubset, coordinated: true, maxDepth: 4,
        deadline: Infinity, hardDeadline: Infinity });
    for (let i = 1; i <= 3; i++) assert.equal(search.next().value.depth, i);
    const bound = search.next({ deadline: Infinity, floor: 50 }).value;
    assert.equal(bound.upper, 50);
    assert.equal(bound.move, undefined);
    const exact = search.next({ deadline: Infinity, retry: true }).value;
    assert.equal(exact.depth, 4);
    assert.ok(exact.nodes > bound.nodes);
    assert.ok(exact.move && exact.score < bound.upper);
    assert.ok(search.next().done);
`);

test("the pool uses only common depths and counts work from interrupted iterations", () => {
    return vm.runInContext(`
        (async () => {
            getBookMove = () => null;
            whiteToMove = false;
            const messages = [[], []];
            aiWorkerPool = messages.map((sent, i) => ({
                postMessage(data) {
                    sent.push(data.type || "start");
                    if (!data.type) {
                        this.move = data.rootMoveSubset[0];
                        this.onmessage({data: { type: "depth", move: this.move, depth: 1, score: -i, nodes: 10 }});
                    } else if (data.type === "continue") {
                        this.onmessage({data: i ? { type: "done", nodes: 20 } :
                            {type: "depth", depth: 2, move: this.move, score: -9, nodes: 30}});
                    }
                }
            }));
            const result = await requestAiMove();
            assert.equal(result.move, aiWorkerPool[1].move);
            assert.equal(result.lastSearchScore, -1);
            assert.equal(result.lastSearchDepth, 1);
            assert.equal(result.lastSearchNodes, 50);
            for (const sent of messages) assert.deepEqual(sent, ["start", "continue", "stop"]);
        })()
    `, createEngine());
});

check("resuming a worker keeps cumulative nodes and completed depth", `
    const rootMoveSubset = getAllMoves(true, boardPosition, lastMove, WhiteKingPos, BlackKingPos);
    const search = searchIterations({ rootMoveSubset, coordinated: true, maxDepth: 3,
        deadline: Infinity, hardDeadline: Infinity });
    const first = search.next().value;
    const second = search.next(Infinity).value;
    assert.equal(first.depth, 1);
    assert.equal(second.depth, 2);
    assert.ok(second.nodes > first.nodes);
    assert.ok(search.next(0).done);
    assert.equal(lastSearchDepth, 2);
    assert.equal(lastSearchNodes, second.nodes);
`);
vm.runInContext(`
    function loadPosition(fen) {
        boardPosition.fill(0);
        pieceCount = 0;
        generatePieces(fen);
    }
`, engine);

check("the Reti book contests the center after the double fianchetto setup", `
    loadPosition(defaultFEN);
    let board = boardPosition, lm = lastMove, white = true;
    for (const uci of ["g1f3", "d7d5", "g2g3", "g7g6"]) {
        lm = getAllMoves(white, board, lm, 4, 60).find(m => sqName(m.pos) + sqName(m.posTo) === uci);
        board = moveToBoard(lm, board);
        white = !white;
    }
    const move = getBookMove(board, true, lm, 4, 60);
    assert.equal(sqName(move.pos) + sqName(move.posTo), "d2d4");
`);

check("forcing pawn pushes attack either color without wrapping files", `
    const push = (to, white) => pawnThreat({piece: Pawn | (white ? White : Black),
        posTo: sqFromAlgebraic(to)}, boardPosition, white);
    loadPosition("6k1/8/4q3/8/3P4/8/8/6K1");
    assert.ok(push("d5", true));
    assert.ok(!push("a5", true));
    loadPosition("6k1/8/8/3p4/8/2N5/8/6K1");
    assert.ok(push("d4", false));
    loadPosition("6k1/8/8/7q/P7/8/8/6K1");
    assert.ok(!push("a5", true));
`);

check("the pruning filter preserves checks including discoveries and special moves", `
    for (const fen of [
        "4k3/8/8/8/8/8/4N3/K3R3",
        "5k2/8/8/8/8/8/8/4K2R",
        "7k/3P4/8/8/8/8/8/4K3",
        "4k3/8/8/2B5/6Q1/8/8/4K3"
    ]) {
        loadPosition(fen);
        let checks = 0;
        for (const move of getAllMoves(true, boardPosition, lastMove, WhiteKingPos, BlackKingPos)) {
            if (isSquareAttacked(moveToBoard(move, boardPosition), BlackKingPos, White)) {
                assert.ok(mayGiveCheck(move, BlackKingPos));
                checks++;
            }
        }
        assert.ok(checks > 0);
    }
    assert.ok(mayGiveCheck({isEnp: true}, 60));
`);

check("sliding tables match independent rays for every blocker combination", `
    for (const [attacks, dirs] of [
        [rookAttacks, [[1,0],[-1,0],[0,1],[0,-1]]],
        [bishopAttacks, [[1,1],[-1,-1],[1,-1],[-1,1]]],
    ]) {
        for (let sq = 0; sq < 64; sq++) {
            const rays = dirs.map(([df, dr]) => {
                const path = [];
                let f = (sq & 7) + df, r = (sq >> 3) + dr;
                for (; f >= 0 && f < 8 && r >= 0 && r < 8; f += df, r += dr) path.push(f + 8*r);
                return path;
            });
            const relevant = rays.flatMap(ray => ray.slice(0,-1));
            for (let bits = 0; bits < 1 << relevant.length; bits++) {
                const occ = squareBit(sq);
                for (let i = 0; i < relevant.length; i++) {
                    if (bits & (1 << i)) {
                        const to = relevant[i];
                        occ[to < 32 ? "lo" : "hi"] |= 1 << to;
                    }
                }
                const expected = bb64(0, 0);
                for (const ray of rays) for (const to of ray) {
                    expected[to < 32 ? "lo" : "hi"] |= 1 << to;
                    if (testBit64(occ, to)) break;
                }
                assert.ok(equals64(attacks(sq, occ), expected));
            }
        }
    }
`);

check("legal move counts", `
    for (const [fen, depth, expected] of [
        [defaultFEN, 4, 197281],
        ["r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R", 3, 97862],
        ["8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8", 3, 2812],
    ]) {
        loadPosition(fen);
        assert.equal(test2(depth, true, boardPosition, lastMove, WhiteKingPos, BlackKingPos), expected);
    }
`);

check("losing castling rights changes the key, moving a knight does not", `
    loadPosition(defaultFEN);
    const start = computeHash(boardPosition, true);
    for (const sq of [0, 4, 7, 56, 60, 63, 1]) {
        boardPosition[sq] |= MOVED_BIT;
        assert.equal(computeHash(boardPosition, true) === start, sq === 1);
        boardPosition[sq] ^= MOVED_BIT;
    }
`);

check("only legal en passant rights count, including after a null move", `
    const lm = {piece: Black | Pawn, pos: 51, posTo: 35};
    for (const [fen, legal] of [
        ["k7/8/8/3pP3/8/8/8/4K3", true],
        ["k3r3/8/8/3pP3/8/8/8/4K3", false],
        ["k7/8/8/3p4/8/8/8/4K3", false],
    ]) {
        loadPosition(fen);
        const key = computeHash(boardPosition, true, lm);
        assert.equal(key !== computeHash(boardPosition, true), legal);
        assert.equal(nullMoveHash(key, boardPosition, true, lm), computeHash(boardPosition, false));
    }
`);

check("incremental keys match full recomputation across special moves", `
    for (const [fen, white, lm] of [
        ["r3k2r/8/8/8/8/8/8/R3K2R", true, lastMove],
        ["r3k2r/8/8/8/8/8/8/R3K2R", false, lastMove],
        ["k7/7P/8/3pP3/8/8/8/4K3", true, {piece: Black | Pawn, pos: 51, posTo: 35}],
        ["k7/8/8/8/3p4/8/4P3/4K3", true, lastMove],
    ]) {
        loadPosition(fen);
        const hash = computeHash(boardPosition, white, lm);
        const rights = rightsHash(boardPosition, white, lm);
        for (const move of getAllMoves(white, boardPosition, lm, WhiteKingPos, BlackKingPos)) {
            const child = moveToBoard(move, boardPosition);
            assert.equal(updateHashForMove(hash, move, rights, child), computeHash(child, !white, move));
        }
    }
`);

check("same-color bishops remain insufficient after promotion", `
    loadPosition("4k3/8/8/8/8/4B3/8/2B1K3");
    assert.equal(checkInsufficientMaterial(), true);
    loadPosition("4k3/8/8/8/8/3B4/8/2B1K3");
    assert.equal(checkInsufficientMaterial(), false);
`);

check("the search horizon distinguishes stalemate, dead material and mate", `
    const cases = [
        ["k7/8/1QK5/8/8/8/8/8", 0],
        ["k7/8/2K5/8/8/8/8/2B5", 0],
        ["k7/1Q6/2K5/8/8/8/8/8", -MATE_SCORE + 1],
    ];
    // The current game has a full board. Test draw detection on the
    // simulated position independently from the game's material count.
    loadPosition(defaultFEN);
    for (const [fen, expected] of cases) {
        loadPosition(fen);
        const board = boardPosition.slice();
        const wk = WhiteKingPos, bk = BlackKingPos;
        loadPosition(defaultFEN);
        board.__liveBB = syncBitboards(board);
        board.__liveEval = computeLiveEval(board);
        for (const depth of [0, 1]) {
            const score = Search(depth, false, board, lastMove, wk, bk, -999999, 999999,
                0, computeHash(board, false, lastMove), 1);
            assert.equal(score, expected, fen);
        }
        assert.equal(SearchAllCapture(false, board, lastMove, wk, bk, -999999, 999999, 1, 0), expected);
    }
`);

check("a third occurrence is a draw at the horizon", `
    loadPosition("k7/8/8/3Q4/8/8/8/7K");
    const hash = computeHash(boardPosition, false, lastMove);
    positionHistory.set(hash, 2);
    try {
        assert.equal(Search(0, false, boardPosition, lastMove, WhiteKingPos, BlackKingPos,
            -999999, 999999, 0, hash, 1), 0);
    } finally {
        positionHistory.clear();
    }
`);

check("an even pawn exchange survives capture ordering and pruning", `
    loadPosition("7k/8/8/3p4/4P3/5P2/8/7K");
    const captures = getAllCaptureMoves(false, boardPosition, lastMove, WhiteKingPos, BlackKingPos, 0);
    assert.equal(captures.length, 1);
    assert.equal(Math.abs(seeCapture(boardPosition, captures[0])), 0);
    assert.ok(sortMoves(captures, boardPosition, White, null)[0].moveScoreGuess >= 0);
`);

check("only the leading passed pawn gets a bonus and the pawn cache tracks both colors", `
    loadPosition("7k/8/8/P7/8/P7/8/7K");
    const a = pawnStructure(syncBitboards(boardPosition));
    assert.deepEqual(a.white.passed, [32]);
    loadPosition("6k1/8/8/P7/8/P7/8/7K");
    assert.equal(pawnStructure(syncBitboards(boardPosition)), a);
    loadPosition("6k1/8/1p6/P7/8/P7/8/7K");
    const b = pawnStructure(syncBitboards(boardPosition));
    assert.deepEqual(b.white.passed, []);
    assert.deepEqual(b.black.passed, []);
    assert.equal(testBit64(b.white.attacks, 41), true);
    assert.equal(testBit64(b.white.attacks, 39), false);
`);

check("pawn endings recognize opposition, rook-pawn draws and reversed colors", `
    const score = white => SearchAllCapture(white, boardPosition, lastMove, WhiteKingPos,
        BlackKingPos, -999999, 999999, 0, 0);
    loadPosition("8/4k3/8/4K3/4P3/8/8/8");
    assert.equal(score(true), 0);
    const loss = score(false);
    assert.ok(loss < -7);
    loadPosition("8/8/8/4p3/4k3/8/4K3/8");
    assert.equal(score(false), 0);
    assert.equal(score(true), loss);
    loadPosition("k7/P7/1K6/8/8/8/8/8");
    assert.equal(score(true), 0);
    assert.equal(score(false), 0);
    loadPosition("k7/P7/1K6/8/8/8/8/7R");
    assert.equal(kpkScore(boardPosition, true, WhiteKingPos, BlackKingPos), null);
`);

check("the square rule requires a clear path and no defending piece", `
    function bonus(fen) {
        loadPosition(fen);
        return passedPawnScore(boardPosition, syncBitboards(boardPosition), White,
            40, WhiteKingPos, BlackKingPos, 0);
    }
    const runaway = bonus("7k/8/P7/8/8/8/8/7K");
    assert.ok(runaway > 250);
    assert.ok(bonus("8/k7/P7/8/8/8/8/7K") < 20);
    assert.ok(bonus("3k4/8/P7/8/8/8/8/7K") < 100);
    assert.ok(bonus("K6k/8/P7/8/8/8/8/8") < 150);
    assert.ok(bonus("7k/7r/P7/8/8/8/8/7K") < 100);
    loadPosition("7k/8/8/8/8/p7/8/7K");
    assert.equal(passedPawnScore(boardPosition, syncBitboards(boardPosition), Black,
        16, BlackKingPos, WhiteKingPos, 0), runaway);
`);

check("coordinated king pressure increases when the defender blocks escape squares", `
    function attack(fen) {
        loadPosition(fen);
        const bb = syncBitboards(boardPosition);
        const p = pawnStructure(bb);
        return positionalScore(boardPosition, bb, White, p.white, p.black,
            WhiteKingPos, BlackKingPos, 1);
    }
    // Both attackers target h7. Black's rooks occupy f8 and g7 without
    // changing either attacker's mobility.
    assert.ok(attack("5rk1/6r1/8/7Q/8/3B4/8/K7") >
        attack("6k1/8/8/7Q/8/3B4/8/K7"));
`);

check("positional bonuses are symmetric under color and rank reversal", `
    const fen = "r5k1/5pp1/4b3/P2p4/3PN3/2B5/5PP1/2R3K1";
    loadPosition(fen);
    const score = Evaluate(true, boardPosition);
    loadPosition(fen.split("/").reverse().join("/").replace(/[a-z]/gi,
        c => c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase()));
    assert.ok(Math.abs(score - Evaluate(false, boardPosition)) < 1e-9);
`);

check("the initiative bonus is independent of color and fades in pawn endings", `
    for (const [fen, expected] of [
        [defaultFEN, 0.18],
        ["k7/8/8/8/3R4/8/8/7K", 0.03],
        ["k7/8/8/8/3P4/8/8/7K", 0],
    ]) {
        loadPosition(fen);
        const board = boardPosition.slice();
        board.__liveEval = computeLiveEval(board);
        for (const white of [true, false]) {
            const hash = computeHash(board, white, lastMove);
            const score = Evaluate(white, board);
            assert.ok(Math.abs(searchEvaluation(white, board, hash) - score - expected) < 1e-9);
            assert.equal(searchEvaluation(white, board, hash), searchEvaluation(white, board));
            assert.equal(cachedEvaluation(white, board, hash), score);
        }
    }
`);

check("the positional evaluation respects color symmetry and live board updates", `
    loadPosition("r1bq1rk1/ppp2ppp/2np1n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1");
    const board = boardPosition.slice();
    board.__liveBB = syncBitboards(board);
    board.__liveEval = computeLiveEval(board);
    for (const move of getAllMoves(true, board, lastMove, WhiteKingPos, BlackKingPos)) {
        const undo = makeMove(move, board);
        try {
            const flipped = new Uint8Array(64);
            for (let i = 0; i < 64; i++) if (board[i]) flipped[i ^ 56] = board[i] ^ COLOR_MASK;
            const score = Evaluate(true, board);
            assert.ok(Math.abs(score - Evaluate(false, flipped)) < 1e-9);
            assert.equal(score, Evaluate(true, board.slice()));
        } finally {
            unmakeMove(undo, board);
        }
    }
`);

check("nested make and undo restore occupancy and piece values across both board halves", `
    loadPosition("r3k2r/ppp2ppp/2n1b3/3p4/4P3/2N1B3/PPP2PPP/R3K2R");
    const board = boardPosition.slice();
    board.__liveBB = syncBitboards(board);
    board.__liveEval = computeLiveEval(board);
    function verify() {
        assert.deepEqual(board.__liveBB, syncBitboards(board.slice()));
        assert.deepEqual(board.__liveEval, computeLiveEval(board));
    }
    function visit(white, lm, wk, bk, depth) {
        for (const move of getAllMoves(white, board, lm, wk, bk)) {
            const undo = makeMove(move, board);
            try {
                verify();
                if (depth > 1) {
                    const king = pieceType(move.piece) === King;
                    visit(!white, move, king && white ? move.posTo : wk,
                        king && !white ? move.posTo : bk, depth - 1);
                }
            } finally {
                unmakeMove(undo, board);
            }
            verify();
        }
    }
    visit(true, lastMove, WhiteKingPos, BlackKingPos, 2);
`);

check("tactical pawn moves match legal captures and promotions for both sides", `
    for (const [fen, white, lm] of [
        ["1r2k3/P7/8/8/8/8/8/4K3", true, lastMove],
        ["4k3/8/8/8/8/8/7p/4K1R1", false, lastMove],
        ["k7/8/2r5/3Pp3/8/8/8/4K3", true, {piece: Black | Pawn, pos: 52, posTo: 36}],
        ["k7/8/8/8/3Pp3/5R2/8/4K3", false, {piece: White | Pawn, pos: 11, posTo: 27}],
        ["k3r3/8/8/3pP3/8/8/8/4K3", true, {piece: Black | Pawn, pos: 51, posTo: 35}],
    ]) {
        loadPosition(fen);
        const args = [white, boardPosition, lm, WhiteKingPos, BlackKingPos];
        const legal = getAllMoves(...args).filter(m => m.attPiece || m.isPromoted || m.isEnp);
        const tactical = getAllCaptureMoves(...args, 0);
        const key = m => [m.pos, m.posTo, m.promotedTo, m.enpTo].join("/");
        assert.deepEqual(tactical.map(key).sort(), legal.map(key).sort());
        const choices = tactical.filter(m => m.isPromoted && !m.attPiece);
        if (lm === lastMove) {
            assert.equal(choices.length, 4);
            assert.equal(new Set(choices.map(rootMoveKey)).size, 4);
            assert.equal(moveEquals(choices[0], choices[1]), false);
            assert.equal(pieceType(sortMoves(choices, boardPosition, white ? Black : White, null)[0].promotedTo), Queen);
        }
    }
`);

check("quiescence sees a quiet promotion and restores the board", `
    loadPosition("7k/P7/8/8/8/8/8/4K3");
    const board = boardPosition.slice();
    board.__liveBB = syncBitboards(board);
    board.__liveEval = computeLiveEval(board);
    const standPat = Evaluate(true, board);
    const score = SearchAllCapture(true, board, lastMove, WhiteKingPos, BlackKingPos, -999999, 999999, 0, 0);
    assert.ok(score > standPat + 3);
    assert.deepEqual(board.slice(), boardPosition);
    verifyLiveBitboards(board);
    verifyLiveEval(board);
`);

check("exchanges reveal rook batteries and exclude pinned defenders", `
    for (const [fen, expected] of [
        // Rxd5 Rxd5 Rxd5, with the second white rook behind the first.
        ["3r3k/8/8/3p4/8/3R4/8/K2R4", 1],
        ["3r3k/8/8/3p4/8/3R4/8/K7", -4],
        // The e7 knight cannot recapture on d5 while pinned to e8.
        ["4k3/4n3/8/3p4/8/3R4/8/K3R3", 1],
        ["4k3/4n3/8/3p4/8/3R4/8/K7", -4],
    ]) {
        loadPosition(fen);
        const capture = getAllMoves(true, boardPosition, lastMove, WhiteKingPos, BlackKingPos)
            .find(m => m.pos === 19 && m.posTo === 35);
        assert.equal(seeCapture(boardPosition, capture), expected);
    }
`);

check("the quiescence check limit still recognizes mate", `
    loadPosition("7k/6Q1/5K2/8/8/8/8/8");
    const score = SearchAllCapture(false, boardPosition, lastMove, WhiteKingPos, BlackKingPos,
        -999999, 999999, 8, MAX_QUIESCENCE_CHECK_PLIES);
    assert.equal(score, 8 - MATE_SCORE);
`);

check("a forced quiet escape is scored at the quiescence limit", `
    loadPosition("7k/8/5K2/8/8/8/8/7R");
    const board = boardPosition.slice();
    board.__liveBB = syncBitboards(board);
    board.__liveEval = computeLiveEval(board);
    const replies = getAllMoves(false, board, lastMove, WhiteKingPos, BlackKingPos);
    assert.equal(replies.length, 1);
    const undo = makeMove(replies[0], board);
    const expected = Evaluate(false, board);
    unmakeMove(undo, board);
    assert.notEqual(expected, Evaluate(false, board));
    assert.equal(SearchAllCapture(false, board, lastMove, WhiteKingPos, BlackKingPos,
        -999999, 999999, 8, MAX_QUIESCENCE_CHECK_PLIES), expected);
    assert.deepEqual(board.slice(), boardPosition);
    verifyLiveBitboards(board);
    verifyLiveEval(board);
`);

check("quiet history is bounded, reversible and separate for each color", `
    resetSearchState();
    const move = {piece: White | Knight, pos: 18, posTo: 35};
    for (let i = 0; i < 1000; i++) adjustHistory(move, 64);
    assert.ok(historyTable[historyIndex(move)] > 0 && historyTable[historyIndex(move)] <= 1024);
    assert.equal(historyTable[historyIndex({...move, piece: Black | Knight})], 0);
    for (let i = 0; i < 30; i++) adjustHistory(move, -64);
    assert.ok(historyTable[historyIndex(move)] < 0);
    resetSearchState();
`);

check("Qxf7 mate is visible at the horizon despite the adjacent king", `
    // 1.e4 e5 2.Bc4 Nc6 3.Qh5 Nf6. The bishop prevents Kxf7.
    loadPosition("r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR");
    const board = boardPosition.slice();
    board.__liveBB = syncBitboards(board);
    board.__liveEval = computeLiveEval(board);
    const mate = getAllMoves(true, board, lastMove, WhiteKingPos, BlackKingPos)
        .find(m => m.pos === 39 && m.posTo === 53);
    assert.equal(seeCapture(board, mate), 1);
    const score = SearchAllCapture(true, board, lastMove, WhiteKingPos, BlackKingPos, -999999, 999999, 0, 0);
    assert.equal(score, MATE_SCORE - 1);
    assert.deepEqual(board.slice(), boardPosition);
    verifyLiveBitboards(board);
    verifyLiveEval(board);
    // Without the supporting bishop the king really can take the queen.
    loadPosition("r1bqkb1r/pppp1ppp/2n2n2/4p2Q/4P3/8/PPPP1PPP/RNB1K1NR");
    assert.equal(seeCapture(boardPosition, mate), -8);
`);

check("king safety favors castling in the two Italian positions from the match", `
    for (const fen of [
        "r1bqk2r/pppp1pp1/2n2n1p/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQK2R",
        "r1bq1rk1/ppp2ppp/1bnp1n2/4p3/1PB1P3/P1NP1N2/2P2PPP/R1BQK2R",
    ]) {
        loadPosition(fen);
        const moves = getAllMoves(true, boardPosition, lastMove, WhiteKingPos, BlackKingPos);
        const scores = destination => {
            const move = moves.find(m => m.pos === 4 && m.posTo === destination);
            const child = moveToBoard(move, boardPosition);
            child.__liveEval = computeLiveEval(child);
            return [Evaluate(true, child), quickEvaluate(true, child)];
        };
        const castle = scores(6);
        for (const step of [scores(5), scores(12)]) {
            assert.ok(castle[0] > step[0]);
            assert.ok(castle[1] > step[1]);
        }
    }
`);

check("the tactical search finds Black's Qxf2 mate from game 22", `
    loadPosition("r1b1k1nr/pppp1ppp/2N2q2/2b1P3/8/8/PPP2PPP/RNBQKB1R");
    const board = boardPosition.slice();
    board.__liveBB = syncBitboards(board);
    board.__liveEval = computeLiveEval(board);
    const score = SearchAllCapture(false, board, lastMove, WhiteKingPos, BlackKingPos, -999999, 999999, 0, 0);
    assert.equal(score, MATE_SCORE - 1);
    assert.deepEqual(board.slice(), boardPosition);
`);

check("mobility counts both halves of the board and excludes friendly pieces", `
    assert.equal(countBits32(0xffffffff), 32);
    assert.equal(countBits32(0x80000001), 2);
    for (const fen of [defaultFEN, "4k3/8/2n2q2/3B4/3R4/8/8/4K3"]) {
        loadPosition(fen);
        const bb = syncBitboards(boardPosition);
        for (let square = 0; square < 64; square++) {
            for (const mask of [KNIGHT_ATTACKS[square], rookAttacks(square, bb.all), bishopAttacks(square, bb.all)]) {
                let expected = 0;
                forEachBit(mask, sq => { if (pieceColor(boardPosition[sq]) !== White) expected++; });
                assert.equal(mobility(mask, bb.white), expected);
            }
        }
    }
`);

check("the engine chooses a knight promotion for immediate mate", `
    loadPosition("8/1P5R/k7/2K5/1B6/8/8/8");
    const best = playAi2({ skipBook: true, maxDepth: 1, deadline: Infinity });
    assert.equal(best.pos, 49);
    assert.equal(best.posTo, 57);
    assert.equal(best.promotedTo, White | Knight);
    assert.ok(lastSearchScore > MATE_THRESHOLD);
`);

check("the cheapest sliding attacker uses the actual piece value", `
    for (const [fen, expected] of [
        ["4k3/8/8/8/3P3q/8/8/4K3", Queen],
        ["4k3/8/5q2/8/3P4/8/8/4K3", Queen],
        ["4k3/8/5q2/8/3P3r/8/8/4K3", Rook],
        ["4k3/8/5b2/8/3P3r/8/8/4K3", Bishop],
    ]) {
        loadPosition(fen);
        assert.equal(squareAttackerType(boardPosition, 27, Black), expected);
    }
`);

check("static evaluation verifies cache hits and handles either side to move", `
    for (const fen of ["4k3/8/8/8/8/8/8/Q3K3", "4k3/8/8/8/8/8/8/R3K3"]) {
        loadPosition(fen);
        for (const white of [true, false]) {
            assert.equal(cachedEvaluation(white, boardPosition, 123), Evaluate(white, boardPosition));
        }
    }
`);

check("a timed search returns a legal move without changing the root board", `
    loadPosition(defaultFEN);
    const before = boardPosition.slice();
    const deadline = Date.now() + 300;
    const best = playAi2({ skipBook: true, deadline, hardDeadline: deadline });
    const moves = getAllMoves(true, boardPosition, lastMove, WhiteKingPos, BlackKingPos);
    assert.ok(moves.some(move => moveEquals(move, best)));
    assert.deepEqual(boardPosition.slice(), before);
`);

check("undo as Black preserves the AI opener and takes back a complete exchange", `
    playAsB = true;
    whiteToMove = false;
    const restore = restoreSnapshot;
    let restored;
    try {
        restoreSnapshot = snapshot => { restored = snapshot; };
        undoStack = ["start"];
        undoMove();
        assert.equal(undoStack.length, 1);
        assert.equal(restored, undefined);
        undoStack.push("after opener", "after reply");
        undoMove();
        assert.equal(restored, "after opener");
        assert.deepEqual(undoStack, ["start"]);
    } finally {
        restoreSnapshot = restore;
        playAsB = false;
        whiteToMove = true;
        undoStack = [];
    }
`);

function stockfishPage(search) {
    const page = createEngine(true, search);
    const commands = [];
    page.clearTimeout = clearTimeout;
    page.Worker = class {
        constructor(file) {
            const child = require("node:child_process").spawn(process.execPath, [path.join(__dirname, "..", file)]);
            this.child = child;
            require("node:readline").createInterface({ input: child.stdout })
                .on("line", data => this.onmessage({ data }));
            child.on("error", error => this.onerror(error));
        }
        postMessage(command) {
            commands.push(command);
            this.child.stdin.write(command + "\n");
        }
        terminate() { this.child.kill(); }
    };
    vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "stockfish-game.js"), "utf8"), page);
    return { page, commands };
}

test("Stockfish Lite plays legal replies with the selected Elo and millisecond budget", async () => {
    const { page, commands } = stockfishPage("?ms=75&opponent=stockfish&elo=1725");
    await vm.runInContext(`
        (async () => {
            document.getElementById = () => ({ getAttribute() {}, classList: { add() {} } });
            removeShowedMove2 = showPiece = renderMoveHistory = () => {};
            removeEventListener = () => {};
            configureMatch(new URLSearchParams(window.location.search));
            const stockfishGame = stockfishPlayers.black;
            const scores = [];
            stockfishGame.comparison = {
                start(ms) { assert.equal(ms, 75); },
                stockfish(score) { scores.push(score); },
                close() {}
            };
            assert.equal(uciMove({pos: 48, posTo: 56, isPromoted: true, promotedTo: White | Knight}), "a7a8n");
            try {
                for (let i = 0; i < 2; i++) {
                    const moves = getAllMoves(true, boardPosition, lastMove, WhiteKingPos, BlackKingPos);
                    await movePiece(i ? moves[0] : moves.find(m => uciMove(m) === "e2e4"));
                    await movePiece(await stockfishGame.search(AI_BASE_TIME_MS));
                }
                assert.equal(stockfishGame.moves.length, 4);
                assert.ok(scores.length > 0 && scores.every(Number.isFinite));
                assert.match(currentPGN("*"), /Stockfish 17.1 Lite .*1725/);
            } finally {
                stockfishGame.close();
            }
        })()
    `, page);
    assert.deepEqual(commands.slice(0, 7), [
        "uci", "setoption name UCI_LimitStrength value true", "setoption name UCI_Elo value 1725",
        "ucinewgame", "isready", "position startpos moves e2e4", "go movetime 75"
    ]);
    assert.equal(commands[7].split(" ").length, 6);
});

test("each player can independently be human, Edgar or Stockfish", () => {
    const { page } = stockfishPage("");
    vm.runInContext(`
        const choices = ["human", "ai", "stockfish"];
        for (const white of choices) for (const black of choices) {
            configureMatch(new URLSearchParams({ white, black, whiteElo: 1320, blackElo: 3190 }));
            assert.equal(playAsW, white === "human");
            assert.equal(playAsB, black === "human");
            assert.equal(stockfishPlayers.white?.elo, white === "stockfish" ? 1320 : undefined);
            assert.equal(stockfishPlayers.black?.elo, black === "stockfish" ? 3190 : undefined);
            assert.equal(undoCount(), playAsW && playAsB ? 1 : 2);
        }
    `, page);
});

test("two Stockfish players use separate ratings and the same move history", async () => {
    const { page, commands } = stockfishPage("?white=stockfish&whiteElo=1500&black=stockfish&blackElo=2200&ms=75");
    await vm.runInContext(`
        (async () => {
            document.getElementById = () => ({ getAttribute() {}, classList: { add() {} } });
            removeShowedMove2 = showPiece = renderMoveHistory = removeEventListener = () => {};
            engineLiveInfoPanel = {};
            configureMatch(new URLSearchParams(window.location.search));
            const { white, black } = stockfishPlayers;
            try {
                await playAiTurn();
                await playAiTurn();
                assert.equal(white.moves.length, 2);
                assert.deepEqual(white.moves, black.moves);
                assert.match(currentPGN("*"), /White "Stockfish.*1500/);
                assert.match(currentPGN("*"), /Black "Stockfish.*2200/);
            } finally {
                white.close();
                black.close();
            }
        })()
    `, page);
    assert.ok(commands.includes("position startpos"));
    assert.deepEqual(commands.filter(c => c.includes("UCI_Elo")), [
        "setoption name UCI_Elo value 1500", "setoption name UCI_Elo value 2200"
    ]);
});

test("comparison uses White's perspective, exact main lines and matching positions", () => {
    const page = createEngine(true);
    vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "stockfish-game.js"), "utf8"), page);
    vm.runInContext(`
        assert.equal(stockfishScore("info depth 7 multipv 1 score cp -45", false), 0.45);
        assert.equal(stockfishScore("info score cp -45", true), -0.45);
        assert.equal(stockfishScore("info multipv 2 score cp 70", false), null);
        assert.equal(stockfishScore("info score cp 20 lowerbound", false), null);
        let receiver, panel;
        globalThis.Worker = class {
            constructor() { receiver = this; }
            postMessage() {}
            terminate() {}
        };
        document.createElement = () => ({
            style: {}, children: [],
            appendChild(child) { this.children.push(child); },
            append(...children) { this.children.push(...children); }
        });
        document.querySelector = () => ({});
        evalBarWrapper = document.createElement();
        const bars = createScoreComparison({ after(element) { panel = element; } });
        moveHistorySAN.push("e4");
        bars.start(100);
        bars.stockfish(stockfishScore("info score mate 3", false));
        assert.equal(panel.children[3].children[0].textContent, "-M3");
        moveHistorySAN.push("e5", "Nf3");
        bars.start(100);
        receiver.onmessage({ data: { comparisonId: 2, score: 0.5 } });
        receiver.onmessage({ data: { comparisonId: 1, score: -2 } });
        assert.equal(panel.children[1].children[0].textContent, "+0.50");
        assert.match(panel.children[0].textContent, /2. Nf3/);
        setEvalBarVisible(false);
        assert.equal(panel.style.display, "none");
        bars.close();
    `, page);
});
