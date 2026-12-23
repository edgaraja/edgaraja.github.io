// Bitboard engine core: 64-bit occupancy/attack bitboards represented as a
// pair of 32-bit integers {lo, hi} (lo = squares 0-31, hi = squares 32-63)
// rather than BigInt — V8 heap-allocates every BigInt, and native int32
// bitwise ops are substantially cheaper. Every bitboard value in this file
// (and everywhere chess.js/getcapture.js touch one) is one of these pairs;
// there is no raw `&`/`|`/`~` on bitboards anywhere outside the and64/or64/
// andNot64/not64 helpers below, since JS operators can't be overloaded for
// plain objects.
//
// Loaded after chess.js (reuses its fileAt/rankAt/diff edge-guard helpers
// and None/Pawn/.../White/Black constants) and before ai.js/getcapture.js.
// Nothing here is wired into the engine yet on its own -- chess.js's
// isSquareAttacked/getAttackedPosition/computePinnedPieces and the per-piece
// move generators call into bbIsSquareAttacked/bbGetAttackedPosition/
// bbComputePinnedPieces/attack tables directly.

function bb64(lo, hi) {
    return { lo: lo | 0, hi: hi | 0 };
}
const ZERO64 = bb64(0, 0);

function and64(a, b) {
    return bb64(a.lo & b.lo, a.hi & b.hi);
}
function or64(a, b) {
    return bb64(a.lo | b.lo, a.hi | b.hi);
}
function xor64(a, b) {
    return bb64(a.lo ^ b.lo, a.hi ^ b.hi);
}
// a & ~b, fused so ~b's intermediate result is never materialized.
function andNot64(a, b) {
    return bb64(a.lo & ~b.lo, a.hi & ~b.hi);
}
// Full complement. Unlike BigInt's `~` (unbounded, -x-1n) this is an exact
// 64-bit complement, since `~` on a Number is already a proper 32-bit
// complement — kept for clarity/tests; hot paths use andNot64 instead so
// they don't allocate the intermediate complement object.
function not64(a) {
    return bb64(~a.lo, ~a.hi);
}
function isZero64(a) {
    return a.lo === 0 && a.hi === 0;
}
function equals64(a, b) {
    return a.lo === b.lo && a.hi === b.hi;
}
function squareBit(sq) {
    return sq < 32 ? bb64(1 << sq, 0) : bb64(0, 1 << (sq - 32));
}
function testBit64(bb, sq) {
    return sq < 32 ? (bb.lo & (1 << sq)) !== 0 : (bb.hi & (1 << (sq - 32))) !== 0;
}
function bitScanForward32(x) {
    // x is a nonzero 32-bit value. `x & -x` isolates the lowest set bit (JS
    // `&`/unary `-` both coerce via ToInt32, so this is safe regardless of
    // x's sign bit).
    return 31 - Math.clz32(x & -x);
}
function bitScanReverse32(x) {
    return 31 - Math.clz32(x);
}
// Forward/reverse bitscan over a {lo, hi} pair. Undefined for a zero
// bitboard -- callers must only invoke these after confirming it's nonzero.
function bitScanForward(bb) {
    if (bb.lo !== 0) return bitScanForward32(bb.lo);
    return 32 + bitScanForward32(bb.hi);
}
function bitScanReverse(bb) {
    if (bb.hi !== 0) return 32 + bitScanReverse32(bb.hi);
    return bitScanReverse32(bb.lo);
}

// Naive O(64) reference implementations, used only by the self-test below to
// validate the fast clz32-based versions above before anything trusts them.
function bitScanForwardNaive(bb) {
    for (let i = 0; i < 64; i++) {
        if (testBit64(bb, i)) return i;
    }
    throw new Error("bitScanForwardNaive: zero input");
}
function bitScanReverseNaive(bb) {
    for (let i = 63; i >= 0; i--) {
        if (testBit64(bb, i)) return i;
    }
    throw new Error("bitScanReverseNaive: zero input");
}

// Iterates set bits of `bb` from lowest to highest square, invoking
// callback(sq) for each. Used by the per-piece move generators to turn a
// destination bitboard into a sequence of Move objects. Works on raw lo/hi
// locals (not clearLowestBit64/{lo,hi} allocation per bit) since a rook can
// have well over a dozen destinations per call.
function forEachBit(bb, callback) {
    let lo = bb.lo;
    while (lo !== 0) {
        callback(bitScanForward32(lo));
        lo &= lo - 1;
    }
    let hi = bb.hi;
    while (hi !== 0) {
        callback(32 + bitScanForward32(hi));
        hi &= hi - 1;
    }
}

// --- Precomputed attack tables -------------------------------------------
// Built by walking offsets/rays with the SAME edge-of-board guards already
// used throughout chess.js (fileAt/rankAt/diff — note chess.js's own naming
// is swapped vs standard chess terms: fileAt(pos) returns the RANK-group
// (floor(pos/8)+1) and rankAt(pos) returns the FILE-group ((pos%8)+1); this
// file just reuses those exact predicates rather than re-deriving wraparound
// conditions independently).

const KNIGHT_OFFSETS = [
    [15, 2, 1], [17, 2, 1], [6, 1, 2], [10, 1, 2],
    [-15, 2, 1], [-17, 2, 1], [-6, 1, 2], [-10, 1, 2],
];

const KNIGHT_ATTACKS = new Array(64).fill(ZERO64);
for (let sq = 0; sq < 64; sq++) {
    let bb = ZERO64;
    for (const [off, fd, rd] of KNIGHT_OFFSETS) {
        const t = sq + off;
        if (t < 0 || t > 63) continue;
        if (diff(fileAt(sq), fileAt(t)) === fd && diff(rankAt(sq), rankAt(t)) === rd) {
            bb = or64(bb, squareBit(t));
        }
    }
    KNIGHT_ATTACKS[sq] = bb;
}

// step, and a guard(sq, target) that must hold for a single step from sq to
// target to be valid (prevents rank/file wraparound) — reused both for the
// single-step KING_ATTACKS table and for building each direction's full ray.
const DIRECTION_STEPS = [
    { step: 8, guard: () => true },
    { step: -8, guard: () => true },
    { step: 1, guard: (sq, t) => fileAt(sq) === fileAt(t) },
    { step: -1, guard: (sq, t) => fileAt(sq) === fileAt(t) },
    { step: 7, guard: (sq, t) => diff(fileAt(sq), fileAt(t)) === 1 },
    { step: -7, guard: (sq, t) => diff(fileAt(sq), fileAt(t)) === 1 },
    { step: 9, guard: (sq, t) => diff(fileAt(sq), fileAt(t)) === 1 },
    { step: -9, guard: (sq, t) => diff(fileAt(sq), fileAt(t)) === 1 },
];

const KING_ATTACKS = new Array(64).fill(ZERO64);
for (let sq = 0; sq < 64; sq++) {
    let bb = ZERO64;
    for (const dir of DIRECTION_STEPS) {
        const t = sq + dir.step;
        if (t < 0 || t > 63) continue;
        if (dir.guard(sq, t)) bb = or64(bb, squareBit(t));
    }
    KING_ATTACKS[sq] = bb;
}

// PAWN_ATTACKS[color][sq] = squares a pawn of `color` standing on `sq`
// attacks (diagonal captures only — pushes have no bitboard-table
// equivalent in this design, see getPawnMoves).
const PAWN_ATTACKS = { [White]: new Array(64).fill(ZERO64), [Black]: new Array(64).fill(ZERO64) };
for (let sq = 0; sq < 64; sq++) {
    let whiteBB = ZERO64;
    if (sq + 7 <= 63 && diff(rankAt(sq), rankAt(sq + 7)) === 1) whiteBB = or64(whiteBB, squareBit(sq + 7));
    if (sq + 9 <= 63 && diff(rankAt(sq), rankAt(sq + 9)) === 1) whiteBB = or64(whiteBB, squareBit(sq + 9));
    PAWN_ATTACKS[White][sq] = whiteBB;

    let blackBB = ZERO64;
    if (sq - 7 >= 0 && diff(rankAt(sq), rankAt(sq - 7)) === 1) blackBB = or64(blackBB, squareBit(sq - 7));
    if (sq - 9 >= 0 && diff(rankAt(sq), rankAt(sq - 9)) === 1) blackBB = or64(blackBB, squareBit(sq - 9));
    PAWN_ATTACKS[Black][sq] = blackBB;
}

// RAY_ATTACKS[step][sq]: every square from sq (exclusive) to the board edge
// in the direction `step`, ignoring occupancy. Indexed by the same 8 step
// values as DIRECTION_STEPS.
const RAY_ATTACKS = {};
for (const dir of DIRECTION_STEPS) {
    const table = new Array(64).fill(ZERO64);
    for (let sq = 0; sq < 64; sq++) {
        let bb = ZERO64;
        let cur = sq;
        for (;;) {
            const next = cur + dir.step;
            if (next < 0 || next > 63) break;
            if (!dir.guard(cur, next)) break;
            bb = or64(bb, squareBit(next));
            cur = next;
        }
        table[sq] = bb;
    }
    RAY_ATTACKS[dir.step] = table;
}

// Each rank, file or diagonal has at most six inner squares. Occupancy
// at the edge never changes its attack set. Splitting at the origin lets
// us reuse 64 entries per line and eliminates per-bit extraction in search.
function buildLines(step) {
    const lines = new Array(64 * 64);
    for (let sq = 0; sq < 64; sq++) {
        for (let key = 0; key < 64; key++) {
            let lo = 0, hi = 0;
            for (const dir of [step, -step]) {
                for (let to = sq + dir; to >= 0 && to < 64; to += dir) {
                    if (!testBit64(RAY_ATTACKS[dir][sq], to)) break;
                    if (to < 32) lo |= 1 << to;
                    else hi |= 1 << (to - 32);
                    const bit = step === 8 ? to >> 3 : to & 7;
                    if ((key << 1) & (1 << bit)) break;
                }
            }
            lines[(sq << 6) + key] = bb64(lo, hi);
        }
    }
    return lines;
}

const RANK_LINES = buildLines(1), FILE_LINES = buildLines(8);
const UP_LINES = buildLines(9), DOWN_LINES = buildLines(7);
const UP_MASK = UP_LINES.filter((_, i) => !(i & 63));
const DOWN_MASK = DOWN_LINES.filter((_, i) => !(i & 63));
const STRAIGHT_MASK = Array.from({ length: 64 }, (_, sq) =>
    or64(RANK_LINES[sq << 6], FILE_LINES[sq << 6]));
const DIAGONAL_MASK = UP_MASK.map((mask, sq) => or64(mask, DOWN_MASK[sq]));

function rookAttacks(sq, occ) {
    const rank = ((sq < 32 ? occ.lo : occ.hi) >>> ((sq & 24) + 1)) & 63;
    const file = sq & 7;
    // Pack one bit per byte into a nibble, dropping ranks one and eight.
    const low = Math.imul((occ.lo >>> file) & 0x01010101, 0x01020408);
    const high = Math.imul((occ.hi >>> file) & 0x01010101, 0x01020408);
    const vertical = ((low >>> 25) & 7) | ((high >>> 21) & 56);
    const base = sq << 6;
    return or64(RANK_LINES[base + rank], FILE_LINES[base + vertical]);
}

function diagonalKey(mask, occ) {
    // Only one square per file belongs to this diagonal.
    let bits = (mask.lo & occ.lo) | (mask.hi & occ.hi);
    bits |= bits >>> 16;
    return ((bits | (bits >>> 8)) >>> 1) & 63;
}

function bishopAttacks(sq, occ) {
    const base = sq << 6;
    return or64(UP_LINES[base + diagonalKey(UP_MASK[sq], occ)],
        DOWN_LINES[base + diagonalKey(DOWN_MASK[sq], occ)]);
}
function queenAttacks(sq, occ) {
    const r = rookAttacks(sq, occ), b = bishopAttacks(sq, occ);
    return bb64(r.lo | b.lo, r.hi | b.hi);
}

// --- Mailbox -> bitboard sync ---------------------------------------------
// One O(64) pass building 12 piece bitboards + white/black/all occupancy
// from a mailbox array, memoized per array object: every move in this
// codebase either (a) clones the mailbox via moveToBoard's `.slice()`,
// producing a brand-new array used for exactly one logical position and
// then discarded (search-tree boards — safe to cache forever), or (b)
// mutates the single persistent `boardPosition` array in place
// (movePiece/generatePieces — must invalidate the cache entry when this
// happens, see invalidateBitboardCache below). Without memoization,
// isSquareAttacked/getAttackedPosition/computePinnedPieces and every
// per-piece move generator each re-synced the same board from scratch —
// up to ~18 redundant O(64) rebuilds per getAllMoves call.
const bbSyncCache = new WeakMap();

function invalidateBitboardCache(boardPos) {
    bbSyncCache.delete(boardPos);
}

// Set to true only by test harnesses. When on, every syncBitboards call that
// takes the __liveBB fast path also rebuilds from scratch and asserts the
// two agree bit-for-bit, at every single query -- the strongest available
// check that makeMove/unmakeMove's incremental XOR maintenance (chess.js)
// never drifts from ground truth. Left off in the real page: zero cost.
let DEBUG_VERIFY_BITBOARDS = false;

const PIECE_TYPES = [Pawn, Knight, Bishop, Rook, Queen, King];

function syncBitboards(boardPos) {
    // Incrementally-maintained state, kept up to date by chess.js's
    // makeMove/unmakeMove (see board.__liveBB). Takes priority over the
    // WeakMap cache below -- O(1), no rebuild -- for any board make/unmake
    // has initialized. Boards produced by moveToBoard's `.slice()` clone (or
    // any other path) never carry this property, so they fall through to the
    // cache/rebuild logic exactly as before.
    if (boardPos.__liveBB) {
        if (DEBUG_VERIFY_BITBOARDS) {
            verifyLiveBitboards(boardPos);
        }
        return boardPos.__liveBB;
    }

    const cached = bbSyncCache.get(boardPos);
    if (cached) return cached;

    const result = rebuildBitboardsFromScratch(boardPos);
    bbSyncCache.set(boardPos, result);
    return result;
}

