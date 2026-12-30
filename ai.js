function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function test2(depth, WTM, boardPos, lm, WKPos, BKPos) {
    if (depth == 0) {
        return 1;
    }
    let moveList = JSON.parse(JSON.stringify(getAllMoves(WTM, boardPos, lm, WKPos, BKPos)));
    if (WTM) {
        WTM = false;
    } else {
        WTM = true;
    }

    let a = rank[rankAt(lm.pos) - 1];
    let b = fileAt(lm.pos);
    let c = rank[rankAt(lm.posTo) - 1];
    let d = fileAt(lm.posTo);
    let numPos = 0;

    // console.log(boardPos);
    for (let i = 0; i < moveList.length; i++) {
        let newBoardPos = moveToBoard(moveList[i], boardPos);
        lm = moveList[i];
        let num;
        if (((moveList[i].piece) & 7) == King) {
            if (((moveList[i].piece) & 24) == Black) {
                num = test2(depth - 1, WTM, newBoardPos, lm, WKPos, moveList[i].posTo);
            } else {
                num = test2(depth - 1, WTM, newBoardPos, lm, moveList[i].posTo, BKPos);
            }
        } else {
            num = test2(depth - 1, WTM, newBoardPos, lm, WKPos, BKPos);
        }

        numPos += num;
    }

    return numPos;
}

// Material and all positional tables use centipawns. Convert to pawns only
// when returning an evaluation to the search.
let pawnMap = [0, 0, 0, 0, 0, 0, 0, 0, 50, 50, 50, 50, 50, 50, 50, 50, 10, 10, 20, 30, 30, 20, 10, 10, 5, 5, 10, 25, 25, 10, 5, 5, 0, 0, 0, 20, 20, 0, 0, 0, 5, -5, -10, 0, 0, -10, -5, 5, 5, 10, 10, -20, -20, 10, 10, 5, 0, 0, 0, 0, 0, 0, 0, 0];
let knightMap = [-50, -40, -30, -30, -30, -30, -40, -50, -40, -20, 0, 0, 0, 0, -20, -40, -30, 0, 10, 15, 15, 10, 0, -30, -30, 5, 15, 20, 20, 15, 5, -30, -30, 0, 15, 20, 20, 15, 0, -30, -30, 5, 10, 15, 15, 10, 5, -30, -40, -20, 0, 5, 5, 0, -20, -40, -50, -40, -30, -30, -30, -30, -40, -50];
let bishopMap = [-20, -10, -10, -10, -10, -10, -10, -20, -10, 0, 0, 0, 0, 0, 0, -10, -10, 0, 5, 10, 10, 5, 0, -10, -10, 5, 5, 10, 10, 5, 5, -10, -10, 0, 10, 10, 10, 10, 0, -10, -10, 10, 10, 10, 10, 10, 10, -10, -10, 5, 0, 0, 0, 0, 5, -10, -20, -10, -10, -10, -10, -10, -10, -20];
let rookMap = [0, -10, 0, 0, 0, 0, -10, 0, 5, 10, 10, 10, 10, 10, 10, 5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, 0, 0, 0, 5, 5, 0, 0, 0];
let queenMap = [-20, -10, -10, -5, -5, -10, -10, -20, -10, 0, 0, 0, 0, 0, 0, -10, -10, 0, 5, 5, 5, 5, 0, -10, -5, 0, 5, 5, 5, 5, 0, -5, 0, 0, 5, 5, 5, 5, 0, -5, -10, 5, 5, 5, 5, 5, 0, -10, -10, 0, 5, 0, 0, 0, 0, -10, -20, -10, -10, -5, -5, -10, -10, -20];
let kingMapMiddle = [-30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -20, -30, -30, -40, -40, -30, -30, -20, -10, -20, -20, -20, -20, -20, -20, -10, 20, 20, 0, 0, 0, 0, 20, 20, 20, 30, 10, 0, 0, 10, 30, 20];
let kingMapEnd = [-50, -40, -30, -20, -20, -30, -40, -50, -30, -20, -10, 0, 0, -10, -20, -30, -30, -10, 20, 30, 30, 20, -10, -30, -30, -10, 30, 40, 40, 30, -10, -30, -30, -10, 30, 40, 40, 30, -10, -30, -30, -10, 20, 30, 30, 20, -10, -30, -30, -30, 0, 0, 0, 0, -30, -30, -50, -30, -30, -30, -30, -30, -30, -50];

// Advancement alone is a small advantage. Most of the incentive to
// push comes from the dynamic passed-pawn score below.
let pawnMapEnd = [
     0, 0, 0, 0, 0, 0, 0, 0,
    32,32,32,32,32,32,32,32,
    22,22,22,22,22,22,22,22,
    12,12,12,12,12,12,12,12,
     6, 6, 6, 6, 6, 6, 6, 6,
     2, 2, 2, 2, 2, 2, 2, 2,
     0, 0, 0, 0, 0, 0, 0, 0,
     0, 0, 0, 0, 0, 0, 0, 0
];
let rookMapEnd = [0, 0, 0, 0, 0, 0, 0, 0, 20, 20, 20, 20, 20, 20, 20, 20, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];

// The tables above are authored in the conventional "as-diagrammed" square
// order (row 0 = rank 8, row 7 = rank 1) — e.g. pawnMap's row 1 (all 50s)
// is the bonus for a pawn on rank 7, one step from queening. This engine's
// own square indexing runs the other way (0 = a1 ... 63 = h8, row 0 = rank
// 1), so a White piece's own square must be rank-mirrored before indexing
// into these tables, or it reads the bonus for the rank-mirrored square
// instead (e.g. a pawn still on rank 2 would wrongly get the "one step from
// queening" bonus). A Black piece's own advancement direction (rank 8 rank
// 1) already matches the table's row order one-for-one, so Black indexes
// these tables directly, unmirrored.
function mirrorRank(i) {
    return (7 - (i >> 3)) * 8 + (i & 7);
}

let rank = ["a", "b", "c", "d", "e", "f", "g", "h"];

let reachedPosition = new Map();

async function test(depth, WTM, boardPos, lm, WKPos, BKPos) {
    if (depth == 0) {
        return 1;
    }
    let moveList = getAllMoves(WTM, boardPos, lm, WKPos, BKPos);
    if (WTM) {
        WTM = false;
    } else {
        WTM = true;
    }

    let numPos = 0;

    for (let i = 0; i < moveList.length; i++) {
        const newBoardPos = JSON.parse(JSON.stringify(moveToBoard(moveList[i], boardPos)));
        lm = moveList[i];
        if (((moveList[i].piece) & 7) == King) {
            if (((moveList[i].piece) & 24) == Black) {
                BKPos = moveList[i].posTo;
            } else {
                WKPos = moveList[i].posTo;
            }
        }
        showPiece(newBoardPos);
        await sleep(1000);
        numPos += await test(depth - 1, WTM, newBoardPos, lm, WKPos, BKPos);
    }
    return numPos;
}

// Game-phase weight per piece type, used to blend middlegame/endgame scoring
// smoothly instead of a hard piece-count cutoff (standard "tapered eval").
const PHASE_KNIGHT = 1;
const PHASE_BISHOP = 1;
const PHASE_ROOK = 2;
const PHASE_QUEEN = 4;
const PHASE_MAX = PHASE_KNIGHT * 4 + PHASE_BISHOP * 4 + PHASE_ROOK * 4 + PHASE_QUEEN * 2; // 24

