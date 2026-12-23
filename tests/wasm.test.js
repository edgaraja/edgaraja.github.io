const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

function load(wasm) {
    const ctx = vm.createContext(wasm ? { console } : { console, WebAssembly: undefined });
    for (const name of ["chess.js", "bitboard.js"])
        vm.runInContext(fs.readFileSync(path.join(__dirname, "..", name), "utf8"), ctx);
    assert.equal(vm.runInContext("!!attackEngine", ctx), wasm);
    return vm.runInContext(`(board, color, king) => JSON.stringify([
        bbGetAttackedPosition(board, color),
        [...bbComputePinnedPieces(board, king, color)].sort((a,b) => a[0]-b[0]),
        board.map((_, s) => bbSquareAttackerType(board, s, color)),
        board.map((_, s) => bbIsSquareAttacked(board, s, color))
    ])`, ctx);
}

test("WASM matches JS attack maps, attackers and pins", () => {
    const wasm = load(true), js = load(false);
    let seed = 42;
    const random = () => seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    for (let i = 0; i < 256; i++) {
        const board = Array.from({ length: 64 }, () => {
            const v = random() >>> 16;
            return v % 3 ? 0 : (v > 32767 ? 8 : 16) | (1 + (v >>> 4) % 5);
        });
        const king = i % 64;
        board[king] = 14;
        board[63-king] = 22;
        for (const color of [8,16]) {
            const sq = color === 8 ? king : 63-king;
            assert.equal(wasm(board,color,sq), js(board,color,sq));
        }
    }
});

test("native move generation passes perft with castling, promotions and en passant", () => {
    const ctx = vm.createContext({console});
    for (const name of ["chess.js","bitboard.js","ai.js","getcapture.js"])
        vm.runInContext(fs.readFileSync(path.join(__dirname,"..",name),"utf8"),ctx);
    for (const [fen,depth,expected] of [
        ["rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR",5,4865609n],
        ["r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R",3,97862n],
        ["8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8",4,43238n],
        ["r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1",3,9467n]
    ]) {
        ctx.fen=fen;
        ctx.depth=depth;
        assert.equal(vm.runInContext(`
            boardPosition.fill(0);
            pieceCount=0;
            generatePieces(fen);
            prepareWasmSearch([]).perft(65536,White,depth)
        `,ctx),expected,fen);
    }
});

function searchContext(wasm) {
    const ctx = vm.createContext(wasm ? { console } : { console, WebAssembly: undefined });
    for (const name of ["chess.js","bitboard.js","ai.js","getcapture.js"])
        vm.runInContext(fs.readFileSync(path.join(__dirname,"..",name),"utf8"),ctx);
    return ctx;
}

test("native pawn solver matches every JS conversion distance", () => {
    const ctx = searchContext(true);
    assert.equal(vm.runInContext(`
        (() => {
            const api = attackEngine.api;
            for (let p = 8; p < 56; p++) {
                const data = new Uint8Array(api.memory.buffer, api.pawnTable(p), 8192);
                const reference = kpkTable(p);
                if (!data.every((v,i) => v === reference[i])) return p;
            }
            return true;
        })()
    `,ctx),true);
});

for (const wasm of [true,false]) {
    test((wasm ? "native" : "fallback") + " search completes both sides independently", () => {
        const ctx = searchContext(wasm);
        assert.equal(vm.runInContext("!!attackEngine",ctx),wasm);
        if (wasm) vm.runInContext('Search = () => { throw Error("JS recursion"); }',ctx);
        vm.runInContext(`
            boardPosition.fill(0);
            pieceCount=0;
            generatePieces(defaultFEN);
            for (let i=0;i<6;i++) {
                const legal=getAllMoves(whiteToMove,boardPosition,lastMove,WhiteKingPos,BlackKingPos);
                const best=playAi2({skipBook:true,maxDepth:3,deadline:Infinity,hardDeadline:Infinity});
                if (!legal.some(m=>moveEquals(m,best)) || lastSearchDepth!==3 || !lastSearchNodes)
                    throw Error("Invalid search result");
                boardPosition=moveToBoard(best,boardPosition);
                if ((best.piece&7)===King) {
                    if (whiteToMove) WhiteKingPos=best.posTo;
                    else BlackKingPos=best.posTo;
                }
                lastMove=best;
                whiteToMove=!whiteToMove;
            }
        `,ctx);
    });
}

test("deep WASM searches preserve the root and respect a restricted move list", () => {
    const ctx = searchContext(true);
    vm.runInContext(`
        boardPosition.fill(0);
        pieceCount=0;
        generatePieces(defaultFEN);
        const original = boardPosition.join();
        const allowedRoots = getAllMoves(true, boardPosition, lastMove, WhiteKingPos, BlackKingPos)
            .filter(m => m.pos === 12 || m.pos === 11);
        for (let i = 0; i < 2; i++) {
            const chosen = playAi2({rootMoveSubset:allowedRoots, maxDepth:8,
                deadline:Infinity, hardDeadline:Infinity});
            if (!allowedRoots.some(m=>moveEquals(m,chosen)) || lastSearchDepth!==8 ||
                boardPosition.join()!==original || !whiteToMove)
                throw Error("Search changed the root or escaped its worker subset");
        }
    `,ctx);
});

test("deep search retries both failed aspiration windows before reporting a score", () => {
    const ctx = searchContext(true);
    for (const center of [-500,500]) {
        ctx.center=center;
        const score=vm.runInContext(`
            (() => {
                boardPosition.fill(0);
                pieceCount=0;
                generatePieces(defaultFEN);
                const moves=getAllMoves(true,boardPosition,lastMove,WhiteKingPos,BlackKingPos);
                const api=prepareWasmSearch(moves);
                for(let d=1;d<=7;d++) api.iterate(White,d,Infinity);
                const output=new Int32Array(api.memory.buffer,30000,3);
                output[1]=center;
                const id=api.iterate(White,8,Infinity);
                if (!moves.some(m=>rootMoveKey(m)===id)) throw Error("Invalid retry move");
                return output[1];
            })()
        `,ctx);
        assert.ok(Math.abs(score)<150, "Returned a bound instead of the completed score");
    }
});