// The full O(64) mailbox scan, with no caching -- used both by syncBitboards
// on a cold cache and by verifyLiveBitboards, which needs a from-scratch
// ground truth to compare __liveBB against without disturbing bbSyncCache.
function rebuildBitboardsFromScratch(boardPos) {
    // Accumulate as plain numbers first, not {lo,hi} objects — every slot
    // below starts out aliasing the very same object, so OR-ing into it in
    // place (rather than reassigning a fresh one each time) would corrupt
    // shared state across colors/types. Only wrap into real bitboards once,
    // at the end, when each bucket's final value is known.
    const lo = { [White]: {}, [Black]: {} };
    const hi = { [White]: {}, [Black]: {} };
    for (const color of [White, Black]) {
        for (const type of PIECE_TYPES) {
            lo[color][type] = 0;
            hi[color][type] = 0;
        }
    }
    let whiteLo = 0, whiteHi = 0, blackLo = 0, blackHi = 0, allLo = 0, allHi = 0;

    for (let sq = 0; sq < 64; sq++) {
        const p = boardPos[sq];
        const pType = ((p) & 7);
        if (pType === None) continue;
        const pColor = ((p) & 24);
        if (sq < 32) {
            const bit = 1 << sq;
            lo[pColor][pType] |= bit;
            allLo |= bit;
            if (pColor === White) whiteLo |= bit;
            else blackLo |= bit;
        } else {
            const bit = 1 << (sq - 32);
            hi[pColor][pType] |= bit;
            allHi |= bit;
            if (pColor === White) whiteHi |= bit;
            else blackHi |= bit;
        }
    }

    const piece = { [White]: {}, [Black]: {} };
    for (const color of [White, Black]) {
        for (const type of PIECE_TYPES) {
            piece[color][type] = bb64(lo[color][type], hi[color][type]);
        }
    }
    return {
        piece,
        white: bb64(whiteLo, whiteHi),
        black: bb64(blackLo, blackHi),
        all: bb64(allLo, allHi),
    };
}

// Asserts board.__liveBB (incrementally maintained by chess.js's
// makeMove/unmakeMove) exactly matches a from-scratch rebuild. Only ever
// called when DEBUG_VERIFY_BITBOARDS is on (test harnesses).
function verifyLiveBitboards(boardPos) {
    const live = boardPos.__liveBB;
    const truth = rebuildBitboardsFromScratch(boardPos);
    for (const color of [White, Black]) {
        for (const type of PIECE_TYPES) {
            if (!equals64(live.piece[color][type], truth.piece[color][type])) {
                throw new Error(
                    `__liveBB drift: piece[${color}][${type}] live={lo:${live.piece[color][type].lo},hi:${live.piece[color][type].hi}} ` +
                    `truth={lo:${truth.piece[color][type].lo},hi:${truth.piece[color][type].hi}}`
                );
            }
        }
    }
    for (const bucket of ["white", "black", "all"]) {
        if (!equals64(live[bucket], truth[bucket])) {
            throw new Error(
                `__liveBB drift: ${bucket} live={lo:${live[bucket].lo},hi:${live[bucket].hi}} ` +
                `truth={lo:${truth[bucket].lo},hi:${truth[bucket].hi}}`
            );
        }
    }
}

// --- Attack / check / pin queries ------------------------------------------

// Like bbIsSquareAttacked, but reports WHICH piece type is attacking (the
// cheapest one, checked in ascending-value order so it's also usable as a
// rough "what's the cheapest attacker here" query -- e.g. for a per-piece
// hanging-material eval term), or None if nothing attacks the square at
// all. King is checked LAST (rather than bbGetAttackedPosition's pawn/
// knight/king/rook/bishop order) specifically so that a real attacker
// (pawn/knight/bishop/rook/queen) sharing the square with an attacking king
// is never masked by the king -- important for a caller that wants to
// treat "only a lone king attacks this" as a materially different case
// from "a real piece attacks this, and the king happens to also be nearby".
// Search uses the attacker's value to estimate material losses, so check
// for a cheaper bishop or rook before reporting a queen on either ray.
function bbSquareAttackerType(boardPos, square, byColor) {
    const bb = syncBitboards(boardPos);
    if (attackEngine) return attackEngine.attacker(bb, square, byColor);
    const oppositeOfByColor = byColor === White ? Black : White;

    const pawnAtk = PAWN_ATTACKS[oppositeOfByColor][square], pawnBB = bb.piece[byColor][Pawn];
    if ((pawnAtk.lo & pawnBB.lo) !== 0 || (pawnAtk.hi & pawnBB.hi) !== 0) return Pawn;

    const knightAtk = KNIGHT_ATTACKS[square], knightBB = bb.piece[byColor][Knight];
    if ((knightAtk.lo & knightBB.lo) !== 0 || (knightAtk.hi & knightBB.hi) !== 0) return Knight;

    const queen = bb.piece[byColor][Queen];
    const bishop = bb.piece[byColor][Bishop];
    const rook = bb.piece[byColor][Rook];
    const hasQueen = (queen.lo | queen.hi) !== 0;
    let queenAttacks = false;
    if (hasQueen || (bishop.lo | bishop.hi) !== 0) {
        const diagonal = bishopAttacks(square, bb.all);
        if ((diagonal.lo & bishop.lo) | (diagonal.hi & bishop.hi)) return Bishop;
        queenAttacks = ((diagonal.lo & queen.lo) | (diagonal.hi & queen.hi)) !== 0;
    }
    if ((rook.lo | rook.hi) !== 0 || (hasQueen && !queenAttacks)) {
        const straight = rookAttacks(square, bb.all);
        if ((straight.lo & rook.lo) | (straight.hi & rook.hi)) return Rook;
        if ((straight.lo & queen.lo) | (straight.hi & queen.hi)) return Queen;
    }
    if (queenAttacks) return Queen;

    const kingAtk = KING_ATTACKS[square], kingBB = bb.piece[byColor][King];
    if ((kingAtk.lo & kingBB.lo) !== 0 || (kingAtk.hi & kingBB.hi) !== 0) return King;

    return None;
}

// Is `square` attacked by any piece of `byColor` on `boardPos`? Stateless —
// makes no assumption about how boardPos was produced, so callers that pass
// a post-move simulated board (castling-through-check, en-passant
// discovered check) get correct answers automatically.
function bbIsSquareAttacked(boardPos, square, byColor) {
    const bb = syncBitboards(boardPos);
    if (attackEngine) return !!attackEngine.attacker(bb, square, byColor);
    const oppositeOfByColor = byColor === White ? Black : White;

    const knightAtk = KNIGHT_ATTACKS[square], knightBB = bb.piece[byColor][Knight];
    if ((knightAtk.lo & knightBB.lo) !== 0 || (knightAtk.hi & knightBB.hi) !== 0) return true;

    const kingAtk = KING_ATTACKS[square], kingBB = bb.piece[byColor][King];
    if ((kingAtk.lo & kingBB.lo) !== 0 || (kingAtk.hi & kingBB.hi) !== 0) return true;

    const pawnAtk = PAWN_ATTACKS[oppositeOfByColor][square], pawnBB = bb.piece[byColor][Pawn];
    if ((pawnAtk.lo & pawnBB.lo) !== 0 || (pawnAtk.hi & pawnBB.hi) !== 0) return true;

    const rook = bb.piece[byColor][Rook], queen = bb.piece[byColor][Queen];
    const rookQueenLo = rook.lo | queen.lo, rookQueenHi = rook.hi | queen.hi;
    // Most king probes have no aligned slider. Only look up blockers
    // when a rook, bishop or queen actually lies on a relevant ray.
    const straight = STRAIGHT_MASK[square];
    if ((straight.lo & rookQueenLo) | (straight.hi & rookQueenHi)) {
        const rookAtk = rookAttacks(square, bb.all);
        if ((rookAtk.lo & rookQueenLo) | (rookAtk.hi & rookQueenHi)) return true;
    }

    const bishop = bb.piece[byColor][Bishop];
    const bishopQueenLo = bishop.lo | queen.lo, bishopQueenHi = bishop.hi | queen.hi;
    const diagonal = DIAGONAL_MASK[square];
    if ((diagonal.lo & bishopQueenLo) | (diagonal.hi & bishopQueenHi)) {
        const bishopAtk = bishopAttacks(square, bb.all);
        if ((bishopAtk.lo & bishopQueenLo) | (bishopAtk.hi & bishopQueenHi)) return true;
    }

    return false;
}

// Would `kingSquare` be attacked by `byColor` if `move` were applied to
// `boardPos`? Answers the same question isMoveValid's slow path needs
// (chess.js) WITHOUT cloning the mailbox (moveToBoard) or rebuilding all 15
// bitboard buckets from scratch.
//
// Key simplification: the mover's own piece-type bucket (and, for castling,
// the rook's) is always the SAME color as the moving side, i.e. the
// opposite of `byColor` -- so it never affects any of byColor's own
// knight/king/pawn/rook+queen/bishop+queen bitboards, which is all this
// function ever reads for the attack scan. The only piece-type bucket that
// can ever change from byColor's perspective is the captured piece's (a
// capture always removes a byColor piece, never the mover's own color), so
// at most ONE bucket ever needs a one-bit override here -- everything else
// reads the real, already-synced bitboards directly. `all` occupancy still
// needs every touched square accounted for, since sliding attacks depend on
// the full board regardless of whose pieces occupy it.
function bbWouldBeAttackedAfterMove(boardPos, move, kingSquare, byColor) {
    const bb = syncBitboards(boardPos);

    let capturedType = None, capturedSq = -1;
    let overlayAll = xor64(bb.all, squareBit(move.pos));

    if (move.isCastle) {
        const rookFrom = move.castleType === "l" ? move.posTo - 2 : move.posTo + 1;
        const rookTo = move.castleType === "l" ? move.posTo + 1 : move.posTo - 1;
        overlayAll = xor64(overlayAll, squareBit(move.posTo));
        overlayAll = xor64(overlayAll, squareBit(rookFrom));
        overlayAll = xor64(overlayAll, squareBit(rookTo));
    } else if (move.isEnp) {
        capturedType = Pawn;
        capturedSq = move.enpTo;
        overlayAll = xor64(overlayAll, squareBit(move.enpTo));
        overlayAll = xor64(overlayAll, squareBit(move.posTo));
    } else {
        // Normal move or promotion (posTo may or may not be a capture).
        const captured = boardPos[move.posTo];
        if (((captured) & 7) !== None) {
            capturedType = ((captured) & 7);
            capturedSq = move.posTo;
            // `all` at posTo was occupied (captured piece) and stays
            // occupied (mover arrives) -- no net change, skip the toggle.
        } else {
            overlayAll = xor64(overlayAll, squareBit(move.posTo));
        }
    }

    if (attackEngine) return !!attackEngine.attacker(bb, kingSquare, byColor, overlayAll, capturedType, capturedSq);

    function pieceBB(type) {
        const base = bb.piece[byColor][type];
        return type === capturedType ? xor64(base, squareBit(capturedSq)) : base;
    }

    const oppositeOfByColor = byColor === White ? Black : White;
    const knightAtk = KNIGHT_ATTACKS[kingSquare], knightBB = pieceBB(Knight);
    if ((knightAtk.lo & knightBB.lo) !== 0 || (knightAtk.hi & knightBB.hi) !== 0) return true;

    const kingAtk = KING_ATTACKS[kingSquare], kingBB = pieceBB(King);
    if ((kingAtk.lo & kingBB.lo) !== 0 || (kingAtk.hi & kingBB.hi) !== 0) return true;

    const pawnAtk = PAWN_ATTACKS[oppositeOfByColor][kingSquare], pawnBB = pieceBB(Pawn);
    if ((pawnAtk.lo & pawnBB.lo) !== 0 || (pawnAtk.hi & pawnBB.hi) !== 0) return true;

    const rook = pieceBB(Rook), queen = pieceBB(Queen);
    const rookQueenLo = rook.lo | queen.lo, rookQueenHi = rook.hi | queen.hi;
    const rookAtk = rookAttacks(kingSquare, overlayAll);
    if ((rookAtk.lo & rookQueenLo) !== 0 || (rookAtk.hi & rookQueenHi) !== 0) return true;

    const bishop = pieceBB(Bishop);
    const bishopQueenLo = bishop.lo | queen.lo, bishopQueenHi = bishop.hi | queen.hi;
    const bishopAtk = bishopAttacks(kingSquare, overlayAll);
    if ((bishopAtk.lo & bishopQueenLo) !== 0 || (bishopAtk.hi & bishopQueenHi) !== 0) return true;

    return false;
}

