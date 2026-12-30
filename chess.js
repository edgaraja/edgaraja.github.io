var lightColor = "#EEEED2";
var darkColor = "#769656";
var defaultFEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR";
// container/gameRow are DOM-only, so they (and everything else that touches
// document/window) are created further below, inside a `typeof document !==
// "undefined"` guard -- this file also gets loaded into a Worker (no DOM at
// all) via ai-worker.js's importScripts, to run search off the main thread.
var container = null;
var gameRow = null;
var buttonRow = null;
var boardPosition = [];
var whiteToMove = true;
var nextMoves = [];
var isWhiteRookMoved1 = false;
var isWhiteRookMoved2 = false;
var isWhiteKingMoved = false;
var isBlackRookMoved1 = false;
var isBlackRookMoved2 = false;
var isBlackKingMoved = false;
var moveCntr = 0;
var attackedPosition = [];
let WhiteKingPos;
let BlackKingPos;
let pieceCount = 0;
var playAsW = false;
var playAsB = false;
var halfMoveClock = 0;
var positionHistory = new Map();
var gameOver = false;
// One entry per applied move (player's or AI's alike -- movePiece is the
// single choke point both go through), each holding everything needed to
// put the game back exactly as it was right before that move. Undo pops
// from here rather than replaying moveToBoard/unmakeMove in reverse --
// those are search-only machinery (tied to makeMoveStackDepth and the
// incremental __liveBB/__liveEval hooks), not meant for arbitrary
// user-driven rewinding of the real game state.
var undoStack = [];
var undoButton = null;
// One SAN string per applied move, in exact 1:1 lockstep with undoStack --
// both only ever grow (by one, inside movePiece) or get truncated together
// (restoreSnapshot's undo path), so moveHistorySAN.length === undoStack.length
// always holds.
var moveHistorySAN = [];
var moveHistoryPanel = null;
var engineLiveInfoPanel = null;
// Pre-move state. premoveSelectedSquare/premoveCandidates are transient --
// a piece has been picked during the AI's think time but no destination
// confirmed yet. pendingPremove is the confirmed, queued move ({pos,
// posTo, promotedType}, promotedType null for non-promotions) that fires
// automatically (tryFirePremove) once it's genuinely the player's turn
// again -- see movePiece's end-of-turn handling.
var premoveSelectedSquare = null;
var premoveCandidates = [];
var pendingPremove = null;
var evalBarWhiteFill = null;
var evalBarLabel = null;
var evalBarWrapper = null;
var boardFlipped = false;
var rankLabelEls = [];
var fileLabelEls = [];
var searchInfoLabel = null;
let matchLabel = null;
function updateMatchLabel() {
    if (!matchLabel) return;
    const side = whiteToMove ? "White" : "Black";
    matchLabel.textContent = document.title + " | " + (gameOver ? "Game over" : side + " to move");
}
const aiWorkerURL = "ai-worker.js" + (typeof document !== "undefined" && document.currentScript
    ? new URL(document.currentScript.src).search : "");
// One worker per pool slot for root-splitting parallel search (see
// requestAiMove below): navigator.hardwareConcurrency isn't available
// inside a Worker's own realm the same way it matters here, so this is only
// ever meaningfully read on the main thread, where it decides how many
// workers to actually create.
let aiWorkerPool = [];
let aiThinking = false;
// One pending-reject slot per pool worker, indexed the same way
// aiWorkerPool is -- lets a specific worker's onerror reject only its own
// in-flight request instead of guessing which request was in flight.
let pendingAiRejects = [];
let backgroundPrediction = null;
// Dedicated worker for the player-turn live-eval feature (runBackgroundEval
// below) -- deliberately separate from aiWorkerPool so this purely
// informational analysis, run only to keep the eval bar live while a human
// is thinking, can never occupy a worker the AI's own real move search
// needs. Only created for a human-vs-AI game (playAsWhite/playAsBlack);
// AivsAi has no human turn to analyze during, so this stays null there and
// every function below that touches it is a no-op.
let backgroundEvalWorker = null;
const BACKGROUND_EVAL_MAX_MS = 20000;

const None = 0;
const Pawn = 1;
const Knight = 2;
const Bishop = 3;
const Rook = 4;
const Queen = 5;
const King = 6;

const White = 8;
const Black = 16;

class Move {
    constructor(piece, pos, posTo, attPiece, isCastle, castleType, isPromoted, promotedTo, isEnp, enpTo) {
        this.piece = piece;
        this.pos = pos;
        this.posTo = posTo;
        this.attPiece = attPiece;
        this.isCastle = isCastle;
        this.isPromoted = isPromoted;
        this.castleType = castleType;
        this.promotedTo = promotedTo;
        this.isEnp = isEnp;
        this.enpTo = enpTo;
        this.moveScoreGuess = 0;
    }
}
// Every board square and every Move's piece-related field (`piece`,
// `attPiece`, `promotedTo`) is one of these packed numbers, not an object --
// color|type|moved-bit in a single byte, read with raw bitmasks instead of
// object property access. `None`/`Pawn`..`King` (0-6) and `White`/`Black`
// (8/16) are unchanged from their original values and already occupy
// disjoint bit ranges, so `color | type` was already a unique byte per
// (color, type) combination before this existed; MOVED_BIT (32) adds the
// one piece of per-square mutable state (castling rights) that isn't
// encoded in color/type alone. 0 doubles as both `None` and the universal
// "empty square" sentinel -- every emptiness check in this engine is
// `((x) & 7) == None`, never a nullish check, so a plain `0` is a safe,
// unambiguous empty value.
const TYPE_MASK = 7;    // bits 0-2: None=0..King=6
const COLOR_MASK = 24;  // bits 3-4: White=8, Black=16
const MOVED_BIT = 32;   // bit 5

function pieceType(b) { return b & TYPE_MASK; }
function pieceColor(b) { return b & COLOR_MASK; }
function hasMoved(b) { return (b & MOVED_BIT) !== 0; }
function makePiece(color, type, moved) { return color | type | (moved ? MOVED_BIT : 0); }

var lastMove = new Move(((None) | (None) | ((false) ? 32 : 0)), 0, 0, 0, false, null, false, null, false, null);

function createBoard() {
    var board = document.createElement("div");
    board.className = "board";

    let pos = 56;

    for (let file = 0; file < 8; file++) {
        for (let rank = 0; rank < 8; rank++) {
            var tile = document.createElement("div");
            tile.setAttribute("id", pos);
            tile.style.width = "var(--square)";
            tile.style.height = "var(--square)";
            tile.style.display = "flex";
            tile.style.justifyContent = "center";
            tile.style.alignItems = "center";
            tile.style.position = "relative";
            var isLight = (file + rank) % 2 == 0;

            if (isLight) {
                tile.style.background = lightColor;
                tile.setAttribute("tileColor", "light");
            } else {
                tile.style.background = darkColor;
                tile.setAttribute("tileColor", "dark");
            }
            board.appendChild(tile);
            pos += 1;
        }
        pos -= 16;
    }

    function makeLabel(width, height) {
        var label = document.createElement("div");
        label.style.width = width;
        label.style.height = height;
        label.style.display = "flex";
        label.style.alignItems = "center";
        label.style.justifyContent = "center";
        label.style.color = "#ddd";
        label.style.fontFamily = "sans-serif";
        label.style.fontSize = "14px";
        return label;
    }

    var rankLabels = document.createElement("div");
    rankLabels.style.display = "flex";
    rankLabels.style.flexDirection = "column";
    for (let i = 0; i < 8; i++) {
        var rankLabel = makeLabel("22px", "var(--square)");
        rankLabels.appendChild(rankLabel);
        rankLabelEls.push(rankLabel);
    }

    var fileLabels = document.createElement("div");
    fileLabels.style.display = "flex";
    for (let i = 0; i < 8; i++) {
        var fileLabel = makeLabel("var(--square)", "22px");
        fileLabels.appendChild(fileLabel);
        fileLabelEls.push(fileLabel);
    }

    var boardAndFiles = document.createElement("div");
    boardAndFiles.style.display = "flex";
    boardAndFiles.style.flexDirection = "column";
    boardAndFiles.appendChild(board);
    boardAndFiles.appendChild(fileLabels);

    var boardWithLabels = document.createElement("div");
    boardWithLabels.className = "board-with-labels";
    boardWithLabels.appendChild(rankLabels);
    boardWithLabels.appendChild(boardAndFiles);

    gameRow.appendChild(boardWithLabels);
}

// Keeps the a-h / 1-8 labels in sync with boardFlipped. Labels are plain
// text with no square identity to preserve, so it's simplest to just
// recompute their text rather than reordering elements the way the tiles
// themselves are (via CSS `order` in applyBoardOrientation).
function updateBoardLabels() {
    for (let r = 0; r < 8; r++) {
        rankLabelEls[r].textContent = boardFlipped ? String(r + 1) : String(8 - r);
    }
    for (let c = 0; c < 8; c++) {
        fileLabelEls[c].textContent = String.fromCharCode(97 + (boardFlipped ? 7 - c : c));
    }
}

function createEvalBar() {
    var wrapper = document.createElement("div");
    wrapper.style.display = "flex";
    wrapper.style.flexDirection = "column";
    wrapper.style.alignItems = "center";
    wrapper.className = "evaluation";

    var bar = document.createElement("div");
    bar.style.width = "34px";
    bar.style.height = "var(--board)";
    bar.style.background = "#3a3a3a";
    bar.style.border = "1px solid #222";
    bar.style.position = "relative";
    bar.style.overflow = "hidden";
    bar.style.flexShrink = "0";

    var whiteFill = document.createElement("div");
    whiteFill.style.position = "absolute";
    whiteFill.style.left = "0";
    whiteFill.style.bottom = "0";
    whiteFill.style.width = "100%";
    whiteFill.style.height = "50%";
    whiteFill.style.background = lightColor;
    whiteFill.style.transition = "height 0.3s ease";
    bar.appendChild(whiteFill);

    var label = document.createElement("div");
    label.style.marginTop = "6px";
    label.style.fontSize = "13px";
    label.style.fontFamily = "sans-serif";
    label.style.fontWeight = "bold";
    label.style.color = "#eee";
    label.textContent = "0.0";

    wrapper.appendChild(bar);
    wrapper.appendChild(label);
    gameRow.appendChild(wrapper);

    evalBarWhiteFill = whiteFill;
    evalBarLabel = label;
    evalBarWrapper = wrapper;
}

// Maps a static eval (in pawns, White's perspective) to a white-share
// percentage using the same style of sigmoid lichess/chess.com use for
// their eval bars: small edges move the bar noticeably, large ones
// saturate smoothly instead of slamming straight to 0%/100%.
function evalToWhitePercent(score) {
    var winFrac = 2 / (1 + Math.exp(-0.4 * score)) - 1; // -1..1
    var percent = 50 + 50 * winFrac;
    return Math.max(2, Math.min(98, percent));
}

// Driven entirely by the engine's own search result (lastSearchScore, from
// White's perspective) rather than an instant static Evaluate() call -- a
// raw material+PST snapshot recomputed after every ply was cheap but not
// very meaningful next to what the AI actually calculated. Only ever
// called from playAiTurn, right when a search finishes; a null score (book
// move, or no search yet) just leaves the bar showing whatever it last did.
function updateEvalBar(score) {
    if (!evalBarWhiteFill || score === null || score === undefined) return;
    var whitePercent = evalToWhitePercent(score);
    evalBarWhiteFill.style.height = whitePercent + "%";
    evalBarLabel.textContent = score >= 0 ? "+" + score.toFixed(1) : score.toFixed(1);
}

// Re-flows the 64 tiles into their visual slots via the CSS `order`
// property, keyed off boardFlipped. Tile identity (id, click handlers,
// piece classes, any dynamically-added children like the promotion menu)
// never changes — only which grid slot each tile renders in — so nothing
// else in the game logic needs to know or care about orientation.
function applyBoardOrientation() {
    for (let i = 0; i < 64; i++) {
        const engineRank = Math.floor(i / 8);
        const engineCol = i % 8;
        const visualRow = boardFlipped ? engineRank : 7 - engineRank;
        const visualCol = boardFlipped ? 7 - engineCol : engineCol;
        document.getElementById(i).style.order = visualRow * 8 + visualCol;
    }
}

function createFlipButton() {
    var btn = document.createElement("button");
    btn.textContent = "Flip Board";
    btn.style.margin = "0";
    btn.style.padding = "8px 20px";
    btn.style.fontSize = "16px";
    btn.style.cursor = "pointer";
    btn.style.background = "#769656";
    btn.style.color = "#fff";
    btn.style.border = "none";
    btn.style.borderRadius = "4px";
    btn.addEventListener("mouseenter", function () {
        btn.style.background = "#5a7a3a";
    });
    btn.addEventListener("mouseleave", function () {
        btn.style.background = "#769656";
    });
    btn.addEventListener("click", function () {
        removeShowedMove();
        removeEventListener();
        boardFlipped = !boardFlipped;
        applyBoardOrientation();
        updateBoardLabels();
    });
    buttonRow.appendChild(btn);
}

// Only wired up for the two player-vs-AI entry points (playAsWhite/
// playAsBlack below) -- AivsAi() never calls this, so the pure AI-vs-AI
// page has no undo affordance at all, which makes sense since there's no
// human move on that page to take back.
function createUndoButton() {
    var btn = document.createElement("button");
    btn.textContent = "Undo";
    btn.style.margin = "0";
    btn.style.padding = "8px 20px";
    btn.style.fontSize = "16px";
    btn.style.background = "#a0452e";
    btn.style.color = "#fff";
    btn.style.border = "none";
    btn.style.borderRadius = "4px";
    btn.addEventListener("mouseenter", function () {
        if (!btn.disabled) btn.style.background = "#7d3623";
    });
    btn.addEventListener("mouseleave", function () {
        btn.style.background = "#a0452e";
    });
    btn.addEventListener("click", undoMove);
    buttonRow.appendChild(btn);
    undoButton = btn;
    setUndoEnabled(false);
}

