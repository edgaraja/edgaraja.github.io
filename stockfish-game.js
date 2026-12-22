function configureMatch(options) {
    for (const side of ["white", "black"]) {
        const legacy = side === "black" && options.get("opponent") === "stockfish";
        const type = options.get(side) || (legacy ? "stockfish" : "ai");
        if (side === "white") playAsW = type === "human";
        else playAsB = type === "human";
        stockfishPlayers[side] = type === "stockfish"
            ? new StockfishGame(Number(options.get(side + "Elo") || (legacy && options.get("elo"))))
            : null;
    }
}

function startMatch(options) {
    configureMatch(options);
    const label = document.createElement("strong");
    label.className = "sidebar-setting-row";
    label.style.whiteSpace = "pre-line";
    const names = ["white", "black"].map(side =>
        playerName(side).replace("Stockfish 17.1 Lite", "Stockfish").replace("Player", "Human"));
    document.title = "White: " + names[0] + " vs Black: " + names[1];
    matchLabel = document.createElement("strong");
    matchLabel.style.cssText = "color:#eeeed2;font:600 15px/1.5 sans-serif;text-align:center";
    matchLabel.setAttribute("role", "status");
    container.prepend(matchLabel);
    updateMatchLabel();
    label.textContent = "White: " + names[0] + "\nBlack: " + names[1];
    document.querySelector(".think-time-row").before(label);
    if (playAsW) return playAsWhite();
    if (playAsB) return playAsBlack();
    const { white, black } = stockfishPlayers;
    if (Boolean(white) !== Boolean(black)) {
        (white || black).comparison = createScoreComparison(label);
    }
    return AivsAi();
}

function uciMove(move) {
    const suffix = move.isPromoted ? SAN_PIECE_LETTERS[move.promotedTo & 7].toLowerCase() : "";
    return sqName(move.pos) + sqName(move.posTo) + suffix;
}

// UCI reports the side-to-move score. Edgar already reports White's score.
function stockfishScore(line, white) {
    if (!line.startsWith("info ") || /\b(?:lowerbound|upperbound)\b/.test(line)) return null;
    const pv = line.match(/\bmultipv (\d+)/);
    if (pv && pv[1] !== "1") return null;
    const score = line.match(/\bscore (cp|mate) (-?\d+)/);
    if (!score) return null;
    const value = Number(score[2]) * (white ? 1 : -1);
    return score[1] === "cp" ? value / 100 : Math.sign(value) * (MATE_SCORE - 2 * Math.abs(value));
}

function createScoreComparison(label) {
    const panel = document.createElement("section");
    panel.className = "score-comparison";
    const caption = document.createElement("small");
    caption.textContent = "Waiting for evaluation";
    panel.appendChild(caption);
    label.after(panel);
    evalBarWrapper.style.display = "none";
    evalBarWrapper = panel;
    evalBarWhiteFill = null;
    document.querySelector('label[for="evalBarToggle"]').textContent = "Show score comparison";

    function makeBar(name) {
        const row = document.createElement("div");
        row.className = "sidebar-setting-row";
        row.textContent = name;
        const value = document.createElement("strong");
        row.appendChild(value);
        const track = document.createElement("div");
        track.className = "score-track";
        const fill = document.createElement("div");
        track.appendChild(fill);
        panel.append(row, track);
        return score => {
            const missing = !Number.isFinite(score);
            const mate = Math.abs(score) >= MATE_THRESHOLD;
            fill.style.width = (missing ? 50 : evalToWhitePercent(score)) + "%";
            const sign = score < 0 ? "-" : "+";
            value.textContent = missing ? "—" : mate
                ? sign + "M" + Math.ceil((MATE_SCORE - Math.abs(score)) / 2)
                : (score > 0 ? "+" : "") + score.toFixed(2);
        };
    }
    const edgar = makeBar("Edgar");
    const stockfish = makeBar("Stockfish");
    edgar(null);
    stockfish(null);
    let worker;
    let currentId = 0;
    return {
        start(ms) {
            const comparisonId = ++currentId;
            edgar(null);
            stockfish(null);
            const position = moveHistorySAN.length ? "After " + Math.ceil(moveHistorySAN.length / 2)
                + (moveHistorySAN.length % 2 ? ". " : "... ") + moveHistorySAN.at(-1) : "Start";
            caption.textContent = position + " · + White / − Black";
            if (!worker) {
                worker = new Worker(aiWorkerURL);
                worker.onmessage = ({ data }) => {
                    if (data.comparisonId === currentId) edgar(data.score);
                };
            }
            const deadline = Date.now() + ms;
            worker.postMessage({
                boardPosition, whiteToMove, lastMove, WhiteKingPos, BlackKingPos, pieceCount, positionHistory,
                deadline, hardDeadline: deadline, skipBook: true, shortClock: true, comparisonId
            });
        },
        stockfish,
        close() { if (worker) worker.terminate(); }
    };
}

class StockfishGame {
    constructor(elo) {
        this.elo = Number.isInteger(elo) && elo >= 1320 && elo <= 3190 ? elo : 1800;
        this.moves = [];
    }

    record(move) {
        this.moves.push(uciMove(move));
    }

    // Only one UCI command is outstanding at a time. Ignore intermediate
    // search reports and wait for the requested protocol response.
    command(command, response, timeout, onInfo) {
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(Error("Stockfish timed out waiting for " + response)), timeout);
            this.worker.onerror = event => {
                clearTimeout(timer);
                reject(Error(event.message || "Stockfish failed to load"));
            };
            this.worker.onmessage = ({ data }) => {
                if (onInfo && data.startsWith("info ")) return onInfo(data);
                const tokens = data.trim().split(/\s+/);
                if (tokens[0] !== response) return;
                clearTimeout(timer);
                resolve(tokens[1]);
            };
            this.worker.postMessage(command);
        });
    }

    async search(ms) {
        if (!this.worker) {
            this.worker = new Worker("./stockfish/stockfish-17.1-lite-single-03e3232.js");
            await this.command("uci", "uciok", 60000);
            this.worker.postMessage("setoption name UCI_LimitStrength value true");
            this.worker.postMessage("setoption name UCI_Elo value " + this.elo);
            this.worker.postMessage("ucinewgame");
            await this.command("isready", "readyok", 15000);
        }
        this.worker.postMessage("position startpos" + (this.moves.length ? " moves " + this.moves.join(" ") : ""));
        this.comparison?.start(ms);
        const best = await this.command("go movetime " + ms, "bestmove", ms + 15000, line => {
            const score = stockfishScore(line, whiteToMove);
            if (score === null) return;
            if (this.comparison) this.comparison.stockfish(score);
            else updateEvalBar(score);
        });
        const legal = getAllMoves(whiteToMove, boardPosition, lastMove, WhiteKingPos, BlackKingPos);
        const move = legal.find(candidate => uciMove(candidate) === best);
        if (!move) throw Error("Unexpected Stockfish move " + best);
        return move;
    }

    close() {
        this.comparison?.close();
        if (this.worker) this.worker.terminate();
    }
}