// Per-square attacker-type map for all of `color`'s pieces. Only two things
// are ever read from the result elsewhere: `!= None` (boolean "attacked?")
// and, in exactly one place (ai.js's sortMoves, `attackedPos[sq] == Pawn`),
// the specific Pawn marker — so Pawn must win whenever a pawn attacks a
// square; any other attacker type is an arbitrary-but-deterministic
// non-None/non-Pawn marker, which is all downstream code ever depends on.
function bbGetAttackedPosition(boardPos, color) {
    const bb = syncBitboards(boardPos);
    if (attackEngine) return attackEngine.attacks(bb, color);
    const oppositeOfColor = color === White ? Black : White;
    const result = attackedPosition.slice();

    const pawnBB = bb.piece[color][Pawn];
    const knightBB = bb.piece[color][Knight];
    const kingBB = bb.piece[color][King];
    const rook = bb.piece[color][Rook], queen = bb.piece[color][Queen], bishop = bb.piece[color][Bishop];
    const rookQueenLo = rook.lo | queen.lo, rookQueenHi = rook.hi | queen.hi;
    const bishopQueenLo = bishop.lo | queen.lo, bishopQueenHi = bishop.hi | queen.hi;

    for (let sq = 0; sq < 64; sq++) {
        const pawnAtk = PAWN_ATTACKS[oppositeOfColor][sq];
        if ((pawnAtk.lo & pawnBB.lo) !== 0 || (pawnAtk.hi & pawnBB.hi) !== 0) {
            result[sq] = Pawn;
            continue;
        }
        const knightAtk = KNIGHT_ATTACKS[sq];
        if ((knightAtk.lo & knightBB.lo) !== 0 || (knightAtk.hi & knightBB.hi) !== 0) {
            result[sq] = Knight;
            continue;
        }
        const kingAtk = KING_ATTACKS[sq];
        if ((kingAtk.lo & kingBB.lo) !== 0 || (kingAtk.hi & kingBB.hi) !== 0) {
            result[sq] = King;
            continue;
        }
        const rookAtk = rookAttacks(sq, bb.all);
        if ((rookAtk.lo & rookQueenLo) !== 0 || (rookAtk.hi & rookQueenHi) !== 0) {
            result[sq] = Rook;
            continue;
        }
        const bishopAtk = bishopAttacks(sq, bb.all);
        if ((bishopAtk.lo & bishopQueenLo) !== 0 || (bishopAtk.hi & bishopQueenHi) !== 0) {
            result[sq] = Bishop;
            continue;
        }
    }
    return result;
}

// BETWEEN excludes both endpoints. Only sliders aligned with the king
// can pin a piece. A pin requires exactly one intervening friendly unit.
const BETWEEN = Array.from({ length: 64 }, (_, from) => {
    const row = new Array(64);
    for (const step of [1, -1, 8, -8, 7, -7, 9, -9]) {
        const ray = RAY_ATTACKS[step][from];
        forEachBit(ray, to => { row[to] = and64(ray, RAY_ATTACKS[-step][to]); });
    }
    return row;
});
const EMPTY_PINS = new Map();

function bbComputePinnedPieces(board, king, color) {
    const bb = syncBitboards(board);
    if (attackEngine) return attackEngine.pins(bb, king, color);
    const own = color === White ? bb.white : bb.black;
    const enemy = bb.piece[color === White ? Black : White];
    const rook = enemy[Rook], bishop = enemy[Bishop], queen = enemy[Queen];
    const straight = STRAIGHT_MASK[king], diagonal = DIAGONAL_MASK[king];
    let lo = (straight.lo & (rook.lo | queen.lo)) | (diagonal.lo & (bishop.lo | queen.lo));
    let hi = (straight.hi & (rook.hi | queen.hi)) | (diagonal.hi & (bishop.hi | queen.hi));
    let pins;
    while (lo || hi) {
        const sq = lo ? bitScanForward32(lo) : 32 + bitScanForward32(hi);
        if (lo) lo &= lo - 1;
        else hi &= hi - 1;
        const line = BETWEEN[king][sq];
        const a = line.lo & bb.all.lo, b = line.hi & bb.all.hi;
        if (!((a & own.lo) | (b & own.hi))) continue;
        if ((a && b) || (a & (a - 1)) || (b & (b - 1))) continue;
        const pinned = a ? bitScanForward32(a) : 32 + bitScanForward32(b);
        if (!pins) pins = new Map();
        pins.set(pinned, or64(line, squareBit(sq)));
    }
    return pins || EMPTY_PINS;
}

// --- Self-test --------------------------------------------------------------
// Runs once at load, before anything above is trusted. Cross-validates
// against a genuinely independent implementation (plain row/col arithmetic,
// not reusing fileAt/rankAt/diff at all) rather than re-checking the same
// logic against itself.
(function selfTest() {
    function bitsToSet(bb) {
        const s = new Set();
        for (let i = 0; i < 64; i++) if (testBit64(bb, i)) s.add(i);
        return s;
    }
    function setsEqual(a, b) {
        if (a.size !== b.size) return false;
        for (const x of a) if (!b.has(x)) return false;
        return true;
    }
    function fail(msg) {
        throw new Error("bitboard.js self-test failed: " + msg);
    }

    // Bitscan: fast (clz32-based) vs naive, across boundary-crossing patterns.
    for (let i = 0; i < 64; i++) {
        const single = squareBit(i);
        if (bitScanForward(single) !== i) fail("bitScanForward single bit " + i);
        if (bitScanReverse(single) !== i) fail("bitScanReverse single bit " + i);
        if (bitScanForward(single) !== bitScanForwardNaive(single)) fail("bitScanForward vs naive @" + i);
        if (bitScanReverse(single) !== bitScanReverseNaive(single)) fail("bitScanReverse vs naive @" + i);
    }
    for (let i = 0; i < 32; i++) {
        for (let j = 32; j < 64; j++) {
            const bb = or64(squareBit(i), squareBit(j));
            if (bitScanForward(bb) !== i) fail("bitScanForward combined low/high " + i + "/" + j);
            if (bitScanReverse(bb) !== j) fail("bitScanReverse combined low/high " + i + "/" + j);
        }
    }

    // and64/or64/xor64/andNot64/not64/equals64 sanity.
    const a = or64(squareBit(3), squareBit(40));
    const b = or64(squareBit(3), squareBit(50));
    if (!equals64(and64(a, b), squareBit(3))) fail("and64");
    if (!equals64(or64(a, b), or64(squareBit(3), or64(squareBit(40), squareBit(50))))) fail("or64");
    if (!equals64(xor64(a, b), or64(squareBit(40), squareBit(50)))) fail("xor64");
    if (!equals64(andNot64(a, squareBit(40)), squareBit(3))) fail("andNot64");
    if (!isZero64(and64(a, not64(a)))) fail("not64");

    // Attack tables vs an independent row/col-arithmetic reference.
    for (let sq = 0; sq < 64; sq++) {
        const row = sq >> 3;
        const col = sq & 7;

        const knightRef = new Set();
        for (const [dr, dc] of [[1, 2], [1, -2], [-1, 2], [-1, -2], [2, 1], [2, -1], [-2, 1], [-2, -1]]) {
            const r = row + dr, c = col + dc;
            if (r >= 0 && r < 8 && c >= 0 && c < 8) knightRef.add(r * 8 + c);
        }
        if (!setsEqual(bitsToSet(KNIGHT_ATTACKS[sq]), knightRef)) fail("KNIGHT_ATTACKS @" + sq);

        const kingRef = new Set();
        for (let dr = -1; dr <= 1; dr++) {
            for (let dc = -1; dc <= 1; dc++) {
                if (dr === 0 && dc === 0) continue;
                const r = row + dr, c = col + dc;
                if (r >= 0 && r < 8 && c >= 0 && c < 8) kingRef.add(r * 8 + c);
            }
        }
        if (!setsEqual(bitsToSet(KING_ATTACKS[sq]), kingRef)) fail("KING_ATTACKS @" + sq);

        const whitePawnRef = new Set();
        for (const dc of [-1, 1]) {
            const r = row + 1, c = col + dc;
            if (r >= 0 && r < 8 && c >= 0 && c < 8) whitePawnRef.add(r * 8 + c);
        }
        if (!setsEqual(bitsToSet(PAWN_ATTACKS[White][sq]), whitePawnRef)) fail("PAWN_ATTACKS[White] @" + sq);

        const blackPawnRef = new Set();
        for (const dc of [-1, 1]) {
            const r = row - 1, c = col + dc;
            if (r >= 0 && r < 8 && c >= 0 && c < 8) blackPawnRef.add(r * 8 + c);
        }
        if (!setsEqual(bitsToSet(PAWN_ATTACKS[Black][sq]), blackPawnRef)) fail("PAWN_ATTACKS[Black] @" + sq);

        // Rays: walk each of the 8 directions via row/col deltas to the edge.
        const rayDirs = { 8: [1, 0], "-8": [-1, 0], 1: [0, 1], "-1": [0, -1], 7: [1, -1], "-7": [-1, 1], 9: [1, 1], "-9": [-1, -1] };
        for (const step of Object.keys(rayDirs)) {
            const [dr, dc] = rayDirs[step];
            const ref = new Set();
            let r = row + dr, c = col + dc;
            while (r >= 0 && r < 8 && c >= 0 && c < 8) {
                ref.add(r * 8 + c);
                r += dr;
                c += dc;
            }
            if (!setsEqual(bitsToSet(RAY_ATTACKS[Number(step)][sq]), ref)) fail("RAY_ATTACKS[" + step + "] @" + sq);
        }
    }

    // Sliding attacks with blockers: spot-check a handful of occupancies
    // against a direct ray-walk-with-stop reference (independent of raySlide).
    function slideRef(sq, occ, dr, dc) {
        const ref = new Set();
        const row = sq >> 3, col = sq & 7;
        let r = row + dr, c = col + dc;
        while (r >= 0 && r < 8 && c >= 0 && c < 8) {
            const t = r * 8 + c;
            ref.add(t);
            if (testBit64(occ, t)) break;
            r += dr;
            c += dc;
        }
        return ref;
    }
    const sampleOccupancies = [
        ZERO64,
        squareBit(27),
        or64(squareBit(20), squareBit(35)),
        or64(squareBit(0), or64(squareBit(63), squareBit(28))),
        or64(squareBit(8), or64(squareBit(9), or64(squareBit(10), squareBit(11)))), // dense rank
        or64(squareBit(3), or64(squareBit(11), or64(squareBit(19), squareBit(27)))), // dense file
        or64(squareBit(0), or64(squareBit(9), or64(squareBit(18), or64(squareBit(27), or64(squareBit(36), or64(squareBit(45), or64(squareBit(54), squareBit(63)))))))), // full main diagonal
        or64(squareBit(1), or64(squareBit(3), or64(squareBit(5), or64(squareBit(7), or64(squareBit(9), or64(squareBit(11), or64(squareBit(13), squareBit(15)))))))), // dense low half
        or64(squareBit(48), or64(squareBit(50), or64(squareBit(52), or64(squareBit(54), or64(squareBit(56), or64(squareBit(58), or64(squareBit(60), squareBit(62)))))))), // dense high half
    ];
    for (const occ of sampleOccupancies) {
        for (let sq = 0; sq < 64; sq++) {
            let rookRef = new Set();
            for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
                for (const s of slideRef(sq, occ, dr, dc)) rookRef.add(s);
            }
            if (!setsEqual(bitsToSet(rookAttacks(sq, occ)), rookRef)) fail("rookAttacks @" + sq + " occ=" + JSON.stringify(occ));

            let bishopRef = new Set();
            for (const [dr, dc] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
                for (const s of slideRef(sq, occ, dr, dc)) bishopRef.add(s);
            }
            if (!setsEqual(bitsToSet(bishopAttacks(sq, occ)), bishopRef)) fail("bishopAttacks @" + sq + " occ=" + JSON.stringify(occ));
        }
    }
})();