// Toggles both the real disabled state (so a click while empty/mid-search
// can't even reach undoMove) and the visual cue -- disabled alone wouldn't
// show through here since the button already sets its own explicit
// background/color inline, overriding the browser's default dimming.
function setUndoEnabled(enabled) {
    if (!undoButton) return;
    undoButton.disabled = !enabled;
    undoButton.style.opacity = enabled ? "1" : "0.5";
    undoButton.style.cursor = enabled ? "pointer" : "not-allowed";
}

// Shows the AI's own search depth and evaluation from its last move — unlike
// the eval bar (instant static eval, no search), this reflects what the
// engine actually calculated. Updated from playAi2() itself (ai.js), since
// only it knows its own depth/score; stays blank until the AI has moved at
// least once.
function createSearchInfoLabel() {
    var label = document.createElement("div");
    label.style.textAlign = "center";
    label.style.color = "#ddd";
    label.style.fontFamily = "sans-serif";
    label.style.fontSize = "14px";
    label.style.minHeight = "1.2em"; // reserve its row's height before the AI's first move, so nothing else shifts when it fills in
    container.appendChild(label);
    searchInfoLabel = label;
}

function getAttackedPosition(boardPos, color) {
    return bbGetAttackedPosition(boardPos, color);
}

// Like getAttackedPosition, but reports which piece type is the cheapest
// attacker of just this one square (or None), via the same per-square scan
// isSquareAttacked below uses instead of a whole-board attack map. See
// bbSquareAttackerType's own comment for why King is checked last.
function squareAttackerType(boardPos, square, byColor) {
    return bbSquareAttackerType(boardPos, square, byColor);
}

// Like getAttackedPosition, but answers "is this one square attacked by
// byColor?" by scanning outward from `square` and stopping at the first
// piece found in each direction, instead of building an attack map for
// every square on the board. Used on the legality-check hot path, where
// getAttackedPosition's full-board scan was the dominant search cost.
function isSquareAttacked(boardPos, square, byColor) {
    return bbIsSquareAttacked(boardPos, square, byColor);
}

function showAttackedPosition(attPos) {
    for (let i = 0; i < 64; i++) {
        let tileTo = document.getElementById(i);
        if (attPos[i] != None) {
            tileTo.classList.add("BGRED");
        } else {
            tileTo.classList.remove("BGRED");
        }
    }
}

// Set once per getAllMoves/getAllCaptureMoves/getMoves call (see below),
// read by isMoveValid's fast path. Safe as module-level state because move
// generation in this codebase is always fully synchronous and depth-first —
// a given getAllMoves call completes and returns its whole move list before
// anything else (including a recursive search call one ply deeper) runs, so
// there's no way for two calls' cached values to interleave.
let currentKingInCheck = false;
let currentPinnedMap = null;

// For the side-to-move's king at kingPos: walks all 8 directions outward
// (same ray-walking bounds as isSquareAttacked/getAttackedPosition) looking
// for "one friendly piece, then an enemy slider of the matching type, with
// nothing else in between" — the classic absolute-pin pattern. For each
// pinned piece, records the full set of squares it may still move to
// (every square from the king outward through and including the pinner)
// without exposing the king.
function computePinnedPieces(boardPos, kingPos, kingColor) {
    return bbComputePinnedPieces(boardPos, kingPos, kingColor);
}

function isMoveValidForCastle(move, WKPos, BKPos, Bpos) {
    let kingPos;
    let color;
    if (((move.piece) & 24) == White) {
        kingPos = WKPos;
        color = Black;
    } else {
        kingPos = BKPos;
        color = White;
    }
    // King cannot castle out of check
    if (isSquareAttacked(Bpos, kingPos, color)) {
        return false;
    }
    // King cannot pass through an attacked square
    const intermediatePos = move.castleType === "s" ? move.pos + 1 : move.pos - 1;
    if (isSquareAttacked(Bpos, intermediatePos, color)) {
        return false;
    }
    return isMoveValid(move, WKPos, BKPos, Bpos);
}

function isMoveValid(move, WKPos, BKPos, Bpos) {
    // Fast path: if the king isn't currently in check, moving a piece that
    // isn't pinned can never expose it — skip simulating the move and
    // rescanning the board entirely. King moves, en passant (its rare
    // discovered-check-via-double-pawn-removal case), and pinned pieces
    // still need the full check below.
    if (!currentKingInCheck && ((move.piece) & 7) !== King && !move.isEnp && currentPinnedMap) {
        const allowed = currentPinnedMap.get(move.pos);
        if (!allowed) return true;
        return testBit64(allowed, move.posTo);
    }

    // Slow path (king moves, en passant, pinned-piece moves, every move
    // while in check): answer "is my king attacked after this move?"
    // directly against bitboards, via a small per-move overlay -- no mailbox
    // clone, no full bitboard rebuild. See bbWouldBeAttackedAfterMove.
    let color;
    let kingPos;
    if (((move.piece) & 24) == White) {
        color = Black;
        kingPos = ((move.piece) & 7) == King ? move.posTo : WKPos;
    } else {
        color = White;
        kingPos = ((move.piece) & 7) == King ? move.posTo : BKPos;
    }
    // A king leaving a safe square cannot uncover a ray through that
    // square. A captured piece cannot defend its own square either.
    if (!currentKingInCheck && pieceType(move.piece) === King && !move.isCastle) {
        return !isSquareAttacked(Bpos, kingPos, color);
    }
    return !bbWouldBeAttackedAfterMove(Bpos, move, kingPos, color);
}

function isChecked(kingPos, attPos) {
    if (attPos[kingPos] != None) {
        return true;
    }
    return false;
}

function moveToBoard(move, boardPos) {
    let newBoardPos = boardPos.slice();
    if (!move.isCastle && !move.isPromoted && !move.isEnp) {
        newBoardPos[move.pos] = ((None) | (None) | ((false) ? 32 : 0));
        newBoardPos[move.posTo] = move.piece;
    } else if (move.isEnp) {
        newBoardPos[move.pos] = ((None) | (None) | ((false) ? 32 : 0));
        newBoardPos[move.posTo] = move.piece;
        newBoardPos[move.enpTo] = ((None) | (None) | ((false) ? 32 : 0));
    } else if (move.isCastle) {
        if (move.castleType == "l") {
            newBoardPos[move.pos] = ((None) | (None) | ((false) ? 32 : 0));
            newBoardPos[move.posTo] = move.piece;
            newBoardPos[move.posTo + 1] = newBoardPos[move.posTo - 2];
            newBoardPos[move.posTo - 2] = ((None) | (None) | ((false) ? 32 : 0));
        } else if (move.castleType == "s") {
            newBoardPos[move.pos] = ((None) | (None) | ((false) ? 32 : 0));
            newBoardPos[move.posTo] = move.piece;
            newBoardPos[move.posTo - 1] = newBoardPos[move.posTo + 1];
            newBoardPos[move.posTo + 1] = ((None) | (None) | ((false) ? 32 : 0));
        }
    } else if (move.isPromoted == true) {
        newBoardPos[move.pos] = ((None) | (None) | ((false) ? 32 : 0));
        newBoardPos[move.posTo] = move.promotedTo;
    }

    return newBoardPos;
}

// Shared placeholder for "this square is empty," reused everywhere makeMove
// vacates a square instead of recomputing it per move. `((None) | (// None) | ((false) ? 32 : 0))` reduces to plain `0`, same as `None` itself -- kept as a
// named alias purely for readability at vacate-a-square call sites.
const EMPTY_PIECE = ((None) | (None) | ((false) ? 32 : 0));

// A move is applied and unmade at most a few dozen plies deep in this
// engine's search (iterative deepening runs to depth 40, check extensions
// add up to 8 more, quiescence adds a bounded amount further bounded by
// remaining material) -- and makeMove/unmakeMove pairs are always strictly
// nested (SearchNode/SearchAllCapture's try/finally guarantees every
// makeMove's matching unmakeMove runs before the enclosing function
// returns, i.e. before any sibling move at the same or a shallower depth
// gets its own makeMove). That makes a depth-indexed pool of REUSED undo
// slots safe: makeMove never needs to allocate a fresh {squares,pieces}
// object and two arrays on every single move made during search, since the
// slot for a given depth is never "in use" by two calls at once. The pool
// grows on demand (no hard depth ceiling to misjudge and hit) but only
// needs to grow a handful of times per session -- after that, every slot at
// every depth actually reached gets reused for the rest of the game.
let makeMoveStackDepth = 0;
const undoPool = [];
function getUndoSlot(depth) {
    while (undoPool.length <= depth) {
        undoPool.push({
            squares: [0, 0, 0, 0], pieces: [null, null, null, null], count: 0,
            // Special moves use a flat replay log of (bucket, square) XORs
            // makeMove performed on board.__liveBB, in order. unmakeMove just
            // replays it -- XOR is its own inverse, so re-toggling the exact
            // same (bucket, square) pairs always restores the prior state,
            // regardless of which move-type branch produced them. 12 is the
            // worst case (castling: king + rook each touch piece/color/all at
            // 2 squares = 6 + 6).
            bbRefs: new Array(12), bbSquares: new Array(12), bbCount: 0,
        });
    }
    return undoPool[depth];
}

// Toggles bit `sq` in bitboard bucket `bb` (one of board.__liveBB's 15
// {lo,hi} buckets) and records the touch into `undo` so unmakeMove can
// replay it later.
function touchBB(undo, bb, sq) {
    if (sq < 32) bb.lo ^= (1 << sq);
    else bb.hi ^= (1 << (sq - 32));
    undo.bbRefs[undo.bbCount] = bb;
    undo.bbSquares[undo.bbCount] = sq;
    undo.bbCount++;
}

function colorOccupancyBB(liveBB, color) {
    return color === White ? liveBB.white : liveBB.black;
}

// Normal moves and captures need only the two saved squares. XOR the same
// masks on make and unmake without building a six- or nine-entry undo log.
function toggleOrdinaryMove(bb, undo) {
    const from = undo.squares[0], to = undo.squares[1];
    const mover = undo.pieces[0], victim = undo.pieces[1];
    const pieces = bb.piece[mover & 24][mover & 7];
    const own = colorOccupancyBB(bb, mover & 24);
    const srcLo = from < 32 ? 1 << from : 0, srcHi = from < 32 ? 0 : 1 << from;
    const dstLo = to < 32 ? 1 << to : 0, dstHi = to < 32 ? 0 : 1 << to;
    const lo = srcLo ^ dstLo, hi = srcHi ^ dstHi;
    pieces.lo ^= lo;
    pieces.hi ^= hi;
    own.lo ^= lo;
    own.hi ^= hi;
    if (victim & 7) {
        const captured = bb.piece[victim & 24][victim & 7];
        const enemy = colorOccupancyBB(bb, victim & 24);
        captured.lo ^= dstLo;
        captured.hi ^= dstHi;
        enemy.lo ^= dstLo;
        enemy.hi ^= dstHi;
        bb.all.lo ^= srcLo;
        bb.all.hi ^= srcHi;
    } else {
        bb.all.lo ^= lo;
        bb.all.hi ^= hi;
    }
}