// Reuse attack masks built for legal move generation. Count reachable
// squares in both 32-bit halves without allocating per-piece move lists.
function countBits32(x) {
    x -= (x >>> 1) & 0x55555555;
    x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
    return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

function mobility(attacks, own) {
    return countBits32(attacks.lo & ~own.lo) + countBits32(attacks.hi & ~own.hi);
}

// Chebyshev (king-move) distance -- how many king moves to get from one
// square to another, since a king covers one rank/file/diagonal step at a
// time regardless of direction.
function kingDistance(a, b) {
    const ar = Math.floor(a / 8), ac = a % 8;
    const br = Math.floor(b / 8), bc = b % 8;
    return Math.max(Math.abs(ar - br), Math.abs(ac - bc));
}

// A file stores an eight-bit mask of occupied ranks. Cache the structure
// shared by positions where only non-pawns have moved. Check both bitboards
// on every hit, since this is a small direct-mapped cache.
const pawnCache = new Array(2048);
const passedBonus = [0, 4, 8, 15, 32, 62, 114, 0];

function collectPawns(mask, color) {
    const files = new Uint8Array(8);
    const attacks = bb64(0, 0);
    const colors = [0, 0];
    forEachBit(mask, sq => {
        files[sq & 7] |= 1 << (sq >> 3);
        attacks.lo |= PAWN_ATTACKS[color][sq].lo;
        attacks.hi |= PAWN_ATTACKS[color][sq].hi;
        colors[squareColor(sq)]++;
    });
    return { files, attacks, colors, passed: [], score: 0 };
}

function scorePawns(own, enemy, white) {
    for (let file = 0; file < 8; file++) {
        const ranks = own.files[file];
        if (!ranks) continue;
        const neighbors = own.files[file - 1] | own.files[file + 1];
        const blockers = enemy.files[file - 1] | enemy.files[file] | enemy.files[file + 1];
        const count = countBits32(ranks);
        own.score -= 15 * (count - 1);
        if (!neighbors) own.score -= 12 * count;
        for (let remaining = ranks; remaining; remaining &= remaining - 1) {
            const rank = bitScanForward32(remaining);
            const sq = rank * 8 + file;
            if (testBit64(own.attacks, sq)) own.score += 8;
            if (neighbors & (1 << rank)) own.score += 4;
            // Only the leading pawn in a doubled pair gets a passed bonus.
            const ahead = white ? 0xff << (rank + 1) : (1 << rank) - 1;
            if (!((ranks | blockers) & ahead)) own.passed.push(sq);
        }
    }
}

function pawnStructure(bb) {
    const w = bb.piece[White][Pawn], b = bb.piece[Black][Pawn];
    const key = (Math.imul(w.lo ^ b.hi, 0x9e3779b1) ^ Math.imul(w.hi ^ b.lo, 0x85ebca6b)) >>> 21;
    const hit = pawnCache[key];
    if (hit && hit.wl === w.lo && hit.wh === w.hi && hit.bl === b.lo && hit.bh === b.hi) return hit;
    const white = collectPawns(w, White), black = collectPawns(b, Black);
    scorePawns(white, black, true);
    scorePawns(black, white, false);
    return pawnCache[key] = { wl: w.lo, wh: w.hi, bl: b.lo, bh: b.hi, white, black };
}

function kingShelter(sq, own, enemy, direction) {
    const file = sq & 7, rank = sq >> 3;
    let score = 0;
    for (let f = Math.max(0, file - 1); f <= Math.min(7, file + 1); f++) {
        if (!own.files[f]) score -= enemy.files[f] ? 14 : 24;
        else if (own.files[f] & (1 << (rank + direction))) score += 8;
        else if (!(own.files[f] & (1 << (rank + 2 * direction)))) score -= 8;
    }
    return score;
}

function positionalScore(board, bb, color, own, enemy, king, otherKing, phase) {
    const white = color === White;
    const pieces = bb.piece[color];
    const unsafe = or64(white ? bb.white : bb.black, enemy.attacks);
    const ring = KING_ATTACKS[otherKing];
    const defenders = white ? bb.black : bb.white;
    let flightsLo = ring.lo & ~(defenders.lo | own.attacks.lo);
    let flightsHi = ring.hi & ~(defenders.hi | own.attacks.hi);
    let minors = 0;
    let score = own.score + phase * kingShelter(king, own, enemy, white ? 1 : -1);
    let attackers = 0, pressure = 0;
    for (let type = Knight; type <= Queen; type++) {
        const mask = pieces[type];
        let lo = mask.lo, hi = mask.hi;
        if (type <= Bishop) {
            const count = countBits32(lo) + countBits32(hi);
            minors += count;
            if (type === Bishop && count >= 2) score += 35;
        }
        while (lo || hi) {
            const sq = lo ? bitScanForward32(lo) : 32 + bitScanForward32(hi);
            if (lo) lo &= lo - 1;
            else hi &= hi - 1;
            const attacks = type === Knight ? KNIGHT_ATTACKS[sq] :
                type === Bishop ? bishopAttacks(sq, bb.all) :
                type === Rook ? rookAttacks(sq, bb.all) : queenAttacks(sq, bb.all);
            const safeMoves = mobility(attacks, unsafe);
            score += safeMoves * (type === Queen ? 1 : type === Rook ? 2 : 4);
            if (testBit64(enemy.attacks, sq)) score -= type === Queen ? 35 : 22;
            if (type === Bishop) score -= own.colors[squareColor(sq)] * (2 + 2 * phase);
            if (type === Rook && !own.files[sq & 7]) score += enemy.files[sq & 7] ? 12 : 24;
            flightsLo &= ~attacks.lo;
            flightsHi &= ~attacks.hi;
            if (type <= Bishop) {
                if ((sq >> 3) === (white ? 0 : 7)) score -= 12 * phase;
                if (!safeMoves) score -= 10;
                if ((white ? sq >= 32 : sq < 32) && testBit64(own.attacks, sq) &&
                    !testBit64(enemy.attacks, sq)) score += 10;
            }
            if (type === Rook && ((attacks.lo & mask.lo) | (attacks.hi & mask.hi))) score += 5;
            // Potential knight checks outside enemy pawn control.
            if (type === Knight && ((attacks.lo & KNIGHT_ATTACKS[otherKing].lo & ~unsafe.lo) |
                (attacks.hi & KNIGHT_ATTACKS[otherKing].hi & ~unsafe.hi))) pressure += 2;
            const hits = countBits32(attacks.lo & ring.lo) + countBits32(attacks.hi & ring.hi);
            if (hits) {
                attackers++;
                pressure += (type === Queen ? 5 : type === Rook ? 3 : 2) + hits;
            }
        }
    }
    // Multiple pieces converging on the king are more dangerous together.
    if (attackers >= 2) {
        const flights = countBits32(flightsLo) + countBits32(flightsHi);
        const confinement = Math.max(0, 3 - flights) * pressure * 0.65;
        score += Math.min(245, pressure * pressure * 0.55 + confinement) * (isZero64(pieces[Queen]) ? 0.35 : 1);
    }
    // Prefer two minors over a rook and pawn in crowded positions.
    if (minors >= 2) score += phase * 15;
    for (let file = 3; file <= 4; file++) {
        if (own.files[file] & 0x18) score += 10 * phase; // central pawn on rank four or five
    }
    for (const sq of own.passed) {
        score += passedPawnScore(board, bb, color, sq, king, otherKing, phase);
    }
    return score;
}

function passedPawnScore(board, bb, color, sq, king, otherKing, phase) {
    const white = color === White;
    const enemy = white ? Black : White;
    const rank = white ? sq >> 3 : 7 - (sq >> 3);
    const next = sq + (white ? 8 : -8);
    const bonus = passedBonus[rank] * (1 - phase * 0.55);
    if (board[next]) return bonus * (next === otherKing ? 0.12 : 0.35);
    if (rank < 3) return bonus;

    // A mobile passer needs an escort, especially near promotion.
    const distance = kingDistance(otherKing, next) - kingDistance(king, next);
    const escort = Math.max(-3, Math.min(3, distance)) * rank * 2 * (1 - phase);
    const enemyPieces = bb.piece[enemy];
    const bareOfPieces = isZero64(enemyPieces[Knight]) && isZero64(enemyPieces[Bishop]) &&
        isZero64(enemyPieces[Rook]) && isZero64(enemyPieces[Queen]);
    if (bareOfPieces) {
        const path = RAY_ATTACKS[white ? 8 : -8][sq];
        const promotion = (sq & 7) + (white ? 56 : 0);
        // Even granting the defender the next move, can the king catch
        // this pawn? A blocked path invalidates the square rule.
        if (kingDistance(otherKing, promotion) > 8 - rank &&
            !((path.lo & bb.all.lo) | (path.hi & bb.all.hi))) {
            return bonus + 160 + rank * 15;
        }
    }
    const unsafe = isSquareAttacked(board, next, enemy);
    const scale = !isZero64(enemyPieces[Queen]) && rank <= 4 ? 1 - 0.35 * phase : 1;
    return bonus * scale * (unsafe ? 0.55 : 1.25) + escort;
}

// Basic mating technique a generic material+PST eval doesn't otherwise
// reward: once one side is up overwhelming material and the other has
// almost nothing left, push the winning king toward the losing king and
// the losing king toward the edge (mates get delivered at the edge, not
// the center).
function endgameKingActivityScore(weakKingPos, strongKingPos) {
    const wRow = Math.floor(weakKingPos / 8);
    const wCol = weakKingPos % 8;
    const sRow = Math.floor(strongKingPos / 8);
    const sCol = strongKingPos % 8;
    const centerDistWeak = Math.max(Math.abs(wRow - 3.5), Math.abs(wCol - 3.5));
    const kingDist = Math.max(Math.abs(wRow - sRow), Math.abs(wCol - sCol));
    return centerDistWeak * 10 - kingDist * 4;
}

// Cache static scores only. A repeated position still needs its own search
// window, legal replies and repetition checks. Verify all squares on hits
// so two positions with the same 32-bit key cannot share a score.
const evalSlots = 8192;
const evalKeys = new Uint32Array(evalSlots);
const evalBoards = new Uint8Array(evalSlots * 64);
const evalScores = new Float64Array(evalSlots);

// The side to move has a tempo in active positions. Fade this in
// sparse endings, where having to move can be a disadvantage.
function searchEvaluation(white, board, hash) {
    const position = hash === undefined ? Evaluate(white, board) : cachedEvaluation(white, board, hash);
    const phase = board.__liveEval?.phaseAccum ?? computeLiveEval(board).phaseAccum;
    return position + Math.min(0.18, phase * 0.015);
}

function cachedEvaluation(white, board, hash) {
    const slot = hash & (evalSlots - 1);
    const offset = slot * 64;
    if (evalKeys[slot] === hash) {
        let i = 0;
        while (i < 64 && board[i] === evalBoards[offset + i]) i++;
        if (i === 64) return white ? evalScores[slot] : -evalScores[slot];
    }
    const score = Evaluate(true, board);
    evalBoards.set(board, offset);
    evalKeys[slot] = hash;
    evalScores[slot] = score;
    return white ? score : -score;
}

// Material, piece-square scores and phase already follow make/unmake.
// Only position-dependent features need to be evaluated at each leaf.
function Evaluate(WTM, board) {
    const bb = syncBitboards(board);
    const live = board.__liveEval || computeLiveEval(board);
    const phase = Math.min(1, live.phaseAccum / PHASE_MAX);
    const wk = bitScanForward(bb.piece[White][King]);
    const bk = bitScanForward(bb.piece[Black][King]);
    const pawns = pawnStructure(bb);
    let score = (live.mgWhite - live.mgBlack) * phase + (live.egWhite - live.egBlack) * (1 - phase);
    score += positionalScore(board, bb, White, pawns.white, pawns.black, wk, bk, phase);
    score -= positionalScore(board, bb, Black, pawns.black, pawns.white, bk, wk, phase);
    if (phase < 0.5 && Math.abs(score) > 200) {
        const activity = score > 0 ? endgameKingActivityScore(bk, wk) : -endgameKingActivityScore(wk, bk);
        score += activity * Math.min(1, Math.abs(score) / 600);
    }
    return (WTM ? score : -score) / 100;
}

// Both full and quick evaluations use these centipawn totals. Keep
// middlegame and endgame values separate until the current phase is known.
function pstDelta(pieceByte, sq, sign, liveEval) {
    const type = (pieceByte) & 7;
    if (type === None) return;
    const isWhite = ((pieceByte) & 24) === White;
    const idx = isWhite ? mirrorRank(sq) : sq;
    const mgKey = isWhite ? "mgWhite" : "mgBlack";
    const egKey = isWhite ? "egWhite" : "egBlack";
    if (type === Queen) {
        const v = 900 + queenMap[idx];
        liveEval[mgKey] += sign * v;
        liveEval[egKey] += sign * v;
        liveEval.phaseAccum += sign * PHASE_QUEEN;
    } else if (type === Rook) {
        liveEval[mgKey] += sign * (500 + rookMap[idx]);
        liveEval[egKey] += sign * (500 + rookMapEnd[idx]);
        liveEval.phaseAccum += sign * PHASE_ROOK;
    } else if (type === Knight) {
        const v = 320 + knightMap[idx];
        liveEval[mgKey] += sign * v;
        liveEval[egKey] += sign * v;
        liveEval.phaseAccum += sign * PHASE_KNIGHT;
    } else if (type === Bishop) {
        const v = 330 + bishopMap[idx];
        liveEval[mgKey] += sign * v;
        liveEval[egKey] += sign * v;
        liveEval.phaseAccum += sign * PHASE_BISHOP;
    } else if (type === Pawn) {
        liveEval[mgKey] += sign * (100 + pawnMap[idx]);
        liveEval[egKey] += sign * (100 + pawnMapEnd[idx]);
    } else if (type === King) {
        liveEval[mgKey] += sign * (kingMapMiddle[idx]);
        liveEval[egKey] += sign * (kingMapEnd[idx]);
    }
}

// From-scratch initializer -- analogous to bitboard.js's
// rebuildBitboardsFromScratch. Only ever needed once per root-move subtree
// (see the __liveEval init next to __liveBB in playAi2 below); every node
// beneath that point maintains it incrementally via onMakeMove/onUnmakeMove.
function computeLiveEval(boardPos) {
    const liveEval = { mgWhite: 0, egWhite: 0, mgBlack: 0, egBlack: 0, phaseAccum: 0 };
    for (let i = 0; i < 64; i++) {
        pstDelta(boardPos[i], i, 1, liveEval);
    }
    return liveEval;
}

// Set to true only by test harnesses -- mirrors bitboard.js's
// DEBUG_VERIFY_BITBOARDS. Verified at UPDATE time (inside onMakeMove) rather
// than read time, so a drift throws immediately at the exact move that
// caused it instead of only surfacing later, whenever quickEvaluate()
// happens to be called next.
let DEBUG_VERIFY_LIVE_EVAL = false;
function verifyLiveEval(boardPos) {
    const live = boardPos.__liveEval;
    const truth = computeLiveEval(boardPos);
    const EPS = 1e-9;
    for (const key of ["mgWhite", "egWhite", "mgBlack", "egBlack", "phaseAccum"]) {
        if (Math.abs(live[key] - truth[key]) > EPS) {
            throw new Error(`__liveEval drift: ${key} live=${live[key]} truth=${truth[key]}`);
        }
    }
}

// Pooled undo snapshots, indexed by chess.js's makeMoveStackDepth (a plain
// top-level `let` in chess.js, readable here as a bare identifier the same
// way ai.js already reads pieceCount/positionHistory/etc -- same-realm
// script scope, not window.-prefixed). Snapshotting the OLD totals (rather
// than computing an inverse delta) means onUnmakeMove restores by plain
// assignment, with zero drift risk, exactly matching how chess.js's own
// unmakeMove restores mailbox squares by snapshot rather than by undoing
// the move.
const liveEvalPool = [];
function getLiveEvalSlot(idx) {
    while (liveEvalPool.length <= idx) {
        liveEvalPool.push({ mgWhite: 0, egWhite: 0, mgBlack: 0, egBlack: 0, phaseAccum: 0 });
    }
    return liveEvalPool[idx];
}

// Called by chess.js's makeMove (see the guarded hook there) right after it
// finishes mutating the board/bitboards. Mirrors moveToBoard/makeMove's own
// 4-way dispatch (normal / en passant / castle / promotion), driven by the
// same move fields those functions already trust, rather than re-deriving
// anything from the board.
function onMakeMove(board, move) {
    const liveEval = board.__liveEval;
    const slot = getLiveEvalSlot(makeMoveStackDepth - 1);
    slot.mgWhite = liveEval.mgWhite;
    slot.egWhite = liveEval.egWhite;
    slot.mgBlack = liveEval.mgBlack;
    slot.egBlack = liveEval.egBlack;
    slot.phaseAccum = liveEval.phaseAccum;

    if (move.isCastle) {
        pstDelta(move.piece, move.pos, -1, liveEval);
        pstDelta(move.piece, move.posTo, 1, liveEval);
        const rookFrom = move.castleType === "l" ? move.posTo - 2 : move.posTo + 1;
        const rookTo = move.castleType === "l" ? move.posTo + 1 : move.posTo - 1;
        const rookPiece = ((move.piece) & 24) | Rook;
        pstDelta(rookPiece, rookFrom, -1, liveEval);
        pstDelta(rookPiece, rookTo, 1, liveEval);
    } else if (move.isEnp) {
        pstDelta(move.piece, move.pos, -1, liveEval);
        pstDelta(move.piece, move.posTo, 1, liveEval);
        pstDelta(move.attPiece, move.enpTo, -1, liveEval);
    } else if (move.isPromoted) {
        pstDelta(move.piece, move.pos, -1, liveEval);
        if (((move.attPiece) & 7) !== None) pstDelta(move.attPiece, move.posTo, -1, liveEval);
        pstDelta(move.promotedTo, move.posTo, 1, liveEval);
    } else {
        // The moving piece keeps its material and phase. Apply only the
        // difference between its two squares, then account for any victim.
        const white = (move.piece & 24) === White;
        const flip = white ? 56 : 0, type = move.piece & 7;
        const from = move.pos ^ flip, to = move.posTo ^ flip;
        const mg = orderingTables[type], eg = endgameTables[type];
        if (white) {
            liveEval.mgWhite += mg[to] - mg[from];
            liveEval.egWhite += eg[to] - eg[from];
        } else {
            liveEval.mgBlack += mg[to] - mg[from];
            liveEval.egBlack += eg[to] - eg[from];
        }
        if (move.attPiece & 7) pstDelta(move.attPiece, move.posTo, -1, liveEval);
    }

    if (DEBUG_VERIFY_LIVE_EVAL) verifyLiveEval(board);
}

// Called by chess.js's unmakeMove (see the guarded hook there), before it
// decrements makeMoveStackDepth -- so this index still matches the one
// onMakeMove used for this same move.
function onUnmakeMove(board) {
    const liveEval = board.__liveEval;
    const slot = liveEvalPool[makeMoveStackDepth - 1];
    liveEval.mgWhite = slot.mgWhite;
    liveEval.egWhite = slot.egWhite;
    liveEval.mgBlack = slot.mgBlack;
    liveEval.egBlack = slot.egBlack;
    liveEval.phaseAccum = slot.phaseAccum;
}

// The actual payoff: O(1), no board scan at all.
function quickEvaluate(WTM, boardPos) {
    const le = boardPos.__liveEval;
    const phase01 = Math.min(1, le.phaseAccum / PHASE_MAX);
    const evalScore = ((le.mgWhite * phase01 + le.egWhite * (1 - phase01))
                     - (le.mgBlack * phase01 + le.egBlack * (1 - phase01))) / 100;
    return WTM ? evalScore : -evalScore;
}
// --- End incremental material+PST+phase eval ---

// --- Transposition Table ---
const TT_EXACT = 0;
const TT_ALPHA = 1; // upper bound (failed low)
const TT_BETA  = 2; // lower bound (failed high / cutoff)
const TT_SIZE  = 1 << 20; // 1,048,576 entries
const TT_MASK  = TT_SIZE - 1;

// A tiny, deterministic PRNG (mulberry32) with a fixed seed, used ONLY for
// Zobrist table generation below. Must be deterministic (not Math.random())
// so the AI worker -- which loads its own independent copy of this file via
// importScripts -- computes byte-identical hashes to the main thread's. With
// two independently-randomized tables, the worker's threefold-repetition
// check (positionHistory.get(hash) below) would never match keys the main
// thread inserted, silently breaking repetition detection whenever search
// runs off-thread.
function mulberry32(seed) {
    return function () {
        seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
const zobristRandom = mulberry32(0x5eed1234);

// 64 squares × 12 piece slots (6 types × 2 colors), each a random uint32
const zobristPieces = (() => {
    const t = [];
    for (let sq = 0; sq < 64; sq++) {
        t[sq] = new Uint32Array(12);
        for (let p = 0; p < 12; p++) {
            t[sq][p] = (zobristRandom() * 0x100000000) >>> 0;
        }
    }
    return t;
})();
const zobristBlackToMove = (zobristRandom() * 0x100000000) >>> 0;
const transpositionTable = new Array(TT_SIZE).fill(null);

function pieceIndex(piece) {
    // White: type-1 (0-5), Black: type-1+6 (6-11)
    return (((piece) & 24) === White ? 0 : 6) + (((piece) & 7) - 1);
}

const castleKeys = Array.from({ length: 4 }, () => (zobristRandom() * 0x100000000) >>> 0);
const epKeys = Array.from({ length: 8 }, () => (zobristRandom() * 0x100000000) >>> 0);

function castlingHash(board) {
    let h = 0;
    if (board[4] === (White | King)) {
        if (board[0] === (White | Rook)) h ^= castleKeys[0];
        if (board[7] === (White | Rook)) h ^= castleKeys[1];
    }
    if (board[60] === (Black | King)) {
        if (board[56] === (Black | Rook)) h ^= castleKeys[2];
        if (board[63] === (Black | Rook)) h ^= castleKeys[3];
    }
    return h;
}

// Only a legal capture changes repetition identity. Test on a copy so a
// discovered check along the pawn rank is caught without touching live state.
function enPassantHash(board, white, lm) {
    if (!lm || (lm.piece & 7) !== Pawn || lm.pos - lm.posTo !== (white ? 16 : -16)) return 0;
    const color = white ? White : Black;
    const enemy = white ? Black : White;
    const target = lm.posTo;
    for (let from = target - 1; from <= target + 1; from += 2) {
        if ((from >> 3) !== (target >> 3) || (board[from] & 31) !== (color | Pawn)) continue;
        const after = board.slice();
        after[target + (white ? 8 : -8)] = after[from];
        after[from] = after[target] = None;
        const king = after.findIndex(p => (p & 31) === (color | King));
        if (!isSquareAttacked(after, king, enemy)) return epKeys[target & 7];
    }
    return 0;
}

function rightsHash(board, white, lm) {
    return castlingHash(board) ^ enPassantHash(board, white, lm);
}

function computeHash(boardPos, WTM, lm) {
    let h = rightsHash(boardPos, WTM, lm);
    for (let i = 0; i < 64; i++) {
        const p = boardPos[i];
        if (((p) & 7) !== None) {
            h = (h ^ zobristPieces[i][pieceIndex(p)]) >>> 0;
        }
    }
    if (!WTM) h = (h ^ zobristBlackToMove) >>> 0;
    return h;
}

// Seed before any game mode can play a book move. Workers receive history
// from the page with each request.
if (typeof document !== "undefined") {
    positionHistory.set(computeHash(boardPosition, whiteToMove, lastMove), 1);
}

// Derives the hash of the position after `move` from the hash of the
// position before it, touching only the 2-4 squares the move actually
// changes instead of rescanning the whole board — computeHash() was
// previously being called fresh at every single search node (the hottest
// function in the whole engine), which is pure O(64) waste once you
// already know the parent's hash and the move that was just made.
function updateHashForMove(hash, move, previousRights, childBoard) {
    let h = (hash ^ zobristBlackToMove) >>> 0;

    h = (h ^ zobristPieces[move.pos][pieceIndex(move.piece)]) >>> 0;

    if (move.isEnp) {
        h = (h ^ zobristPieces[move.enpTo][pieceIndex(move.attPiece)]) >>> 0;
    } else if (((move.attPiece) & 7) !== None) {
        h = (h ^ zobristPieces[move.posTo][pieceIndex(move.attPiece)]) >>> 0;
    }

    const destPiece = move.isPromoted ? move.promotedTo : move.piece;
    h = (h ^ zobristPieces[move.posTo][pieceIndex(destPiece)]) >>> 0;

    if (move.isCastle) {
        const rookFrom = move.castleType === "l" ? move.posTo - 2 : move.posTo + 1;
        const rookTo = move.castleType === "l" ? move.posTo + 1 : move.posTo - 1;
        const rookIdx = pieceIndex(((move.piece) & 24) | Rook);
        h = (h ^ zobristPieces[rookFrom][rookIdx]) >>> 0;
        h = (h ^ zobristPieces[rookTo][rookIdx]) >>> 0;
    }

    const nextWhite = (move.piece & 24) === Black;
    return (h ^ previousRights ^ rightsHash(childBoard, nextWhite, move)) >>> 0;
}

// Passing the turn expires any en passant capture.
function nullMoveHash(hash, board, white, lm) {
    return (hash ^ zobristBlackToMove ^ enPassantHash(board, white, lm)) >>> 0;
}

// Depth-preferred replacement: an empty slot or one holding a different
// position (an index collision, since TT_MASK maps far more possible
// hashes than there are slots) always takes the fresh result — otherwise
// nothing would ever get stored for that position at all. When it's the
// same position, only replace with equal-or-deeper data, so a slower, more
// valuable deep search result isn't evicted by a shallower one probing the
// same position again later (e.g. via a transposition or a null-move check).
//
// Writes into the existing slot array's fields in place (existing[0] = ...)
// rather than replacing transpositionTable[ttIndex] with a freshly literal
// array, for every slot that's already been touched at least once -- this
// function runs roughly once per internal search node, so "allocate a new
// 5-element array" was one of the hottest per-node allocations in the whole
// engine. Only ever allocates on a slot's very first-ever write (existing
// === null), so this costs nothing extra up front: the table still starts
// as TT_SIZE cheap nulls, and memory grows exactly as it always did, one
// real array per slot actually used -- just without re-allocating that same
// array over and over on every later write to an already-used slot.
//
// Caller note: SearchNode's own TT probe (`const tte = transpositionTable
// [ttIndex]`) never holds onto `tte` across a recursive Search call, only
// reading its fields immediately and copying out `hashMove` (a Move
// reference, not the slot array itself) -- that invariant now matters for
// correctness, not just style, since a slot array can be mutated later by
// an unrelated node that happens to collide on the same ttIndex. Don't add
// a new `tte` read that survives across a recursive call without accounting
// for that.
function storeTTEntry(ttIndex, hash, depth, value, flag, move) {
    const existing = transpositionTable[ttIndex];
    if (existing === null) {
        transpositionTable[ttIndex] = [hash, depth, value, flag, move];
    } else if (existing[0] !== hash || depth >= existing[1]) {
        existing[0] = hash;
        existing[1] = depth;
        existing[2] = value;
        existing[3] = flag;
        existing[4] = move;
    }
}
// --- End Transposition Table ---

let asdsa = 0;

// --- Time budget (checked periodically inside Search/SearchAllCapture) ---
let searchDeadline = Infinity;
let deadlineCheckMask = 2047;
let searchAborted = false;

// --- Search-path repetition tracking ---
// hash -> number of times this exact position (board + side to move) has
// occurred so far within the CURRENT hypothetical search branch. Combined
// with positionHistory (real game occurrences), this lets Search recognize
// a forced threefold repetition several plies deep, instead of only at the
// point a move is actually played.
let searchPathCounts = new Map();

// --- Move ordering: killer moves + history heuristic ---
const MAX_KILLER_DEPTH = 64;
let killerMoves = Array.from({ length: MAX_KILLER_DEPTH }, () => [null, null]);
const historyTable = new Int16Array(2 * 64 * 64);

function historyIndex(move) {
    return ((move.piece & 24) === White ? 0 : 4096) + move.pos * 64 + move.posTo;
}

function adjustHistory(move, bonus) {
    const index = historyIndex(move);
    const old = historyTable[index];
    // Decay old evidence proportionally so early cutoffs cannot dominate forever.
    historyTable[index] = old + bonus - old * Math.abs(bonus) / 1024;
}

// Preallocated, ply-indexed scratch arrays for "quiet moves actually
// searched at this node so far" (see quietsSearched in SearchNode) --
// reused across calls instead of allocating a fresh array on every single
// SearchNode invocation, the same grow-on-demand pooling chess.js's
// getUndoSlot already uses for make/unmake. Indexing by ply (not depth) is
// what makes reuse safe: within one root-to-current-node call chain, ply
// increases by exactly one at every recursive Search call, so no two
// SIMULTANEOUSLY ACTIVE SearchNode frames ever share a slot -- a sibling
// reusing the same ply only ever does so after the previous occupant has
// already returned.
const quietsScratchPool = [];
function getQuietsScratch(ply) {
    while (quietsScratchPool.length <= ply) quietsScratchPool.push([]);
    const arr = quietsScratchPool[ply];
    arr.length = 0;
    return arr;
}

function moveEquals(a, b) {
    if (!a || !b) return false;
    return a.pos === b.pos && a.posTo === b.posTo && a.isPromoted === b.isPromoted &&
        (!a.isPromoted || a.promotedTo === b.promotedTo);
}

function resetSearchState() {
    searchPathCounts.clear();
    for (let d = 0; d < MAX_KILLER_DEPTH; d++) {
        killerMoves[d][0] = null;
        killerMoves[d][1] = null;
    }
    historyTable.fill(0);
}

// Mate scoring: a forced mate is worth MATE_SCORE minus the number of plies
// it takes to deliver (see the moveList.length === 0 case in SearchNode
// below), instead of a single flat constant regardless of distance. Without
// this, every forced mate -- whether delivered in 2 plies or 20 -- looked
// identical to the search (exactly ±999999), so alpha-beta had no basis to
// prefer the faster one: whichever mating line move ordering happened to
// examine first won the tie, which is what let the AI "find a mate" while
// shuffling for many extra moves instead of finishing in the minimum number.
// Decaying by ply also gives the search a reason to keep pushing toward
// mate every move rather than drifting into a repetition/50-move draw once
// a won-but-not-yet-mating endgame (e.g. K+R vs K) is reached, since a
// nearer mate now strictly outscores a more distant one instead of tying.
// Search scores are in pawns. A one-pawn probe is a wide window.
const PROBE_WIDTH = 0.001;
const MATE_SCORE = 900000;
// Any |score| beyond this is a mate score (MATE_SCORE minus some ply count
// far below this margin) rather than a real positional evaluation -- used
// to tell the two apart when adjusting scores for TT storage/retrieval and
// when deciding whether iterative deepening can stop early.
const MATE_THRESHOLD = MATE_SCORE - 1000;

// Transposition table entries are keyed only by position, not by the ply at
// which they were reached, but a mate score returned from deep in the tree
// is only meaningful relative to the ply it was found at (e.g. "mate in 3
// from here"). Storing/retrieving it as one flat number would silently
// change its meaning ("mate in 3 from here" is a different absolute score
// depending on how far "here" is from the actual search root) the moment a
// transposition reaches that same position at a different ply. The
// standard fix: normalize to "distance from this node" before storing
// (independent of path), then re-express relative to the current root once
// retrieved.
function scoreToTT(score, ply) {
    if (score >= MATE_THRESHOLD) return score + ply;
    if (score <= -MATE_THRESHOLD) return score - ply;
    return score;
}
function scoreFromTT(score, ply) {
    if (score >= MATE_THRESHOLD) return score - ply;
    if (score <= -MATE_THRESHOLD) return score + ply;
    return score;
}

// King and pawn versus king. Normalize the pawn to move up the board.
// Each table covers both turns and all king pairs for a single pawn square.
// Zero means no forced win. A positive entry is one plus the number of
// plies to conversion, so winning play makes progress even at depth one.
const kpkTables = new Array(64);
const kpkSteps = Array.from({ length: 64 }, (_, sq) => {
    const steps = [];
    forEachBit(KING_ATTACKS[sq], to => steps.push(to));
    return steps;
});

function kpkPromotion(to, attacker, defender) {
    if (kingDistance(defender, to) <= 1 && kingDistance(attacker, to) > 1) return false;
    // If queening stalemates, promoting to a rook can still win.
    for (const attacks of [queenAttacks, rookAttacks]) {
        const rays = attacks(to, squareBit(attacker));
        if (testBit64(rays, defender)) return true;
        for (const step of kpkSteps[defender]) {
            if (step !== to && kingDistance(step, attacker) > 1 && !testBit64(rays, step)) return true;
        }
    }
    return false;
}

function kpkTable(pawn) {
    if (kpkTables[pawn]) return kpkTables[pawn];
    const next = pawn + 8;
    const advance = next < 56 ? kpkTable(next) : null;
    const double = pawn < 16 ? kpkTable(pawn + 16) : null;
    const result = new Uint8Array(8192);
    const attacks = PAWN_ATTACKS[White][pawn];
    const legal = [], pushes = new Uint8Array(4096);
    for (let a = 0; a < 64; a++) {
        for (let d = 0; d < 64; d++) {
            if (a === pawn || d === pawn || kingDistance(a, d) <= 1) continue;
            const pair = a * 64 + d;
            legal.push(pair);
            if (next === a || next === d || testBit64(attacks, d)) continue;
            if (advance) pushes[pair] = advance[4096 + pair];
            else if (kpkPromotion(next, a, d)) pushes[pair] = 1;
            if (double && pawn + 16 !== a && pawn + 16 !== d) {
                const two = double[4096 + pair];
                if (two && (!pushes[pair] || two < pushes[pair])) pushes[pair] = two;
            }
        }
    }

    // Resolve wins outward from promotions. The attacker needs one
    // winning move, the defender must have no drawing reply. Unresolved
    // cycles remain draws. Revisit wins to minimize conversion distance.
    let changed;
    do {
        changed = false;
        for (let i = 0; i < legal.length; i++) {
            const pair = legal[i], a = pair >> 6, d = pair & 63;
            const checked = testBit64(attacks, d);
            if (!checked) {
                let best = pushes[pair] || 255;
                for (const to of kpkSteps[a]) {
                    // Illegal king pairs and overlaps always contain zero.
                    const value = result[4096 + to * 64 + d];
                    if (value && value < best) best = value;
                }
                if (best < 255 && result[pair] !== best + 1) {
                    result[pair] = best + 1;
                    changed = true;
                }
            }
            let worst = 0;
            for (const to of kpkSteps[d]) {
                if (kingDistance(a, to) <= 1 || testBit64(attacks, to)) continue;
                // An undefended pawn can be captured, yielding a draw.
                const value = result[a * 64 + to];
                if (!value) { worst = -1; break; }
                if (value > worst) worst = value;
            }
            if ((worst > 0 || (worst === 0 && checked)) && result[4096 + pair] !== worst + 1) {
                result[4096 + pair] = worst + 1;
                changed = true;
            }
        }
    } while (changed);
    return kpkTables[pawn] = result;
}

function kpkScore(board, white, wk, bk) {
    if (board.__liveEval?.phaseAccum > 0) return null;
    const bb = syncBitboards(board);
    if (countBits32(bb.all.lo) + countBits32(bb.all.hi) !== 3) return null;
    const up = !isZero64(bb.piece[White][Pawn]);
    const mask = bb.piece[up ? White : Black][Pawn];
    if (isZero64(mask)) return null;
    const pawn = bitScanForward(mask) ^ (up ? 0 : 56);
    const a = up ? wk : bk ^ 56, d = up ? bk : wk ^ 56;
    const distance = kpkTable(pawn)[(white === up ? 0 : 4096) + a * 64 + d];
    if (!distance) return 0;
    return (white === up ? 1 : -1) * (8.25 - distance / 100);
}

function Search(depth, WTM, boardPos, lm, WKPos, BKPos, alpha, beta, extensionsUsed, hash, ply) {
    asdsa++;
    if (searchAborted) return alpha;
    if ((asdsa & deadlineCheckMask) === 0 && Date.now() >= searchDeadline) {
        searchAborted = true;
        return alpha;
    }
    // Repetition is path-dependent. Check it before the horizon and TT.
    if ((positionHistory.get(hash) || 0) + (searchPathCounts.get(hash) || 0) >= 2) return 0;
    if (checkInsufficientMaterial(boardPos)) return 0;
    const ending = kpkScore(boardPos, WTM, WKPos, BKPos);
    if (ending !== null) return ending;
    if (depth === 0) {
        return SearchAllCapture(WTM, boardPos, lm, WKPos, BKPos, alpha, beta, ply, 0, hash);
    }

    searchPathCounts.set(hash, (searchPathCounts.get(hash) || 0) + 1);
    let result;
    try {
        result = SearchNode(depth, WTM, boardPos, lm, WKPos, BKPos, alpha, beta, hash, extensionsUsed || 0, ply);
    } finally {
        const c = searchPathCounts.get(hash) - 1;
        if (c <= 0) searchPathCounts.delete(hash);
        else searchPathCounts.set(hash, c);
    }
    return result;
}

// A discovered check must vacate a ray. Direct checks land on a ray
// (including pawn diagonals) or a knight square. Confirm candidates after make.
const checkRays = Array.from({length: 64}, (_, k) => queenAttacks(k, ZERO64));
const checkTargets = checkRays.map((ray, k) => or64(ray, KNIGHT_ATTACKS[k]));
function mayGiveCheck(move, king) {
    return move.isEnp || move.isCastle || testBit64(checkRays[king], move.pos) ||
        testBit64(checkTargets[king], move.posTo);
}

// Protect forcing pawn pushes from late move pruning and reductions.
function pawnThreat(move, board, white) {
    if (pieceType(move.piece) !== Pawn) return false;
    const to = move.posTo, ahead = to + (white ? 8 : -8);
    const enemy = white ? Black : White;
    const left = board[ahead - 1], right = board[ahead + 1];
    return ((to & 7) > 0 && pieceColor(left) === enemy && pieceType(left) > Pawn) ||
        ((to & 7) < 7 && pieceColor(right) === enemy && pieceType(right) > Pawn);
}

function SearchNode(depth, WTM, boardPos, lm, WKPos, BKPos, alpha, beta, hash, extensionsUsed, ply) {
    // No continuation can deliver mate sooner than the next move.
    alpha = Math.max(alpha, -MATE_SCORE + ply);
    beta = Math.min(beta, MATE_SCORE - ply - 1);
    if (alpha >= beta) return alpha;
    const probe = beta - alpha < 0.01;
    const originalAlpha = alpha;
    const ttIndex = hash & TT_MASK;
    const tte = transpositionTable[ttIndex];
    let hashMove = null;

    if (tte !== null && tte[0] === hash) {
        // Always grab the stored best move for ordering, regardless of depth
        if (tte[4]) hashMove = tte[4];
        // Only use the stored eval if the entry was searched at least as deep
        if (tte[1] >= depth) {
            const ttScore = scoreFromTT(tte[2], ply);
            if (tte[3] === TT_EXACT)                     return ttScore;
            if (tte[3] === TT_ALPHA && ttScore <= alpha) return alpha;
            if (tte[3] === TT_BETA  && ttScore >= beta)  return beta;
        }
    }

    const color = WTM ? Black : White;
    const kingPos = WTM ? WKPos : BKPos;
    const inCheck = isSquareAttacked(boardPos, kingPos, color);
    // The root's piece count becomes stale as soon as a line trades pieces.
    const occupancy = syncBitboards(boardPos).all;
    const remainingPieces = countBits32(occupancy.lo) + countBits32(occupancy.hi);

    // Internal Iterative Reduction: no stored move from a prior search of
    // this exact position (hashMove above) means this node's move ordering
    // is flying blind -- searching it at full depth anyway is comparatively
    // expensive for what it's likely to learn. Shaving one ply off instead
    // (the same "look cheaper first" idea LMR already applies per-move,
    // just applied to the whole node) still populates the TT with a real
    // best move for this position, which any later revisit (a
    // transposition, or the next iterative-deepening pass) then gets to use
    // for full-strength ordering immediately. `depth` is mutated in place
    // (not just used locally) so every depth-dependent read below --
    // canPruneByEval, the RFP/futility margins, childDepth, LMR, and both
    // storeTTEntry calls at the bottom of this function -- consistently
    // reflects the node actually having been searched one ply shallower;
    // the TT entry MUST record the depth actually used, or a later
    // `tte[1] >= depth` check elsewhere would wrongly trust it as if it were
    // one ply deeper than it really is. Requires depth >= 5 (strictly above
    // PRUNING_MAX_DEPTH even after the decrement) so this never newly
    // qualifies a node for the shallow-depth pruning below that wouldn't
    // already have qualified without it, and remainingPieces > 6 plus !inCheck
    // for the same sparse-endgame/unreliable-static-picture reasons
    // canPruneByEval itself is gated that way (see its own comment) --
    // guessing wrong about "probably not worth full depth" is most costly
    // in exactly those two situations.
    const IIR_MIN_DEPTH = 5;
    if (hashMove === null && depth >= IIR_MIN_DEPTH && !inCheck && remainingPieces > 6) {
        depth--;
    }

    // Both reverse futility pruning (below) and per-move futility pruning
    // (in the move loop) need the position's static eval, but only at
    // shallow depth, never while in check (the static eval is unreliable
    // mid-check -- material can swing wildly on the very next forced
    // reply), and never near a mate score (a plain material margin
    // comparison is meaningless once mate distance dominates the score --
    // see MATE_THRESHOLD). Also gated on remainingPieces > 6, the SAME threshold
    // null-move pruning above already uses and for the same underlying
    // reason: in a low-material endgame, a "quiet" move is often exactly
    // the precise check or king step that delivers the mate, and pruning
    // it because it doesn't change material is exactly wrong there. This
    // was verified empirically, not theoretically -- an earlier version
    // without this guard passed every other regression check but caused
    // the search to flicker between "mate found" and "no mate" forever in
    // a real K+R vs K endgame, never actually completing it, because the
    // one quiet check that finishes the mate kept getting futility-pruned
    // away. Dense middlegame positions (where this pruning's real payoff
    // is) are unaffected by the guard; sparse endgames already reach deep
    // depths easily without it, so there's little speed to trade away.
    const PRUNING_MAX_DEPTH = 3;
    const canPruneByEval = probe && !inCheck && depth <= PRUNING_MAX_DEPTH && remainingPieces > 6 &&
        Math.abs(beta) < MATE_THRESHOLD && Math.abs(alpha) < MATE_THRESHOLD;
    // Use the same positional terms at shallow cutoffs and at the horizon.
    // Material alone misses passed pawns, trapped pieces and king attacks.
    const staticEval = canPruneByEval ? searchEvaluation(WTM, boardPos, hash) : null;

    // Reverse futility pruning (a.k.a. static null-move pruning): if the
    // position already looks this good from a plain static eval, well
    // beyond what any single real move at this shallow a depth could
    // plausibly swing away, assume the opponent has nothing that prevents
    // it from holding up and prune the entire node -- no moves generated,
    // no recursion. The margin widens per remaining ply since more depth
    // means more chances for the position to actually turn out worse than
    // it looks right now.
    const RFP_MARGIN_PER_DEPTH = 0.78;
    if (canPruneByEval && staticEval - RFP_MARGIN_PER_DEPTH * depth >= beta) {
        return beta;
    }

    // Check extension: when in check, search one ply deeper before
    // decrementing depth, since forced replies to check are often critical
    // and easy for a depth-limited search to prematurely cut off. Capped
    // per branch so a long forcing sequence can't blow up search time.
    const MAX_CHECK_EXTENSIONS = 8;
    const extend = inCheck && extensionsUsed < MAX_CHECK_EXTENSIONS ? 1 : 0;
    const childDepth = depth - 1 + extend;
    const childExtensions = extensionsUsed + extend;

    // Null-move pruning: "what if this side passed its turn entirely —
    // would the opponent still not have enough to reach beta?" If so, this
    // whole subtree is safe to prune. Disabled in check (can't legally pass
    // out of check), in low-material endgames (zugzwang risk — passing can
    // look artificially good when any real move would worsen the position),
    // and right after another null move (((lm.piece) & 7) === None marks
    // that; two passes in a row just reproduce the original position).
    if (depth >= 3 && !inCheck && remainingPieces > 6 && pieceType(lm.piece) !== None &&
        probe && Math.abs(beta) < MATE_THRESHOLD && (staticEval ?? searchEvaluation(WTM, boardPos, hash)) >= beta &&
        boardPos.__liveEval.phaseAccum >= 4) {
        const R = 2 + Math.floor(depth / 5);
        const nullMove = { piece: ((WTM ? White : Black) | (None) | ((false) ? 32 : 0)), pos: -1, posTo: -1 };
        const nullScore = -Search(depth - 1 - R, !WTM, boardPos, nullMove, WKPos, BKPos, -beta, -beta + PROBE_WIDTH, extensionsUsed, nullMoveHash(hash, boardPos, WTM, lm), ply + 1);
        if (searchAborted) return alpha;
        if (nullScore >= beta) {
            return beta;
        }
    }

    const moveList = getAllMoves(WTM, boardPos, lm, WKPos, BKPos, inCheck);
    const moveCount = moveList.length;
    // Match the table entry against legal moves before using it. Score
    // the rest only when this first move fails to cause a cutoff.
    const index = hashMove ? moveList.findIndex(move => moveEquals(move, hashMove)) : -1;
    const first = index >= 0 ? moveList.splice(index, 1)[0] : null;
    const sortAt = first ? 1 : 0;

    const previousRights = rightsHash(boardPos, WTM, lm);
    const nextWTM = !WTM;
    if (moveCount === 0) {
        return inCheck ? -(MATE_SCORE - ply) : 0;
    }

    let bestMove = null;

    // Futility pruning margins for the per-move skip below: how much a
    // quiet move would need to be underestimated by for it to actually
    // matter, scaled by remaining depth the same way the reverse futility
    // margin above is.
    const FUTILITY_MARGIN_BASE = 0.75;
    const FUTILITY_MARGIN_PER_DEPTH = 0.75;

    // Late Move Pruning thresholds: how many quiet moves get a full look
    // before the rest are skipped outright, scaled quadratically with
    // remaining depth so deeper (more consequential) nodes stay more
    // lenient than shallow ones -- see the LMP skip below, which shares
    // canPruneByEval's safety gate with the futility pruning here.
    const LMP_BASE = 4;
    const LMP_SCALE = 1;

    // Quiet moves actually searched at this node so far (i.e. that reached
    // make/unmake below, not ones skipped by futility/LMP) -- used only by
    // the history-malus update on a beta cutoff further down, so every
    // OTHER quiet move tried and found wanting here gets pushed down in
    // future move ordering, not just the one move that eventually wins
    // gets pushed up. Pulled from a preallocated per-ply pool (see
    // getQuietsScratch) instead of `[]` here, since this function runs at
    // every non-leaf node in the tree.
    const quietsSearched = getQuietsScratch(ply);
    let queenSquare = -1, queenAttacked = false;

    for (let i = 0; i < moveCount; i++) {
        if (i === sortAt) sortMoves(moveList, boardPos, color, ply);
        const move = i < sortAt ? first : moveList[i - sortAt];
        const attType = ((move.attPiece) & 7);
        const isQuiet = attType === None && !move.isPromoted;

        // A cheap evaluation or exchange estimate cannot rule out a
        // forcing check. Verify that on the resulting board before pruning.
        const forcingPawn = pieceType(move.piece) === Pawn &&
            ((WTM ? move.posTo >= 40 : move.posTo < 24) || (isQuiet && pawnThreat(move, boardPos, WTM)));
        // A threatened queen may have only one quiet retreat. Check once per
        // node, and only if a late queen move could otherwise be discarded.
        const queenMove = isQuiet && i > 0 && pieceType(move.piece) === Queen &&
            (canPruneByEval || depth >= 3);
        if (queenMove && queenSquare !== move.pos) {
            queenSquare = move.pos;
            queenAttacked = isSquareAttacked(boardPos, queenSquare, color);
        }
        const retreat = queenMove && queenAttacked;
        const prune = !retreat && canPruneByEval && i > 0 && !move.isPromoted && !move.isCastle && !forcingPawn &&
            (isQuiet ? (staticEval + FUTILITY_MARGIN_BASE + FUTILITY_MARGIN_PER_DEPTH * depth <= alpha ||
                i >= LMP_BASE + LMP_SCALE * depth * depth) : move.moveScoreGuess < 0);

        let childWKPos = WKPos;
        let childBKPos = BKPos;
        if (((move.piece) & 7) == King) {
            if (((move.piece) & 24) == Black) childBKPos = move.posTo;
            else childWKPos = move.posTo;
        }

        // Principal Variation Search: the first (best-ordered) move gets a
        // full-window search. Later moves are cheaply checked with a
        // null-window search first, and only re-searched with the full
        // window if that check suggests they might actually beat alpha.
        //
        // Late Move Reductions: moves ordered late (i.e. everything past the
        // hash move/killers/best-history moves sortMoves already floated to
        // the front) are usually not the best move in the position, so their
        // FIRST look is searched at a reduced depth instead of childDepth --
        // cheaper, and still enough to catch a genuinely strong move, since
        // any reduced search that beats alpha gets escalated back to
        // childDepth (still null-window) before the existing PVS re-search
        // logic above even runs. Skipped for captures/promotions (need full
        // strength to evaluate correctly) and while in check (already
        // handled by the check-extension above, and reducing on top of that
        // is the wrong direction). Checks always keep their full depth.
        const LMR_MIN_DEPTH = 3;
        const LMR_MIN_MOVE_INDEX = 3;
        const canReduce = !retreat && i >= LMR_MIN_MOVE_INDEX && depth >= LMR_MIN_DEPTH &&
            !inCheck && isQuiet && !move.isCastle && !forcingPawn;
        let reduction = 0;
        if (canReduce) {
            reduction = i >= 6 && depth >= 5 ? 2 : 1;
            // Search poorly ranked quiet moves more selectively in probe windows.
            if (probe && depth >= 4 && (i >= 12 || (i >= 6 && move.moveScoreGuess < 0))) reduction++;
            if (move.moveScoreGuess >= 12) reduction--;
            reduction = Math.min(depth - 2, reduction);
        }

        const checkCandidate = (prune || reduction) && mayGiveCheck(move, WTM ? BKPos : WKPos);
        if (prune && !checkCandidate) continue;

        // Make/unmake: boardPos is ONE shared, mutable array for the whole
        // search tree (not a clone per move) -- makeMove mutates it in
        // place and returns an undo record; the try/finally guarantees
        // unmakeMove restores it before this iteration ends, no matter
        // which branch below returns or whether something throws, so a
        // future edit adding another exit path can't accidentally skip it.
        let evalScore;
        const undo = makeMove(move, boardPos);
        try {
            if (checkCandidate) {
                const checking = isSquareAttacked(boardPos, WTM ? BKPos : WKPos, WTM ? White : Black);
                if (prune && !checking) continue;
                if (checking) reduction = 0;
            }
            if (isQuiet) quietsSearched.push(move);
            const childHash = updateHashForMove(hash, move, previousRights, boardPos);
            if (i === 0) {
                evalScore = -Search(childDepth, nextWTM, boardPos, move, childWKPos, childBKPos, -beta, -alpha, childExtensions, childHash, ply + 1);
            } else {
                const reducedDepth = Math.max(0, childDepth - reduction);
                evalScore = -Search(reducedDepth, nextWTM, boardPos, move, childWKPos, childBKPos, -alpha - PROBE_WIDTH, -alpha, childExtensions, childHash, ply + 1);
                if (!searchAborted && reduction > 0 && evalScore > alpha) {
                    // The reduced look unexpectedly beat alpha -- confirm at the
                    // real depth before trusting it (still null-window).
                    evalScore = -Search(childDepth, nextWTM, boardPos, move, childWKPos, childBKPos, -alpha - PROBE_WIDTH, -alpha, childExtensions, childHash, ply + 1);
                }
                if (!searchAborted && evalScore > alpha && evalScore < beta) {
                    evalScore = -Search(childDepth, nextWTM, boardPos, move, childWKPos, childBKPos, -beta, -alpha, childExtensions, childHash, ply + 1);
                }
            }
        } finally {
            unmakeMove(undo, boardPos);
        }

        if (searchAborted) return alpha;

        if (evalScore >= beta) {
            if (isQuiet) {
                if (ply < MAX_KILLER_DEPTH && !moveEquals(killerMoves[ply][0], move)) {
                    killerMoves[ply][1] = killerMoves[ply][0];
                    killerMoves[ply][0] = move;
                }
                adjustHistory(move, Math.min(512, depth * depth));
            }
            // History malus: every OTHER quiet move already searched at
            // this node (whether or not the move that actually caused this
            // cutoff was itself quiet) turned out not to be good enough to
            // cause it -- push their history score down by the same margin
            // a cutting quiet move gets pushed up just above. Without this,
            // a quiet move that gets tried constantly but rarely cuts looks
            // identical to sortMoves as one that's tried rarely but always
            // cuts, even though telling those two apart is the entire point
            // of the history heuristic. Compared by reference (not
            // moveEquals) since quietsSearched holds the exact Move objects
            // from this node's own moveList.
            for (let j = 0; j < quietsSearched.length; j++) {
                const qm = quietsSearched[j];
                if (qm !== move) adjustHistory(qm, -Math.min(512, depth * depth));
            }
            storeTTEntry(ttIndex, hash, depth, scoreToTT(beta, ply), TT_BETA, move);
            return beta;
        }
        if (evalScore > alpha) {
            alpha = evalScore;
            bestMove = move;
        }
    }

    const flag = alpha <= originalAlpha ? TT_ALPHA : TT_EXACT;
    storeTTEntry(ttIndex, hash, depth, scoreToTT(alpha, ply), flag, bestMove);

    return alpha;
}

function boardToText(boardPos) {
    let str = "";
    for (let i = 0; i < 64; i++) {
        if (((boardPos[i]) & 24) == Black) {
            if (((boardPos[i]) & 7) == King) {
                str += "k";
            } else if (((boardPos[i]) & 7) == Queen) {
                str += "q";
            } else if (((boardPos[i]) & 7) == Rook) {
                str += "r";
            } else if (((boardPos[i]) & 7) == Knight) {
                str += "n";
            } else if (((boardPos[i]) & 7) == Bishop) {
                str += "b";
            } else if (((boardPos[i]) & 7) == Pawn) {
                str += "p";
            }
        } else if (((boardPos[i]) & 24) == White) {
            if (((boardPos[i]) & 7) == King) {
                str += "K";
            } else if (((boardPos[i]) & 7) == Queen) {
                str += "Q";
            } else if (((boardPos[i]) & 7) == Rook) {
                str += "R";
            } else if (((boardPos[i]) & 7) == Knight) {
                str += "N";
            } else if (((boardPos[i]) & 7) == Bishop) {
                str += "B";
            } else if (((boardPos[i]) & 7) == Pawn) {
                str += "P";
            }
        } else {
            str += "0";
        }
    }
    return str;
}

// Unlike captures (naturally self-limiting -- there are only so many pieces
// left to take), a chain of checks isn't bounded by anything on its own: a
// forced sequence of check-evade-check-evade could otherwise recurse the
// full-legal-move branch below arbitrarily deep, burning the entire search's
// time budget inside one quiescence call instead of getting anywhere near
// the rest of the tree. Capped the same way the main search already caps
// check extensions. At the limit, still resolve mate and score legal
// evasions, but do not start a new capture sequence.
const MAX_QUIESCENCE_CHECK_PLIES = 6;

// When the king is not in check, leaving its square cannot uncover
// an attack on a neighboring destination through that square.
function hasKingEscape(board, king, enemy, own) {
    const mask = KING_ATTACKS[king];
    let lo = mask.lo & ~own.lo, hi = mask.hi & ~own.hi;
    while (lo || hi) {
        const sq = lo ? bitScanForward32(lo) : 32 + bitScanForward32(hi);
        if (!isSquareAttacked(board, sq, enemy)) return true;
        if (lo) lo &= lo - 1;
        else hi &= hi - 1;
    }
    return false;
}

function SearchAllCapture(WTM, boardPos, lm, WKPos, BKPos, alpha, beta, ply, qCheckPlies, hash) {
    asdsa++;
    if (searchAborted) return alpha;
    if ((asdsa & deadlineCheckMask) === 0 && Date.now() >= searchDeadline) {
        searchAborted = true;
        return alpha;
    }

    const opponentColor = WTM ? Black : White;
    const ownKingPos = WTM ? WKPos : BKPos;
    const inCheck = isSquareAttacked(boardPos, ownKingPos, opponentColor);
    if (hash === undefined) {
        if (checkInsufficientMaterial(boardPos)) return 0;
        const ending = kpkScore(boardPos, WTM, WKPos, BKPos);
        if (ending !== null) return ending;
    }
    if (!inCheck) {
        const bb = syncBitboards(boardPos);
        const own = WTM ? bb.white : bb.black;
        // In sparse positions a static material score can turn a stalemate
        // into a phantom win. Probe legal moves only when the king is boxed in.
        if (countBits32(own.lo) + countBits32(own.hi) <= 3 &&
            !hasKingEscape(boardPos, ownKingPos, opponentColor, own) &&
            !getAllMoves(WTM, boardPos, lm, WKPos, BKPos).length) return 0;
    }

    // Captures alone aren't enough while in check: a forced king move,
    // block, or capture of the checking piece might be the ONLY way to
    // survive, and none of those are guaranteed to be a "capture" the
    // ordinary quiescence loop below would ever generate. Without this,
    // a checkmate landing exactly at the search horizon was invisible --
    // SearchAllCapture would just statically evaluate the position (still
    // materially fine-looking, one move before disaster) instead of
    // recognizing the forced loss. Falls back to searching every legal
    // reply, same as the main search, but only when in check -- doing this
    // unconditionally would mean generating full move lists at every single
    // quiescence node, defeating the point of a captures-only search.
    if (inCheck) {
        const replies = sortMoves(getAllMoves(WTM, boardPos, lm, WKPos, BKPos, true), boardPos, opponentColor, null);
        if (replies.length === 0) {
            return -(MATE_SCORE - ply);
        }
        for (let i = 0; i < replies.length; i++) {
            const move = replies[i];
            let childWKPos = WKPos;
            let childBKPos = BKPos;
            if (((move.piece) & 7) == King) {
                if (((move.piece) & 24) == Black) childBKPos = move.posTo;
                else childWKPos = move.posTo;
            }
            let evalScore;
            const undo = makeMove(move, boardPos);
            try {
                if (qCheckPlies >= MAX_QUIESCENCE_CHECK_PLIES) {
                    const checked = isSquareAttacked(boardPos, WTM ? childBKPos : childWKPos, WTM ? White : Black);
                    if (!getAllMoves(!WTM, boardPos, move, childWKPos, childBKPos).length) {
                        evalScore = checked ? MATE_SCORE - ply - 1 : 0;
                    } else {
                        evalScore = checkInsufficientMaterial(boardPos) ? 0 : Evaluate(WTM, boardPos);
                    }
                } else {
                    evalScore = -SearchAllCapture(!WTM, boardPos, move, childWKPos, childBKPos, -beta, -alpha, ply + 1, qCheckPlies + 1);
                }
            } finally {
                unmakeMove(undo, boardPos);
            }
            if (evalScore >= beta) return beta;
            if (evalScore > alpha) alpha = evalScore;
        }
        return alpha;
    }

    // The main search already computed a key at the horizon. Deeper
    // capture-only nodes avoid the cost of maintaining another hash.
    const standPat = searchEvaluation(WTM, boardPos, hash);
    if (standPat >= beta) {
        return beta;
    }
    alpha = Math.max(alpha, standPat);

    const moveList = sortMoves(getAllCaptureMoves(WTM, boardPos, lm, WKPos, BKPos, ply, false), boardPos, opponentColor, null);

    for (let i = 0; i < moveList.length; i++) {
        const move = moveList[i];
        let childWKPos = WKPos;
        let childBKPos = BKPos;
        if (((move.piece) & 7) == King) {
            if (((move.piece) & 24) == Black) childBKPos = move.posTo;
            else childWKPos = move.posTo;
        }
        let evalScore;
        const undo = makeMove(move, boardPos);
        try {
            // Even a material sacrifice can force mate. Include checking
            // captures and promotions regardless of exchange score.
            if (!move.isPromoted && move.moveScoreGuess < 0 &&
                !isSquareAttacked(boardPos, WTM ? BKPos : WKPos, WTM ? White : Black)) continue;
            // qCheckPlies carries over unchanged here (not reset to 0): a
            // capture doesn't "use up" the in-check budget, but it also
            // shouldn't refill it -- only the in-check branch above ever
            // increments it, so an ordinary capture reply just passes
            // through whatever budget remains from before.
            evalScore = -SearchAllCapture(!WTM, boardPos, move, childWKPos, childBKPos, -beta, -alpha, ply + 1, qCheckPlies);
        } finally {
            unmakeMove(undo, boardPos);
        }
        if (evalScore >= beta) {
            return beta;
        }
        if (evalScore > alpha) alpha = evalScore;
    }

    return alpha;
}

function pieceValue(type) {
    if (type == Queen) {
        return 9;
    } else if (type == Rook) {
        return 5;
    } else if (type == Knight) {
        return 3;
    } else if (type == Bishop) {
        return 3;
    } else if (type == Pawn) {
        return 1;
    } else {
        return 0;
    }
}

// The contested square holds the latest capturer. Keep it out of the
// remaining pieces so the original victim can never rejoin the exchange.
function exchangeReply(bb, square, color, remaining, victim) {
    const enemy = color === White ? Black : White;
    const pieces = bb.piece[color];
    let diagonal, straight;
    for (let type = Pawn; type <= King; type++) {
        const pool = pieces[type];
        if (!(pool.lo & remaining.lo) && !(pool.hi & remaining.hi)) continue;
        let attacks;
        switch (type) {
            case Pawn: attacks = PAWN_ATTACKS[enemy][square]; break;
            case Knight: attacks = KNIGHT_ATTACKS[square]; break;
            case Bishop: attacks = diagonal = bishopAttacks(square, remaining); break;
            case Rook: attacks = straight = rookAttacks(square, remaining); break;
            case Queen: attacks = or64(diagonal || bishopAttacks(square, remaining),
                straight || rookAttacks(square, remaining)); break;
            case King: attacks = KING_ATTACKS[square]; break;
        }
        let lo = attacks.lo & pool.lo & remaining.lo;
        let hi = attacks.hi & pool.hi & remaining.hi;
        while (lo || hi) {
            const from = lo ? bitScanForward32(lo) : 32 + bitScanForward32(hi);
            if (lo) lo &= lo - 1;
            else hi &= hi - 1;
            const next = andNot64(remaining, squareBit(from));
            // A king may only capture on a square free of enemy attacks.
            if (type === King) return exchangeDefended(bb.piece[enemy], square, color, next) ? 0 : victim;
            // Moving a pinned piece is legal if it stays on the pin line.
            const king = bitScanForward(pieces[King]);
            if (testBit64(queenAttacks(king, remaining), from) &&
                exchangeSliderAttack(bb.piece[enemy], king, next, or64(next, squareBit(square)))) continue;
            const promotes = type === Pawn && (square < 8 || square >= 56);
            const value = pieceValue(promotes ? Queen : type);
            const gain = victim + (promotes ? value - 1 : 0);
            // Either side can decline a losing recapture.
            return Math.max(0, gain - exchangeReply(bb, square, enemy, next, value));
        }
    }
    return 0;
}

function exchangeSliderAttack(pieces, square, remaining, occupancy) {
    const d = bishopAttacks(square, occupancy), r = rookAttacks(square, occupancy);
    const b = pieces[Bishop], q = pieces[Queen], t = pieces[Rook];
    return (d.lo & remaining.lo & (b.lo | q.lo)) | (d.hi & remaining.hi & (b.hi | q.hi)) |
        (r.lo & remaining.lo & (t.lo | q.lo)) | (r.hi & remaining.hi & (t.hi | q.hi));
}

function exchangeDefended(pieces, square, kingColor, remaining) {
    const p = PAWN_ATTACKS[kingColor][square], n = KNIGHT_ATTACKS[square], k = KING_ATTACKS[square];
    return (remaining.lo & ((p.lo & pieces[Pawn].lo) | (n.lo & pieces[Knight].lo) | (k.lo & pieces[King].lo))) |
        (remaining.hi & ((p.hi & pieces[Pawn].hi) | (n.hi & pieces[Knight].hi) | (k.hi & pieces[King].hi))) |
        exchangeSliderAttack(pieces, square, remaining, remaining);
}

function seeCapture(boardPos, move) {
    const bb = syncBitboards(boardPos);
    const enemy = (move.piece & 24) === White ? Black : White;
    const remaining = andNot64(bb.all, or64(squareBit(move.pos), squareBit(move.isEnp ? move.enpTo : move.posTo)));
    const victim = pieceValue(pieceType(move.attPiece));
    const occupant = pieceType(move.isPromoted ? move.promotedTo : move.piece);
    // Promotion gain is added separately when scoring moves.
    return victim - exchangeReply(bb, move.posTo, enemy, remaining, pieceValue(occupant));
}

const orderingTables = [null, pawnMap, knightMap, bishopMap, rookMap, queenMap, kingMapMiddle];
const endgameTables = [null, pawnMapEnd, knightMap, bishopMap, rookMapEnd, queenMap, kingMapEnd];

function sortMoves(moveList, boardPos, defenderColor, ply) {
    const enemyPawns = boardPos ? syncBitboards(boardPos).piece[defenderColor][Pawn] : null;
    const pawnSources = PAWN_ATTACKS[defenderColor === White ? Black : White];
    const killers = ply != null && ply < MAX_KILLER_DEPTH ? killerMoves[ply] : null;
    for (let i = 0; i < moveList.length; i++) {
        const move = moveList[i];
        let moveScoreGuess = 0;
        const movePieceType = ((move.piece) & 7);
        const attPieceType = ((move.attPiece) & 7);
        // Quiet ordering needs only pawn control. Full sliding attack
        // lookups and exchange estimates are reserved for captures.
        const sources = pawnSources[move.posTo];
        const pawnDefended = enemyPawns && ((sources.lo & enemyPawns.lo) | (sources.hi & enemyPawns.hi));

        if (attPieceType != None) {
            // SEE accounts for defenders, unlike plain MVV-LVA — a capture
            // that just loses material outright sorts below quiet moves
            // instead of ahead of them.
            if (!boardPos) {
                moveScoreGuess = 10 * pieceValue(attPieceType) - pieceValue(movePieceType);
            } else {
                moveScoreGuess = 100 * seeCapture(boardPos, move);
            }
        } else {
            // Quiet moves: order by history score, with a bonus for killer
            // moves (quiet moves that caused a cutoff elsewhere at this same
            // depth) — both cheap proxies for "likely good" that don't
            // require searching the move to find out.
            const table = orderingTables[movePieceType];
            const flip = pieceColor(move.piece) === White ? 56 : 0;
            const positionalGain = table[move.posTo ^ flip] - table[move.pos ^ flip];
            moveScoreGuess = historyTable[historyIndex(move)] / 50 + positionalGain / 20;
            if (boardPos && movePieceType === Pawn && pawnThreat(move, boardPos, flip !== 0)) {
                moveScoreGuess += 8;
            }
            if (killers && (moveEquals(move, killers[0]) || moveEquals(move, killers[1]))) {
                moveScoreGuess += 15;
            }
        }

        if (attPieceType !== None && moveScoreGuess === 0) moveScoreGuess = 20 - pieceValue(movePieceType);
        if (move.isPromoted) {
            moveScoreGuess += 100 * (pieceValue(pieceType(move.promotedTo)) - pieceValue(Pawn));
        }

        if (pawnDefended && attPieceType === None) {
            moveScoreGuess -= pieceValue(movePieceType);
        }

        move.moveScoreGuess = moveScoreGuess;
    }

    // Short, often nearly ordered lists. Keep equal scores in generation order.
    for (let i = 1; i < moveList.length; i++) {
        const move = moveList[i];
        let j = i;
        while (j && moveList[j - 1].moveScoreGuess < move.moveScoreGuess) {
            moveList[j] = moveList[j - 1];
            j--;
        }
        moveList[j] = move;
    }

    return moveList;
}

function playAi() {
    // let val = Search(4, whiteToMove, boardPosition, lastMove, WhiteKingPos, BlackKingPos, -999999, 999999);
    reachedPosition.clear();
    let WTM;
    if (whiteToMove) {
        WTM = false;
    } else {
        WTM = true;
    }
    let minVal = -9999999;
    let color;
    if (whiteToMove) {
        color = Black;
    } else {
        color = White;
    }
    let attackedPos = getAttackedPosition(boardPosition, color);
    let moveList = sortMoves(getAllMoves(whiteToMove, boardPosition, lastMove, WhiteKingPos, BlackKingPos), attackedPos);
    // console.log(moveList);
    let mv;
    let depth = 3;
    if (pieceCount <= 5) {
        depth = 4;
    } else if (pieceCount <= 10) {
        depth = 3;
    }
    moveList.forEach((move) => {
        let newBoardPos = moveToBoard(move, boardPosition);
        let lm = move;
        let val;
        if (((move.piece) & 7) == King) {
            if (((move.piece) & 24) == Black) {
                val = -Search(depth, WTM, newBoardPos, lm, WhiteKingPos, move.posTo, -999999, 999999);
            } else {
                val = -Search(depth, WTM, newBoardPos, lm, move.posTo, BlackKingPos, -999999, 999999);
            }
        } else {
            val = -Search(depth, WTM, newBoardPos, lm, WhiteKingPos, BlackKingPos, -999999, 999999);
        }
        if (minVal < val) {
            minVal = val;
            mv = move;
        } else if (minVal == val) {
            let rand = Math.random();
            if (rand < 0.5) {
                mv = move;
            }
        }
    });
    // if (!whiteToMove) {
    //     minVal *= -1;
    // }
    console.log(minVal);
    console.log(asdsa);
    asdsa = 0;
    return mv;
}

// Expanded chess opening book
// Moves are in UCI (coordinate) notation, space-separated, in a single string per line.
// Organized by opening family / ECO-ish grouping, with named comments.

const openingBookLines = [
    "g1f3 d7d5 g2g3 g7g6 d2d4 g8f6 f1g2 f8g7 e1g1 e8g8 c2c4",
    "g1f3 d7d5 g2g3 g7g6 d2d4 f8g7 f1g2 g8f6 e1g1 e8g8 c2c4",

    // =========================================================
    // 1. e4 e5 — Open Games
    // =========================================================

    // --- Ruy Lopez (Spanish) ---
    "e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 g8f6 e1g1 f8e7 f1e1 b7b5 a4b3 d7d6 c2c3 e8g8 h2h3 c6a5 b3c2 c7c5 d2d4 d8c7", // Ruy Lopez, Closed, Chigorin Variation
    "e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 g8f6 e1g1 f8e7 f1e1 b7b5 a4b3 e8g8 c2c3 d7d5 e4d5 f6d5 f3e5 c6e5 e1e5 c7c6 d2d4 e7d6 e5e1 d8h4 g2g3 h4h3", // Ruy Lopez, Marshall Attack, main line
    "e2e4 e7e5 g1f3 b8c6 f1b5 g8f6 e1g1 f6e4 d2d4 e4d6 b5c6 d7c6 d4e5 d6f5 d1d8 e8d8", // Ruy Lopez, Berlin Defense (endgame)
    "e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5c6 d7c6 e1g1 f7f6",                              // Ruy Lopez, Exchange Variation
    "e2e4 e7e5 g1f3 b8c6 f1b5 d7d6 d2d4 c8d7",                                        // Ruy Lopez, Steinitz Defense
    "e2e4 e7e5 g1f3 b8c6 f1b5 f7f5",                                                  // Ruy Lopez, Schliemann/Jaenisch Gambit
    "e2e4 e7e5 g1f3 b8c6 f1b5 g7g6",                                                  // Ruy Lopez, Smyslov/Fianchetto Defense
    "e2e4 e7e5 g1f3 g8f6",                                                            // Ruy Lopez move order transposition

    // --- Italian Game ---
    "e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 c2c3 g8f6 d2d4 e5d4 c3d4 c5b4",                    // Giuoco Piano, main line
    "e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 b2b4 c5b4 c2c3 b4a5 d2d4",                          // Evans Gambit
    "e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 f3g5 d7d5 e4d5 f6d5 g5f7 e8f7",                     // Two Knights, Fried Liver Attack
    "e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 d2d3 f8c5 c2c3",                                    // Italian, Giuoco Pianissimo
    "e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 f3g5 d7d5 e4d5 c6a5",                               // Two Knights, Polerio Defense

    // --- Scotch Game ---
    "e2e4 e7e5 g1f3 b8c6 d2d4 e5d4 f3d4 f8c5 c1e3 d8f6",                              // Scotch Game, Classical
    "e2e4 e7e5 g1f3 b8c6 d2d4 e5d4 f3d4 g8f6 d4c6 b7c6 e4e5 d8e7",                     // Scotch Game, Mieses Variation
    "e2e4 e7e5 g1f3 b8c6 d2d4 e5d4 f3d4 f8b4 b1c3",                                    // Scotch, Four Knights style

    // --- Four Knights / Three Knights ---
    "e2e4 e7e5 g1f3 b8c6 b1c3 g8f6 f1b5 f8b4",                                        // Four Knights, Spanish
    "e2e4 e7e5 g1f3 b8c6 b1c3 g8f6 d2d4 e5d4 f3d4",                                    // Four Knights, Scotch style
    "e2e4 e7e5 b1c3 g8f6 g1f3 b8c6",                                                   // Three Knights Game

    // --- Vienna Game ---
    "e2e4 e7e5 b1c3 g8f6 f2f4 d7d5",                                                   // Vienna Gambit
    "e2e4 e7e5 b1c3 b8c6 f1c4 g8f6 d2d3 f8c5",                                         // Vienna, Bishop's Opening style
    "e2e4 e7e5 b1c3 f8c5 g1f3 d7d6",                                                   // Vienna, quiet system

    // --- Petrov (Russian) Defense ---
    "e2e4 e7e5 g1f3 g8f6 f3e5 d7d6 e5f3 f6e4 d2d4 d6d5 f1d3 b8c6 e1g1 f8e7",           // Petrov, Classical
    "e2e4 e7e5 g1f3 g8f6 f3e5 d7d6 e5f3 f6e4 d1e2 d8e7 e2e4 d6d5",                     // Petrov, Steinitz Attack
    "e2e4 e7e5 g1f3 g8f6 b1c3 b8c6",                                                   // Petrov move-order/Four Knights transposition

    // --- King's Gambit ---
    "e2e4 e7e5 f2f4 e5f4 g1f3 g7g5 h2h4 g5g4 f3e5 d8h4",                              // King's Gambit Accepted, main
    "e2e4 e7e5 f2f4 e5f4 f1c4 d8h4 e1f1",                                              // King's Gambit, Bishop's Gambit
    "e2e4 e7e5 f2f4 f8c5",                                                             // King's Gambit Declined, Classical
    "e2e4 e7e5 f2f4 d7d5 e4d5 e5f4",                                                    // Falkbeer Counter-Gambit

    // --- Bishop's Opening / Center Game / Danish ---
    "e2e4 e7e5 f1c4 g8f6 d2d3 f8c5",                                                   // Bishop's Opening
    "e2e4 e7e5 d2d4 e5d4 d1d4 b8c6 d4e3",                                              // Center Game
    "e2e4 e7e5 d2d4 e5d4 c2c3 d4c3 f1c4 c3b2 c1b2",                                    // Danish Gambit

    // --- Philidor / Latvian / Elephant / Nimzowitsch ---
    "e2e4 e7e5 g1f3 d7d6 d2d4 g8f6 b1c3 b8d7",                                         // Philidor Defense
    "e2e4 e7e5 f2f4 f7f5",                                                             // Latvian Gambit-ish (King's Gambit reversed)
    "e2e4 e7e5 g1f3 d7d5",                                                             // Elephant Gambit
    "e2e4 b8c6",                                                                       // Nimzowitsch Defense

    // =========================================================
    // 2. e4 c5 — Sicilian Defense
    // =========================================================

    "e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 a7a6",                              // Najdorf Variation
    "e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 a7a6 f2f3 e7e5 d4b3 f8e7 c1e3 e8g8 d1d2 b8d7 e1c1", // Najdorf, English Attack, main tabiya
    "e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 b8c6 c1e3 g7g6",                              // Dragon Variation
    "e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 b8c6 c1e3 g7g6 f2f3 f8g7 d1d2 e8g8 e1c1 d6d5", // Dragon, Yugoslav Attack, main line (9...d5)
    "e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 b8c6 f1e2 g7g6",                              // Dragon, quiet setups
    "e2e4 c7c5 g1f3 b8c6 d2d4 c5d4 f3d4 g8f6 b1c3 e7e6",                              // Classical Sicilian, Scheveningen-like
    "e2e4 c7c5 g1f3 e7e6 d2d4 c5d4 f3d4 g8f6 b1c3 d7d6",                              // Scheveningen Variation
    "e2e4 c7c5 g1f3 e7e6 d2d4 c5d4 f3d4 b8c6 b1c3 d8c7 f1e2 g8f6 e1g1 f8b4",           // Taimanov Variation, main line
    "e2e4 c7c5 g1f3 e7e6 d2d4 c5d4 f3d4 a7a6",                                        // Kan Variation
    "e2e4 c7c5 g1f3 b8c6 d2d4 c5d4 f3d4 g8f6 b1c3 e7e5",                              // Sveshnikov Variation
    "e2e4 c7c5 g1f3 b8c6 d2d4 c5d4 f3d4 e7e5",                                        // Kalashnikov Variation
    "e2e4 c7c5 g1f3 b8c6 f1b5 g7g6",                                                  // Rossolimo Variation
    "e2e4 c7c5 g1f3 b8c6 f1b5 e7e6",                                                  // Rossolimo, alternate
    "e2e4 c7c5 g1f3 d7d6 f1b5 c8d7",                                                  // Moscow Variation
    "e2e4 c7c5 b1c3 b8c6 g2g3 g7g6 f1g2 f8g7",                                        // Closed Sicilian
    "e2e4 c7c5 c2c3 g8f6 e4e5 f6d5 d2d4 c5d4 g1f3",                                    // Alapin Variation
    "e2e4 c7c5 b1c3 b8c6 f2f4 g7g6",                                                   // Grand Prix Attack
    "e2e4 c7c5 d2d4 c5d4 c2c3 d4c3 b1c3 b8c6",                                        // Smith-Morra Gambit
    "e2e4 c7c5 g1f3 g7g6",                                                             // Hyperaccelerated Dragon
    "e2e4 c7c5 g1f3 e7e6 c2c4",                                                        // Sicilian, Kan/Taimanov with c4

    // =========================================================
    // 3. e4 e6 — French Defense
    // =========================================================

    "e2e4 e7e6 d2d4 d7d5 b1c3 f8b4",                                                  // Winawer Variation
    "e2e4 e7e6 d2d4 d7d5 b1c3 f8b4 e4e5 c7c5 a2a3 b4c3 b2c3",                          // Winawer, Advance main
    "e2e4 e7e6 d2d4 d7d5 b1c3 g8f6 c1g5 f8e7 e4e5 f6d7",                              // Classical, Steinitz Variation
    "e2e4 e7e6 d2d4 d7d5 b1c3 g8f6 c1g5 d5e4",                                        // French, Burn Variation
    "e2e4 e7e6 d2d4 d7d5 b1d2 g8f6 e4e5 f6d7",                                        // Tarrasch, Closed
    "e2e4 e7e6 d2d4 d7d5 b1d2 c7c5",                                                  // Tarrasch, Open
    "e2e4 e7e6 d2d4 d7d5 e4e5 c7c5 c2c3 b8c6 g1f3 d8b6",                              // Advance Variation
    "e2e4 e7e6 d2d4 d7d5 e4d5 e6d5",                                                  // Exchange Variation
    "e2e4 e7e6 d2d4 d7d5 b1c3 d5e4 c3e4 g8f6 e4f6 g7f6",                              // Rubinstein Variation
    "e2e4 e7e6 b1c3 d7d5 g1f3",                                                       // French, Two Knights

    // =========================================================
    // 4. e4 c6 — Caro-Kann Defense
    // =========================================================

    "e2e4 c7c6 d2d4 d7d5 b1c3 d5e4 c3e4 c8f5 e4g3 f5g6 h2h4 h7h6 g1f3 b8d7 h4h5 g6h7 f1d3 h7d3 d1d3", // Classical Variation, main line
    "e2e4 c7c6 d2d4 d7d5 b1c3 d5e4 c3e4 b8d7",                                        // Karpov Variation
    "e2e4 c7c6 d2d4 d7d5 e4e5 c8f5 g1f3 e7e6 f1e2 c6c5",                              // Advance Variation
    "e2e4 c7c6 d2d4 d7d5 e4d5 c6d5 c2c4",                                             // Panov-Botvinnik Attack
    "e2e4 c7c6 d2d4 d7d5 e4d5 c6d5 f1d3",                                             // Exchange Variation
    "e2e4 c7c6 b1c3 d7d5 g1f3 c8g4",                                                  // Two Knights Variation
    "e2e4 c7c6 d2d4 d7d5 b1d2 d5e4 d2e4 g8f6",                                        // Modern Variation (Smyslov/Bronstein order)
    "e2e4 c7c6 d2d4 d7d5 f2f3 d5e4 f3e4 e7e5",                                        // Fantasy Variation

    // =========================================================
    // 5. e4 d5 — Scandinavian Defense
    // =========================================================

    "e2e4 d7d5 e4d5 d8d5 b1c3 d5a5 d2d4 g8f6 g1f3 c8g4",                              // Main Line
    "e2e4 d7d5 e4d5 d8d5 b1c3 d5d6",                                                  // Scandinavian, Qd6
    "e2e4 d7d5 e4d5 g8f6 d2d4 f6d5 g1f3 g7g6",                                        // Modern (Nf6) Variation
    "e2e4 d7d5 e4d5 g8f6 c2c4 c7c6 d2d4 c6d5 c4d5",                                   // Icelandic-Palme Gambit style

    // =========================================================
    // 6. e4 d6 / g6 — Pirc / Modern Defense
    // =========================================================

    "e2e4 d7d6 d2d4 g8f6 b1c3 g7g6 f2f4 f8g7",                                        // Pirc, Austrian Attack
    "e2e4 d7d6 d2d4 g8f6 b1c3 g7g6 g1f3 f8g7 f1e2 e8g8",                              // Pirc, Classical
    "e2e4 g7g6 d2d4 f8g7 b1c3 d7d6 f2f4 a7a6",                                        // Modern Defense
    "e2e4 g7g6 d2d4 f8g7 g1f3 d7d6 f1c4",                                             // Modern, Bishop's setup

    // =========================================================
    // 7. e4 Nf6 — Alekhine Defense
    // =========================================================

    "e2e4 g8f6 e4e5 f6d5 d2d4 d7d6 g1f3 g7g6",                                        // Alekhine, Modern Variation
    "e2e4 g8f6 e4e5 f6d5 d2d4 d7d6 c2c4 d5b6 f2f4",                                   // Alekhine, Four Pawns Attack
    "e2e4 g8f6 e4e5 f6d5 b1c3 d5c3 d2c3",                                             // Alekhine, Exchange-ish (Sämisch)

    // =========================================================
    // 8. d4 d5 — Queen's Gambit & Slav complexes
    // =========================================================

    "d2d4 d7d5 c2c4 e7e6 b1c3 g8f6 c1g5 f8e7 e2e3 e8g8 g1f3 b8d7 a1c1 c7c6 f1d3 d5c4 d3c4 f6d5", // QGD, Orthodox, main line (Capablanca freeing maneuver)
    "d2d4 d7d5 c2c4 e7e6 c4d5 e6d5 b1c3 b8c6 g1f3 g8f6",                              // QGD, Exchange Variation
    "d2d4 d7d5 c2c4 e7e6 b1c3 g8f6 g1f3 c7c5 c4d5 f6d5 e2e4 d5c3 b2c3 c5d4 c3d4",     // Semi-Tarrasch Defense
    "d2d4 d7d5 c2c4 e7e6 b1c3 g8f6 c1g5 b8d7 e2e3 c7c6 g1f3 d8a5",                    // QGD, Cambridge Springs
    "d2d4 d7d5 c2c4 e7e6 b1c3 g8f6 c1g5 f8e7 e2e3 e8g8 g1f3 h7h6 g5h4 b7b6",           // QGD, Tartakower Variation
    "d2d4 d7d5 c2c4 d5c4 g1f3 g8f6 e2e3 e7e6 f1c4 c7c5",                              // Queen's Gambit Accepted
    "d2d4 d7d5 c2c4 c7c6 g1f3 g8f6 b1c3 d5c4 a2a4 c8f5 e2e3 e7e6 f1c4 f8b4 e1g1 e8g8", // Slav Defense, main line
    "d2d4 d7d5 c2c4 c7c6 g1f3 g8f6 b1c3 e7e6 e2e3 b8d7 f1d3 d5c4 d3c4 b7b5",           // Semi-Slav, Meran Variation
    "d2d4 d7d5 c2c4 c7c6 g1f3 g8f6 b1c3 e7e6 c1g5 h7h6",                              // Semi-Slav, Botvinnik/Anti-Meran
    "d2d4 d7d5 c2c4 c7c6 g1f3 g8f6 b1c3 a7a6",                                        // Chebanenko Slav
    "d2d4 d7d5 c1f4 g8f6 e2e3 e7e6 g1f3 f8d6 f4g3",                                   // London System
    "d2d4 d7d5 g1f3 g8f6 e2e3 e7e6 f1d3 c7c5 c2c3 b8c6",                              // Colle System
    "d2d4 g8f6 c1g5 e7e6 e2e4 h7h6 g5f6 d8f6",                                        // Trompowsky Attack
    "d2d4 d7d5 b1c3 g8f6 c1g5 b8d7",                                                  // Veresov Opening
    "d2d4 d7d5 c2c4 c7c6 c4d5 c6d5 b1c3 b8c6 g1f3 g8f6",                              // Exchange Slav

    // =========================================================
    // 9. d4 Nf6 — Indian Defenses
    // =========================================================

    "d2d4 g8f6 c2c4 g7g6 b1c3 f8g7 e2e4 d7d6 g1f3 e8g8 f1e2 e7e5 e1g1 b8c6 d4d5 c6e7 f3e1 f6d7 e1d3 f7f5", // King's Indian, Classical, Mar del Plata
    "d2d4 g8f6 c2c4 g7g6 b1c3 f8g7 e2e4 d7d6 f2f3 e8g8 c1e3",                          // King's Indian, Sämisch
    "d2d4 g8f6 c2c4 g7g6 b1c3 f8g7 e2e4 d7d6 f2f4",                                    // King's Indian, Four Pawns Attack
    "d2d4 g8f6 c2c4 g7g6 g1f3 f8g7 g2g3 e8g8 f1g2 d7d6",                              // King's Indian, Fianchetto
    "d2d4 g8f6 c2c4 g7g6 b1c3 d7d5 c4d5 f6d5 e2e4 d5c3 b2c3 f8g7 f1c4 c7c5 g1e2 b8c6 c1e3", // Grünfeld, Exchange Variation, Classical main line
    "d2d4 g8f6 c2c4 g7g6 b1c3 d7d5 d1b3",                                             // Grünfeld, Russian System
    "d2d4 g8f6 c2c4 g7g6 g1f3 f8g7 g2g3 d7d5",                                        // Grünfeld, Fianchetto
    "d2d4 g8f6 c2c4 e7e6 b1c3 f8b4 d1c2 e8g8 a2a3 b4c3 c2c3 b7b6 c1g5 c8b7",           // Nimzo-Indian, Classical, main line
    "d2d4 g8f6 c2c4 e7e6 b1c3 f8b4 e2e3 e8g8 f1d3 d7d5",                              // Nimzo-Indian, Rubinstein
    "d2d4 g8f6 c2c4 e7e6 b1c3 f8b4 a2a3 b4c3 b2c3 c7c5",                              // Nimzo-Indian, Sämisch
    "d2d4 g8f6 c2c4 e7e6 b1c3 f8b4 g1f3 c7c5 g2g3",                                   // Nimzo-Indian, Kasparov/Fischer Variation
    "d2d4 g8f6 c2c4 e7e6 g1f3 b7b6 g2g3 c8b7 f1g2 f8e7",                              // Queen's Indian Defense
    "d2d4 g8f6 c2c4 e7e6 g1f3 b7b6 b1c3 c8b7 a2a3",                                   // Queen's Indian, Petrosian System
    "d2d4 g8f6 c2c4 e7e6 g1f3 d7d5 g2g3 f8e7 f1g2 e8g8",                              // Catalan Opening
    "d2d4 g8f6 c2c4 e7e6 g1f3 f8b4 b1d2",                                             // Bogo-Indian Defense
    "d2d4 g8f6 c2c4 c7c5 d4d5 e7e6 b1c3 e6d5 c4d5 d7d6 e2e4 g7g6",                     // Modern Benoni
    "d2d4 g8f6 c2c4 c7c5 d4d5 e7e5",                                                  // Czech Benoni
    "d2d4 g8f6 c2c4 c7c5 d4d5 b7b5",                                                  // Benko Gambit
    "d2d4 f7f5 g2g3 g8f6 f1g2 e7e6 g1f3 d7d5 e1g1 f8d6",                              // Dutch Defense, Stonewall
    "d2d4 f7f5 g2g3 g8f6 f1g2 g7g6 g1f3 f8g7 e1g1 e8g8",                              // Dutch Defense, Leningrad
    "d2d4 f7f5 g1f3 g8f6 g2g3 e7e6 f1g2 f8e7 e1g1 e8g8",                              // Dutch Defense, Classical
    "d2d4 g8f6 c2c4 e7e5 d4e5 f6e4",                                                  // Budapest Gambit

    // =========================================================
    // 10. Flank Openings
    // =========================================================

    "c2c4 c7c5 g1f3 g8f6 b1c3 b8c6 g2g3 g7g6 f1g2 f8g7",                              // English, Symmetrical
    "c2c4 g8f6 b1c3 e7e6 g1f3 b7b6 g2g3 c8b7 f1g2 f8e7",                              // English, Hedgehog setup
    "c2c4 e7e5 b1c3 g8f6 g1f3 b8c6 g2g3 d7d5 c4d5 f6d5",                              // English, Reversed Sicilian
    "c2c4 g8f6 b1c3 e7e5 g1f3 b8c6 g2g3 d7d5",                                        // English, Four Knights
    "c2c4 g8f6 b1c3 e7e6 e2e4 d7d5",                                                  // English, Mikenas-Carls
    "c2c4 e7e6 b1c3 d7d5 d2d4 g8f6",                                                  // English, QGD transposition
    "g1f3 d7d5 c2c4 e7e6 g2g3 g8f6 f1g2 f8e7 e1g1 e8g8",                              // Reti Opening
    "g1f3 g8f6 c2c4 g7g6 b1c3 f8g7 d2d4 e8g8",                                        // Reti / King's Indian transposition
    "f2f4 d7d5 g1f3 g8f6 e2e3 g7g6",                                                  // Bird's Opening
    "f2f4 d7d5 b2b3",                                                                 // Bird's Opening, Leningrad-ish
    "b2b3 e7e5 c1b2 b8c6 e2e3 g8f6",                                                  // Larsen's Opening
    "g1f3 d7d5 g2g3 g8f6 f1g2 c7c5 e1g1 b8c6",                                        // King's Indian Attack
    "b2b4 e7e5 c1b2 b8c6 e2e3 g8f6",                                                  // Polish Opening (Sokolsky)
    "g2g4 d7d5 f1g2 c8g4",                                                            // Grob's Attack
];
const openingBook = new Map();

function sqFromAlgebraic(s) {
    const file = s.charCodeAt(0) - 97; // 'a' -> 0
    const rank = s.charCodeAt(1) - 49; // '1' -> 0
    return rank * 8 + file;
}

function bookKey(boardPos, WTM) {
    return boardToText(boardPos) + (WTM ? "w" : "b");
}

// Prefer established central and flank openings. Keep the other lines
// available when the opponent chooses them or transposes into them.
const preferredContinuations = new Map([
    ["", "e2e4 d2d4 c2c4 g1f3"],
    ["e2e4", "e7e5 c7c5 e7e6 c7c6"],
    ["d2d4", "d7d5 g8f6"],
    ["e2e4 e7e5", "g1f3 b1c3"],
    ["e2e4 c7c5", "g1f3 b1c3 c2c3"],
    ["e2e4 e7e5 g1f3", "b8c6 g8f6"],
    ["e2e4 e7e5 f2f4", "e5f4 d7d5"],
    ["d2d4 g8f6 c2c4", "g7g6 e7e6"],
    ["e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 f3g5 d7d5 e4d5", "c6a5"]
]);

function compileOpeningBook() {
    openingBook.clear();
    const priorities = new Map();
    for (const line of openingBookLines) {
        const moves = line.split(" ").map((m) => ({
            from: sqFromAlgebraic(m.slice(0, 2)),
            to: sqFromAlgebraic(m.slice(2, 4)),
        }));

        let boardPos = boardPosition.slice();
        let WTM = true;
        let lm = lastMove;
        let WKPos = WhiteKingPos;
        let BKPos = BlackKingPos;

        const tokens = line.split(" ");
        let ply = 0;
        for (const { from, to } of moves) {
            const legalMoves = getAllMoves(WTM, boardPos, lm, WKPos, BKPos);
            const match = legalMoves.find((mv) => mv.pos === from && mv.posTo === to && !mv.isPromoted);
            if (!match) {
                console.warn("Opening book: illegal/mistyped continuation, truncating line:", line);
                break;
            }

            const key = bookKey(boardPos, WTM);
            const preferred = preferredContinuations.get(tokens.slice(0,ply++).join(" "));
            if (preferred) priorities.set(key,preferred.split(" "));
            if (!openingBook.has(key)) openingBook.set(key, []);
            const candidates = openingBook.get(key);
            if (!candidates.some((c) => c.from === from && c.to === to)) candidates.push({ from, to });

            if (((match.piece) & 7) === King) {
                if (((match.piece) & 24) === Black) BKPos = match.posTo;
                else WKPos = match.posTo;
            }
            boardPos = moveToBoard(match, boardPos);
            lm = match;
            WTM = !WTM;
        }
    }
    // Filter once per position after collecting all transpositions.
    for (const [key, allowed] of priorities) {
        const choices = openingBook.get(key).filter(m=>allowed.includes(sqName(m.from)+sqName(m.to)));
        if (choices.length) openingBook.set(key,choices);
    }
}

function getBookMove(boardPos, WTM, lm, WKPos, BKPos) {
    const candidates = openingBook.get(bookKey(boardPos, WTM));
    if (!candidates || candidates.length === 0) return null;
    const pick = candidates[Math.floor(Math.random() * candidates.length)];
    const legalMoves = getAllMoves(WTM, boardPos, lm, WKPos, BKPos);
    return legalMoves.find((mv) => mv.pos === pick.from && mv.posTo === pick.to) || null;
}

// Called synchronously (not deferred to window "load") because
// PlayAsBlack.html and AiVsAi.html invoke the AI for White's first move
// immediately after the scripts finish loading — before the page's "load"
// event necessarily fires (that waits on piece images too). This only
// needs chess.js's globals/functions, which are already fully set up by
// the time this file runs, so there's no real ordering dependency to wait
// on in the first place.
compileOpeningBook();

// Browser searches coordinate their base and maximum budgets across workers.
// Standalone callers such as the Elo runner can set both deadlines explicitly.
let AI_BASE_TIME_MS = 1000;
let AI_MAX_TIME_MS = 2 * AI_BASE_TIME_MS;
let adaptiveTiming = true;
if (typeof window !== "undefined" && window.location) {
    const params = new URLSearchParams(window.location.search);
    setTimingMode(params.get("timing"));
    const ms = params.get("ms");
    if (ms) setThinkTimeMs(Number(ms));
}
const AI_EXTEND_MIN_DEPTH = 4; // don't react to instability before this -- shallow iterations are cheap and naturally noisy

let lastSearchDepth = 0;
let lastSearchScore = null; // null means "no real search yet" (e.g. a book move)
let lastSearchTimeMs = 0;
let lastSearchNodes = 0;
// Updates the depth/eval/time readout in the UI (built in chess.js). Kept
// here since it's driven entirely by playAi2's own search state.
function updateSearchInfo() {
    if (typeof searchInfoLabel === "undefined" || !searchInfoLabel) return;
    if (lastSearchScore === null) {
        // Covers both a real book move AND requestAiMove's one-legal-move
        // shortcut (chess.js) -- both skip search entirely, so there's
        // nothing more specific to report than "no search happened".
        searchInfoLabel.textContent = "No search needed  ·  " + lastSearchTimeMs + "ms";
        return;
    }
    const display = lastSearchScore >= 0 ? "+" + lastSearchScore.toFixed(2) : lastSearchScore.toFixed(2);
    searchInfoLabel.textContent =
        "Depth " + lastSearchDepth + "  ·  Eval " + display + "  ·  " + lastSearchNodes.toLocaleString() + " nodes  ·  " + lastSearchTimeMs + "ms";
}

// `options.rootMoveSubset`, when given, restricts the root loop to searching
// only that (already-generated, already-legal) subset of moves instead of
// the position's full legal move list -- used by the root-splitting worker
// pool (chess.js's requestAiMove) so each worker only ever searches its own
// slice. Omitting `options` entirely (the only way this was ever called
// before root-splitting existed) is byte-identical to the original
// behavior: book-move check included, full move generation every depth.
// `options.skipBook` bypasses just the book-move shortcut while still using
// the full move list -- the player-turn background eval (chess.js's
// runBackgroundEval) sets this, since a book move's whole point is to
// return instantly with no real search or progress ticks at all (see the
// early return right below), which would leave the eval bar/readout frozen
// with nothing to show for as long as the position stays in book.
function playAi2(options) {
    const search = searchIterations(options);
    let result = search.next();
    while (!result.done) result = search.next();
    return result.value;
}

// Workers pause at completed depths. Resuming retains the aspiration window,
// move ordering, history and transposition table of this exact search.
function rootMoveKey(move) {
    return (move.pos << 9) | (move.posTo << 3) | (move.promotedTo & 7);
}

function* searchIterations(options) {
    const searchStartTime = Date.now();
    options = options || {};
    const usingSubset = !!options.rootMoveSubset;
    asdsa = 0;
    lastSearchDepth = 0;
    lastSearchScore = null;

    if (!usingSubset && !options.skipBook) {
        const bookMove = getBookMove(boardPosition, whiteToMove, lastMove, WhiteKingPos, BlackKingPos);
        if (bookMove) {
            lastSearchDepth = 0;
            lastSearchScore = null;
            lastSearchTimeMs = Date.now() - searchStartTime;
            lastSearchNodes = 0;
            updateSearchInfo();
            return bookMove;
        }
    }

    // A worker handed zero moves (only possible if there are fewer legal
    // moves than pool workers) has nothing to search -- return immediately
    // rather than spinning through 40 empty depth iterations until the
    // deadline. The real orchestrator never dispatches an empty subset, so
    // this is defensive, not something production traffic exercises.
    if (usingSubset && options.rootMoveSubset.length === 0) {
        lastSearchDepth = 0;
        lastSearchScore = null;
        lastSearchTimeMs = Date.now() - searchStartTime;
        lastSearchNodes = 0;
        updateSearchInfo();
        return null;
    }

    // Short tournament clocks need finer polling than browser games.
    deadlineCheckMask = options.shortClock ? 63 : usingSubset ? 255 : 2047;
    searchDeadline = options.deadline || Date.now() + AI_BASE_TIME_MS;
    const hardDeadline = options.hardDeadline || Date.now() + AI_MAX_TIME_MS;
    searchAborted = false;
    resetSearchState();

    if (attackEngine?.api) return yield* wasmIterations(options, searchStartTime, hardDeadline);

    // Computed once here (the root position doesn't change across
    // iterative-deepening passes) rather than being rederived from scratch
    // at every node below — see updateHashForMove.
    const rootHash = computeHash(boardPosition, whiteToMove, lastMove);
    const rootRights = rightsHash(boardPosition, whiteToMove, lastMove);

    // Also invariant across depths when using a fixed subset: which color
    // sortMoves needs to query for defenders never changes mid-call, only
    // move *ordering* does (see below) -- computed once here instead of
    // every iteration.
    const subsetColor = usingSubset ? (whiteToMove ? Black : White) : null;

    let bestMove = null;
    let firstLegalMove = null;
    const rootInCheck = isSquareAttacked(boardPosition, whiteToMove ? WhiteKingPos : BlackKingPos,
        whiteToMove ? Black : White);
    const occupancy = syncBitboards(boardPosition).all;
    const reduceRoot = !rootInCheck && countBits32(occupancy.lo) + countBits32(occupancy.hi) > 6;
    // Cache the root children across iterations and retries. Search restores
    // every child board, including its incremental evaluation and bitboards.
    const children = new Map();
    let aspirationCenter = null;
    let previousBestMove = null;
    let previousScore = null;

    // Coordinated workers report only complete passes. Standalone searches
    // can still use completed root moves from an interrupted final pass.
    // The coordinator supplies a conservative floor to trailing workers.
    // Interpret scores from the viewpoint of the side moving at the root.
    let floor = null;
    function resume(message) {
        if (!options.coordinated || message === undefined) return;
        searchDeadline = Math.min(hardDeadline, message.deadline ?? message);
        floor = message.floor ?? null;
    }
    const maxDepth = options.maxDepth ?? 40;
    for (let depth = 1; depth <= maxDepth; depth++) {
        let rootMoves;
        if (usingSubset) {
            // Re-sort (not just re-copy) every depth: sortMoves orders quiet
            // moves by historyTable/killer state, which keeps accumulating
            // across depths within this call -- reusing a stale sort would
            // search every depth after the first in a cold, uninformed
            // order, quietly forfeiting depth. Move *generation* is what's
            // skippable here (already done once by the orchestrator), not
            // move *ordering*.
            rootMoves = sortMoves(options.rootMoveSubset.slice(), boardPosition, subsetColor, null);
        } else {
            const color = whiteToMove ? Black : White;
            rootMoves = sortMoves(
                getAllMoves(whiteToMove, boardPosition, lastMove, WhiteKingPos, BlackKingPos),
                boardPosition,
                color,
                null
            );
        }
        if (firstLegalMove === null && rootMoves.length > 0) firstLegalMove = rootMoves[0];

        // Expensive refutations at the previous depth often signal the
        // strongest challengers. Preserve normal ordering among ties.
        if (depth >= 4) {
            rootMoves.sort((a, b) => (children.get(rootMoveKey(b))?.nodes ?? 0) -
                (children.get(rootMoveKey(a))?.nodes ?? 0));
        }
        for (const child of children.values()) child.nodes = 0;

        // Bring the previous iteration's best move to the front of root list
        if (bestMove !== null) {
            const hmIdx = rootMoves.findIndex((m) => moveEquals(m, bestMove));
            if (hmIdx > 0) rootMoves.unshift(rootMoves.splice(hmIdx, 1)[0]);
        }

        const nextWTM = !whiteToMove;

        // Aspiration windows: search this depth with a narrow window around
        // the previous depth's score first — a much tighter window prunes
        // far more aggressively throughout the whole subtree, not just at
        // the root. If the true score falls outside it (fail-low/fail-high),
        // widen and re-search. The last allowed attempt always uses a fully
        // open window, so correctness never depends on the guess being good.
        let windowSize = 0.75;
        let searchAlpha = aspirationCenter === null || depth <= 2 ? -999999 : aspirationCenter - windowSize;
        let searchBeta = aspirationCenter === null || depth <= 2 ? 999999 : aspirationCenter + windowSize;
        if (floor !== null) {
            searchAlpha = floor;
            searchBeta = Math.max(searchBeta, floor + windowSize);
        }
        const MAX_ASPIRATION_ATTEMPTS = 5;

        let depthBestMove = null;
        let depthScore = null;
        let depthAborted = false;

        for (let attempt = 0; attempt < MAX_ASPIRATION_ATTEMPTS; attempt++) {
            if (attempt === MAX_ASPIRATION_ATTEMPTS - 1) {
                searchAlpha = -999999;
                searchBeta = 999999;
            }
            let alpha = searchAlpha;
            const beta = searchBeta;
            let attemptBestMove = null;
            let attemptAborted = false;

            for (let i = 0; i < rootMoves.length; i++) {
                const move = rootMoves[i];
                const key = rootMoveKey(move);
                let child = children.get(key);
                if (!child) {
                    const board = moveToBoard(move, boardPosition);
                    board.__liveBB = syncBitboards(board);
                    board.__liveEval = computeLiveEval(board);
                    const king = pieceType(move.piece) === King;
                    const wk = king && whiteToMove ? move.posTo : WhiteKingPos;
                    const bk = king && !whiteToMove ? move.posTo : BlackKingPos;
                    const hash = updateHashForMove(rootHash, move, rootRights, board);
                    const quiet = !move.attPiece && !move.isCastle && !move.isPromoted &&
                        !(pieceType(move.piece) === Pawn && (whiteToMove ? move.posTo >= 40 : move.posTo < 24));
                    const reducible = reduceRoot && quiet && !pawnThreat(move, boardPosition, whiteToMove) &&
                        !isSquareAttacked(board, whiteToMove ? bk : wk, whiteToMove ? White : Black);
                    child = { board, wk, bk, hash, reducible, nodes: 0 };
                    children.set(key, child);
                }
                const { board, wk, bk, hash } = child;
                const startNodes = asdsa;
                let val;
                if (i === 0) {
                    val = -Search(depth - 1, nextWTM, board, move, wk, bk, -beta, -alpha, 0, hash, 1);
                } else {
                    // Reduce only late quiet probes once we have a score.
                    // Every challenger must beat alpha again at full depth.
                    const reduce = depth >= 4 && i >= 3 && attemptBestMove && child.reducible;
                    const reduction = reduce ? (depth >= 7 && i >= 8 ? 2 : 1) : 0;
                    val = -Search(depth - 1 - reduction, nextWTM, board, move, wk, bk,
                        -alpha - PROBE_WIDTH, -alpha, 0, hash, 1);
                    if (!searchAborted && reduction && val > alpha) {
                        val = -Search(depth - 1, nextWTM, board, move, wk, bk,
                            -alpha - PROBE_WIDTH, -alpha, 0, hash, 1);
                    }
                    if (!searchAborted && val > alpha && val < beta) {
                        val = -Search(depth - 1, nextWTM, board, move, wk, bk, -beta, -alpha, 0, hash, 1);
                    }
                }
                child.nodes += asdsa - startNodes;

                if (searchAborted) {
                    attemptAborted = true;
                    break;
                }
                if (val > alpha) {
                    alpha = val;
                    attemptBestMove = move;
                    // A failed aspiration window needs a wider re-search.
                    // Continuing here would search with alpha >= beta.
                    if (alpha >= beta) break;
                }
            }

            if (attemptAborted) {
                // The move being searched when time ran out has an
                // unreliable value (its own subtree was cut short), so it's
                // discarded — but every move searched BEFORE it at this
                // depth (starting with the best-ordered one, searched
                // first) completed cleanly, and their comparison is
                // perfectly valid. Keep that partial result instead of
                // throwing away a deeper look entirely.
                depthAborted = true;
                if (!options.coordinated && attemptBestMove !== null) {
                    depthBestMove = attemptBestMove;
                    depthScore = alpha;
                }
                break;
            }

            const failedLow = searchAlpha > -999999 && alpha <= searchAlpha;
            const failedHigh = searchBeta < 999999 && alpha >= searchBeta;
            if (failedLow && floor !== null && searchAlpha === floor) {
                // No move in this subset exceeded the floor. Wait until
                // an exact result from another worker confirms the cutoff.
                const reply = yield { depth, upper: floor, nodes: asdsa };
                resume(reply);
                if (!reply?.retry) break;
                searchAlpha = -999999;
                searchBeta = 999999;
                continue;
            }
            if (failedLow || failedHigh) {
                windowSize *= 4;
                searchAlpha = Math.max(-999999, aspirationCenter - windowSize);
                searchBeta = Math.min(999999, aspirationCenter + windowSize);
                continue;
            }

            depthBestMove = attemptBestMove;
            depthScore = alpha;
            break;
        }

        if (depthBestMove !== null) {
            const moveChanged = previousBestMove !== null && !moveEquals(previousBestMove, depthBestMove);
            const scoreDropped = previousScore !== null && depthScore < previousScore - 0.4;

            bestMove = depthBestMove;
            aspirationCenter = depthScore;
            lastSearchDepth = depth;
            lastSearchScore = whiteToMove ? depthScore : -depthScore; // always from White's perspective, matching the eval bar

            if (!usingSubset && !depthAborted && depth >= AI_EXTEND_MIN_DEPTH && (moveChanged || scoreDropped)) {
                // The answer just shifted or the score just dropped -- this
                // position needs more room before committing to it, rather
                // than cutting off on the original schedule.
                searchDeadline = Math.max(searchDeadline, Math.min(hardDeadline, Date.now() + AI_BASE_TIME_MS * 0.6));
            }

            previousBestMove = bestMove;
            previousScore = depthScore;

            if (!depthAborted) {
                const message = yield {
                    depth, score: lastSearchScore, move: bestMove, nodes: asdsa,
                    timeMs: Date.now() - searchStartTime,
                };
                resume(message);
            }
        }
        if (depthAborted) break;
        // Forced mate found for the side to move -- deeper search on this
        // depth's exhaustive root comparison already prefers the fastest
        // mate available (MATE_SCORE decays by ply, see scoreToTT/Search
        // above), so once one surfaces here it's already the quickest mate
        // reachable within this depth; no need to search deeper.
        if (depthScore !== null && depthScore > MATE_THRESHOLD) break;
        // "Nothing left to iterate on" only means the whole position is
        // forced when this loop sees ALL legal moves. With a subset, a
        // small rootMoves.length just means this worker got a small slice
        // of a much bigger move list -- it must not stop early on that
        // basis alone.
        if (!usingSubset && rootMoves.length <= 1) break;
        if (Date.now() >= searchDeadline) break;
    }

    lastSearchNodes = asdsa;
    asdsa = 0;
    lastSearchTimeMs = Date.now() - searchStartTime;
    updateSearchInfo();
    return bestMove || firstLegalMove;
}

async function AivsAi() {
    while (!gameOver) {
        await playAiTurn();
        if (!gameOver) await sleep(10);
    }
}

function prepareWasmSearch(moves, reuse=false) {
    const api = attackEngine.api, buffer = api.memory.buffer;
    const pst = new Int16Array(buffer, 16384, 896);
    const material = [0,100,320,330,500,930,0];
    for (let k=1;k<=6;k++) for (let s=0;s<64;s++) {
        const i = (64*k+s)*2;
        pst[i] = material[k]+orderingTables[k][s];
        pst[i+1] = material[k]+endgameTables[k][s];
    }
    const keys = new Uint32Array(buffer,20480,1536);
    for (let p=9;p<=22;p++) if (p&7 && (p&7)<=6 && (p&24)!==0)
        for (let s=0;s<64;s++) keys[64*p+s]=zobristPieces[s][pieceIndex(p)];
    new Uint32Array(buffer,27000,13).set([...castleKeys,...epKeys,zobristBlackToMove]);
    const history = new Uint32Array(buffer,28000,500);
    let count=0;
    for (const [hash,n] of positionHistory) {
        for (let j=0;j<Math.min(2,n) && count<history.length;j++) history[count++]=hash;
    }
    new Uint8Array(buffer,65536,64).set(boardPosition.slice(0,64));
    const allowed = new Uint8Array(buffer,458752,32768);
    allowed.fill(0);
    for (const m of moves) allowed[rootMoveKey(m)] = 1;
    const ep = enPassantHash(boardPosition,whiteToMove,lastMove) ? (lastMove.pos+lastMove.posTo)/2 : -1;
    if (!reuse) api.clearSearch();
    api.init(whiteToMove?White:Black,ep,count,1);
    return api;
}

function* wasmIterations(options, start, hardDeadline) {
    let moves = options.rootMoveSubset || getAllMoves(whiteToMove,boardPosition,lastMove,WhiteKingPos,BlackKingPos);
    const api = prepareWasmSearch(moves, options.reuse);
    const output = new Int32Array(api.memory.buffer,30000,3);
    const costs = depth => {
        if (depth<5 || !options.coordinated || options.lane) return;
        const count = new Uint32Array(api.memory.buffer,30012,1)[0];
        return new Uint32Array(api.memory.buffer,30016,2*count).slice();
    };
    let best=moves[0] || null, floor=null, hint=0;
    lastSearchNodes=0;
    function resume(message) {
        if (message == null) return;
        searchDeadline=Math.min(hardDeadline,message.deadline ?? message);
        floor=message.floor ?? null;
        hint=message.hint || 0;
        if (message.replacement) {
            moves=message.replacement;
            const allowed=new Uint8Array(api.memory.buffer,458752,32768);
            allowed.fill(0);
            for (const move of moves) allowed[rootMoveKey(move)]=1;
        }
    }
    for (let depth=1;best && depth<=(options.maxDepth ?? 40) && Date.now()<searchDeadline;depth++) {
        const color=whiteToMove?White:Black;
        if (options.lane) api.searchLane(options.lane,hint);
        // Worker scores use pawns, native search uses integer centipawns.
        const bound=floor===null ? -31000 : Math.floor(floor*100+1e-8);
        let id=api.iterateBound(color,depth,searchDeadline,bound);
        lastSearchNodes=output[0];
        if (id===-1) {
            const msg=yield {depth,upper:floor,nodes:lastSearchNodes,costs:costs(depth),canRebalance:true};
            resume(msg);
            if (!msg?.retry) continue;
            id=api.iterate(color,depth,searchDeadline);
            lastSearchNodes=output[0];
        }
        if (!id) break;
        const move=moves.find(m=>rootMoveKey(m)===id);
        if (!move) throw Error("WASM returned an unknown root move");
        const raw=output[1];
        const score=Math.abs(raw)>29000 ? Math.sign(raw)*(MATE_SCORE-30000+Math.abs(raw)) : raw/100;
        const previous=whiteToMove?lastSearchScore:-lastSearchScore;
        if (!options.rootMoveSubset && depth>=AI_EXTEND_MIN_DEPTH && (best!==move || score<previous-0.4))
            searchDeadline=Math.max(searchDeadline,Math.min(hardDeadline,Date.now()+AI_BASE_TIME_MS*0.6));
        best=move;
        lastSearchDepth=depth;
        lastSearchScore=whiteToMove?score:-score;
        resume(yield {depth,score:lastSearchScore,move,nodes:lastSearchNodes,costs:costs(depth),canRebalance:true,
            timeMs:Date.now()-start,replyKey:output[2]});
        if (score>MATE_THRESHOLD || (!options.rootMoveSubset && moves.length===1)) break;
    }
    lastSearchTimeMs=Date.now()-start;
    updateSearchInfo();
    return best;
}
