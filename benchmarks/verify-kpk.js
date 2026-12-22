// Exhaustive validation of king and pawn versus king using chess.js as
// an independent move generator. Run separately from the fast CI tests.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { Chess } = require("chess.js");

for (const file of ["chess.js", "bitboard.js", "ai.js", "getcapture.js"]) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, "..", file), "utf8"), { filename: file });
}

function position(pawn, attacker, defender, white) {
    const cells = Array(64).fill("1");
    cells[pawn ^ 56] = "P";
    cells[attacker ^ 56] = "K";
    cells[defender ^ 56] = "k";
    const ranks = cells.join("").match(/.{8}/g).join("/").replace(/1+/g, run => run.length);
    return ranks + (white ? " w" : " b") + " - - 0 1";
}

function distanceAfter(move, pawn, attacker, defender, white) {
    if (move.captured) return 0;
    if (move.promotion) {
        if ("bn".includes(move.promotion)) return 0;
        const after = new Chess(move.after);
        return after.isStalemate() || after.moves({ verbose: true }).some(m => m.captured) ? 0 : 1;
    }
    const to = "abcdefgh".indexOf(move.to[0]) + (Number(move.to[1]) - 1) * 8;
    if (move.piece === "p") return kpkTable(to)[4096 + 64 * attacker + defender];
    return kpkTable(pawn)[white ? 4096 + 64 * to + defender : 64 * attacker + to];
}

function verifyPosition(p, a, d, white) {
    const fen = position(p, a, d, white);
    const board = new Chess(fen);
    const moves = board.moves({ verbose: true });
    const turn = white ? 0 : 4096;
    const distance = kpkTable(p)[turn + 64 * a + d];
    assert.equal(distance, kpkTable(p ^ 7)[turn + 64 * (a ^ 7) + (d ^ 7)], fen);
    const children = moves.map(m => distanceAfter(m, p, a, d, white));
    const wins = children.filter(Boolean);
    let expected;
    if (!moves.length) expected = board.isCheckmate() ? 1 : 0;
    else if (white) expected = wins.length ? Math.min(...wins) + 1 : 0;
    else expected = children.length === wins.length ? Math.max(...wins) + 1 : 0;
    assert.equal(distance, expected, fen);
    return distance > 0;
}

let checked = 0, wins = 0;
for (let p = 8; p < 56; p++) {
    if ((p & 7) >= 4) continue;
    for (let a = 0; a < 64; a++) {
        for (let d = 0; d < 64; d++) {
            if (a === p || d === p || Math.max(Math.abs((a >> 3) - (d >> 3)), Math.abs(a % 8 - d % 8)) <= 1) continue;
            for (const white of [true, false]) {
                // The side that just played could not have left its own king in check.
                if (white && (d >> 3) === (p >> 3) + 1 && Math.abs(d % 8 - p % 8) === 1) continue;
                if (verifyPosition(p, a, d, white)) wins++;
                checked++;
            }
        }
    }
}
assert.equal(checked, 165676);
assert.equal(wins, 111282);
console.log("Verified", checked, "legal positions plus reflections,", wins, "forced wins before reflection.");