// Applies `move` to `board` IN PLACE (unlike moveToBoard, which clones) and
// returns an undo record that unmakeMove can use to restore `board` to its
// exact pre-move state. Used only by the search's make/unmake recursion
// (ai.js) -- move generation/isMoveValid keep using the clone-based
// moveToBoard above, since those simulate-then-discard a board and never
// need to undo anything.
//
// The undo record always snapshots board[sq] DIRECTLY (never move.piece /
// move.attPiece) before writing anything, because move.piece isn't a
// trustworthy record of "what was actually on this square before the move"
// for every move type: getKingMoves/getRookMoves (and their getcapture.js
// capture-only mirrors) set the piece's moved-bit up front, before
// generating any of that piece's moves (including castling), so move.piece
// for a king/rook move already reflects the moved-bit's value AFTER the
// move, not the square's true prior state. Reading the board directly
// sidesteps that uniformly, for every move type.
//
// Mirrors moveToBoard's four branches exactly, so behavior stays identical
// to the clone-based path -- including the same castling quirk moveToBoard
// already has: the relocated rook keeps its own prior isMoved value (never
// forced true), since castling rights are enforced entirely via the king's
// own isMoved.
function makeMove(move, board) {
    const undo = getUndoSlot(makeMoveStackDepth++);
    const bb = board.__liveBB;
    undo.bbCount = 0;
    if (!move.isCastle && !move.isPromoted && !move.isEnp) {
        undo.count = 2;
        undo.squares[0] = move.pos; undo.pieces[0] = board[move.pos];
        undo.squares[1] = move.posTo; undo.pieces[1] = board[move.posTo];
        board[move.pos] = EMPTY_PIECE;
        board[move.posTo] = move.piece;

        toggleOrdinaryMove(bb, undo);
    } else if (move.isEnp) {
        undo.count = 3;
        undo.squares[0] = move.pos; undo.pieces[0] = board[move.pos];
        undo.squares[1] = move.posTo; undo.pieces[1] = board[move.posTo];
        undo.squares[2] = move.enpTo; undo.pieces[2] = board[move.enpTo];
        board[move.pos] = EMPTY_PIECE;
        board[move.posTo] = move.piece;
        board[move.enpTo] = EMPTY_PIECE;

        const moverPieceBB = bb.piece[((move.piece) & 24)][((move.piece) & 7)];
        const moverColorBB = colorOccupancyBB(bb, ((move.piece) & 24));
        touchBB(undo, moverPieceBB, move.pos);
        touchBB(undo, moverColorBB, move.pos);
        touchBB(undo, bb.all, move.pos);
        const captured = undo.pieces[2];
        touchBB(undo, bb.piece[((captured) & 24)][((captured) & 7)], move.enpTo);
        touchBB(undo, colorOccupancyBB(bb, ((captured) & 24)), move.enpTo);
        touchBB(undo, bb.all, move.enpTo);
        touchBB(undo, moverPieceBB, move.posTo);
        touchBB(undo, moverColorBB, move.posTo);
        touchBB(undo, bb.all, move.posTo);
    } else if (move.isCastle) {
        const rookFrom = move.castleType === "l" ? move.posTo - 2 : move.posTo + 1;
        const rookTo = move.castleType === "l" ? move.posTo + 1 : move.posTo - 1;
        undo.count = 4;
        undo.squares[0] = move.pos; undo.pieces[0] = board[move.pos];
        undo.squares[1] = move.posTo; undo.pieces[1] = board[move.posTo];
        undo.squares[2] = rookFrom; undo.pieces[2] = board[rookFrom];
        undo.squares[3] = rookTo; undo.pieces[3] = board[rookTo];
        board[move.pos] = EMPTY_PIECE;
        board[move.posTo] = move.piece;
        board[rookTo] = board[rookFrom];
        board[rookFrom] = EMPTY_PIECE;

        const colorBB = colorOccupancyBB(bb, ((move.piece) & 24));
        const kingPieceBB = bb.piece[((move.piece) & 24)][((move.piece) & 7)];
        touchBB(undo, kingPieceBB, move.pos);
        touchBB(undo, colorBB, move.pos);
        touchBB(undo, bb.all, move.pos);
        touchBB(undo, kingPieceBB, move.posTo);
        touchBB(undo, colorBB, move.posTo);
        touchBB(undo, bb.all, move.posTo);
        const rookPiece = undo.pieces[2];
        const rookPieceBB = bb.piece[((rookPiece) & 24)][((rookPiece) & 7)];
        touchBB(undo, rookPieceBB, rookFrom);
        touchBB(undo, colorBB, rookFrom);
        touchBB(undo, bb.all, rookFrom);
        touchBB(undo, rookPieceBB, rookTo);
        touchBB(undo, colorBB, rookTo);
        touchBB(undo, bb.all, rookTo);
    } else if (move.isPromoted == true) {
        undo.count = 2;
        undo.squares[0] = move.pos; undo.pieces[0] = board[move.pos];
        undo.squares[1] = move.posTo; undo.pieces[1] = board[move.posTo];
        board[move.pos] = EMPTY_PIECE;
        board[move.posTo] = move.promotedTo;

        const moverColorBB = colorOccupancyBB(bb, ((move.piece) & 24));
        touchBB(undo, bb.piece[((move.piece) & 24)][((move.piece) & 7)], move.pos);
        touchBB(undo, moverColorBB, move.pos);
        touchBB(undo, bb.all, move.pos);
        const captured = undo.pieces[1];
        if (((captured) & 7) !== None) {
            touchBB(undo, bb.piece[((captured) & 24)][((captured) & 7)], move.posTo);
            touchBB(undo, colorOccupancyBB(bb, ((captured) & 24)), move.posTo);
            touchBB(undo, bb.all, move.posTo);
        }
        touchBB(undo, bb.piece[((move.promotedTo) & 24)][((move.promotedTo) & 7)], move.posTo);
        touchBB(undo, moverColorBB, move.posTo);
        touchBB(undo, bb.all, move.posTo);
    }

    // Optional forward dependency on ai.js, same guarded pattern already
    // used by generatePieces's invalidateBitboardCache call: keeps this
    // file loadable standalone (onMakeMove simply won't exist if ai.js
    // hasn't loaded), while letting ai.js maintain its own incremental
    // material+PST+phase state (board.__liveEval) in lockstep with every
    // move, the same way __liveBB is maintained above.
    if (typeof onMakeMove === "function") onMakeMove(board, move);

    return undo;
}

// Restores `board` to exactly the state makeMove found it in, using the
// undo record makeMove returned. Pure dispatch -- every square touched by
// the move gets its pre-move reference written straight back, no
// recomputation, so there's nothing here that can derive a "close enough"
// wrong answer the way re-deriving from move.piece/move.attPiece could.
function unmakeMove(undo, board) {
    for (let i = 0; i < undo.count; i++) {
        board[undo.squares[i]] = undo.pieces[i];
    }
    if (!undo.bbCount) toggleOrdinaryMove(board.__liveBB, undo);
    for (let i = 0; i < undo.bbCount; i++) {
        const bucket = undo.bbRefs[i], sq = undo.bbSquares[i];
        if (sq < 32) bucket.lo ^= (1 << sq);
        else bucket.hi ^= (1 << (sq - 32));
    }
    // Mirrors the onMakeMove hook above -- called BEFORE the decrement so
    // makeMoveStackDepth still matches the value used by this same move's
    // onMakeMove call (see ai.js's liveEvalPool indexing).
    if (typeof onUnmakeMove === "function") onUnmakeMove(board);
    makeMoveStackDepth--;
}

function fileAt(pos) {
    return Math.floor(pos / 8) + 1;
}

function rankAt(pos) {
    return (pos % 8) + 1;
}

function diff(a, b) {
    return Math.abs(a - b);
}

function showPiece(boardPos) {
    for (let i = 0; i < boardPos.length; i++) {
        const pos = document.getElementById(i);
        pos.classList.remove("WhiteKing");
        pos.classList.remove("WhiteQueen");
        pos.classList.remove("WhiteRook");
        pos.classList.remove("WhiteKnight");
        pos.classList.remove("WhiteBishop");
        pos.classList.remove("WhitePawn");
        pos.classList.remove("BlackKing");
        pos.classList.remove("BlackQueen");
        pos.classList.remove("BlackRook");
        pos.classList.remove("BlackKnight");
        pos.classList.remove("BlackBishop");
        pos.classList.remove("BlackPawn");
        pos.removeAttribute("color");
        pos.removeAttribute("type");
        if (((boardPos[i]) & 24) == White) {
            if (((boardPos[i]) & 7) == King) {
                pos.classList.add("WhiteKing");
            } else if (((boardPos[i]) & 7) == Queen) {
                pos.classList.add("WhiteQueen");
            } else if (((boardPos[i]) & 7) == Rook) {
                pos.classList.add("WhiteRook");
            } else if (((boardPos[i]) & 7) == Knight) {
                pos.classList.add("WhiteKnight");
            } else if (((boardPos[i]) & 7) == Bishop) {
                pos.classList.add("WhiteBishop");
            } else if (((boardPos[i]) & 7) == Pawn) {
                pos.classList.add("WhitePawn");
            }
        } else if (((boardPos[i]) & 24) == Black) {
            if (((boardPos[i]) & 7) == King) {
                pos.classList.add("BlackKing");
            } else if (((boardPos[i]) & 7) == Queen) {
                pos.classList.add("BlackQueen");
            } else if (((boardPos[i]) & 7) == Rook) {
                pos.classList.add("BlackRook");
            } else if (((boardPos[i]) & 7) == Knight) {
                pos.classList.add("BlackKnight");
            } else if (((boardPos[i]) & 7) == Bishop) {
                pos.classList.add("BlackBishop");
            } else if (((boardPos[i]) & 7) == Pawn) {
                pos.classList.add("BlackPawn");
            }
        }
        pos.setAttribute("color", ((boardPos[i]) & 24));
        pos.setAttribute("type", ((boardPos[i]) & 7));
    }
}

function generatePieces(FEN) {
    // Guarded: chess.js's own top-level code calls generatePieces(defaultFEN)
    // before bitboard.js (loaded after chess.js) has defined this — harmless,
    // since nothing can have cached boardPosition's bitboards yet at that
    // first call anyway. Later calls (e.g. loading a new position) run after
    // bitboard.js exists and correctly invalidate any stale cache entry.
    if (typeof invalidateBitboardCache === "function") invalidateBitboardCache(boardPosition);
    let pos = 56;
    let flag = 0;
    for (i = 0; i < FEN.length; i++) {
        if (flag == 0) {
            if (FEN[i] == "K") {
                boardPosition[pos] = ((White) | (King) | ((false) ? 32 : 0));
                WhiteKingPos = pos;
                pos++;
                pieceCount++;
            } else if (FEN[i] == "Q") {
                boardPosition[pos] = ((White) | (Queen) | ((false) ? 32 : 0));
                pos++;
                pieceCount++;
            } else if (FEN[i] == "R") {
                boardPosition[pos] = ((White) | (Rook) | ((false) ? 32 : 0));
                pos++;
                pieceCount++;
            } else if (FEN[i] == "N") {
                boardPosition[pos] = ((White) | (Knight) | ((false) ? 32 : 0));
                pos++;
                pieceCount++;
            } else if (FEN[i] == "B") {
                boardPosition[pos] = ((White) | (Bishop) | ((false) ? 32 : 0));
                pos++;
                pieceCount++;
            } else if (FEN[i] == "P") {
                boardPosition[pos] = ((White) | (Pawn) | ((false) ? 32 : 0));
                pos++;
                pieceCount++;
            } else if (FEN[i] == "k") {
                boardPosition[pos] = ((Black) | (King) | ((false) ? 32 : 0));
                BlackKingPos = pos;
                pos++;
                pieceCount++;
            } else if (FEN[i] == "q") {
                boardPosition[pos] = ((Black) | (Queen) | ((false) ? 32 : 0));
                pos++;
                pieceCount++;
            } else if (FEN[i] == "r") {
                boardPosition[pos] = ((Black) | (Rook) | ((false) ? 32 : 0));
                pos++;
                pieceCount++;
            } else if (FEN[i] == "n") {
                boardPosition[pos] = ((Black) | (Knight) | ((false) ? 32 : 0));
                pos++;
                pieceCount++;
            } else if (FEN[i] == "b") {
                boardPosition[pos] = ((Black) | (Bishop) | ((false) ? 32 : 0));
                pos++;
                pieceCount++;
            } else if (FEN[i] == "p") {
                boardPosition[pos] = ((Black) | (Pawn) | ((false) ? 32 : 0));
                pos++;
                pieceCount++;
            } else if (FEN[i] == "/") {
                pos -= 16;
            } else if (FEN[i] == " ") {
                flag = 1;
            } else {
                pos += FEN[i] - "0";
            }
        } else if (flag == 1) {
            if (FEN[i] == "w") {
                whiteToMove = true;
            } else if (FEN[i] == "b") {
                whiteToMove = false;
            } else if (FEN[i] == " ") {
                flag = 2;
            }
        }
    }
}

