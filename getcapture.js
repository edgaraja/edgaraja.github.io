// Preallocated, ply-indexed Move-object pool for capture-only move
// generation. getAllCaptureMoves (the sole caller of every generator in
// this file) is called fresh at EVERY quiescence node (ai.js's
// SearchAllCapture), and its result is used exclusively within that same
// node's own SearchAllCapture call -- SearchAllCapture never stores a
// capture-move reference into the transposition table, the killer-move
// table, or anywhere else that outlives its own invocation (unlike
// chess.js's getAllMoves, which additionally serves the UI move-highlight
// path and ai.js's TT/killer bookkeeping -- pooling there would risk a
// human-facing move or a long-lived TT/killer entry getting silently
// overwritten by a later, unrelated call, so that function is deliberately
// left untouched). That makes every Move object generated here safe to
// reuse across calls, as long as reuse never crosses two calls that could
// be simultaneously in progress on the call stack -- which, same reasoning
// as ai.js's quietsScratchPool, means indexing the pool by ply (not
// resetting a single shared cursor unconditionally): within one
// root-to-current-node call chain, ply increases by exactly one at every
// recursive Search/SearchAllCapture call, so no two active invocations
// ever share a ply, and a slot only gets reused after its previous
// occupant's owning call has already returned.
const moveSlotPools = [];

function getPooledMove(ply, piece, pos, posTo, attPiece, isCastle, castleType, isPromoted, promotedTo, isEnp, enpTo) {
    let pool = moveSlotPools[ply];
    if (!pool) {
        pool = { slots: [], count: 0 };
        moveSlotPools[ply] = pool;
    }
    let slot = pool.slots[pool.count];
    if (!slot) {
        slot = new Move(piece, pos, posTo, attPiece, isCastle, castleType, isPromoted, promotedTo, isEnp, enpTo);
        pool.slots[pool.count] = slot;
    } else {
        slot.piece = piece;
        slot.pos = pos;
        slot.posTo = posTo;
        slot.attPiece = attPiece;
        slot.isCastle = isCastle;
        slot.castleType = castleType;
        slot.isPromoted = isPromoted;
        slot.promotedTo = promotedTo;
        slot.isEnp = isEnp;
        slot.enpTo = enpTo;
        slot.moveScoreGuess = 0;
    }
    pool.count++;
    return slot;
}

// Called once at the top of getAllCaptureMoves, before any of this node's
// captures are generated -- rewinds this ply's slot cursor to the start
// without discarding the underlying objects, so they get overwritten (not
// reallocated) by this call's moves.
function resetMoveSlotPool(ply) {
    const pool = moveSlotPools[ply];
    if (pool) pool.count = 0;
}

// Walk occupied squares in the same order as full generation. Skip empty
// destination sets before creating moves, arrays or checking pins.
function getAllCaptureMoves(WTM, board, lm, WKPos, BKPos, ply, inCheck) {
    resetMoveSlotPool(ply);
    const moves = [];
    const color = WTM ? White : Black, enemy = WTM ? Black : White;
    const king = WTM ? WKPos : BKPos;
    const bb = syncBitboards(board);
    const own = WTM ? bb.white : bb.black, targets = WTM ? bb.black : bb.white;
    const step = WTM ? 8 : -8;
    const ep = pieceType(lm.piece) === Pawn && pieceColor(lm.piece) === enemy &&
        lm.pos - lm.posTo === 2 * step ? lm.posTo + step : -1;
    currentKingInCheck = inCheck ?? isSquareAttacked(board, king, enemy);
    currentPinnedMap = null;

    let lo = own.lo, hi = own.hi;
    while (lo || hi) {
        const from = lo ? bitScanForward32(lo) : 32 + bitScanForward32(hi);
        if (lo) lo &= lo - 1;
        else hi &= hi - 1;
        const type = board[from] & 7;
        if (type === Pawn && (from >> 3) === (WTM ? 6 : 1)) {
            moves.push(...getPawnMoves(from, board[from], color, board, WKPos, BKPos, lm));
            continue;
        }
        const attacks = type === Pawn ? PAWN_ATTACKS[color][from] :
            type === Knight ? KNIGHT_ATTACKS[from] :
            type === Bishop ? bishopAttacks(from, bb.all) :
            type === Rook ? rookAttacks(from, bb.all) :
            type === Queen ? queenAttacks(from, bb.all) : KING_ATTACKS[from];
        let destLo = attacks.lo & targets.lo, destHi = attacks.hi & targets.hi;
        if (type === Pawn && ep >= 0 && testBit64(attacks, ep)) {
            if (ep < 32) destLo |= 1 << ep;
            else destHi |= 1 << ep;
        }
        if (!(destLo | destHi)) continue;
        if (!currentKingInCheck && !currentPinnedMap && type !== King) {
            currentPinnedMap = computePinnedPieces(board, king, color);
        }
        const piece = type === King || type === Rook ? board[from] | MOVED_BIT : board[from];
        while (destLo || destHi) {
            const to = destLo ? bitScanForward32(destLo) : 32 + bitScanForward32(destHi);
            if (destLo) destLo &= destLo - 1;
            else destHi &= destHi - 1;
            const isEp = type === Pawn && to === ep;
            const captured = isEp ? lm.posTo : to;
            const move = getPooledMove(ply, piece, from, to, board[captured], false, null,
                false, null, isEp, isEp ? captured : null);
            if (isMoveValid(move, WKPos, BKPos, board)) moves.push(move);
        }
    }
    return moves;
}
