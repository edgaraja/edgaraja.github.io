const { spawn } = require("node:child_process");
const { createInterface } = require("node:readline");
const { performance } = require("node:perf_hooks");
const path = require("node:path");
const { Chess } = require("chess.js");

class Player {
    constructor(name, args) {
        this.name = name;
        this.process = spawn(process.execPath, args, { windowsHide: true, stdio: ["pipe", "pipe", "inherit"] });
        const fail = error => {
            this.error = error;
            this.pending?.reject(error);
        };
        this.process.on("error", fail);
        this.process.stdin.on("error", fail);
        this.process.on("exit", code => fail(Error(name + " exited with code " + code)));
        createInterface({ input: this.process.stdout }).on("line", line => {
            if (line.startsWith("id name ")) this.id = line.slice(8);
            if (line.startsWith("option name UCI_Elo ")) this.range = line.match(/min (\d+) max (\d+)/);
            if (line.startsWith("option name UCI_LimitStrength ")) this.limited = true;
            if (line.startsWith("info depth ") && line.includes(" score ")) {
                const match = line.match(/ score (cp|mate) (-?\d+)(?!\d| upperbound| lowerbound)/);
                if (match) this.score = { unit: match[1], value: Number(match[2]) };
            }
            if (this.pending && line.startsWith(this.pending.prefix)) this.pending.resolve(line);
        });
    }

    async command(command, prefix, timeout = 15000) {
        if (this.error) throw this.error;
        let timer;
        try {
            return await new Promise((resolve, reject) => {
                this.pending = { resolve, reject, prefix };
                timer = setTimeout(() => reject(Error(this.name + " timed out waiting for " + prefix)), timeout);
                this.process.stdin.write(command + "\n");
            });
        } finally {
            clearTimeout(timer);
            this.pending = null;
        }
    }

    async newGame(elo) {
        let setup = "";
        if (elo !== null) {
            if (!this.limited || !this.range || elo < +this.range[1] || elo > +this.range[2]) {
                throw Error("Unsupported Stockfish UCI_Elo " + elo);
            }
            setup = "setoption name UCI_LimitStrength value true\nsetoption name UCI_Elo value " + elo +
                "\nsetoption name Move Overhead value 0\n";
        }
        await this.command(setup + "ucinewgame\nisready", "readyok");
    }

    async move(moves, ms) {
        const command = "position startpos moves " + moves.join(" ") + "\ngo movetime " + ms;
        const response = await this.command(command, "bestmove ", 2 * ms + 10000);
        return response.split(/\s+/)[1];
    }

    stop() { this.process.kill(); }
}

function players(against, workers = 0, candidate = path.join(__dirname, ".."), fixedPool = false) {
    const adapter = ["--no-turbofan", path.join(__dirname, "engine-uci.js")];
    return [
        new Player("Candidate", [...adapter, candidate, String(workers), fixedPool ? "fixed" : "adaptive"]),
        against ? new Player("Baseline", [...adapter, against, String(workers), fixedPool ? "fixed" : "adaptive"]) :
            new Player("Stockfish", [path.join(__dirname, "node_modules/stockfish/bin/stockfish-19-single.js")])
    ];
}

function termination(board) {
    if (board.isCheckmate()) return "checkmate";
    if (board.isStalemate()) return "stalemate";
    if (board.isInsufficientMaterial()) return "insufficient material";
    if (board.isThreefoldRepetition()) return "threefold repetition";
    if (board.isDrawByFiftyMoves()) return "50-move rule";
    return null;
}

async function play(pair, opening, color, elo, engines, ms, round) {
    const board = new Chess();
    const moves = opening[1].split(" ").map(san => board.move(san).lan);
    const names = ["Candidate", elo === null ? "Baseline" : "Stockfish " + elo];
    const white = color === "w" ? 0 : 1;
    await Promise.all([engines[0].newGame(null), engines[1].newGame(elo)]);
    const elapsed = [0, 0], turns = [0, 0];
    let reason;
    while (!(reason = termination(board))) {
        const side = board.turn() === color ? 0 : 1;
        const start = performance.now();
        const notation = await engines[side].move(moves, ms);
        elapsed[side] += performance.now() - start;
        turns[side]++;
        if (!board.moves({ verbose: true }).some(move => move.lan === notation)) {
            throw Error(names[side] + " returned " + notation + " after " + moves.join(" "));
        }
        board.move(notation);
        moves.push(notation);
    }
    const winner = board.isCheckmate() ? (board.turn() === "w" ? "b" : "w") : null;
    const result = !winner ? "1/2-1/2" : winner === "w" ? "1-0" : "0-1";
    const score = !winner ? 0.5 : winner === color ? 1 : 0;
    board.header("Event", "Engine benchmark", "Site", "Local", "Date", new Date().toISOString().slice(0,10).replaceAll("-", "."),
        "Round", String(round), "White", names[white], "Black", names[1-white], "Result", result,
        "Opening", opening[0], "Termination", reason, "TimeControl", "?", "MoveTimeMs", String(ms));
    return { pair, round, opening: opening[0], color, elo, score, reason, result, plies: moves.length,
        elapsed: elapsed.map(Math.round), turns, pgn: board.pgn({ maxWidth: 90 }) };
}

module.exports = { Player, players, play, termination };