function getPawnMoves(pos, piece, color, boardPos, whiteKingPos, blackKingPos, lm) {
    let moveList = [];
    if (((piece) & 24) == White && color == White) {
        if (pos >= 8 && pos <= 15) {
            if (((boardPos[pos + 8]) & 7) == None) {
                let move = new Move(piece, pos, pos + 8, boardPos[pos + 8], false, null, false, null, false, null);
                if (isMoveValid(move, whiteKingPos, blackKingPos, boardPos)) moveList.push(move);
                if (((boardPos[pos + 16]) & 7) == None) {
                    let move = new Move(piece, pos, pos + 16, boardPos[pos + 16], false, null, false, null, false, null);
                    if (isMoveValid(move, whiteKingPos, blackKingPos, boardPos)) moveList.push(move);
                }
            }
        } else {
            if (pos + 8 <= 63) {
                if (((boardPos[pos + 8]) & 7) == None) {
                    let move = new Move(piece, pos, pos + 8, boardPos[pos + 8], false, null, false, null, false, null);
                    let move1;
                    let move2;
                    let move3;
                    let move4;
                    if (fileAt(pos + 8) == 8) {
                        if (isMoveValid(move, whiteKingPos, blackKingPos, boardPos)) {
                            move.isPromoted = true;
                            move.promotedTo = ((White) | (Queen) | ((false) ? 32 : 0));
                            move1 = { ...move };
                            move.promotedTo = ((White) | (Rook) | ((false) ? 32 : 0));
                            move2 = { ...move };
                            move.promotedTo = ((White) | (Knight) | ((false) ? 32 : 0));
                            move3 = { ...move };
                            move.promotedTo = ((White) | (Bishop) | ((false) ? 32 : 0));
                            move4 = { ...move };
                            moveList.push(move1);
                            moveList.push(move2);
                            moveList.push(move3);
                            moveList.push(move4);
                        }
                    } else {
                        if (isMoveValid(move, whiteKingPos, blackKingPos, boardPos)) moveList.push(move);
                    }
                }
            }
        }
        if (testBit64(PAWN_ATTACKS[White][pos], pos + 7)) {
            if (((boardPos[pos + 7]) & 7) != None && ((boardPos[pos + 7]) & 24) == Black) {
                let move = new Move(piece, pos, pos + 7, boardPos[pos + 7], false, null, false, null, false, null);
                let move1;
                let move2;
                let move3;
                let move4;
                if (fileAt(pos + 7) == 8) {
                    if (isMoveValid(move, whiteKingPos, blackKingPos, boardPos)) {
                        move.isPromoted = true;
                        move.promotedTo = ((White) | (Queen) | ((false) ? 32 : 0));
                        move1 = { ...move };
                        move.promotedTo = ((White) | (Rook) | ((false) ? 32 : 0));
                        move2 = { ...move };
                        move.promotedTo = ((White) | (Knight) | ((false) ? 32 : 0));
                        move3 = { ...move };
                        move.promotedTo = ((White) | (Bishop) | ((false) ? 32 : 0));
                        move4 = { ...move };
                        moveList.push(move1);
                        moveList.push(move2);
                        moveList.push(move3);
                        moveList.push(move4);
                    }
                } else {
                    if (isMoveValid(move, whiteKingPos, blackKingPos, boardPos)) moveList.push(move);
                }
            }
        }
        if (testBit64(PAWN_ATTACKS[White][pos], pos + 9)) {
            if (((boardPos[pos + 9]) & 7) != None && ((boardPos[pos + 9]) & 24) == Black) {
                let move = new Move(piece, pos, pos + 9, boardPos[pos + 9], false, null, false, null, false, null);
                let move1;
                let move2;
                let move3;
                let move4;
                if (fileAt(pos + 9) == 8) {
                    if (isMoveValid(move, whiteKingPos, blackKingPos, boardPos)) {
                        move.isPromoted = true;
                        move.promotedTo = ((White) | (Queen) | ((false) ? 32 : 0));
                        move1 = { ...move };
                        move.promotedTo = ((White) | (Rook) | ((false) ? 32 : 0));
                        move2 = { ...move };
                        move.promotedTo = ((White) | (Knight) | ((false) ? 32 : 0));
                        move3 = { ...move };
                        move.promotedTo = ((White) | (Bishop) | ((false) ? 32 : 0));
                        move4 = { ...move };
                        moveList.push(move1);
                        moveList.push(move2);
                        moveList.push(move3);
                        moveList.push(move4);
                    }
                } else {
                    if (isMoveValid(move, whiteKingPos, blackKingPos, boardPos)) moveList.push(move);
                }
            }
        }
        if (pos >= 32 && pos <= 39) {
            if (((lm.piece) & 24) == Black && ((lm.piece) & 7) == Pawn && lm.pos - lm.posTo == 16) {
                if (diff(rankAt(pos), rankAt(pos - 1)) == 1) {
                    if (lm.posTo == pos - 1) {
                        let move = new Move(piece, pos, pos + 7, boardPos[pos - 1], false, null, false, null, true, pos - 1);
                        if (isMoveValid(move, whiteKingPos, blackKingPos, boardPos)) moveList.push(move);
                    }
                }
                if (diff(rankAt(pos), rankAt(pos + 1)) == 1) {
                    if (lm.posTo == pos + 1) {
                        let move = new Move(piece, pos, pos + 9, boardPos[pos + 1], false, null, false, null, true, pos + 1);
                        if (isMoveValid(move, whiteKingPos, blackKingPos, boardPos)) moveList.push(move);
                    }
                }
            }
        }
    } else if (((piece) & 24) == Black && color == Black) {
        if (pos >= 48 && pos <= 55) {
            if (((boardPos[pos - 8]) & 7) == None) {
                let move = new Move(piece, pos, pos - 8, boardPos[pos - 8], false, null, false, null, false, null);
                if (isMoveValid(move, whiteKingPos, blackKingPos, boardPos)) moveList.push(move);
                if (((boardPos[pos - 16]) & 7) == None) {
                    let move = new Move(piece, pos, pos - 16, boardPos[pos - 16], false, null, false, null, false, null);
                    if (isMoveValid(move, whiteKingPos, blackKingPos, boardPos)) moveList.push(move);
                }
            }
        } else {
            if (pos - 8 >= 0) {
                if (((boardPos[pos - 8]) & 7) == None) {
                    let move = new Move(piece, pos, pos - 8, boardPos[pos - 8], false, null, false, null, false, null);
                    let move1;
                    let move2;
                    let move3;
                    let move4;
                    if (fileAt(pos - 8) == 1) {
                        if (isMoveValid(move, whiteKingPos, blackKingPos, boardPos)) {
                            move.isPromoted = true;
                            move.promotedTo = ((Black) | (Queen) | ((false) ? 32 : 0));
                            move1 = { ...move };
                            move.promotedTo = ((Black) | (Rook) | ((false) ? 32 : 0));
                            move2 = { ...move };
                            move.promotedTo = ((Black) | (Knight) | ((false) ? 32 : 0));
                            move3 = { ...move };
                            move.promotedTo = ((Black) | (Bishop) | ((false) ? 32 : 0));
                            move4 = { ...move };
                            moveList.push(move1);
                            moveList.push(move2);
                            moveList.push(move3);
                            moveList.push(move4);
                        }
                    } else {
                        if (isMoveValid(move, whiteKingPos, blackKingPos, boardPos)) moveList.push(move);
                    }
                }
            }
        }
        if (testBit64(PAWN_ATTACKS[Black][pos], pos - 7)) {
            if (((boardPos[pos - 7]) & 7) != None && ((boardPos[pos - 7]) & 24) == White) {
                let move = new Move(piece, pos, pos - 7, boardPos[pos - 7], false, null, false, null, false, null);
                let move1;
                let move2;
                let move3;
                let move4;
                if (fileAt(pos - 7) == 1) {
                    if (isMoveValid(move, whiteKingPos, blackKingPos, boardPos)) {
                        move.isPromoted = true;
                        move.promotedTo = ((Black) | (Queen) | ((false) ? 32 : 0));
                        move1 = { ...move };
                        move.promotedTo = ((Black) | (Rook) | ((false) ? 32 : 0));
                        move2 = { ...move };
                        move.promotedTo = ((Black) | (Knight) | ((false) ? 32 : 0));
                        move3 = { ...move };
                        move.promotedTo = ((Black) | (Bishop) | ((false) ? 32 : 0));
                        move4 = { ...move };
                        moveList.push(move1);
                        moveList.push(move2);
                        moveList.push(move3);
                        moveList.push(move4);
                    }
                } else {
                    if (isMoveValid(move, whiteKingPos, blackKingPos, boardPos)) moveList.push(move);
                }
            }
        }
        if (testBit64(PAWN_ATTACKS[Black][pos], pos - 9)) {
            if (((boardPos[pos - 9]) & 7) != None && ((boardPos[pos - 9]) & 24) == White) {
                let move = new Move(piece, pos, pos - 9, boardPos[pos - 9], false, null, false, null, false, null);
                let move1;
                let move2;
                let move3;
                let move4;
                if (fileAt(pos - 9) == 1) {
                    if (isMoveValid(move, whiteKingPos, blackKingPos, boardPos)) {
                        move.isPromoted = true;
                        move.promotedTo = ((Black) | (Queen) | ((false) ? 32 : 0));
                        move1 = { ...move };
                        move.promotedTo = ((Black) | (Rook) | ((false) ? 32 : 0));
                        move2 = { ...move };
                        move.promotedTo = ((Black) | (Knight) | ((false) ? 32 : 0));
                        move3 = { ...move };
                        move.promotedTo = ((Black) | (Bishop) | ((false) ? 32 : 0));
                        move4 = { ...move };
                        moveList.push(move1);
                        moveList.push(move2);
                        moveList.push(move3);
                        moveList.push(move4);
                    }
                } else {
                    if (isMoveValid(move, whiteKingPos, blackKingPos, boardPos)) moveList.push(move);
                }
            }
        }
        if (pos >= 24 && pos <= 31) {
            if (((lm.piece) & 24) == White && ((lm.piece) & 7) == Pawn && lm.pos - lm.posTo == -16) {
                if (diff(rankAt(pos), rankAt(pos - 1)) == 1) {
                    if (lm.posTo == pos - 1) {
                        let move = new Move(piece, pos, pos - 9, boardPos[pos - 1], false, null, false, null, true, pos - 1);
                        if (isMoveValid(move, whiteKingPos, blackKingPos, boardPos)) moveList.push(move);
                    }
                }
                if (diff(rankAt(pos), rankAt(pos + 1)) == 1) {
                    if (lm.posTo == pos + 1) {
                        let move = new Move(piece, pos, pos - 7, boardPos[pos + 1], false, null, false, null, true, pos + 1);
                        if (isMoveValid(move, whiteKingPos, blackKingPos, boardPos)) moveList.push(move);
                    }
                }
            }
        }
    }
    return moveList;
}

function getKnightMoves(pos, piece, color, boardPos, whiteKingPos, blackKingPos) {
    let moveList = [];

    if (((piece) & 24) == color) {
        const bb = syncBitboards(boardPos);
        const ownOcc = ((piece) & 24) == White ? bb.white : bb.black;
        const destBB = andNot64(KNIGHT_ATTACKS[pos], ownOcc);
        forEachBit(destBB, (pos1) => {
            let move = new Move(piece, pos, pos1, boardPos[pos1], false, null, false, null, false, null);
            if (isMoveValid(move, whiteKingPos, blackKingPos, boardPos)) moveList.push(move);
        });
    }

    return moveList;
}

function getBishopMoves(pos, piece, color, boardPos, whiteKingPos, blackKingPos) {
    let moveList = [];

    if (((piece) & 24) == color) {
        const bb = syncBitboards(boardPos);
        const ownOcc = ((piece) & 24) == White ? bb.white : bb.black;
        const destBB = andNot64(bishopAttacks(pos, bb.all), ownOcc);
        forEachBit(destBB, (pos1) => {
            let move = new Move(piece, pos, pos1, boardPos[pos1], false, null, false, null, false, null);
            if (isMoveValid(move, whiteKingPos, blackKingPos, boardPos)) moveList.push(move);
        });
    }

    return moveList;
}

function getRookMoves(pos, piece, color, boardPos, WKPos, BKPos) {
    let moveList = [];
    piece = ((((piece) & 24)) | (((piece) & 7)) | ((true) ? 32 : 0));

    if (((piece) & 24) == color) {
        const bb = syncBitboards(boardPos);
        const ownOcc = ((piece) & 24) == White ? bb.white : bb.black;
        const destBB = andNot64(rookAttacks(pos, bb.all), ownOcc);
        forEachBit(destBB, (pos1) => {
            let move = new Move(piece, pos, pos1, boardPos[pos1], false, null, false, null, false, null);
            if (isMoveValid(move, WKPos, BKPos, boardPos)) moveList.push(move);
        });
    }

    return moveList;
}

function getQueenMoves(pos, piece, color, boardPos, WKPos, BKPos) {
    let moveList = [];

    if (((piece) & 24) == color) {
        const bb = syncBitboards(boardPos);
        const ownOcc = ((piece) & 24) == White ? bb.white : bb.black;
        const destBB = andNot64(queenAttacks(pos, bb.all), ownOcc);
        forEachBit(destBB, (pos1) => {
            let move = new Move(piece, pos, pos1, boardPos[pos1], false, null, false, null, false, null);
            if (isMoveValid(move, WKPos, BKPos, boardPos)) moveList.push(move);
        });
    }
    return moveList;
}

function getKingMoves(pos, piece, color, boardPos, WKPos, BKPos) {
    let moveList = [];
    piece = ((((piece) & 24)) | (((piece) & 7)) | ((true) ? 32 : 0));
    if (((piece) & 24) == color) {
        const bb = syncBitboards(boardPos);
        const ownOcc = ((piece) & 24) == White ? bb.white : bb.black;
        const destBB = andNot64(KING_ATTACKS[pos], ownOcc);
        forEachBit(destBB, (pos1) => {
            let move = new Move(piece, pos, pos1, boardPos[pos1], false, null, false, null, false, null);
            if (isMoveValid(move, WKPos, BKPos, boardPos)) moveList.push(move);
        });
        if (pos == 4 && ((piece) & 24) == White) {
            if (((boardPos[0]) & 7) == Rook && ((boardPos[0]) & 24) == White) {
                if (((boardPos[1]) & 7) == None && ((boardPos[2]) & 7) == None && ((boardPos[3]) & 7) == None) {
                    if (!(((boardPos[0]) & 32) !== 0) && !(((boardPos[pos]) & 32) !== 0)) {
                        let move = new Move(piece, pos, 2, ((None) | (None) | ((false) ? 32 : 0)), true, "l", false, null, false, null);
                        if (isMoveValidForCastle(move, WKPos, BKPos, boardPos)) moveList.push(move);
                    }
                }
            }
            if (((boardPos[7]) & 7) == Rook && ((boardPos[7]) & 24) == White) {
                if (((boardPos[5]) & 7) == None && ((boardPos[6]) & 7) == None) {
                    if (!(((boardPos[7]) & 32) !== 0) && !(((boardPos[pos]) & 32) !== 0)) {
                        let move = new Move(piece, pos, 6, ((None) | (None) | ((false) ? 32 : 0)), true, "s", false, null, false, null);
                        if (isMoveValidForCastle(move, WKPos, BKPos, boardPos)) moveList.push(move);
                    }
                }
            }
        }
        if (pos == 60 && ((piece) & 24) == Black) {
            if (((boardPos[56]) & 7) == Rook && ((boardPos[56]) & 24) == Black) {
                if (((boardPos[57]) & 7) == None && ((boardPos[58]) & 7) == None && ((boardPos[59]) & 7) == None) {
                    if (!(((boardPos[56]) & 32) !== 0) && !(((boardPos[pos]) & 32) !== 0)) {
                        let move = new Move(piece, pos, 58, ((None) | (None) | ((false) ? 32 : 0)), true, "l", false, null, false, null);
                        if (isMoveValidForCastle(move, WKPos, BKPos, boardPos)) moveList.push(move);
                    }
                }
            }
            if (((boardPos[63]) & 7) == Rook && ((boardPos[63]) & 24) == Black) {
                if (((boardPos[61]) & 7) == None && ((boardPos[62]) & 7) == None) {
                    if (!(((boardPos[63]) & 32) !== 0) && !(((boardPos[pos]) & 32) !== 0)) {
                        let move = new Move(piece, pos, 62, ((None) | (None) | ((false) ? 32 : 0)), true, "s", false, null, false, null);
                        if (isMoveValidForCastle(move, WKPos, BKPos, boardPos)) moveList.push(move);
                    }
                }
            }
        }
    }

    return moveList;
}

