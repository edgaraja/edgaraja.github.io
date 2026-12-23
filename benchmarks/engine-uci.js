// Minimal UCI adapter for startpos + moves and fixed or adaptive search.
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const readline = require("node:readline");

const root = process.argv[2] || path.join(__dirname, "..");
const workers = require.main === module ? Number(process.argv[3] || 0) : 0;
const fixedPool = workers && process.argv[4] === "fixed";
for (const file of ["chess.js", "bitboard.js", "ai.js", "getcapture.js"]) {
    vm.runInThisContext(fs.readFileSync(path.join(root, file), "utf8"), { filename: file });
}

let played = [];
const initialMove = lastMove;

function reset() {
    played = [];
    boardPosition = new Uint8Array(64);
    pieceCount = 0;
    generatePieces(defaultFEN);
    whiteToMove = true;
    lastMove = initialMove;
    positionHistory.clear();
    positionHistory.set(computeHash(boardPosition, true, lastMove), 1);
    transpositionTable.fill(null);
    if (typeof evalBoards !== "undefined") evalBoards.fill(0);
    if (typeof pawnCache !== "undefined") pawnCache.fill(null);
    if (workers) {
        for (const worker of aiWorkerPool) worker.postMessage({ type: "newGame" });
    }
}

function uci(move) {
    const promotion = move.isPromoted ? "  nbrq"[move.promotedTo & 7] : "";
    return sqName(move.pos) + sqName(move.posTo) + promotion;
}

function position(moves) {
    if (played.some((m, i) => moves[i] !== m)) reset();
    for (const notation of moves.slice(played.length)) {
        const legal = getAllMoves(whiteToMove, boardPosition, lastMove, WhiteKingPos, BlackKingPos);
        const move = legal.find(m => uci(m) === notation);
        if (!move) throw Error("Engine cannot replay " + notation + " after " + played.join(" "));
        boardPosition = moveToBoard(move, boardPosition);
        if ((move.piece & 7) === King) {
            if (whiteToMove) WhiteKingPos = move.posTo;
            else BlackKingPos = move.posTo;
        }
        if (move.attPiece || move.isEnp) pieceCount--;
        whiteToMove = !whiteToMove;
        lastMove = move;
        const key = computeHash(boardPosition, whiteToMove, lastMove);
        positionHistory.set(key, (positionHistory.get(key) || 0) + 1);
        played.push(notation);
    }
}

async function main() {
    if (workers) {
        await require("./worker-pool").startWorkers(root, workers);
        getBookMove = () => null;
    }
    reset();
    for await (const line of readline.createInterface({ input: process.stdin })) {
        await command(line);
    }
    process.exit(0);
}

async function command(line) {
    const args = line.trim().split(/\s+/);
    switch (args[0]) {
        case "uci":
            console.log("id name Edgar Chess" + (workers ? (fixedPool ? " fixed x" : " adaptive x") + workers : "") + "\nid author edgaraja\nuciok");
            break;
        case "isready":
            console.log("readyok");
            break;
        case "ucinewgame":
            reset();
            break;
        case "position":
            if (args[1] !== "startpos") throw Error("Expected position startpos");
            position(args.slice(3));
            break;
        case "go": {
            const ms = Number(args[2]);
            if (args[1] !== "movetime" || !(ms > 0)) throw Error("Expected go movetime <ms>");
            if (workers) {
                if (fixedPool) setTimingMode("fixed");
                setThinkTimeMs(ms);
                const result = await requestAiMove();
                console.log("info depth " + result.lastSearchDepth + " nodes " + result.lastSearchNodes);
                console.log("bestmove " + (result.move ? uci(result.move) : "0000"));
                break;
            }
            const deadline = Date.now() + ms;
            const best = playAi2({ skipBook: true, deadline, hardDeadline: deadline, shortClock: true });
            console.log("info depth " + lastSearchDepth + " nodes " + lastSearchNodes);
            console.log("bestmove " + (best ? uci(best) : "0000"));
            break;
        }
        case "quit":
            process.exit(0);
    }
}

if (require.main === module) {
    main().catch(error => { console.error(error); process.exit(1); });
} else {
    module.exports = function timedSearch(moves, ms) {
        reset();
        position(moves);
        const start = performance.now();
        const deadline = Date.now() + ms;
        const move = playAi2({ skipBook: true, deadline, hardDeadline: deadline, shortClock: true });
        return { elapsed: performance.now() - start, nodes: lastSearchNodes,
            depth: lastSearchDepth, move: uci(move) };
    };
}
