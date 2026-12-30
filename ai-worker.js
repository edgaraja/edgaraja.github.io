// One search per worker. The coordinator advances all root subsets together.
const assetQuery = typeof location === "undefined" ? "" : location.search;
importScripts(...["chess.js", "bitboard.js", "ai.js", "getcapture.js"].map(file => file + assetQuery));

let iteration = null;

function advance(message) {
    const result = iteration.next(message);
    if (result.done) {
        iteration = null;
        postMessage({ type: "done", nodes: lastSearchNodes });
    } else {
        postMessage({ type: "depth", ...result.value });
    }
}

// A completed prediction may already contain the best reply to the
// human's move. Only use exact entries from a sufficiently deep search.
function predictedReply(info) {
    if (info.depth < 5) return null;
    const child = moveToBoard(info.move, boardPosition);
    if (info.replyKey !== undefined) {
        if (!info.replyKey) return null;
        const king = (info.move.piece & 7) === King;
        return getAllMoves(!whiteToMove, child, info.move,
            king && whiteToMove ? info.move.posTo : WhiteKingPos,
            king && !whiteToMove ? info.move.posTo : BlackKingPos)
            .find(m => rootMoveKey(m) === info.replyKey) || null;
    }
    const hash = computeHash(child, !whiteToMove, info.move);
    const entry = transpositionTable[hash & TT_MASK];
    if (!entry || entry[0] !== hash || entry[1] < info.depth - 1 || entry[3] !== TT_EXACT) return null;
    return entry[4];
}

onmessage = function ({ data }) {
    if (data.type === "continue") return advance(data);
    if (data.type === "stop") {
        iteration = null;
        return;
    }

    // A new game or an unrelated replay must start with a cold table.
    globalThis.searchExchange = data.exchange;
    data.reuse = !!data.rootMoveSubset && positionHistory.size > 0 &&
        data.positionHistory.size > positionHistory.size &&
        [...positionHistory].every(([key,n]) => data.positionHistory.get(key) >= n);
    boardPosition = data.boardPosition;
    whiteToMove = data.whiteToMove;
    lastMove = data.lastMove;
    WhiteKingPos = data.WhiteKingPos;
    BlackKingPos = data.BlackKingPos;
    pieceCount = data.pieceCount;
    positionHistory = data.positionHistory;

    if (data.rootMoveSubset) {
        iteration = searchIterations({ ...data, coordinated: true });
        advance();
    } else {
        for (const info of searchIterations(data)) {
            postMessage({ type: "progress", ...info, comparisonId: data.comparisonId, reply: predictedReply(info) });
        }
    }
};