function getMoves(pos, piece) {
    let color;
    if (whiteToMove) {
        color = White;
    } else {
        color = Black;
    }

    const ownKingPos = whiteToMove ? WhiteKingPos : BlackKingPos;
    const enemyColor = whiteToMove ? Black : White;
    currentKingInCheck = isSquareAttacked(boardPosition, ownKingPos, enemyColor);
    currentPinnedMap = currentKingInCheck ? null : computePinnedPieces(boardPosition, ownKingPos, color);

    let moveList = [];
    if (((piece) & 7) == Pawn) {
        moveList = moveList.concat(getPawnMoves(pos, piece, color, boardPosition, WhiteKingPos, BlackKingPos, lastMove));
    } else if (((piece) & 7) == Bishop) {
        moveList = moveList.concat(getBishopMoves(pos, piece, color, boardPosition, WhiteKingPos, BlackKingPos));
    } else if (((piece) & 7) == Rook) {
        moveList = moveList.concat(getRookMoves(pos, piece, color, boardPosition, WhiteKingPos, BlackKingPos));
    } else if (((piece) & 7) == Queen) {
        moveList = moveList.concat(getQueenMoves(pos, piece, color, boardPosition, WhiteKingPos, BlackKingPos));
    } else if (((piece) & 7) == King) {
        moveList = moveList.concat(getKingMoves(pos, piece, color, boardPosition, WhiteKingPos, BlackKingPos));
    } else if (((piece) & 7) == Knight) {
        moveList = moveList.concat(getKnightMoves(pos, piece, color, boardPosition, WhiteKingPos, BlackKingPos));
    }
    return moveList;
}

function removeShowedMove() {
    for (let i = 0; i < 64; i++) {
        tile = document.getElementById(i);
        tile.classList.remove("moveList");
        tile.classList.remove("moveListCapture");
        tile.classList.remove("lightClicked");
        tile.classList.remove("darkClicked");
        tile.classList.remove("clicked");
        while (tile.hasChildNodes()) {
            tile.removeChild(tile.children[0]);
        }
    }
}

function removeShowedMove2() {
    for (let i = 0; i < 64; i++) {
        tile = document.getElementById(i);
        tile.classList.remove("lightClicked2");
        tile.classList.remove("darkClicked2");
        while (tile.hasChildNodes()) {
            tile.removeChild(tile.children[0]);
        }
    }
}

function removeEventListener() {
    for (let i = 0; i < 64; i++) {
        tile = document.getElementById(i);
        tile.removeEventListener("mousedown", showedMoveClicked);
        tile.removeAttribute("moveIndex");
    }
}

const stockfishPlayers = { white: null, black: null };

function playerName(side) {
    const fish = stockfishPlayers[side];
    if (fish) return "Stockfish 17.1 Lite (" + fish.elo + ")";
    return (side === "white" ? playAsW : playAsB) ? "Player" : "Edgar Chess";
}
const gameStart = new Date();

function currentPGN(result) {
    const date = [gameStart.getFullYear(), gameStart.getMonth() + 1, gameStart.getDate()]
        .map(value => String(value).padStart(2, "0")).join(".");
    const tags = {
        Event: "Casual Game", Site: "edgaraja.github.io", Date: date, Round: "-",
        White: playerName("white"),
        Black: playerName("black"),
        Result: result
    };
    const headers = Object.entries(tags).map(([key, value]) => '[' + key + ' "' + value + '"]');
    const moves = moveHistorySAN.map((san, i) => i % 2 ? san : (i / 2 + 1) + ". " + san);
    const lines = [""];
    for (const token of [...moves, result]) {
        const last = lines.length - 1;
        if (lines[last].length + token.length >= 80) lines.push(token);
        else lines[last] += (lines[last] ? " " : "") + token;
    }
    return [...headers, "", ...lines].join("\n");
}

function showGameOver(msg, result = "1/2-1/2") {
    gameOver = true;
    updateMatchLabel();
    for (const fish of Object.values(stockfishPlayers)) fish?.close();
    var overlay = document.createElement("div");
    overlay.className = "game-over-overlay";
    var box = document.createElement("div");
    box.className = "game-over-box";
    var text = document.createElement("p");
    text.textContent = msg;
    var btn = document.createElement("button");
    btn.textContent = "New Game";
    btn.addEventListener("click", function () { location.reload(); });
    box.appendChild(text);
    box.appendChild(btn);
    if (result) {
        const pgn = currentPGN(result);
        let manual;
        const copy = document.createElement("button");
        copy.textContent = "Copy PGN";
        copy.addEventListener("click", async () => {
            try {
                await navigator.clipboard.writeText(pgn);
                copy.textContent = "PGN copied!";
            } catch {
                if (!manual) {
                    manual = document.createElement("textarea");
                    manual.readOnly = true;
                    manual.value = pgn;
                    manual.setAttribute("aria-label", "Copy PGN manually");
                    box.appendChild(manual);
                }
                manual.select();
            }
        });
        box.appendChild(copy);
    }
    overlay.appendChild(box);
    document.body.appendChild(overlay);
}

function squareColor(sq) {
    return (Math.floor(sq / 8) + sq % 8) % 2;
}

// Shared by the real game and hypothetical positions in the search.
function checkInsufficientMaterial(board = boardPosition) {
    const bb = syncBitboards(board);
    const w = bb.piece[White], b = bb.piece[Black];
    if (!isZero64(w[Pawn]) || !isZero64(b[Pawn]) || !isZero64(w[Rook]) ||
        !isZero64(b[Rook]) || !isZero64(w[Queen]) || !isZero64(b[Queen])) return false;
    const bishops = or64(w[Bishop], b[Bishop]);
    const knights = or64(w[Knight], b[Knight]);
    if (!isZero64(knights)) {
        return isZero64(bishops) && countBits32(knights.lo) + countBits32(knights.hi) === 1;
    }
    // The checkerboard pattern repeats in both 32-bit halves.
    const squares = bishops.lo | bishops.hi;
    return !(squares & 0x55aa55aa) || !(squares & 0xaa55aa55);
}

// A decision uses the best move across ALL root subsets at the same depth.
// Scores are in pawns. Require a steady move and evaluation before saving time.
function searchTiming(history, baseMs, maxMs, prediction) {
    const current = history.at(-1);
    const { move, score, depth, elapsed } = current;
    if (Math.abs(score) > MATE_THRESHOLD) return { stop: "mate" };
    if (elapsed >= maxMs || depth >= 40) return { stop: "limit" };
    const previous = history.at(-2);
    const earlier = history.at(-3);
    if (!earlier || depth < 5) return { deadline: baseMs };

    const agrees = entry => moveEquals(entry.move, move) && Math.abs(entry.score - score) <= 0.30;
    const predicted = prediction && moveEquals(prediction.reply, move) &&
        Math.abs(prediction.score - score) <= 0.35 && prediction.depth >= depth;
    // A close rival from another worker merits more time, even if the
    // leading move stayed the same. Bounds alone do not prove a close race.
    const close = current.close && previous.close;
    const stable = agrees(previous) && (predicted || (depth >= 6 && agrees(earlier)));
    const duration = elapsed - previous.elapsed;
    const growth = duration / Math.max(1, previous.elapsed - earlier.elapsed);
    const nextMs = duration * Math.max(1.5, Math.min(5, growth));
    // In Blitz verify a recent change of leader or a close race for
    // two additional iterations. Keep the original short-clock policy.
    const verify = baseMs >= 1500 && history.length >= 5 &&
        (close || !history.slice(-5).every(agrees));
    if (!verify && stable && elapsed >= baseMs * (close ? 0.50 : predicted ? 0.12 : 0.25)) {
        return { stop: predicted ? "prediction confirmed" : "stable" };
    }
    const unsettled = !moveEquals(move, previous.move) || Math.abs(score - previous.score) > 0.4;
    const budget = unsettled && elapsed + nextMs >= baseMs ? maxMs :
        verify ? Math.min(maxMs, Math.round(baseMs * 1.35)) : baseMs;
    if (elapsed >= budget) return { stop: "budget" };
    // Avoid an iteration unlikely to finish. A short, noisy timing sample
    // alone must never end a search in the first half of its budget.
    if (elapsed >= budget * 0.5 && elapsed + nextMs > budget * 1.15) {
        return { stop: "next depth unlikely" };
    }
    return { deadline: budget };
}

function workerStep(index, message) {
    const worker = aiWorkerPool[index];
    return new Promise((resolve, reject) => {
        pendingAiRejects[index] = reject;
        worker.onmessage = ({ data }) => {
            pendingAiRejects[index] = null;
            resolve(data);
        };
        worker.postMessage(message);
    });
}

// Every lane covers every legal move, so completed depths are comparable
// without a barrier. Never combine a partial score with a completed one.
async function independentSearch(moves, count, started, deadline, base = 0, prediction = null) {
    const exchange = typeof SharedArrayBuffer === "function" ?
        new Int32Array(new SharedArrayBuffer(32769 * 4)) : null;
    const history = [];
    let reason = "deadline";
    let finish = base ? started + base : deadline;
    function setFinish(time) {
        finish = Math.min(deadline,time);
        if (exchange) Atomics.store(exchange,32768,finish);
    }
    setFinish(finish);
    const nodes = new Array(count).fill(0);
    const completed = new Array(count);
    let leader = null;
    const total = () => nodes.reduce((sum,n) => sum+n,0);
    async function run(lane) {
        let message = { boardPosition, whiteToMove, lastMove, WhiteKingPos, BlackKingPos,
            pieceCount, positionHistory, rootMoveSubset:moves, deadline, hardDeadline:deadline, lane, exchange };
        try {
            while (true) {
                const tick = await workerStep(lane,message);
                nodes[lane] = tick.nodes;
                if (tick.type !== "depth") break;
                completed[lane] = tick;
                if (!leader || tick.depth > leader.depth) {
                    leader = tick;
                    renderEngineLiveInfo(tick,total());
                    if (base && Date.now() < finish) {
                        const close = completed.some(t => t !== tick && t.depth >= tick.depth-1 &&
                            !moveEquals(t.move,tick.move));
                        history.push({...tick, close, elapsed:Date.now()-started});
                        const decision = searchTiming(history,base,deadline-started,prediction);
                        if (decision.stop) {
                            reason = decision.stop;
                            setFinish(Date.now());
                        } else setFinish(started + decision.deadline);
                    }
                }
                if (Date.now()>=finish || Math.abs(tick.score)>MATE_THRESHOLD || tick.depth>=40) break;
                message = { type:"continue", deadline,
                    hint:lane && leader.depth>tick.depth ? rootMoveKey(leader.move) : 0 };
            }
        } finally {
            aiWorkerPool[lane].postMessage({ type:"stop" });
        }
    }
    // Drain all outstanding messages even on failure before reusing the pool.
    const finished = await Promise.allSettled(Array.from({length:count},(_,i)=>run(i)));
    const failure = finished.find(r=>r.status==="rejected");
    if (failure) throw failure.reason;
    const results = completed.filter(Boolean);
    const votes = t => results.filter(r=>moveEquals(t.move,r.move)).length;
    const sign = whiteToMove ? 1 : -1;
    const mate = t => sign*t.score>MATE_THRESHOLD;
    results.sort((a,b)=> Number(mate(b))-Number(mate(a)) ||
        (mate(a) ? sign*(b.score-a.score) : b.depth-a.depth || votes(b)-votes(a)));
    const winner = results[0];
    return { move:winner?.move || moves[0], lastSearchDepth:winner?.depth || 0,
        lastSearchScore:winner?.score ?? null, lastSearchNodes:total(),
        lastSearchTimeMs:Date.now()-started, reason:winner && mate(winner) ? "mate" : reason };
}

// In split searches keep each worker's principal move and its warm table.
// Transfer a trailing move only after a large imbalance at a completed depth.
function balanceRootMoves(subsets, ticks, previousNodes) {
    if (ticks.length<2 || ticks[0].depth<5 || ticks.some(t=>!t.canRebalance)) return false;
    const loads=ticks.map((tick,i)=>tick.nodes-previousNodes[i]);
    const slow=loads.indexOf(Math.max(...loads));
    const fast=loads.indexOf(Math.min(...loads));
    if (loads[slow]<2048 || loads[slow]<=2*loads[fast] || subsets[slow].length<=1) return false;
    const from=subsets[slow];
    const {move:keep,costs}=ticks[slow];
    if (!costs) return false;
    // Keep the best line local. Move the alternative whose measured cost
    // comes closest to eliminating half the gap without reversing the skew.
    let pick=-1, gap=loads[slow]-loads[fast], residual=gap;
    for (let j=0;j<costs.length;j+=2) {
        const delta=Math.abs(gap-2*costs[j+1]);
        if (delta>=residual) continue;
        const i=from.findIndex(m=>rootMoveKey(m)===costs[j]);
        if (i<0 || (keep && moveEquals(from[i],keep))) continue;
        pick=i;
        residual=delta;
    }
    if (pick<0 || residual>gap*0.9) return false;
    subsets[fast].push(from.splice(pick,1)[0]);
    return true;
}