function loadAttackEngine() {
    if (typeof WebAssembly === "undefined") return null;
    // Generated by node wasm/build.js
    const attackBytes = new Uint8Array([0,97,115,109,1,0,0,0,1,94,14,96,3,127,127,127,1,127,96,1,127,1,127,96,2,127,127,0,96,3,127,127,127,0,96,3,127,127,127,1,126,96,5,127,127,127,126,127,1,127,96,4,127,127,127,127,0,96,0,1,124,96,3,127,126,126,1,127,96,2,127,127,1,127,96,7,127,127,127,127,127,127,127,1,127,96,4,127,127,124,127,1,127,96,3,127,127,124,1,127,96,1,127,0,2,11,1,3,101,110,118,3,110,111,119,0,7,3,21,20,2,0,0,3,1,0,4,5,0,6,0,1,8,9,10,11,12,0,13,1,5,3,1,0,80,6,63,11,127,1,65,0,11,127,1,65,0,11,124,1,68,0,0,0,0,0,0,0,0,11,127,1,65,0,11,127,1,65,0,11,127,1,65,0,11,127,1,65,0,11,127,1,65,0,11,127,1,65,0,11,127,1,65,0,11,127,1,65,0,11,7,109,11,10,115,101,97,114,99,104,76,97,110,101,0,1,5,112,101,114,102,116,0,7,3,115,101,101,0,9,4,105,110,105,116,0,10,7,105,116,101,114,97,116,101,0,17,12,105,116,101,114,97,116,101,66,111,117,110,100,0,16,9,112,97,119,110,84,97,98,108,101,0,12,8,97,116,116,97,99,107,101,114,0,18,7,97,116,116,97,99,107,115,0,19,4,112,105,110,115,0,20,6,109,101,109,111,114,121,2,0,10,134,108,20,10,0,32,0,36,9,32,1,36,10,11,185,4,2,17,126,2,127,32,1,65,3,116,34,20,65,128,48,106,41,3,0,32,2,65,3,116,32,0,106,34,21,41,3,112,131,32,2,65,8,71,65,6,116,32,1,106,65,3,116,65,128,36,106,41,3,0,32,21,41,3,72,131,32,20,65,128,44,106,41,3,0,32,21,41,3,80,131,132,132,66,0,82,4,64,65,1,15,11,32,2,65,3,116,32,0,106,41,3,104,33,5,32,0,41,3,128,1,32,0,41,3,192,1,132,34,19,32,1,65,3,116,34,1,65,128,52,106,41,3,0,34,3,131,33,6,32,1,65,128,56,106,41,3,0,34,7,32,19,131,33,8,32,1,65,128,60,106,41,3,0,34,9,32,19,131,33,10,32,1,65,128,64,107,41,3,0,34,11,32,19,131,33,12,32,1,65,128,196,0,106,41,3,0,34,4,32,19,131,33,13,32,1,65,128,200,0,106,41,3,0,34,14,32,19,131,33,15,32,1,65,128,204,0,106,41,3,0,34,16,32,19,131,33,17,32,1,65,128,208,0,106,41,3,0,34,18,32,19,131,33,19,32,6,66,0,82,4,64,32,3,32,6,122,167,65,3,116,65,128,52,106,41,3,0,133,33,3,11,32,2,65,4,106,33,1,32,8,66,0,82,4,126,32,7,65,0,32,8,121,167,107,65,3,116,65,248,59,106,41,3,0,133,5,32,7,11,32,3,132,33,3,32,10,66,0,82,4,126,32,9,32,10,122,167,65,3,116,65,128,60,106,41,3,0,133,5,32,9,11,32,3,132,33,3,32,12,66,0,82,4,126,32,11,65,0,32,12,121,167,107,65,3,116,65,248,195,0,106,41,3,0,133,5,32,11,11,32,3,132,32,5,32,0,65,64,107,32,1,65,3,116,106,41,3,0,132,131,32,13,66,0,82,4,64,32,4,32,13,122,167,65,3,116,65,128,196,0,106,41,3,0,133,33,4,11,32,2,65,3,106,33,1,32,15,66,0,82,4,126,32,14,65,0,32,15,121,167,107,65,3,116,65,248,203,0,106,41,3,0,133,5,32,14,11,32,4,132,33,4,32,17,66,0,82,4,126,32,16,32,17,122,167,65,3,116,65,128,204,0,106,41,3,0,133,5,32,16,11,32,4,132,33,4,32,19,66,0,82,4,126,32,18,65,0,32,19,121,167,107,65,3,116,65,248,211,0,106,41,3,0,133,5,32,18,11,32,4,132,32,5,32,0,65,64,107,32,1,65,3,116,106,41,3,0,132,131,132,66,0,82,11,236,11,2,20,126,6,127,65,0,32,1,107,65,3,116,32,0,106,41,3,128,2,34,8,32,0,65,64,107,32,1,65,3,116,106,41,3,0,34,4,132,33,7,32,4,33,3,32,0,65,128,4,106,33,25,32,0,40,2,132,2,33,27,3,64,32,3,66,0,82,4,64,32,3,122,167,34,24,32,0,106,45,0,0,34,23,65,7,113,33,26,32,3,32,3,66,1,125,131,33,3,32,26,65,1,70,4,126,32,1,65,8,70,34,23,65,6,116,32,24,106,65,3,116,65,128,36,106,41,3,0,66,1,32,27,172,134,66,0,32,27,65,0,78,27,32,8,132,131,33,5,32,7,66,1,65,8,65,120,32,23,27,34,23,32,24,106,34,28,172,134,131,80,4,127,32,2,69,32,28,65,8,72,114,32,28,65,56,78,114,5,65,0,11,4,126,32,5,66,1,32,28,172,134,132,33,5,32,24,65,3,118,65,1,65,6,32,1,65,8,70,27,70,4,126,32,7,66,1,32,23,32,28,106,172,134,131,5,66,1,11,80,4,126,32,5,66,1,32,23,32,28,106,172,134,132,5,32,5,11,5,32,5,11,5,2,126,32,26,65,2,70,4,64,32,24,65,3,116,65,128,44,106,41,3,0,12,1,11,32,26,65,6,70,4,64,32,24,65,3,116,65,128,48,106,41,3,0,12,1,11,32,26,65,3,70,4,64,32,24,65,3,116,34,28,65,128,200,0,106,41,3,0,34,6,32,7,131,33,9,32,28,65,128,204,0,106,41,3,0,34,10,32,7,131,33,11,32,28,65,128,208,0,106,41,3,0,34,12,32,7,131,33,13,32,28,65,128,196,0,106,41,3,0,34,5,32,7,131,34,14,66,0,82,4,64,32,5,32,14,122,167,65,3,116,65,128,196,0,106,41,3,0,133,33,5,11,32,9,66,0,82,4,126,32,6,65,0,32,9,121,167,107,65,3,116,65,248,203,0,106,41,3,0,133,5,32,6,11,32,5,132,33,5,32,11,66,0,82,4,126,32,10,32,11,122,167,65,3,116,65,128,204,0,106,41,3,0,133,5,32,10,11,32,5,132,33,5,32,13,66,0,82,4,126,32,12,65,0,32,13,121,167,107,65,3,116,65,248,211,0,106,41,3,0,133,5,32,12,11,32,5,132,12,1,11,32,26,65,4,70,4,64,32,24,65,3,116,34,28,65,128,56,106,41,3,0,34,6,32,7,131,33,9,32,28,65,128,60,106,41,3,0,34,10,32,7,131,33,11,32,28,65,128,64,107,41,3,0,34,12,32,7,131,33,13,32,28,65,128,52,106,41,3,0,34,5,32,7,131,34,14,66,0,82,4,64,32,5,32,14,122,167,65,3,116,65,128,52,106,41,3,0,133,33,5,11,32,9,66,0,82,4,126,32,6,65,0,32,9,121,167,107,65,3,116,65,248,59,106,41,3,0,133,5,32,6,11,32,5,132,33,5,32,11,66,0,82,4,126,32,10,32,11,122,167,65,3,116,65,128,60,106,41,3,0,133,5,32,10,11,32,5,132,33,5,32,13,66,0,82,4,126,32,12,65,0,32,13,121,167,107,65,3,116,65,248,195,0,106,41,3,0,133,5,32,12,11,32,5,132,12,1,11,32,24,65,3,116,34,28,65,128,200,0,106,41,3,0,34,11,32,7,131,33,17,32,28,65,128,204,0,106,41,3,0,34,12,32,7,131,33,18,32,28,65,128,208,0,106,41,3,0,34,13,32,7,131,33,19,32,28,65,128,52,106,41,3,0,34,5,32,7,131,33,20,32,28,65,128,56,106,41,3,0,34,14,32,7,131,33,21,32,28,65,128,60,106,41,3,0,34,15,32,7,131,33,22,32,28,65,128,64,107,41,3,0,34,16,32,7,131,33,9,32,28,65,128,196,0,106,41,3,0,34,6,32,7,131,34,10,66,0,82,4,64,32,6,32,10,122,167,65,3,116,65,128,196,0,106,41,3,0,133,33,6,11,32,17,66,0,82,4,126,32,11,65,0,32,17,121,167,107,65,3,116,65,248,203,0,106,41,3,0,133,5,32,11,11,32,6,132,33,6,32,18,66,0,82,4,126,32,12,32,18,122,167,65,3,116,65,128,204,0,106,41,3,0,133,5,32,12,11,32,6,132,33,6,32,19,66,0,82,4,126,32,13,65,0,32,19,121,167,107,65,3,116,65,248,211,0,106,41,3,0,133,5,32,13,11,32,6,132,32,20,66,0,82,4,64,32,5,32,20,122,167,65,3,116,65,128,52,106,41,3,0,133,33,5,11,32,21,66,0,82,4,126,32,14,65,0,32,21,121,167,107,65,3,116,65,248,59,106,41,3,0,133,5,32,14,11,32,5,132,33,5,32,22,66,0,82,4,126,32,15,32,22,122,167,65,3,116,65,128,60,106,41,3,0,133,5,32,15,11,32,5,132,33,5,32,9,66,0,82,4,126,32,16,65,0,32,9,121,167,107,65,3,116,65,248,195,0,106,41,3,0,133,5,32,16,11,32,5,132,132,11,32,8,32,4,66,127,133,32,2,27,131,33,5,32,2,69,32,26,65,6,70,113,32,23,32,1,65,6,106,70,113,4,127,32,24,65,4,65,60,32,1,65,8,70,27,70,5,65,0,11,4,127,32,0,32,24,65,24,32,1,107,16,2,5,65,1,11,4,126,32,5,5,32,0,32,24,65,3,106,106,45,0,0,32,1,65,4,106,70,4,126,32,7,66,1,32,24,65,1,106,172,134,66,1,32,24,65,2,106,172,134,132,131,5,66,1,11,80,4,127,32,0,32,24,65,1,106,65,24,32,1,107,16,2,5,65,1,11,69,4,64,32,5,66,1,32,24,65,2,106,172,134,132,33,5,11,32,0,32,24,65,4,107,106,45,0,0,32,1,65,4,106,70,4,126,32,7,66,1,32,24,65,1,107,172,134,66,1,32,24,65,2,107,172,134,132,66,1,32,24,65,3,107,172,134,132,131,5,66,1,11,80,4,127,32,0,32,24,65,1,107,65,24,32,1,107,16,2,5,65,1,11,4,126,32,5,5,32,5,66,1,32,24,65,2,107,172,134,132,11,11,11,33,5,3,64,32,5,66,0,82,4,64,32,24,65,9,116,32,5,122,167,34,23,65,3,116,114,33,28,32,5,32,5,66,1,125,131,33,5,32,26,65,1,70,4,127,32,23,65,8,73,32,23,65,56,79,114,5,65,0,11,4,64,65,5,33,23,3,64,32,23,65,2,78,4,64,32,25,32,23,32,28,114,54,2,0,32,25,65,8,106,33,25,32,23,65,1,107,33,23,12,1,11,11,5,32,25,32,28,54,2,0,32,25,65,8,106,33,25,11,12,1,11,11,12,1,11,11,32,25,11,253,3,2,1,126,3,127,32,0,32,1,106,45,0,0,65,31,113,34,4,4,64,32,0,65,64,107,34,5,32,4,65,3,116,106,34,6,66,1,32,1,172,134,34,3,32,6,41,3,0,133,55,3,0,32,5,32,4,65,24,113,34,5,65,3,116,106,34,6,32,3,32,6,41,3,0,133,55,3,0,32,0,65,128,2,106,32,0,40,2,128,2,32,4,65,6,116,32,1,106,65,2,116,65,128,160,1,106,40,2,0,115,54,2,0,32,0,65,148,2,106,32,0,40,2,148,2,65,127,65,1,32,5,65,8,70,34,5,27,34,6,32,1,65,56,65,0,32,5,27,115,32,4,65,7,113,34,4,65,6,116,106,65,2,116,65,128,128,1,106,34,5,46,1,0,108,106,54,2,0,32,0,65,152,2,106,32,0,40,2,152,2,32,6,32,5,46,1,2,108,106,54,2,0,32,0,32,0,65,156,2,106,40,2,0,32,4,65,5,70,4,127,65,4,5,32,4,65,4,70,4,127,65,2,5,32,4,65,3,70,32,4,65,2,70,114,11,11,107,54,2,156,2,11,32,2,4,64,32,0,65,64,107,34,4,32,2,65,31,113,34,5,65,3,116,106,34,6,66,1,32,1,172,134,34,3,32,6,41,3,0,133,55,3,0,32,4,32,5,65,24,113,65,3,116,106,34,4,32,3,32,4,41,3,0,133,55,3,0,32,0,65,128,2,106,32,0,40,2,128,2,32,5,65,6,116,32,1,106,65,2,116,65,128,160,1,106,40,2,0,115,54,2,0,32,0,65,148,2,106,32,0,40,2,148,2,65,1,65,127,32,2,65,24,113,65,8,70,34,4,27,34,5,32,1,65,56,65,0,32,4,27,115,32,2,65,7,113,34,4,65,6,116,106,65,2,116,65,128,128,1,106,34,6,46,1,0,108,106,54,2,0,32,0,65,152,2,106,32,0,40,2,152,2,32,5,32,6,46,1,2,108,106,54,2,0,32,0,65,156,2,106,40,2,0,33,5,32,0,32,4,65,5,70,4,127,65,4,5,32,4,65,4,70,4,127,65,2,5,32,4,65,3,70,32,4,65,2,70,114,11,11,32,5,106,54,2,156,2,11,32,0,32,1,106,32,2,58,0,0,11,131,1,1,5,127,3,64,32,2,65,2,72,4,64,32,0,32,2,65,56,108,34,3,65,4,106,106,45,0,0,32,2,65,3,116,34,5,65,8,106,34,4,65,6,106,70,4,64,32,0,32,3,106,45,0,0,32,4,65,4,106,70,4,64,32,1,32,5,65,248,210,1,106,40,2,0,115,33,1,11,32,0,32,3,65,7,106,106,45,0,0,32,4,65,4,106,70,4,64,32,1,32,2,65,3,116,65,252,210,1,106,40,2,0,115,33,1,11,11,32,2,65,1,106,33,2,12,1,11,11,32,1,11,232,3,2,7,127,1,126,32,2,65,3,117,65,63,113,33,7,32,2,65,9,117,34,8,32,0,106,45,0,0,34,6,65,7,113,33,9,32,0,65,128,32,106,34,3,32,0,65,140,2,252,10,0,0,32,3,65,148,2,106,32,0,65,148,2,106,65,12,252,10,0,0,32,3,32,8,65,0,16,4,32,9,65,1,70,4,127,32,7,32,0,40,2,132,2,70,5,65,0,11,4,64,32,3,32,7,65,8,115,65,0,16,4,11,32,9,65,6,70,4,127,32,7,32,8,107,34,5,65,31,117,34,4,32,4,32,5,106,115,65,2,70,5,65,0,11,4,64,32,3,32,8,65,3,106,32,8,65,4,107,32,7,32,8,74,27,65,0,16,4,32,3,32,7,32,8,106,65,1,117,32,1,65,36,114,16,4,11,32,3,32,7,32,2,65,7,113,34,2,32,1,65,32,114,114,32,6,65,32,114,32,2,27,16,4,32,3,32,1,65,3,116,32,3,106,41,3,112,122,167,65,24,32,1,107,16,2,4,64,65,0,15,11,32,3,65,128,2,106,32,3,40,2,128,2,65,168,211,1,40,2,0,115,32,3,16,5,115,32,0,16,5,115,54,2,0,65,127,33,2,32,9,65,1,70,4,127,32,7,32,8,107,34,0,65,31,117,34,4,32,0,32,4,106,115,65,16,70,5,65,0,11,4,64,32,7,32,8,106,65,1,117,34,0,32,1,65,8,70,65,6,116,106,65,3,116,65,128,36,106,41,3,0,65,0,32,1,107,65,3,116,32,3,106,41,3,136,2,131,33,10,3,64,32,10,66,0,82,4,64,2,64,32,10,122,167,33,4,32,10,32,10,66,1,125,131,33,10,32,3,65,128,32,106,34,5,32,3,65,136,2,252,10,0,0,32,5,32,4,65,0,16,4,32,5,32,7,65,0,16,4,32,5,32,0,65,25,32,1,107,16,4,32,5,65,0,32,1,107,65,3,116,32,5,106,41,3,176,2,122,167,32,1,16,2,69,4,64,32,0,33,2,12,1,11,12,2,11,11,11,11,32,3,32,2,54,2,132,2,32,3,32,7,54,2,164,2,65,1,11,92,2,1,126,2,127,32,2,69,4,64,66,1,15,11,32,0,32,1,65,0,16,3,33,5,32,0,65,128,4,106,33,4,3,64,32,4,32,5,72,4,64,32,0,32,1,32,4,40,2,0,16,6,4,64,32,0,65,128,32,106,65,24,32,1,107,32,2,65,1,107,16,7,32,3,124,33,3,11,32,4,65,8,106,33,4,12,1,11,11,32,3,11,150,6,2,18,126,3,127,32,2,65,3,116,34,23,32,0,65,64,107,106,41,3,0,32,3,131,33,20,32,1,65,3,116,34,24,65,128,56,106,41,3,0,34,7,32,3,131,33,8,32,24,65,128,60,106,41,3,0,34,9,32,3,131,33,10,32,24,65,128,64,107,41,3,0,34,11,32,3,131,33,12,32,24,65,128,196,0,106,41,3,0,34,5,32,3,131,33,13,32,24,65,128,200,0,106,41,3,0,34,14,32,3,131,33,15,32,24,65,128,204,0,106,41,3,0,34,16,32,3,131,33,17,32,24,65,128,208,0,106,41,3,0,34,18,32,3,131,33,19,32,24,65,128,48,106,41,3,0,32,0,32,23,106,34,23,41,3,112,131,32,2,65,8,71,65,6,116,32,1,106,65,3,116,65,128,36,106,41,3,0,32,23,41,3,72,131,32,24,65,128,44,106,41,3,0,32,23,41,3,80,131,132,132,32,24,65,128,52,106,41,3,0,34,6,32,3,131,34,22,66,0,82,4,64,32,6,32,22,122,167,65,3,116,65,128,52,106,41,3,0,133,33,6,11,32,2,65,4,106,33,23,32,2,65,5,106,33,24,32,8,66,0,82,4,126,32,7,65,0,32,8,121,167,107,65,3,116,65,248,59,106,41,3,0,133,5,32,7,11,32,6,132,33,6,32,10,66,0,82,4,126,32,9,32,10,122,167,65,3,116,65,128,60,106,41,3,0,133,5,32,9,11,32,6,132,33,6,32,12,66,0,82,4,126,32,11,65,0,32,12,121,167,107,65,3,116,65,248,195,0,106,41,3,0,133,5,32,11,11,32,6,132,32,0,65,64,107,34,25,32,23,65,3,116,106,41,3,0,32,25,32,24,65,3,116,106,41,3,0,132,131,132,32,13,66,0,82,4,64,32,5,32,13,122,167,65,3,116,65,128,196,0,106,41,3,0,133,33,5,11,32,2,65,3,106,33,23,32,15,66,0,82,4,126,32,14,65,0,32,15,121,167,107,65,3,116,65,248,203,0,106,41,3,0,133,5,32,14,11,32,5,132,33,5,32,17,66,0,82,4,126,32,16,32,17,122,167,65,3,116,65,128,204,0,106,41,3,0,133,5,32,16,11,32,5,132,33,5,32,19,66,0,82,4,126,32,18,65,0,32,19,121,167,107,65,3,116,65,248,211,0,106,41,3,0,133,5,32,18,11,32,5,132,32,0,65,64,107,34,25,32,23,65,3,116,106,41,3,0,32,25,32,24,65,3,116,106,41,3,0,132,131,132,32,20,131,34,5,80,4,64,65,0,15,11,65,1,33,23,3,64,32,23,65,6,76,4,64,32,5,32,0,65,64,107,32,2,32,23,106,65,3,116,106,41,3,0,131,34,6,66,0,82,4,64,65,5,32,23,32,23,65,1,70,34,23,4,64,32,1,65,8,72,32,1,65,56,78,114,33,23,11,32,23,27,33,24,32,4,65,190,6,65,0,32,23,27,106,32,0,32,1,65,24,32,2,107,32,3,32,6,66,0,32,6,125,131,66,127,133,131,32,24,65,1,70,4,127,65,228,0,5,32,24,65,2,70,4,127,65,192,2,5,32,24,65,3,70,4,127,65,202,2,5,32,24,65,4,70,4,127,65,244,3,5,32,24,65,5,70,4,127,65,162,7,5,65,160,156,1,65,0,32,24,65,6,70,27,11,11,11,11,11,16,8,107,34,0,65,0,32,0,65,0,78,27,15,11,32,23,65,1,106,33,23,12,1,11,11,65,0,11,233,2,2,3,127,1,126,32,2,65,9,117,34,4,32,0,106,45,0,0,65,7,113,33,3,32,0,41,3,128,1,32,0,41,3,192,1,132,66,126,32,4,172,137,131,33,6,32,2,65,3,117,65,63,113,34,5,32,0,106,45,0,0,65,7,113,34,4,65,1,70,4,127,65,228,0,5,32,4,65,2,70,4,127,65,192,2,5,32,4,65,3,70,4,127,65,202,2,5,32,4,65,4,70,4,127,65,244,3,5,32,4,65,5,70,4,127,65,162,7,5,65,160,156,1,65,0,32,4,65,6,70,27,11,11,11,11,11,33,4,32,3,65,1,70,4,127,32,5,32,0,40,2,132,2,70,5,65,0,11,4,64,32,6,66,126,32,5,65,8,115,172,137,131,33,6,65,228,0,33,4,11,32,2,65,7,113,34,2,4,127,32,4,32,2,34,3,65,1,70,4,127,65,228,0,5,32,3,65,2,70,4,127,65,192,2,5,32,3,65,3,70,4,127,65,202,2,5,32,3,65,4,70,4,127,65,244,3,5,32,3,65,5,70,4,127,65,162,7,5,65,160,156,1,65,0,32,3,65,6,70,27,11,11,11,11,11,65,228,0,107,106,5,32,4,11,32,0,32,5,65,24,32,1,107,32,6,32,3,65,1,70,4,127,65,228,0,5,32,3,65,2,70,4,127,65,192,2,5,32,3,65,3,70,4,127,65,202,2,5,32,3,65,4,70,4,127,65,244,3,5,32,3,65,5,70,4,127,65,162,7,5,65,160,156,1,65,0,32,3,65,6,70,27,11,11,11,11,11,16,8,107,11,165,4,2,4,127,1,126,65,192,128,4,65,0,65,200,1,252,11,0,65,148,130,4,65,0,65,12,252,11,0,3,64,32,4,65,192,0,72,4,64,32,4,65,128,128,4,106,45,0,0,65,31,113,34,5,4,64,32,5,65,3,116,65,192,128,4,106,34,6,66,1,32,4,172,134,34,8,32,6,41,3,0,133,55,3,0,32,5,65,24,113,34,6,65,3,116,65,192,128,4,106,34,7,32,7,41,3,0,32,8,133,55,3,0,65,128,130,4,65,128,130,4,40,2,0,32,5,65,6,116,32,4,106,65,2,116,65,128,160,1,106,40,2,0,115,54,2,0,65,148,130,4,65,148,130,4,40,2,0,65,1,65,127,32,6,65,8,70,34,6,27,34,7,32,4,65,56,65,0,32,6,27,115,32,5,65,7,113,34,5,65,6,116,106,65,2,116,65,128,128,1,106,34,6,46,1,0,108,106,54,2,0,65,152,130,4,65,152,130,4,40,2,0,32,7,32,6,46,1,2,108,106,54,2,0,65,156,130,4,40,2,0,33,6,65,156,130,4,32,5,65,5,70,4,127,65,4,5,32,5,65,4,70,4,127,65,2,5,32,5,65,3,70,32,5,65,2,70,114,11,11,32,6,106,54,2,0,11,32,4,65,1,106,33,4,12,1,11,11,65,128,130,4,40,2,0,65,128,128,4,16,5,115,33,4,65,128,130,4,32,0,65,16,70,4,127,65,168,211,1,40,2,0,5,65,0,11,32,4,115,54,2,0,65,132,130,4,32,1,54,2,0,65,136,130,4,65,128,128,4,54,2,0,65,160,130,4,65,0,54,2,0,65,164,130,4,65,127,54,2,0,65,128,128,30,65,0,65,128,128,1,252,11,0,32,2,36,3,32,3,36,4,65,0,36,5,65,0,36,0,65,0,36,9,65,0,36,10,65,128,128,31,65,0,65,128,128,1,252,11,0,65,0,33,0,3,64,32,0,32,2,72,4,64,32,0,65,2,116,65,224,218,1,106,40,2,0,65,255,255,0,113,65,128,128,31,106,65,1,58,0,0,32,0,65,1,106,33,0,12,1,11,11,65,128,128,2,65,0,65,128,128,1,252,11,0,65,128,128,32,65,0,65,128,128,128,2,252,11,0,65,0,33,0,3,64,32,0,65,224,0,72,4,64,32,0,65,12,116,65,144,130,4,106,65,0,54,2,0,32,0,65,1,106,33,0,12,1,11,11,11,140,8,2,17,126,2,127,32,0,65,3,116,65,128,48,106,41,3,0,34,3,66,1,32,2,172,134,131,66,0,82,4,126,66,1,32,1,172,134,32,3,131,5,66,1,11,80,4,64,65,0,15,11,32,2,65,3,116,65,128,48,106,41,3,0,32,1,65,3,116,65,128,48,106,41,3,0,66,1,32,1,172,134,132,66,1,32,0,172,134,132,66,127,133,131,33,7,65,5,33,20,3,64,32,20,65,4,78,4,64,2,126,32,20,65,2,70,4,64,32,0,65,3,116,65,128,44,106,41,3,0,12,1,11,32,20,65,6,70,4,64,32,0,65,3,116,65,128,48,106,41,3,0,12,1,11,66,1,32,1,172,134,33,13,32,20,65,3,70,4,64,32,0,65,3,116,34,21,65,128,200,0,106,41,3,0,34,4,32,13,131,33,5,32,21,65,128,204,0,106,41,3,0,34,6,32,13,131,33,8,32,21,65,128,208,0,106,41,3,0,34,9,32,13,131,33,10,32,21,65,128,196,0,106,41,3,0,34,3,32,13,131,34,11,66,0,82,4,64,32,3,32,11,122,167,65,3,116,65,128,196,0,106,41,3,0,133,33,3,11,32,5,66,0,82,4,126,32,4,65,0,32,5,121,167,107,65,3,116,65,248,203,0,106,41,3,0,133,5,32,4,11,32,3,132,33,3,32,8,66,0,82,4,126,32,6,32,8,122,167,65,3,116,65,128,204,0,106,41,3,0,133,5,32,6,11,32,3,132,33,3,32,10,66,0,82,4,126,32,9,65,0,32,10,121,167,107,65,3,116,65,248,211,0,106,41,3,0,133,5,32,9,11,32,3,132,12,1,11,32,20,65,4,70,4,64,32,0,65,3,116,34,21,65,128,56,106,41,3,0,34,4,32,13,131,33,5,32,21,65,128,60,106,41,3,0,34,6,32,13,131,33,8,32,21,65,128,64,107,41,3,0,34,9,32,13,131,33,10,32,21,65,128,52,106,41,3,0,34,3,32,13,131,34,11,66,0,82,4,64,32,3,32,11,122,167,65,3,116,65,128,52,106,41,3,0,133,33,3,11,32,5,66,0,82,4,126,32,4,65,0,32,5,121,167,107,65,3,116,65,248,59,106,41,3,0,133,5,32,4,11,32,3,132,33,3,32,8,66,0,82,4,126,32,6,32,8,122,167,65,3,116,65,128,60,106,41,3,0,133,5,32,6,11,32,3,132,33,3,32,10,66,0,82,4,126,32,9,65,0,32,10,121,167,107,65,3,116,65,248,195,0,106,41,3,0,133,5,32,9,11,32,3,132,12,1,11,32,0,65,3,116,34,21,65,128,200,0,106,41,3,0,34,8,32,13,131,33,14,32,21,65,128,204,0,106,41,3,0,34,9,32,13,131,33,15,32,21,65,128,208,0,106,41,3,0,34,10,32,13,131,33,16,32,21,65,128,52,106,41,3,0,34,3,32,13,131,33,17,32,21,65,128,56,106,41,3,0,34,11,32,13,131,33,18,32,21,65,128,60,106,41,3,0,34,12,32,13,131,33,19,32,21,65,128,64,107,41,3,0,34,5,32,13,131,33,6,32,21,65,128,196,0,106,41,3,0,34,4,32,13,131,34,13,66,0,82,4,64,32,4,32,13,122,167,65,3,116,65,128,196,0,106,41,3,0,133,33,4,11,32,14,66,0,82,4,126,32,8,65,0,32,14,121,167,107,65,3,116,65,248,203,0,106,41,3,0,133,5,32,8,11,32,4,132,33,4,32,15,66,0,82,4,126,32,9,32,15,122,167,65,3,116,65,128,204,0,106,41,3,0,133,5,32,9,11,32,4,132,33,4,32,16,66,0,82,4,126,32,10,65,0,32,16,121,167,107,65,3,116,65,248,211,0,106,41,3,0,133,5,32,10,11,32,4,132,32,17,66,0,82,4,64,32,3,32,17,122,167,65,3,116,65,128,52,106,41,3,0,133,33,3,11,32,18,66,0,82,4,126,32,11,65,0,32,18,121,167,107,65,3,116,65,248,59,106,41,3,0,133,5,32,11,11,32,3,132,33,3,32,19,66,0,82,4,126,32,12,32,19,122,167,65,3,116,65,128,60,106,41,3,0,133,5,32,12,11,32,3,132,33,3,32,6,66,0,82,4,126,32,5,65,0,32,6,121,167,107,65,3,116,65,248,195,0,106,41,3,0,133,5,32,5,11,32,3,132,132,11,34,3,66,1,32,2,172,134,131,66,0,82,4,127,65,1,5,32,7,32,3,66,127,133,131,66,0,82,11,4,64,65,1,15,11,32,20,65,1,107,33,20,12,1,11,11,65,0,11,212,5,2,8,127,2,126,32,0,65,13,116,65,128,128,160,2,106,33,7,32,0,65,208,134,3,106,45,0,0,4,64,32,7,15,11,32,0,65,8,106,34,6,65,56,72,4,127,32,6,16,12,5,65,0,11,33,5,32,0,65,16,72,4,127,32,0,65,16,106,16,12,5,65,0,11,33,4,32,0,65,3,116,65,128,40,106,41,3,0,33,9,3,64,32,8,65,128,32,72,4,64,32,8,65,184,142,3,106,32,9,66,1,32,8,65,63,113,34,1,172,134,131,66,1,32,1,32,6,71,32,8,65,6,117,34,2,32,6,71,113,27,80,4,127,32,5,4,127,32,5,65,128,32,106,32,8,106,45,0,0,5,32,6,32,2,32,1,16,11,11,33,3,32,1,32,0,65,16,106,34,1,71,65,0,32,1,32,2,71,65,0,32,4,27,27,4,127,32,4,65,128,32,106,32,8,106,45,0,0,34,2,4,127,32,3,69,34,1,32,2,32,3,72,32,1,27,5,65,0,11,33,1,32,2,32,3,32,1,27,5,32,3,11,5,65,0,11,58,0,0,32,8,65,1,106,33,8,12,1,11,11,65,1,33,1,3,64,32,1,4,64,65,0,33,1,65,0,33,8,3,64,32,8,65,128,32,72,4,64,32,8,65,63,113,34,6,32,0,70,32,8,65,6,117,34,5,32,0,70,114,32,5,32,6,70,114,4,127,65,1,5,32,5,65,3,116,65,128,48,106,41,3,0,66,1,32,6,172,134,131,66,0,82,11,69,4,64,32,9,66,1,32,6,172,134,131,80,4,64,32,8,65,184,142,3,106,45,0,0,33,3,32,5,65,3,116,65,128,48,106,41,3,0,33,10,3,64,32,10,66,0,82,4,64,32,10,122,167,33,2,32,10,32,10,66,1,125,131,33,10,32,7,65,128,32,106,32,2,65,6,116,106,32,6,106,45,0,0,34,2,4,127,32,3,69,34,4,32,2,32,3,72,32,4,27,5,65,0,11,4,64,32,2,33,3,11,12,1,11,11,32,3,4,127,32,7,32,8,106,45,0,0,32,3,65,1,106,71,5,65,0,11,4,64,32,7,32,8,106,32,3,65,1,106,58,0,0,65,1,33,1,11,11,65,0,33,3,32,6,65,3,116,65,128,48,106,41,3,0,32,5,65,3,116,65,128,48,106,41,3,0,66,1,32,5,172,134,132,32,9,132,66,127,133,131,33,10,3,64,32,10,66,0,82,4,64,2,64,32,10,122,167,32,7,32,5,65,6,116,106,106,45,0,0,33,2,32,10,32,10,66,1,125,131,33,10,32,2,69,4,64,65,127,33,3,12,1,11,32,3,32,2,32,2,32,3,72,27,33,3,12,2,11,11,11,32,3,65,0,74,4,127,65,1,5,32,3,4,127,65,0,5,32,9,66,1,32,6,172,134,131,66,0,82,11,11,4,127,32,7,65,128,32,106,32,8,106,45,0,0,32,3,65,1,106,71,5,65,0,11,4,64,32,7,65,128,32,106,32,8,106,32,3,65,1,106,58,0,0,65,1,33,1,11,11,32,8,65,1,106,33,8,12,1,11,11,12,1,11,11,32,0,65,208,134,3,106,65,1,58,0,0,32,7,11,130,3,2,7,127,4,126,32,1,32,2,66,7,134,133,32,2,66,11,136,133,34,10,66,32,136,32,10,133,34,10,66,16,136,32,10,133,32,10,66,8,136,133,66,255,0,131,167,65,128,1,65,0,32,0,65,8,71,27,106,65,40,108,65,128,176,3,106,34,4,41,3,0,32,1,81,4,127,32,4,41,3,8,32,2,81,5,65,0,11,4,64,32,4,15,11,32,1,33,10,3,64,32,10,66,0,82,4,64,66,129,130,132,136,144,160,192,128,1,32,10,122,167,34,6,65,7,113,34,8,172,134,33,11,32,10,32,10,66,1,125,131,33,10,32,5,65,12,107,32,5,32,11,66,1,136,66,0,32,8,27,32,11,66,1,134,66,0,32,8,65,7,73,27,132,34,13,32,1,131,80,27,34,5,65,8,107,32,5,32,1,32,11,131,66,126,32,6,172,137,131,66,0,82,27,34,5,32,6,65,56,65,0,32,0,65,8,71,34,9,27,115,65,3,117,34,8,65,3,106,106,32,5,32,9,65,6,116,32,6,106,65,3,116,65,128,36,106,41,3,0,32,1,131,66,0,82,27,33,5,32,0,65,8,70,4,126,66,127,32,8,65,1,106,65,3,116,172,134,5,66,127,32,8,65,1,106,65,3,116,172,136,11,32,2,131,32,11,32,13,132,131,80,4,64,32,7,32,8,32,8,108,34,8,106,33,7,32,12,66,1,32,6,172,134,132,33,12,32,3,32,8,65,3,108,106,33,3,11,12,1,11,11,32,4,32,1,55,3,0,32,4,32,2,55,3,8,32,4,32,12,55,3,16,32,4,32,5,54,2,24,32,4,32,7,54,2,28,32,4,32,3,54,2,32,32,4,11,233,14,2,17,127,24,126,65,1,65,127,32,1,65,8,70,27,34,3,32,0,40,2,148,2,108,33,2,32,3,32,0,40,2,152,2,108,33,7,32,0,40,2,156,2,33,9,32,0,41,3,128,1,32,0,41,3,192,1,132,33,21,65,8,33,5,3,64,32,5,65,16,76,4,64,65,1,65,127,32,1,32,5,70,27,33,6,32,5,65,3,116,34,3,32,0,65,64,107,106,41,3,0,33,27,32,0,32,3,106,41,3,72,33,22,65,24,32,5,107,34,10,65,3,116,32,0,106,41,3,72,34,23,66,254,253,251,247,239,223,191,255,126,131,33,19,32,23,66,255,254,253,251,247,239,223,191,255,0,131,33,20,32,5,65,8,70,4,126,32,19,66,9,136,32,20,66,7,136,132,5,32,19,66,7,134,32,20,66,9,134,132,11,33,26,32,4,32,6,32,5,32,22,32,23,16,13,34,13,40,2,24,108,106,33,3,32,2,32,6,32,13,40,2,28,108,106,33,2,32,7,32,6,32,13,40,2,32,108,106,33,7,32,3,32,6,65,5,116,106,32,3,32,5,65,3,116,32,0,106,34,3,41,3,88,123,66,2,90,27,33,4,32,3,41,3,112,122,167,33,11,32,10,65,3,116,32,0,106,41,3,112,122,167,34,12,65,3,116,65,128,48,106,41,3,0,33,29,65,0,33,8,65,0,33,3,32,13,41,3,16,32,27,32,22,66,127,133,131,132,33,24,3,64,32,24,66,0,82,4,64,32,24,122,167,34,13,32,0,106,45,0,0,65,7,113,33,14,32,24,32,24,66,1,125,131,33,24,32,14,65,1,70,4,64,32,7,32,12,65,7,113,32,13,65,8,65,120,32,5,65,8,70,27,106,34,14,65,7,113,34,15,107,34,7,65,31,117,34,16,32,7,32,16,106,115,34,16,32,12,65,3,118,32,14,65,3,117,34,17,107,34,18,65,31,117,34,7,32,7,32,18,106,115,34,7,32,7,32,16,72,27,32,11,65,7,113,32,15,107,34,7,65,31,117,34,15,32,7,32,15,106,115,34,7,32,11,65,3,118,32,17,107,34,15,65,31,117,34,16,32,15,32,16,106,115,34,15,32,7,32,15,74,27,107,32,6,32,13,65,56,65,0,32,5,65,8,71,27,115,65,3,117,108,34,7,108,106,34,13,32,7,65,1,116,106,32,13,32,21,66,1,32,14,172,134,131,80,27,33,7,5,66,129,130,132,136,144,160,192,128,1,32,13,65,7,113,172,134,33,25,32,14,65,6,73,4,64,32,6,2,126,32,14,65,2,70,4,64,32,13,65,3,116,65,128,44,106,41,3,0,12,1,11,32,14,65,6,70,4,64,32,13,65,3,116,65,128,48,106,41,3,0,12,1,11,32,14,65,3,70,4,64,32,13,65,3,116,34,15,65,128,200,0,106,41,3,0,34,20,32,21,131,33,28,32,15,65,128,204,0,106,41,3,0,34,30,32,21,131,33,31,32,15,65,128,208,0,106,41,3,0,34,32,32,21,131,33,33,32,15,65,128,196,0,106,41,3,0,34,19,32,21,131,34,34,66,0,82,4,64,32,19,32,34,122,167,65,3,116,65,128,196,0,106,41,3,0,133,33,19,11,32,28,66,0,82,4,126,32,20,65,0,32,28,121,167,107,65,3,116,65,248,203,0,106,41,3,0,133,5,32,20,11,32,19,132,33,19,32,31,66,0,82,4,126,32,30,32,31,122,167,65,3,116,65,128,204,0,106,41,3,0,133,5,32,30,11,32,19,132,33,19,32,33,66,0,82,4,126,32,32,65,0,32,33,121,167,107,65,3,116,65,248,211,0,106,41,3,0,133,5,32,32,11,32,19,132,12,1,11,32,14,65,4,70,4,64,32,13,65,3,116,34,15,65,128,56,106,41,3,0,34,20,32,21,131,33,28,32,15,65,128,60,106,41,3,0,34,30,32,21,131,33,31,32,15,65,128,64,107,41,3,0,34,32,32,21,131,33,33,32,15,65,128,52,106,41,3,0,34,19,32,21,131,34,34,66,0,82,4,64,32,19,32,34,122,167,65,3,116,65,128,52,106,41,3,0,133,33,19,11,32,28,66,0,82,4,126,32,20,65,0,32,28,121,167,107,65,3,116,65,248,59,106,41,3,0,133,5,32,20,11,32,19,132,33,19,32,31,66,0,82,4,126,32,30,32,31,122,167,65,3,116,65,128,60,106,41,3,0,133,5,32,30,11,32,19,132,33,19,32,33,66,0,82,4,126,32,32,65,0,32,33,121,167,107,65,3,116,65,248,195,0,106,41,3,0,133,5,32,32,11,32,19,132,12,1,11,32,13,65,3,116,34,15,65,128,200,0,106,41,3,0,34,31,32,21,131,33,37,32,15,65,128,204,0,106,41,3,0,34,32,32,21,131,33,38,32,15,65,128,208,0,106,41,3,0,34,33,32,21,131,33,39,32,15,65,128,52,106,41,3,0,34,19,32,21,131,33,40,32,15,65,128,56,106,41,3,0,34,34,32,21,131,33,41,32,15,65,128,60,106,41,3,0,34,35,32,21,131,33,42,32,15,65,128,64,107,41,3,0,34,36,32,21,131,33,28,32,15,65,128,196,0,106,41,3,0,34,20,32,21,131,34,30,66,0,82,4,64,32,20,32,30,122,167,65,3,116,65,128,196,0,106,41,3,0,133,33,20,11,32,37,66,0,82,4,126,32,31,65,0,32,37,121,167,107,65,3,116,65,248,203,0,106,41,3,0,133,5,32,31,11,32,20,132,33,20,32,38,66,0,82,4,126,32,32,32,38,122,167,65,3,116,65,128,204,0,106,41,3,0,133,5,32,32,11,32,20,132,33,20,32,39,66,0,82,4,126,32,33,65,0,32,39,121,167,107,65,3,116,65,248,211,0,106,41,3,0,133,5,32,33,11,32,20,132,32,40,66,0,82,4,64,32,19,32,40,122,167,65,3,116,65,128,52,106,41,3,0,133,33,19,11,32,41,66,0,82,4,126,32,34,65,0,32,41,121,167,107,65,3,116,65,248,59,106,41,3,0,133,5,32,34,11,32,19,132,33,19,32,42,66,0,82,4,126,32,35,32,42,122,167,65,3,116,65,128,60,106,41,3,0,133,5,32,35,11,32,19,132,33,19,32,28,66,0,82,4,126,32,36,65,0,32,28,121,167,107,65,3,116,65,248,195,0,106,41,3,0,133,5,32,36,11,32,19,132,132,11,32,27,66,127,133,131,34,19,32,26,66,127,133,131,123,167,65,4,65,7,32,14,65,3,76,34,15,27,107,108,33,16,32,4,32,15,4,127,65,4,5,65,2,65,1,32,14,65,4,70,27,11,32,16,108,106,33,4,32,19,32,29,131,123,167,34,15,4,64,32,8,65,1,106,33,8,32,3,32,14,65,5,70,4,127,65,4,5,65,3,65,2,32,14,65,4,70,27,11,32,15,108,106,33,3,11,32,2,32,6,32,15,108,65,7,108,106,33,2,66,1,32,26,66,1,32,13,172,134,131,32,14,65,3,74,27,80,4,127,32,5,65,8,71,65,6,116,32,13,106,65,3,116,65,128,36,106,41,3,0,32,22,131,66,0,82,5,65,0,11,4,64,32,13,65,56,65,0,32,5,65,8,71,27,115,65,3,117,34,13,65,5,76,32,13,65,3,78,113,4,64,32,4,32,6,65,14,65,8,32,14,65,2,70,27,108,106,33,4,11,11,32,6,65,5,108,32,4,106,32,4,32,19,32,0,65,64,107,32,10,65,3,116,106,41,3,0,131,32,26,66,127,133,131,32,23,66,127,133,131,66,0,82,27,33,4,32,22,32,25,131,80,32,14,65,4,70,113,4,64,32,4,32,6,65,10,65,20,32,23,32,25,131,66,0,82,27,108,106,33,4,11,5,32,2,32,13,65,3,116,65,128,48,106,41,3,0,32,22,131,123,167,32,6,65,12,108,108,106,33,2,32,22,32,25,131,80,4,64,32,2,32,6,65,9,65,18,32,23,32,25,131,66,0,82,27,108,107,33,2,11,11,11,12,1,11,11,32,8,65,2,78,4,64,32,2,32,6,65,203,0,32,3,32,8,108,65,1,116,34,2,32,2,65,203,0,74,27,108,106,33,2,11,32,5,65,8,106,33,5,12,1,11,11,32,4,65,24,32,9,32,9,65,24,74,27,34,0,32,2,108,32,7,65,24,32,0,107,108,106,65,24,109,106,65,8,106,11,212,27,1,20,127,35,0,65,1,106,36,0,35,0,65,255,1,113,4,127,65,0,5,16,0,35,2,102,11,4,64,65,1,36,1,11,65,1,32,5,65,222,0,78,35,1,27,4,64,65,0,15,11,32,0,40,2,132,2,34,7,65,0,72,4,127,65,0,5,32,7,65,7,113,65,2,116,65,136,211,1,106,40,2,0,11,32,0,40,2,128,2,115,33,25,32,6,65,1,32,5,27,4,127,65,0,5,2,127,32,0,40,2,136,2,33,9,32,0,65,128,64,106,33,8,3,64,32,8,32,9,74,4,64,65,1,32,25,32,8,40,2,132,2,34,7,65,0,72,4,127,65,0,5,32,7,65,7,113,65,2,116,65,136,211,1,106,40,2,0,11,32,8,40,2,128,2,115,70,4,127,32,16,65,1,106,34,16,65,2,70,5,65,0,11,13,2,26,32,8,65,128,64,106,33,8,12,1,11,11,32,9,65,128,128,4,70,4,127,32,25,65,255,255,0,113,65,128,128,31,106,45,0,0,5,65,0,11,4,64,65,0,33,8,3,64,32,8,35,3,72,4,64,65,1,32,8,65,2,116,65,224,218,1,106,40,2,0,32,25,70,4,127,32,16,65,1,106,34,16,65,2,70,5,65,0,11,13,3,26,32,8,65,1,106,33,8,12,1,11,11,11,32,0,41,3,232,1,32,0,41,3,168,1,32,0,41,3,224,1,32,0,41,3,160,1,32,0,41,3,136,1,32,0,41,3,200,1,132,132,132,132,132,80,4,127,32,0,41,3,128,1,32,0,41,3,192,1,132,123,66,3,88,5,65,0,11,11,11,4,64,65,0,15,11,32,5,4,127,32,0,41,3,128,1,32,0,41,3,192,1,132,123,66,3,81,5,65,0,11,4,127,32,0,41,3,136,1,32,0,41,3,200,1,132,66,0,82,5,65,0,11,4,64,65,0,65,56,32,0,41,3,136,1,66,0,82,34,2,27,34,5,32,0,65,8,65,16,32,2,27,34,4,65,3,116,106,34,3,41,3,112,122,167,115,33,2,32,5,32,0,65,0,32,4,107,65,3,116,106,41,3,176,2,122,167,115,32,3,41,3,72,122,167,32,5,115,16,12,65,128,32,65,0,32,1,32,4,71,27,106,32,2,65,6,116,106,106,45,0,0,34,0,4,127,65,185,6,32,0,107,65,1,65,127,32,1,32,4,70,27,108,5,65,0,11,15,11,65,0,33,8,32,3,33,7,2,64,32,25,65,255,255,7,113,65,5,116,65,128,128,32,106,34,3,40,2,0,32,25,70,13,0,32,3,40,2,16,32,25,70,4,64,32,3,65,16,106,33,3,12,1,11,32,3,32,3,65,16,106,32,3,46,1,8,34,9,32,9,65,2,106,32,9,4,127,32,3,40,2,12,5,65,1,11,27,32,3,46,1,24,34,9,32,9,65,2,106,32,9,4,127,32,3,40,2,28,5,65,1,11,27,76,27,33,3,11,32,3,34,9,40,2,0,32,25,70,4,64,32,3,40,2,4,33,8,32,3,46,1,8,34,10,32,2,78,65,0,32,10,65,0,74,65,0,32,5,27,27,4,64,65,1,32,3,40,2,12,34,10,65,2,70,32,3,46,1,10,34,3,65,200,226,1,74,4,64,32,3,32,5,107,33,3,11,32,3,65,184,157,126,72,4,64,32,3,32,5,106,33,3,11,32,3,32,7,76,113,32,10,65,1,70,32,3,32,4,78,113,65,1,32,10,27,27,4,64,32,3,15,11,11,11,32,4,32,7,65,1,106,70,34,13,4,64,32,4,65,31,117,34,3,32,4,106,32,3,115,65,200,226,1,72,33,13,11,32,0,32,0,32,1,65,3,116,106,41,3,112,122,167,65,24,32,1,107,16,2,34,10,65,1,32,13,65,0,35,8,27,34,3,27,69,32,2,65,1,107,32,2,32,2,65,7,78,4,127,32,10,32,8,65,1,32,5,65,0,32,3,27,27,114,5,65,1,11,4,127,65,0,5,32,0,41,3,128,1,32,0,41,3,192,1,132,123,66,12,90,11,27,34,26,65,0,74,113,32,26,65,3,76,113,4,127,32,0,41,3,128,1,32,0,41,3,192,1,132,123,66,12,90,5,65,0,11,4,127,32,1,65,3,116,34,2,32,0,65,64,107,106,41,3,0,32,0,32,2,106,41,3,72,66,127,133,131,123,66,3,90,5,65,0,11,4,127,32,0,32,1,16,14,32,4,32,26,65,130,1,108,106,78,5,65,0,11,4,64,32,4,15,11,32,6,32,10,114,69,32,26,65,4,78,113,32,4,32,7,65,1,106,70,113,4,127,32,4,65,31,117,34,2,32,4,106,32,2,115,65,200,226,1,72,5,65,0,11,4,127,32,1,65,3,116,34,2,32,0,65,64,107,106,41,3,0,32,0,32,2,106,41,3,72,66,127,133,131,123,66,3,90,5,65,0,11,4,127,32,0,41,3,128,1,32,0,41,3,192,1,132,123,66,12,90,5,65,0,11,4,127,32,0,32,1,16,14,32,4,78,5,65,0,11,4,64,32,0,65,128,32,106,34,2,32,0,65,136,2,252,10,0,0,32,2,65,148,2,106,32,0,65,148,2,106,65,12,252,10,0,0,32,2,32,0,40,2,128,2,65,168,211,1,40,2,0,115,54,2,128,2,32,2,65,127,54,2,132,2,32,2,32,2,54,2,136,2,32,2,65,1,54,2,160,2,32,2,65,127,54,2,164,2,65,0,32,2,65,24,32,1,107,32,26,65,3,107,32,26,65,5,109,107,65,0,32,4,107,65,1,32,4,107,32,5,65,1,106,65,1,16,15,107,33,2,35,1,4,64,65,0,15,11,32,2,65,200,226,1,72,32,2,32,4,78,113,4,64,32,4,15,11,11,32,10,69,32,26,65,0,76,113,4,127,32,0,32,1,16,14,34,24,32,4,78,4,64,32,24,15,11,32,7,32,24,32,7,32,24,74,27,5,32,7,11,33,3,32,0,34,12,32,1,34,11,32,10,69,32,26,65,0,76,113,16,3,33,23,32,8,35,5,32,5,27,33,19,32,0,40,2,164,2,33,18,32,0,65,128,4,106,33,1,3,64,32,1,32,23,72,4,64,32,1,40,2,0,34,17,65,3,117,34,0,65,63,113,32,12,106,45,0,0,65,7,113,33,16,32,17,65,9,117,32,12,106,45,0,0,65,7,113,33,6,32,11,65,10,116,65,128,192,1,106,32,0,65,1,116,106,46,1,0,33,0,65,160,141,6,65,1,32,17,65,7,113,34,2,32,16,27,4,127,32,16,65,228,0,108,65,208,134,3,106,32,6,107,32,2,65,200,1,108,106,34,0,65,224,212,3,107,32,0,32,2,65,1,32,6,65,6,73,65,0,32,6,32,16,74,65,0,32,16,27,27,27,4,127,65,0,5,32,12,41,3,128,1,32,12,41,3,192,1,132,123,66,10,90,11,4,127,32,12,32,11,32,17,16,9,65,0,72,5,65,0,11,27,5,32,17,32,12,40,2,144,2,70,4,127,65,192,184,2,5,32,18,65,0,78,4,127,32,0,32,11,65,10,116,65,128,192,29,106,32,18,65,7,116,106,32,17,65,3,117,65,63,113,65,1,116,106,46,1,0,106,5,32,0,11,11,11,32,17,32,19,70,27,33,0,32,1,35,9,4,127,65,160,225,231,0,32,17,65,177,243,221,241,121,108,35,9,65,3,108,118,65,15,113,32,0,65,4,116,106,32,17,35,10,70,32,12,65,128,128,4,70,113,27,5,32,0,11,54,2,4,32,1,65,8,106,33,1,12,1,11,11,32,10,65,1,32,8,65,0,32,26,65,8,78,65,0,65,0,32,5,32,12,40,2,160,2,34,19,65,1,35,8,27,27,27,4,127,32,12,41,3,128,1,32,12,41,3,192,1,132,123,66,12,90,5,65,0,11,27,27,4,127,65,0,5,32,9,40,2,0,32,25,70,11,4,127,32,9,46,1,8,32,26,65,2,107,78,5,65,0,11,4,127,32,9,40,2,12,65,2,71,5,65,0,11,4,64,32,9,46,1,10,32,26,65,3,108,107,34,1,65,31,117,34,0,32,0,32,1,106,115,65,224,218,1,72,4,64,32,8,33,14,32,12,65,128,4,106,33,6,3,64,32,6,32,23,72,4,64,2,64,32,6,40,2,0,34,0,32,14,70,4,127,65,0,5,32,12,32,11,32,0,16,6,11,4,64,32,12,65,160,34,106,65,1,54,2,0,65,0,32,12,65,128,32,106,65,24,32,11,107,32,26,65,1,107,65,2,109,65,0,32,1,107,65,1,32,1,107,32,5,65,1,106,65,0,16,15,107,35,1,4,64,65,0,15,11,32,1,78,4,64,65,0,33,14,12,2,11,11,32,6,65,8,106,33,6,12,2,11,11,11,11,11,65,0,33,16,32,12,65,128,4,106,33,1,3,64,32,1,32,23,72,4,64,2,64,32,1,34,8,65,8,106,33,6,3,64,32,6,32,23,72,4,64,32,6,32,8,32,6,40,2,4,32,8,40,2,4,74,27,33,8,32,6,65,8,106,33,6,12,1,11,11,32,8,40,2,0,33,9,32,8,32,1,41,3,0,55,3,0,2,64,65,0,35,4,32,5,27,4,127,32,9,65,128,128,28,106,45,0,0,5,65,1,11,69,13,0,32,12,32,11,32,9,16,6,69,13,0,32,9,65,7,113,69,32,10,69,32,26,65,0,76,113,113,4,127,32,12,41,3,128,1,32,12,41,3,192,1,132,123,66,10,90,5,65,0,11,4,64,32,9,65,3,117,65,63,113,32,12,106,45,0,0,65,7,113,34,0,4,127,32,0,65,1,70,4,127,65,228,0,5,32,0,65,2,70,4,127,65,192,2,5,32,0,65,3,70,4,127,65,202,2,5,32,0,65,4,70,4,127,65,244,3,5,32,0,65,5,70,4,127,65,162,7,5,65,160,156,1,65,0,32,0,65,6,70,27,11,11,11,11,11,32,24,106,65,200,1,106,32,3,72,5,65,0,11,4,127,32,12,65,128,32,106,32,12,65,0,32,11,107,65,3,116,106,65,176,34,106,41,3,0,122,167,32,11,16,2,5,65,1,11,69,13,1,11,32,9,65,7,113,69,34,2,4,64,32,9,65,3,117,65,63,113,32,12,106,45,0,0,69,33,2,11,32,2,4,64,32,12,40,2,132,2,32,9,65,3,117,65,63,113,71,33,2,11,32,9,32,14,70,34,6,69,4,64,32,13,65,1,32,26,65,3,78,65,0,65,0,32,10,32,19,65,1,35,8,27,27,27,4,127,32,12,41,3,128,1,32,12,41,3,192,1,132,123,66,12,90,5,65,0,11,27,69,32,5,65,0,74,113,33,6,11,32,12,65,160,34,106,32,6,65,0,71,34,0,32,19,114,54,2,0,32,26,65,1,107,32,0,106,33,22,32,16,34,0,65,1,106,33,16,32,0,4,127,32,6,69,34,0,4,64,32,26,65,3,78,33,0,11,32,0,4,64,32,16,65,3,65,4,35,8,27,74,33,0,11,32,0,4,64,32,2,33,0,11,32,0,4,64,32,10,69,33,0,11,32,0,4,64,35,8,4,127,32,9,32,12,40,2,144,2,71,5,65,1,11,33,0,11,32,0,4,64,32,12,65,128,32,106,32,12,65,0,32,11,107,65,3,116,106,65,176,34,106,41,3,0,122,167,32,11,16,2,69,33,0,11,35,8,65,1,32,0,27,4,127,65,0,5,65,2,65,1,32,16,65,10,74,32,26,65,5,78,113,27,11,33,6,35,8,65,0,32,0,27,4,64,65,2,65,1,32,16,65,8,78,32,13,114,32,26,65,4,78,113,27,34,0,65,1,106,32,0,32,16,65,12,78,32,26,65,6,78,113,32,13,113,27,34,0,65,1,106,32,0,32,16,65,20,78,32,26,65,8,78,113,27,33,6,11,65,0,32,12,65,128,32,106,34,21,65,24,32,11,107,34,20,32,22,32,6,107,65,127,32,3,107,34,18,65,0,32,3,107,34,17,32,5,65,1,106,34,8,65,0,16,15,107,34,0,32,3,74,65,0,32,6,27,4,64,65,0,32,21,32,20,32,22,32,18,32,17,32,8,65,0,16,15,107,33,0,11,32,0,32,4,72,32,0,32,3,74,113,4,127,65,0,32,12,65,128,32,106,65,24,32,11,107,32,22,65,0,32,4,107,65,0,32,3,107,32,5,65,1,106,65,0,16,15,107,5,32,0,11,5,65,0,32,12,65,128,32,106,65,24,32,11,107,32,22,65,0,32,4,107,65,0,32,3,107,32,5,65,1,106,65,0,16,15,107,11,33,0,35,1,4,64,65,0,15,11,32,0,32,3,74,4,64,32,0,33,3,32,9,33,15,32,5,69,4,64,32,9,36,6,2,64,32,12,65,128,32,106,34,6,40,2,132,2,34,0,65,0,72,4,127,65,0,5,32,0,65,7,113,65,2,116,65,136,211,1,106,40,2,0,11,32,6,40,2,128,2,115,34,8,65,255,255,7,113,65,5,116,65,128,128,32,106,34,0,40,2,0,32,8,70,13,0,32,0,40,2,16,32,8,70,4,64,32,0,65,16,106,33,0,12,1,11,32,0,32,0,65,16,106,32,0,46,1,8,34,6,32,6,65,2,106,32,6,4,127,32,0,40,2,12,5,65,1,11,27,32,0,46,1,24,34,6,32,6,65,2,106,32,6,4,127,32,0,40,2,28,5,65,1,11,27,76,27,33,0,11,32,0,40,2,0,32,8,70,4,127,32,0,40,2,4,5,65,0,11,36,7,11,32,3,32,4,78,4,64,32,26,65,0,74,65,0,32,2,27,4,64,32,12,32,15,54,2,144,2,32,26,32,26,108,34,8,32,11,65,10,116,34,6,65,128,192,1,106,32,15,65,3,117,34,2,65,1,116,106,34,1,46,1,0,106,33,0,32,1,65,176,234,1,32,0,32,0,65,176,234,1,74,27,59,1,0,32,12,40,2,164,2,34,0,65,0,78,4,64,32,6,65,128,192,29,106,32,0,65,7,116,106,32,2,65,63,113,65,1,116,106,34,1,46,1,0,32,8,106,33,0,32,1,65,240,46,32,0,32,0,65,240,46,74,27,59,1,0,11,11,12,3,11,11,11,32,1,65,8,106,33,1,12,2,11,11,11,65,0,65,1,32,26,65,0,74,32,10,27,32,16,27,4,64,32,5,65,176,234,1,107,65,0,32,10,27,15,11,32,26,65,0,74,4,127,32,15,4,127,65,1,5,32,26,65,4,78,34,0,4,127,32,12,41,3,128,1,32,12,41,3,192,1,132,123,66,12,90,5,32,0,11,11,5,65,0,11,4,64,32,15,69,32,3,32,4,78,114,33,2,2,64,32,25,65,255,255,7,113,65,5,116,65,128,128,32,106,34,0,40,2,0,32,25,70,13,0,32,0,40,2,16,32,25,70,4,64,32,0,65,16,106,33,0,12,1,11,32,0,32,0,65,16,106,32,0,46,1,8,34,1,32,1,65,2,106,32,1,4,127,32,0,40,2,12,5,65,1,11,27,32,0,46,1,24,34,1,32,1,65,2,106,32,1,4,127,32,0,40,2,28,5,65,1,11,27,76,27,33,0,11,32,0,40,2,0,32,25,70,4,127,32,0,46,1,8,32,26,74,5,65,0,11,32,2,113,4,64,32,3,15,11,32,0,32,25,54,2,0,32,0,32,15,54,2,4,32,0,32,26,59,1,8,32,0,32,3,32,5,106,32,3,32,5,107,32,3,32,3,65,184,157,126,72,27,32,3,65,200,226,1,74,27,59,1,10,32,0,65,1,65,2,65,0,32,3,32,7,76,27,32,3,32,4,78,27,54,2,12,11,32,3,11,152,2,1,3,127,32,2,36,2,65,0,36,1,65,0,36,6,65,0,36,7,65,180,234,1,40,2,0,33,6,32,1,65,8,78,36,8,35,5,65,0,71,35,8,35,8,27,34,4,4,64,32,6,65,31,117,34,4,32,4,32,6,106,115,65,200,226,1,72,33,4,11,65,128,128,4,32,0,32,1,32,4,4,127,32,3,32,6,65,32,107,34,5,32,3,32,5,74,27,5,32,3,11,34,5,32,4,4,127,32,5,65,32,106,34,4,32,6,65,32,106,34,6,32,4,32,6,74,27,5,65,152,242,1,11,34,6,65,0,65,0,16,15,33,4,35,1,4,127,65,0,5,32,3,32,5,72,32,4,32,5,76,113,32,4,32,6,78,114,11,4,64,35,6,4,64,35,6,36,5,11,65,0,36,6,65,0,36,7,65,128,128,4,32,0,32,1,32,3,65,152,242,1,65,0,65,0,16,15,33,4,11,65,176,234,1,35,0,54,2,0,35,1,4,64,65,0,15,11,32,3,65,232,141,126,74,32,3,32,4,78,113,4,64,65,127,15,11,35,6,69,4,64,65,0,15,11,35,6,36,5,65,180,234,1,32,4,54,2,0,65,184,234,1,35,7,54,2,0,35,5,11,14,0,32,0,32,1,32,2,65,232,141,126,16,16,11,237,4,1,11,126,32,1,65,6,116,32,0,106,65,3,116,65,128,36,106,41,3,0,65,136,32,41,3,0,131,66,0,82,4,64,65,1,15,11,32,0,65,3,116,65,128,44,106,41,3,0,65,144,32,41,3,0,131,66,0,82,4,64,65,2,15,11,32,0,65,3,116,65,128,48,106,41,3,0,65,176,32,41,3,0,131,34,5,66,0,82,65,0,32,2,27,4,64,65,6,15,11,65,168,32,41,3,0,33,4,65,128,32,41,3,0,34,6,32,0,65,3,116,34,1,65,128,52,106,41,3,0,34,3,131,33,7,32,1,65,128,56,106,41,3,0,34,8,32,6,131,33,9,32,1,65,128,60,106,41,3,0,34,10,32,6,131,33,11,32,1,65,128,64,107,41,3,0,34,12,32,6,131,33,13,32,7,66,0,82,4,64,32,3,32,7,122,167,65,3,116,65,128,52,106,41,3,0,133,33,3,11,32,9,66,0,82,4,126,32,8,65,0,32,9,121,167,107,65,3,116,65,248,59,106,41,3,0,133,5,32,8,11,32,3,132,33,3,32,11,66,0,82,4,126,32,10,32,11,122,167,65,3,116,65,128,60,106,41,3,0,133,5,32,10,11,32,3,132,33,3,32,13,66,0,82,4,126,32,12,65,0,32,13,121,167,107,65,3,116,65,248,195,0,106,41,3,0,133,5,32,12,11,32,3,132,33,7,32,2,4,127,32,7,65,160,32,41,3,0,32,4,132,131,66,0,82,5,65,0,11,4,64,65,4,15,11,32,0,65,3,116,34,0,65,128,196,0,106,41,3,0,34,3,32,6,131,33,8,32,0,65,128,200,0,106,41,3,0,34,9,32,6,131,33,10,32,0,65,128,204,0,106,41,3,0,34,11,32,6,131,33,12,32,0,65,128,208,0,106,41,3,0,34,13,32,6,131,33,6,32,8,66,0,82,4,64,32,3,32,8,122,167,65,3,116,65,128,196,0,106,41,3,0,133,33,3,11,32,10,66,0,82,4,126,32,9,65,0,32,10,121,167,107,65,3,116,65,248,203,0,106,41,3,0,133,5,32,9,11,32,3,132,33,3,32,12,66,0,82,4,126,32,11,32,12,122,167,65,3,116,65,128,204,0,106,41,3,0,133,5,32,11,11,32,3,132,33,3,32,6,66,0,82,4,126,32,13,65,0,32,6,121,167,107,65,3,116,65,248,211,0,106,41,3,0,133,5,32,13,11,32,3,132,34,3,65,152,32,41,3,0,131,66,0,82,4,64,65,3,15,11,32,7,65,160,32,41,3,0,131,66,0,82,4,64,65,4,15,11,32,3,32,7,132,32,4,131,66,0,82,4,64,65,3,65,5,32,2,27,15,11,65,6,65,0,32,5,66,0,82,27,11,42,1,1,127,3,64,32,1,65,192,0,72,4,64,32,1,65,128,33,106,32,1,32,0,65,1,16,18,58,0,0,32,1,65,1,106,33,1,12,1,11,11,11,238,1,2,5,127,2,126,65,128,32,41,3,0,33,6,3,64,32,2,65,8,72,4,64,2,64,32,2,65,6,116,34,3,32,0,106,65,3,116,65,128,52,106,41,3,0,32,6,131,34,7,80,13,0,65,184,32,41,3,0,66,1,65,63,32,7,121,167,107,32,7,122,167,32,2,65,1,113,34,5,27,34,4,172,134,131,80,13,0,32,3,32,4,106,65,3,116,65,128,52,106,41,3,0,32,6,131,34,7,80,13,0,65,168,32,41,3,0,65,160,32,65,152,32,32,2,65,4,72,27,41,3,0,132,66,1,65,63,32,7,121,167,107,32,7,122,167,32,5,27,34,5,172,134,131,66,0,82,4,64,32,1,65,2,116,65,128,33,106,32,4,54,2,0,32,1,65,3,116,65,128,34,106,32,0,32,3,106,65,3,116,65,128,52,106,41,3,0,32,3,32,5,106,65,3,116,65,128,52,106,41,3,0,133,55,3,0,32,1,65,1,106,33,1,11,11,32,2,65,1,106,33,2,12,1,11,11,32,1,11]);
    let api;
    try {
        api = new WebAssembly.Instance(new WebAssembly.Module(attackBytes), {env:{now:Date.now}}).exports;
    } catch (error) {
        console.warn("Using JS attacks", error);
        return null;
    }
    const words = new Int32Array(api.memory.buffer, 4096);
    const result = new Uint8Array(api.memory.buffer, 4224, 64);
    function put(i, value) {
        words[2*i] = value.lo;
        words[2*i+1] = value.hi;
    }
    const tables = [PAWN_ATTACKS[Black], PAWN_ATTACKS[White], KNIGHT_ATTACKS, KING_ATTACKS,
        ...[1,-1,8,-8,7,-7,9,-9].map(step => RAY_ATTACKS[step])];
    tables.forEach((row, i) => row.forEach((value, s) => put(64+i*64+s, value)));

    function prepare(bb, color, occupancy = bb.all) {
        put(0, occupancy);
        const pieces = bb.piece[color];
        for (let i = Pawn; i <= King; i++) put(i, pieces[i]);
    }
    return {
        api,
        attacker(bb, s, color, occupancy, captured = 0, square = -1) {
            prepare(bb, color, occupancy);
            if (captured) words[2*captured+(square>>>5)] ^= 1 << square;
            return api.attacker(s, color === Black, false);
        },
        attacks(bb, color) {
            prepare(bb, color);
            api.attacks(color === Black);
            return Array.from(result);
        },
        pins(bb, king, color) {
            prepare(bb, color === White ? Black : White);
            put(7, color === White ? bb.white : bb.black);
            const count = api.pins(king);
            if (!count) return EMPTY_PINS;
            const pins = new Map();
            for (let i = 0; i < count; i++)
                pins.set(words[32+i], bb64(words[64+i*2], words[65+i*2]));
            return pins;
        }
    };
}
const attackEngine = loadAttackEngine();