async function requestAiMove(prediction = null) {
    const quick = move => ({ move, lastSearchDepth: 0, lastSearchScore: null, lastSearchTimeMs: 0, lastSearchNodes: 0 });
    // Snapshot the setting for this turn. Fixed searches also analyze book positions.
    const adaptive = adaptiveTiming;
    const book = adaptive && getBookMove(boardPosition, whiteToMove, lastMove, WhiteKingPos, BlackKingPos);
    if (book) return quick(book);
    const moves = sortMoves(getAllMoves(whiteToMove, boardPosition, lastMove, WhiteKingPos, BlackKingPos),
        boardPosition, whiteToMove ? Black : White, null);
    if (moves.length <= 1) return quick(moves[0] || null);

    // Use a prediction only as a legal ordering hint. It can never replace
    // the fresh comparison of all moves against the actual game position.
    const hint = prediction ? moves.findIndex(m => moveEquals(m, prediction.reply)) : -1;
    if (hint > 0) moves.unshift(moves.splice(hint, 1)[0]);
    const count = Math.min(moves.length, aiWorkerPool.length);
    if (!count) throw Error("No search workers available");
    if (adaptive && AI_BASE_TIME_MS >= 1500 && count > 1 &&
        typeof SharedArrayBuffer === "function" && attackEngine?.api.searchLane) {
        const start = Date.now();
        return independentSearch(moves,count,start,start+AI_MAX_TIME_MS,AI_BASE_TIME_MS,prediction);
    }
    if (!adaptive && AI_BASE_TIME_MS>=250 && count>1 && attackEngine?.api.searchLane) {
        const start = Date.now();
        return independentSearch(moves,count,start,start+AI_BASE_TIME_MS);
    }
    const subsets = Array.from({ length: count }, () => []);
    moves.forEach((move, i) => subsets[i % count].push(move));

    let repartition = false;
    let previousNodes = subsets.map(()=>0);
    const started = Date.now();
    const baseMs = AI_BASE_TIME_MS, maxMs = AI_MAX_TIME_MS;
    const history = [];
    let deadline = started + baseMs;
    let best = quick(moves[0]);
    let leaderIndex = -1;
    const sign = whiteToMove ? 1 : -1;
    try {
        while (true) {
            const floor = history.length >= 3 && Math.abs(best.lastSearchScore) < MATE_THRESHOLD
                ? sign * best.lastSearchScore - 0.35 : null;
            let ticks = await Promise.all(subsets.map((rootMoveSubset, i) => workerStep(i,
                history.length ? { type: "continue", deadline, floor: i === leaderIndex ? null : floor,
                    replacement:repartition ? rootMoveSubset : undefined } : {
                    boardPosition, whiteToMove, lastMove, WhiteKingPos, BlackKingPos, pieceCount,
                    positionHistory, rootMoveSubset, deadline, hardDeadline: started + maxMs,
                })));
            const complete = t => t.type === "depth" && t.depth === history.length + 1;
            // Bounds are useful only while an exact move meets the floor.
            // If the previous leader collapsed, reopen the trailing workers
            // at this same depth before comparing any of their moves.
            if (ticks.every(complete) && ticks.some(t => t.upper !== undefined) &&
                !ticks.some(t => t.move && sign * t.score >= floor)) {
                ticks = await Promise.all(ticks.map((t, i) => t.upper === undefined ? t :
                    workerStep(i, { type: "continue", deadline, retry: true })));
            }
            const elapsed = Date.now() - started;
            const nodes = ticks.reduce((sum, t) => sum + t.nodes, 0);
            if (!ticks.every(complete) || !ticks.some(t => t.move)) {
                return { ...best, lastSearchTimeMs: elapsed, lastSearchNodes: nodes, reason: "deadline" };
            }
            const leader = ticks.filter(t => t.move).reduce((a,b) => sign * b.score > sign * a.score ? b : a);
            leaderIndex = ticks.indexOf(leader);
            best = { move: leader.move, lastSearchDepth: leader.depth, lastSearchScore: leader.score,
                lastSearchNodes: nodes, lastSearchTimeMs: elapsed };
            renderEngineLiveInfo(leader, nodes);
            const close=ticks.some(t=>t!==leader && t.move && Math.abs(t.score-leader.score)<=0.12);
            history.push({ ...leader, elapsed, close });
            repartition = balanceRootMoves(subsets,ticks,previousNodes);
            previousNodes = ticks.map(t=>t.nodes);
            if (!adaptive) {
                if (Math.abs(leader.score)>MATE_THRESHOLD) return { ...best, reason: "mate" };
                if (elapsed>=baseMs || leader.depth>=40) return { ...best, reason: "limit" };
                continue;
            }
            const decision = searchTiming(history, baseMs, maxMs, prediction);
            if (decision.stop) return { ...best, reason: decision.stop };
            deadline = started + decision.deadline;
        }
    } finally {
        for (let i = 0; i < count; i++) aiWorkerPool[i].postMessage({ type: "stop" });
    }
}

// Shared by every AI-turn trigger point (movePiece's own two branches,
// playAsBlack's opening move, AivsAi's loop). Resets aiThinking even if the
// worker errors -- without this, an uncaught worker exception would leave
// aiThinking stuck true forever, permanently freezing board input.
async function playAiTurn(prediction = null) {
    aiThinking = true;
    setUndoEnabled(false);
    try {
        const fish = stockfishPlayers[whiteToMove ? "white" : "black"];
        if (fish) {
            engineLiveInfoPanel.textContent = "Stockfish " + fish.elo + " Elo is thinking";
            const move = await fish.search(AI_BASE_TIME_MS);
            aiThinking = false;
            engineLiveInfoPanel.textContent = "Engine idle";
            await movePiece(move);
            return;
        }
        const result = await requestAiMove(prediction);
        lastSearchDepth = result.lastSearchDepth;
        lastSearchScore = result.lastSearchScore;
        lastSearchTimeMs = result.lastSearchTimeMs;
        lastSearchNodes = result.lastSearchNodes;
        updateSearchInfo();
        if (searchInfoLabel && result.reason) searchInfoLabel.textContent += "  ?  " + result.reason;
        updateEvalBar(lastSearchScore);
        aiThinking = false;
        // The final depth/eval/nodes this move reached is already covered by
        // updateSearchInfo's own label just above -- go back to idle rather
        // than leaving the live readout frozen on stats that no longer
        // describe anything "live".
        if (engineLiveInfoPanel) engineLiveInfoPanel.textContent = "Engine idle";
        if (result.move) {
            await movePiece(result.move);
        }
    } catch (err) {
        aiThinking = false;
        if (engineLiveInfoPanel) engineLiveInfoPanel.textContent = "Engine idle";
        console.error("AI move request failed:", err);
        showGameOver("The engine stopped. Start a new game to try again.", false);
    }
}

function isPlayerTurn() {
    return (playAsW && whiteToMove) || (playAsB && !whiteToMove);
}

// Cancel the old position and discard its prediction on moves and undo.
function cancelBackgroundEval() {
    backgroundPrediction = null;
    if (!backgroundEvalWorker) return;
    backgroundEvalWorker.terminate();
    backgroundEvalWorker = null;
}

// Keeps the eval bar (and the sidebar's depth/nodes readout) live while a
// human is thinking, capped at BACKGROUND_EVAL_MAX_MS -- deliberately run on
// its own dedicated worker (backgroundEvalWorker, never aiWorkerPool) so it
// can never delay the AI's own real move search, and deliberately never
// surfacing the move it finds: renderBackgroundEvalProgress below only ever
// reads depth/score/nodes off each tick, so the player can't see what the
// engine would play before they've committed to their own move.
function runBackgroundEval() {
    if (backgroundEvalWorker || !isPlayerTurn() || gameOver) return;
    backgroundEvalWorker = new Worker(aiWorkerURL);
    const deadline = Date.now() + BACKGROUND_EVAL_MAX_MS;
    backgroundEvalWorker.onmessage = function (e) {
        if (this !== backgroundEvalWorker || e.data.type !== "progress") return;
        backgroundPrediction = e.data.reply ? e.data : null;
        renderBackgroundEvalProgress(e.data);
    };
    backgroundEvalWorker.postMessage({
        boardPosition, whiteToMove, lastMove, WhiteKingPos, BlackKingPos, pieceCount, positionHistory,
        deadline, hardDeadline: deadline,
        // Skips the book-move shortcut (ai.js's playAi2) -- that shortcut
        // returns instantly with no real search and no progress ticks,
        // which would leave the eval bar/readout frozen for as long as the
        // position stays in book. A real search is exactly what this
        // dispatch exists for.
        skipBook: true,
    });
}

function renderBackgroundEvalProgress(data) {
    updateEvalBar(data.score);
    if (!engineLiveInfoPanel) return;
    engineLiveInfoPanel.textContent = "Board analysis | Depth " + data.depth + "\n" + (data.nodes || 0).toLocaleString() + " nodes";
}

// Square name for SAN purposes -- deliberately not reusing the existing
// fileAt/rankAt helpers above, since (despite their names) fileAt actually
// returns the RANK number and rankAt returns the FILE number; writing a
// fresh, unambiguous helper here avoids inheriting that confusion.
function sqName(sq) {
    return "abcdefgh"[sq % 8] + (Math.floor(sq / 8) + 1);
}

const SAN_PIECE_LETTERS = {};
SAN_PIECE_LETTERS[Knight] = "N";
SAN_PIECE_LETTERS[Bishop] = "B";
SAN_PIECE_LETTERS[Rook] = "R";
SAN_PIECE_LETTERS[Queen] = "Q";
SAN_PIECE_LETTERS[King] = "K";

// Standard algebraic notation for one already-decided move. `preMoveLegal`
// is the full legal move list for the moving side computed BEFORE this
// move is applied (needed for disambiguation -- "is there another piece of
// the same type that could also have reached this square"); `givesCheck`/
// `isMate` describe the position AFTER the move, for the +/# suffix.
function moveToSAN(move, preMoveLegal, givesCheck, isMate) {
    let san;
    if (move.isCastle) {
        san = move.castleType === "s" ? "O-O" : "O-O-O";
    } else {
        const type = (move.piece) & 7;
        const color = (move.piece) & 24;
        const isCapture = ((move.attPiece) & 7) !== None || move.isEnp;
        san = "";
        if (type === Pawn) {
            if (isCapture) san += "abcdefgh"[move.pos % 8] + "x";
        } else {
            san += SAN_PIECE_LETTERS[type];
            // Disambiguation: another same-type, same-color piece that
            // could also legally reach this exact destination needs its
            // origin file/rank (or both) spelled out -- the standard SAN
            // rule, checked in that preference order.
            const others = preMoveLegal.filter(
                (m) => m.pos !== move.pos && ((m.piece) & 7) === type && ((m.piece) & 24) === color && m.posTo === move.posTo
            );
            if (others.length > 0) {
                const sameFile = others.some((m) => m.pos % 8 === move.pos % 8);
                const sameRank = others.some((m) => Math.floor(m.pos / 8) === Math.floor(move.pos / 8));
                if (!sameFile) san += "abcdefgh"[move.pos % 8];
                else if (!sameRank) san += String(Math.floor(move.pos / 8) + 1);
                else san += sqName(move.pos);
            }
            if (isCapture) san += "x";
        }
        san += sqName(move.posTo);
        if (move.isPromoted) san += "=" + SAN_PIECE_LETTERS[(move.promotedTo) & 7];
    }
    if (isMate) san += "#";
    else if (givesCheck) san += "+";
    return san;
}

function renderMoveHistory() {
    if (!moveHistoryPanel) return;
    while (moveHistoryPanel.hasChildNodes()) moveHistoryPanel.removeChild(moveHistoryPanel.children[0]);
    for (let i = 0; i < moveHistorySAN.length; i += 2) {
        const row = document.createElement("div");
        row.className = "move-history-row";
        const num = document.createElement("span");
        num.className = "move-history-num";
        num.textContent = i / 2 + 1 + ".";
        row.appendChild(num);
        const whiteMove = document.createElement("span");
        whiteMove.className = "move-history-move";
        whiteMove.textContent = moveHistorySAN[i];
        row.appendChild(whiteMove);
        if (i + 1 < moveHistorySAN.length) {
            const blackMove = document.createElement("span");
            blackMove.className = "move-history-move";
            blackMove.textContent = moveHistorySAN[i + 1];
            row.appendChild(blackMove);
        }
        moveHistoryPanel.appendChild(row);
    }
    moveHistoryPanel.scrollTop = moveHistoryPanel.scrollHeight;
}

function renderEngineLiveInfo(best, totalNodes) {
    if (!engineLiveInfoPanel) return;
    const depth = best.depth;
    updateEvalBar(best.score);

    const pieceLetter = SAN_PIECE_LETTERS[(best.move.piece) & 7] || "";
    const promoSuffix = best.move.isPromoted ? "=" + SAN_PIECE_LETTERS[(best.move.promotedTo) & 7] : "";
    const moveStr = pieceLetter + sqName(best.move.pos) + "-" + sqName(best.move.posTo) + promoSuffix;
    // Exactly 2 lines, matching .engine-live-info's fixed 2-line height --
    // depth+move on the first, nodes on the second.
    engineLiveInfoPanel.textContent = "Depth " + depth + "  ·  " + moveStr + "\n" + totalNodes.toLocaleString() + " nodes";
}

function setEvalBarVisible(visible) {
    if (!evalBarWrapper) return;
    evalBarWrapper.style.display = visible ? "flex" : "none";
}

function createEvalBarToggle() {
    const row = document.createElement("div");
    row.className = "sidebar-setting-row";

    const label = document.createElement("label");
    label.textContent = "Show eval bar";
    label.htmlFor = "evalBarToggle";
    row.appendChild(label);

    const input = document.createElement("input");
    input.type = "checkbox";
    input.id = "evalBarToggle";
    input.checked = true;
    input.addEventListener("change", function () {
        setEvalBarVisible(input.checked);
    });
    row.appendChild(input);

    return row;
}

function setTimingMode(mode) {
    adaptiveTiming = mode !== "fixed";
    setThinkTimeMs(AI_BASE_TIME_MS);
}

function setThinkTimeMs(ms) {
    const clamped = Number.isFinite(ms) ? Math.max(1, Math.min(30000, Math.round(ms))) : 1000;
    AI_BASE_TIME_MS = clamped;
    AI_MAX_TIME_MS = adaptiveTiming ? clamped * 2 : clamped;
    return clamped;
}

function createThinkTimeControl() {
    const row = document.createElement("div");
    row.className = "sidebar-setting-row think-time-row";

    const label = document.createElement("label");
    label.textContent = "Time (ms)";
    label.htmlFor = "thinkTimeInput";
    row.appendChild(label);

    const input = document.createElement("input");
    input.type = "number";
    input.id = "thinkTimeInput";
    input.min = "1";
    input.max = "30000";
    input.step = "1";
    input.addEventListener("change", function () {
        input.value = String(setThinkTimeMs(input.valueAsNumber || AI_BASE_TIME_MS));
    });
    row.appendChild(input);

    const mode = document.createElement("select");
    mode.id = "timingMode";
    mode.setAttribute("aria-label", "Edgar timing");
    mode.title = "Edgar timing for the next move. Adaptive can finish early or use double time. Fixed skips the book and searches to the deadline.";
    mode.add(new Option("Adaptive", "adaptive"));
    mode.add(new Option("Fixed", "fixed"));
    mode.addEventListener("change", () => setTimingMode(mode.value));
    row.appendChild(mode);
    // ai.js loads after the board is created.
    window.addEventListener("load", function () {
        input.value = String(AI_BASE_TIME_MS);
        mode.value = adaptiveTiming ? "adaptive" : "fixed";
    });

    return row;
}

function createMoveHistoryPanel() {
    // Groups the live engine readout, move list, think-time control, and
    // flip/undo buttons into one column to the board's right, sized to
    // exactly the board's own height (see .move-history-column in
    // Chess.css) -- rather than each being a loose sibling scattered across
    // gameRow/container's own layout.
    const column = document.createElement("div");
    column.className = "move-history-column";
    gameRow.appendChild(column);

    const liveInfo = document.createElement("div");
    liveInfo.className = "engine-live-info";
    liveInfo.textContent = "Engine idle";
    column.appendChild(liveInfo);
    engineLiveInfoPanel = liveInfo;

    const panel = document.createElement("div");
    panel.className = "move-history";
    column.appendChild(panel);
    moveHistoryPanel = panel;
    renderMoveHistory();

    column.appendChild(createEvalBarToggle());
    column.appendChild(createThinkTimeControl());
    // buttonRow already exists (created just before this function is
    // called) and picks up whichever buttons createFlipButton/
    // createUndoButton have added to it so far or add to it later --
    // moving it here, instead of appending it to #container, is what puts
    // Flip Board/Undo in this sidebar instead of their own full-width row.
    column.appendChild(buttonRow);
    const home = document.createElement("a");
    home.href = "./index.html";
    home.textContent = "Main menu";
    column.appendChild(home);
}

async function movePiece(move) {
    if (gameOver) return;
    // The position is about to change -- any background-eval analysis still
    // running (see runBackgroundEval) is of a position that's a ply out of
    // date the instant this returns, whether this call is applying the
    // human's own move or the AI's reply.
    const prediction = isPlayerTurn() && backgroundPrediction && moveEquals(backgroundPrediction.move, move)
        ? backgroundPrediction : null;
    cancelBackgroundEval();
    undoStack.push({
        boardPosition: boardPosition.slice(),
        whiteToMove: whiteToMove,
        lastMove: lastMove,
        WhiteKingPos: WhiteKingPos,
        BlackKingPos: BlackKingPos,
        pieceCount: pieceCount,
        halfMoveClock: halfMoveClock,
        positionHistory: new Map(positionHistory),
        moveCntr: moveCntr,
    });
    // Full legal move list for the moving side, BEFORE the move is applied
    // -- needed for SAN disambiguation (moveToSAN below), which has to
    // know what else could have reached this same destination.
    const preMoveLegalForSAN = getAllMoves(whiteToMove, boardPosition, lastMove, WhiteKingPos, BlackKingPos);
    const movedColorWasWhite = whiteToMove;
    invalidateBitboardCache(boardPosition);
    if (!move.isCastle && !move.isPromoted && !move.isEnp) {
        boardPosition[move.pos] = ((None) | (None) | ((false) ? 32 : 0));
        boardPosition[move.posTo] = move.piece;
    } else if (move.isEnp) {
        boardPosition[move.pos] = ((None) | (None) | ((false) ? 32 : 0));
        boardPosition[move.posTo] = move.piece;
        boardPosition[move.enpTo] = ((None) | (None) | ((false) ? 32 : 0));
    } else if (move.isCastle) {
        if (move.castleType == "l") {
            boardPosition[move.pos] = ((None) | (None) | ((false) ? 32 : 0));
            boardPosition[move.posTo] = move.piece;
            boardPosition[move.posTo + 1] = boardPosition[move.posTo - 2];
            boardPosition[move.posTo - 2] = ((None) | (None) | ((false) ? 32 : 0));
        } else if (move.castleType == "s") {
            boardPosition[move.pos] = ((None) | (None) | ((false) ? 32 : 0));
            boardPosition[move.posTo] = move.piece;
            boardPosition[move.posTo - 1] = boardPosition[move.posTo + 1];
            boardPosition[move.posTo + 1] = ((None) | (None) | ((false) ? 32 : 0));
        }
    } else if (move.isPromoted == true) {
        boardPosition[move.pos] = ((None) | (None) | ((false) ? 32 : 0));
        boardPosition[move.posTo] = move.promotedTo;
    }
    if (((move.attPiece) & 7) != None) {
        pieceCount--;
    }
    if (whiteToMove) {
        whiteToMove = false;
    } else {
        whiteToMove = true;
    }
    lastMove = move;
    updateMatchLabel();
    setUndoEnabled(isPlayerTurn() && undoStack.length >= undoCount());
    if (((move.piece) & 7) == King) {
        if (((move.piece) & 24) == Black) {
            BlackKingPos = move.posTo;
        } else {
            WhiteKingPos = move.posTo;
        }
    }

    // Computed once here and reused both for this move's SAN +/# suffix
    // (right below) and by the checkmate/stalemate check further down --
    // previously that block recomputed getAllMoves/getAttackedPosition/
    // isChecked itself; this is the same work, just done once.
    const legalMoves = getAllMoves(whiteToMove, boardPosition, lastMove, WhiteKingPos, BlackKingPos);
    const attPosForCheck = getAttackedPosition(boardPosition, movedColorWasWhite ? White : Black);
    const opponentKingPos = whiteToMove ? WhiteKingPos : BlackKingPos;
    const givesCheck = isChecked(opponentKingPos, attPosForCheck);
    for (const fish of Object.values(stockfishPlayers)) fish?.record(move);
    moveHistorySAN.push(moveToSAN(move, preMoveLegalForSAN, givesCheck, givesCheck && legalMoves.length === 0));
    renderMoveHistory();

    removeShowedMove2();
    let tile = document.getElementById(move.pos);
    let tileTo = document.getElementById(move.posTo);
    if (tile.getAttribute("tilecolor") == "dark") {
        tile.classList.add("darkClicked2");
    } else {
        tile.classList.add("lightClicked2");
    }
    if (tileTo.getAttribute("tilecolor") == "dark") {
        tileTo.classList.add("darkClicked2");
    } else {
        tileTo.classList.add("lightClicked2");
    }
    showPiece(boardPosition);

    // Update the half-move clock even on checkmate or stalemate.
    if (pieceType(move.piece) === Pawn || pieceType(move.attPiece) !== None || move.isEnp) {
        halfMoveClock = 0;
    } else {
        halfMoveClock++;
    }

    // Checkmate / stalemate: legalMoves/givesCheck already computed above
    // (for the SAN suffix) and reused here rather than recomputed.
    if (legalMoves.length === 0) {
        if (givesCheck) {
            showGameOver("Checkmate — " + (whiteToMove ? "Black" : "White") + " wins!", whiteToMove ? "0-1" : "1-0");
        } else {
            showGameOver("Stalemate — Draw");
        }
        return;
    }


    // 50-move rule (100 half-moves = 50 full moves each side)
    if (halfMoveClock >= 100) {
        showGameOver("Draw by 50-move rule");
        return;
    }

    // Threefold repetition — uses the Zobrist hash already computed for the TT
    var posHash = computeHash(boardPosition, whiteToMove, lastMove);
    var repCount = (positionHistory.get(posHash) || 0) + 1;
    positionHistory.set(posHash, repCount);
    if (repCount >= 3) {
        showGameOver("Draw by threefold repetition");
        return;
    }

    // Insufficient material
    if (checkInsufficientMaterial()) {
        showGameOver("Draw by insufficient material");
        return;
    }

    moveCntr++;
    if ((playAsW || playAsB) && !isPlayerTurn()) {
        await playAiTurn(prediction);
    } else {
        // Genuinely the human's turn again -- either this call just applied
        // the AI's own reply (reached via the recursive movePiece call
        // inside playAiTurn above), or there's no AI turn to hand off to at
        // all. Any premove selection highlight left over from choosing
        // during the AI's think time is now stale (computed against the
        // pre-reply board) and gets cleared regardless of outcome; a
        // CONFIRMED premove gets its real, only legality check here.
        clearPremoveSelectionHighlight();
        await tryFirePremove();
        // Genuinely settled on the human's turn now (tryFirePremove either
        // had nothing queued, or already recursed through movePiece for a
        // queued one) -- safe to start keeping the eval bar live while they
        // think. A no-op if this isn't actually a human-vs-AI game or the
        // game just ended (isPlayerTurn/gameOver checks inside).
        runBackgroundEval();
    }
    removeEventListener();
}

function undoCount() {
    return playAsW && playAsB ? 1 : 2;
}

function undoMove() {
    if (aiThinking || !isPlayerTurn() || undoStack.length < undoCount()) return;
    if (undoCount() === 2) undoStack.pop();
    restoreSnapshot(undoStack.pop());
}

function restoreSnapshot(snap) {
    // The board is about to jump to a different position entirely -- same
    // reasoning as movePiece's own call: any in-flight background eval is
    // now analyzing a position that no longer exists.
    cancelBackgroundEval();
    boardPosition = snap.boardPosition;
    whiteToMove = snap.whiteToMove;
    lastMove = snap.lastMove;
    WhiteKingPos = snap.WhiteKingPos;
    BlackKingPos = snap.BlackKingPos;
    pieceCount = snap.pieceCount;
    halfMoveClock = snap.halfMoveClock;
    positionHistory = snap.positionHistory;
    moveCntr = snap.moveCntr;
    gameOver = false;
    updateMatchLabel();
    invalidateBitboardCache(boardPosition);

    var overlay = document.querySelector(".game-over-overlay");
    if (overlay) overlay.remove();

    removeShowedMove();
    removeShowedMove2();
    removeEventListener();
    nextMoves = [];
    showPiece(boardPosition);
    setUndoEnabled(undoStack.length >= undoCount());
    // moveHistorySAN grows in exact lockstep with undoStack (see its
    // declaration) -- truncating to the same length undoes the same moves.
    moveHistorySAN.length = undoStack.length;
    for (const fish of Object.values(stockfishPlayers)) {
        if (fish) fish.moves.length = undoStack.length;
    }
    renderMoveHistory();

    // Re-apply the "last move" highlight for whichever move is now on top,
    // exactly like movePiece does right after applying a move -- or leave
    // the board unmarked if this undo rewound all the way to the start.
    if (lastMove.piece !== None) {
        var tile = document.getElementById(lastMove.pos);
        var tileTo = document.getElementById(lastMove.posTo);
        tile.classList.add(tile.getAttribute("tilecolor") == "dark" ? "darkClicked2" : "lightClicked2");
        tileTo.classList.add(tileTo.getAttribute("tilecolor") == "dark" ? "darkClicked2" : "lightClicked2");
    }

    // Undo always lands back on the human's turn (see undoMove's own
    // comment on why) -- safe to start keeping the eval bar live for the
    // now-current position.
    runBackgroundEval();
}

function showedMoveClicked(e) {
    if (gameOver || aiThinking || !isPlayerTurn() || e.button !== 0) return;
    const move = nextMoves[this.getAttribute("moveindex")];
    if (!move.isPromoted) {
        movePiece(move);
        return;
    }

    const menu = document.createElement("div");
    menu.className = "promotion";
    const white = (move.piece & 24) === White;
    menu.style[white !== boardFlipped ? "top" : "bottom"] = "0";
    menu.style.flexDirection = white !== boardFlipped ? "column" : "column-reverse";
    menu.addEventListener("mousedown", event => event.stopPropagation());
    for (const [name, type] of [["Queen", Queen], ["Knight", Knight], ["Rook", Rook], ["Bishop", Bishop]]) {
        const button = document.createElement("button");
        button.className = (white ? "White" : "Black") + name + "Menu";
        button.setAttribute("aria-label", "Promote to " + name);
        button.onclick = () => {
            menu.remove();
            movePiece({ ...move, promotedTo: (white ? White : Black) | type });
        };
        menu.appendChild(button);
    }
    const close = document.createElement("button");
    close.textContent = "?";
    close.setAttribute("aria-label", "Cancel promotion");
    close.onclick = () => menu.remove();
    menu.appendChild(close);
    this.appendChild(menu);
}

function showMoveList(moveList) {
    let moveIndex = 0;
    moveList.forEach((move) => {
        let pos = document.getElementById(move.posTo);
        if (move.isEnp) {
            pos.classList.add("moveList");
        } else if (((move.attPiece) & 7) == None) {
            pos.classList.add("moveList");
        } else {
            pos.classList.add("moveListCapture");
        }
        pos.setAttribute("moveIndex", moveIndex);
        pos.addEventListener("mousedown", showedMoveClicked);
        moveIndex++;
    });
}

// Clears the transient "piece selected, choosing a premove target" state
// and its highlight -- NOT the confirmed pendingPremove (see clearPremove
// for that). Safe to call whether or not a selection is actually open.
function clearPremoveSelectionHighlight() {
    if (premoveSelectedSquare !== null) {
        document.getElementById(premoveSelectedSquare).classList.remove("premoveSelected");
    }
    for (const m of premoveCandidates) {
        const t = document.getElementById(m.posTo);
        t.classList.remove("premoveTarget");
        t.classList.remove("premoveTargetCapture");
    }
    premoveSelectedSquare = null;
    premoveCandidates = [];
}

function armPremove(pos, posTo, promotedType) {
    pendingPremove = { pos: pos, posTo: posTo, promotedType: promotedType };
    document.getElementById(pos).classList.add("premoveArmed");
    document.getElementById(posTo).classList.add("premoveArmed");
}

// Clears a CONFIRMED, queued premove and its highlight. Safe to call when
// there isn't one.
function clearPremove() {
    if (pendingPremove === null) return;
    document.getElementById(pendingPremove.pos).classList.remove("premoveArmed");
    document.getElementById(pendingPremove.posTo).classList.remove("premoveArmed");
    pendingPremove = null;
}

// Routes every board click while the AI is thinking. Kept entirely
// separate from the live-turn selection logic below (showMove's own
// listener body) rather than branching inside it -- lower risk to the
// already-working move flow, since that logic is now only ever reachable
// when aiThinking is false.
function handlePremoveClick(pcs, i) {
    // Confirm: clicking one of the currently-selected piece's highlighted
    // candidate squares.
    if (premoveSelectedSquare !== null && (pcs.classList.contains("premoveTarget") || pcs.classList.contains("premoveTargetCapture"))) {
        const candidates = premoveCandidates.filter((m) => m.posTo === i);
        if (candidates.length > 0) {
            // Promotions: getAllMoves hands back 4 variants (Q/R/B/N) for
            // the same (pos,posTo) -- premove always auto-queens, same as
            // chess.com, rather than showing a piece-picker mid-premove
            // (which would defeat the point of premoving instantly).
            const chosen = candidates.find((m) => !m.isPromoted) || candidates.find((m) => ((m.promotedTo) & 7) === Queen) || candidates[0];
            clearPremoveSelectionHighlight();
            armPremove(chosen.pos, chosen.posTo, chosen.isPromoted ? (chosen.promotedTo) & 7 : null);
        }
        return;
    }
    // Cancel: clicking the already-armed premove's own "from" square again.
    if (pendingPremove !== null && pendingPremove.pos === i) {
        clearPremove();
        return;
    }
    // (Re)select: clicking one of the player's own pieces. Starting a new
    // selection always replaces any previously-armed premove.
    const myColor = playAsW ? White : Black;
    if (pcs.getAttribute("type") != None && (pcs.getAttribute("color") - 0) === myColor) {
        const wasSelected = premoveSelectedSquare === i;
        clearPremove();
        clearPremoveSelectionHighlight();
        if (wasSelected) return; // re-clicking the same piece just deselects
        // Hypothetical "what would be legal for me right now" -- getAllMoves
        // takes WTM explicitly rather than reading the live whiteToMove
        // global (proven side-agnostic by the search itself, ai.js, which
        // calls it for both colors regardless of whose turn it really is),
        // so this is safe to compute against the CURRENT board even though
        // it's actually the opponent's turn.
        const candidates = getAllMoves(playAsW, boardPosition, lastMove, WhiteKingPos, BlackKingPos).filter((m) => m.pos === i);
        if (candidates.length === 0) return;
        premoveSelectedSquare = i;
        premoveCandidates = candidates;
        pcs.classList.add("premoveSelected");
        const seenTo = new Set();
        for (const m of candidates) {
            if (seenTo.has(m.posTo)) continue; // 4 promotion variants share one destination square
            seenTo.add(m.posTo);
            const t = document.getElementById(m.posTo);
            t.classList.add(((m.attPiece) & 7) !== None || m.isEnp ? "premoveTargetCapture" : "premoveTarget");
        }
        return;
    }
    // Clicked something irrelevant (empty square, opponent piece) with no
    // premove selection open to confirm -- just clear any stale transient
    // selection.
    clearPremoveSelectionHighlight();
}

// The real (second) legality check: only a move that's still legal against
// the ACTUAL position once it's genuinely the player's turn again ever
// gets played. A premove the AI's reply invalidated (blocked, captured,
// opened a new check) is silently dropped here -- never force-applied.
async function tryFirePremove() {
    if (pendingPremove === null) return;
    const premove = pendingPremove;
    clearPremove();
    const legal = getAllMoves(whiteToMove, boardPosition, lastMove, WhiteKingPos, BlackKingPos);
    const match = legal.find(
        (m) =>
            m.pos === premove.pos &&
            m.posTo === premove.posTo &&
            (premove.promotedType === null ? !m.isPromoted : m.isPromoted && ((m.promotedTo) & 7) === premove.promotedType)
    );
    if (match) await movePiece(match);
}

function showMove() {
    for (let i = 0; i < 64; i++) {
        let pcs = document.getElementById(i);
        pcs.addEventListener("mousedown", function (e) {
            if (gameOver || !(playAsW || playAsB)) return;
            if (e.button != 0) return;
            if (aiThinking) {
                handlePremoveClick(pcs, i);
                return;
            }
            {
                if (pcs.classList.contains("moveList") || pcs.classList.contains("moveListCapture")) {
                    removeShowedMove();
                } else if (pcs.getAttribute("type") != None) {
                    if (pcs.classList.contains("clicked")) {
                        removeShowedMove();
                        removeEventListener();
                    } else {
                        removeShowedMove();
                        removeEventListener();
                        if (pcs.getAttribute("tileColor") == "light") {
                            pcs.classList.add("lightClicked");
                        } else {
                            pcs.classList.add("darkClicked");
                        }
                        pcs.classList.add("clicked");
                        let pieceType = pcs.getAttribute("type") - "0";
                        let pieceColor = pcs.getAttribute("color") - "0";
                        let piece = ((pieceColor) | (pieceType) | ((false) ? 32 : 0));
                        moveList = getMoves(i, piece);
                        nextMoves = moveList;
                        showMoveList(moveList);
                    }
                } else {
                    removeShowedMove();
                    removeEventListener();
                }
            }
        });
    }
}

function getAllMoves(WTM, boardPos, lm, WKPos, BKPos, knownCheck) {
    let moveList = [];
    let color;
    if (WTM) {
        color = White;
    } else {
        color = Black;
    }

    const ownKingPos = WTM ? WKPos : BKPos;
    const enemyColor = WTM ? Black : White;
    currentKingInCheck = knownCheck ?? isSquareAttacked(boardPos, ownKingPos, enemyColor);
    currentPinnedMap = currentKingInCheck ? null : computePinnedPieces(boardPos, ownKingPos, color);

    // Only the side to move's own pieces can generate a move -- skip
    // opponent pieces before ever calling a generator (each generator only
    // checks ((piece) & 24) === color internally anyway, so calling it
    // for an enemy piece was a wasted call + array allocation every time). Push
    // into one array instead of `moveList.concat(...)`, which reassigned
    // and copied the whole accumulated list on every single piece.
    const bb = syncBitboards(boardPos);
    const own = WTM ? bb.white : bb.black;
    let lo = own.lo, hi = own.hi;
    while (lo || hi) {
        const sq = lo ? bitScanForward32(lo) : 32 + bitScanForward32(hi);
        if (lo) lo &= lo - 1;
        else hi &= hi - 1;
        const piece = boardPos[sq];
        let pieceMoves;
        if (((piece) & 7) == Pawn) {
            pieceMoves = getPawnMoves(sq, piece, color, boardPos, WKPos, BKPos, lm);
        } else if (((piece) & 7) == King) {
            pieceMoves = getKingMoves(sq, piece, color, boardPos, WKPos, BKPos);
        } else if (((piece) & 7) == Queen) {
            pieceMoves = getQueenMoves(sq, piece, color, boardPos, WKPos, BKPos);
        } else if (((piece) & 7) == Rook) {
            pieceMoves = getRookMoves(sq, piece, color, boardPos, WKPos, BKPos);
        } else if (((piece) & 7) == Knight) {
            pieceMoves = getKnightMoves(sq, piece, color, boardPos, WKPos, BKPos);
        } else if (((piece) & 7) == Bishop) {
            pieceMoves = getBishopMoves(sq, piece, color, boardPos, WKPos, BKPos);
        } else {
            continue;
        }
        for (let i = 0; i < pieceMoves.length; i++) moveList.push(pieceMoves[i]);
    }

    return moveList;
}

function getEval() {
    let evalWhite = 0;
    let evalBlack = 0;
    for (let i = 0; i < 64; i++) {
        if (((boardPosition[i]) & 24) == Black) {
            if (((boardPosition[i]) & 7) == King) {
                if (pieceCount >= 6) {
                    evalBlack += kingMapMiddle[i] / 10;
                } else {
                    evalBlack += kingMapEnd[i] / 10;
                }
            } else if (((boardPosition[i]) & 7) == Queen) {
                evalBlack += 900;
                evalBlack += queenMap[i] / 10;
            } else if (((boardPosition[i]) & 7) == Rook) {
                evalBlack += 500;
                evalBlack += rookMap[i] / 10;
            } else if (((boardPosition[i]) & 7) == Knight) {
                evalBlack += 300;
                evalBlack += knightMap[i] / 10;
            } else if (((boardPosition[i]) & 7) == Bishop) {
                evalBlack += 300;
                evalBlack += bishopMap[i] / 10;
            } else if (((boardPosition[i]) & 7) == Pawn) {
                evalBlack += 100;
                evalBlack += pawnMap[i] / 10;
            }
        } else {
            if (((boardPosition[i]) & 7) == King) {
                if (pieceCount >= 6) {
                    evalWhite += kingMapMiddle[i] / 10;
                } else {
                    evalWhite += kingMapEnd[i] / 10;
                }
            } else if (((boardPosition[i]) & 7) == Queen) {
                evalWhite += 900;
                evalWhite += queenMap[i] / 10;
            } else if (((boardPosition[i]) & 7) == Rook) {
                evalWhite += 500;
                evalWhite += rookMap[i] / 10;
            } else if (((boardPosition[i]) & 7) == Knight) {
                evalWhite += 300;
                evalWhite += knightMap[i] / 10;
            } else if (((boardPosition[i]) & 7) == Bishop) {
                evalWhite += 300;
                evalWhite += bishopMap[i] / 10;
            } else if (((boardPosition[i]) & 7) == Pawn) {
                evalWhite += 100;
                evalWhite += pawnMap[i] / 10;
            }
        }
    }
    let eval = evalWhite - evalBlack;
    eval /= 100;
    return eval;
}

function playAsWhite() {
    playAsW = true;
    createUndoButton();
    // White (the player here) moves first -- no AI move precedes this turn
    // for movePiece's own "genuinely the human's turn" branch to start
    // background eval from, so it's kicked off directly here instead.
    runBackgroundEval();
}

async function playAsBlack() {
    // playAsB must be set before requesting/applying the AI's opening move:
    // movePiece checks it (via playAiTurn, above) to decide whether to
    // respond to Black's next reply, so it needs to already be true by the
    // time that check runs.
    playAsB = true;
    boardFlipped = true;
    applyBoardOrientation();
    updateBoardLabels();
    createUndoButton();
    // No runBackgroundEval() call needed here -- once the AI's opening move
    // below is applied, movePiece's own "genuinely the human's turn" branch
    // starts it for Black's first move.
    await playAiTurn();
}

// window.onload(function () {
// });

// Pure state init -- 64 empty squares. Unconditional (not inside the DOM
// guard below): both the real page AND a Worker without a DOM need this
// before generatePieces() runs. Previously this sizing happened as a side
// effect of createBoard()'s DOM tile-creation loop; a Worker never calls
// createBoard(), so it's hoisted out here instead.
//
// boardPosition is a Uint8Array, not a plain Array -- each square is a
// packed piece byte (see makePiece/pieceType/pieceColor/hasMoved above),
// and a zero-filled Uint8Array(64) is already "all empty" (None === 0)
// with no per-square construction needed.
boardPosition = new Uint8Array(64);
for (let i = 0; i < 64; i++) {
    attackedPosition.push(None);
}
generatePieces(defaultFEN);
// generatePieces("r1b1kbr1/ppqnp2B/5p1n/2pPp1p1/8/2N1BN2/PPP2PPP/R2Q1RK1 w q - 0 1");
// generatePieces("r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w");
// generatePieces("8/8/8/4Q3/8/8/8/8 w");
// generatePieces("r2q1rk1/pP1p2pp/Q4n2/bbp1p3/Np6/1B3NBn/pPPP1PPP/R3K2R b");
// whiteToMove = false;
// generatePieces("8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w");
// generatePieces("r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w");
// generatePieces("r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w - - 0 1");
// This is the only reason chess.js normally requires a document: everything
// below just builds/wires up the visual board, and starts the AI worker.
// ai-worker.js importScripts this same file with no `document` global, and
// skips straight past this whole block to run search headlessly.
if (typeof document !== "undefined") {
    container = document.getElementById("container");
    // Row that holds the eval bar + board side by side. Everything else the
    // game creates (this row, the flip button, the search-info label) lives
    // inside #container so the whole game area centers and groups together
    // as one visual unit, instead of the flip button/label being orphaned as
    // direct <body> children with no relation to the board's position.
    gameRow = document.createElement("div");
    gameRow.className = "game-row";
    container.appendChild(gameRow);

    // Flip Board + Undo side by side in one row -- created here (before
    // createMoveHistoryPanel needs to place it) but not appended anywhere
    // yet; createMoveHistoryPanel appends it into the move-history sidebar
    // instead of it floating as its own full-width row under the board.
    buttonRow = document.createElement("div");
    buttonRow.className = "button-row";

    createEvalBar();
    createBoard();
    createMoveHistoryPanel();
    createFlipButton();
    createSearchInfoLabel();
    applyBoardOrientation();
    updateBoardLabels();
    showPiece(boardPosition);
    // getAllMoves();
    showMove();

    // Root-splitting parallel search (requestAiMove above): one worker per
    // pool slot, reused for the whole game. Reserve one core for this UI
    // thread; fall back to a single worker -- today's exact original
    // behavior -- when core count can't be detected.
    const aiWorkerCount =
        typeof navigator !== "undefined" && navigator.hardwareConcurrency >= 2
            ? Math.max(1, Math.min(navigator.hardwareConcurrency - 1, 6))
            : 1;
    for (let i = 0; i < aiWorkerCount; i++) {
        const worker = new Worker(aiWorkerURL);
        worker.onerror = (function (index) {
            return function (e) {
                console.error("AI worker error:", e.message, e);
                if (pendingAiRejects[index]) {
                    const reject = pendingAiRejects[index];
                    pendingAiRejects[index] = null;
                    reject(e);
                }
            };
        })(i);
        aiWorkerPool.push(worker);
    }
}
