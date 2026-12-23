// Run the page's real worker pool against White's decisions in a standard-start PGN.
// node benchmarks/browser-replay.js benchmarks/bird.pgn 17,21,25,29 . 5000
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { Chess } = require("chess.js");

// Executed in the page. Workers and their tables persist between decisions.
async function replay(line, turns, ms, workers, timing) {
    const send = data => fetch("/progress", { method: "POST", body: JSON.stringify(data) });
    const uci = m => sqName(m.pos) + sqName(m.posTo) +
        (m.isPromoted ? "  nbrq"[m.promotedTo & 7] : "");
    const moves = () => getAllMoves(whiteToMove, boardPosition, lastMove, WhiteKingPos, BlackKingPos);
    try {
        if (workers) {
            if (aiWorkerPool.length < workers) throw Error("Insufficient browser workers");
            for (const worker of aiWorkerPool.splice(workers)) worker.terminate();
        }
        if (timing) {
            const mode = document.getElementById("timingMode");
            mode.value = timing;
            mode.dispatchEvent(new Event("change"));
            if (adaptiveTiming !== (timing === "adaptive")) throw Error("Timing control failed");
        }
        setThinkTimeMs(ms);
        await send({ workers: aiWorkerPool.length, browser: navigator.userAgent, base: AI_BASE_TIME_MS,
            max: AI_MAX_TIME_MS });
        for (let ply = 0; ply < line.length; ply++) {
            const legal = moves();
            const turn = ply / 2 + 1;
            if (turns.includes(turn)) {
                const result = await requestAiMove();
                if (!legal.some(m => moveEquals(m, result.move))) throw Error("Illegal reply on " + turn);
                await send({ turn, move: uci(result.move), score: result.lastSearchScore,
                    depth: result.lastSearchDepth, nodes: result.lastSearchNodes, ms: result.lastSearchTimeMs,
                    reason: result.reason || "book or forced" });
            }
            const m = legal.find(m => uci(m) === line[ply]);
            if (!m) throw Error("Cannot replay " + line[ply] + " at ply " + ply);
            boardPosition = moveToBoard(m, boardPosition);
            if (pieceType(m.piece) === King) {
                if (whiteToMove) WhiteKingPos = m.posTo;
                else BlackKingPos = m.posTo;
            }
            if (m.attPiece || m.isEnp) pieceCount--;
            lastMove = m;
            whiteToMove = !whiteToMove;
            const hash = computeHash(boardPosition, whiteToMove, m);
            positionHistory.set(hash, (positionHistory.get(hash) || 0) + 1);
        }
        await send({ done: true });
    } catch (error) {
        await send({ error: String(error.stack || error) });
    }
}

function run(pgn, selection, root = ".", budget = "5000", pool = "0", timing = "") {
    const workers = Number(pool);
    if (!Number.isInteger(workers) || workers < 0 || workers > 6 || !["", "fixed", "adaptive"].includes(timing))
        throw Error("Use 0 (automatic) to 6 workers and fixed or adaptive timing");
    const game = new Chess();
    game.loadPgn(fs.readFileSync(pgn, "utf8"));
    const history = game.history({ verbose: true });
    const turns = selection.split(",").map(Number), ms = Number(budget);
    if (history[0]?.before !== new Chess().fen() || !turns.every(t => Number.isInteger(t) &&
        t >= 1 && t * 2 - 2 < history.length) || !Number.isInteger(ms) || ms < 1 || ms > 30000) {
        throw Error("Use a standard game, comma-separated White move numbers and a 1-30000 ms budget");
    }
    const chrome = process.env.CHROME_PATH || (process.platform === "win32"
        ? "C:/Program Files/Google/Chrome/Application/chrome.exe" : "google-chrome");
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), "edgar-replay-"));
    const scripts = ["chess.js", "bitboard.js", "ai.js", "getcapture.js"];
    const files = new Set([...scripts, "ai-worker.js"]);
    const args = [history.map(m => m.lan), turns, ms, workers, timing];
    const html = '<!doctype html><div id="container"></div>' +
        scripts.map(f => '<script src="/' + f + '"></script>').join("") +
        "<script>(" + replay.toString() + ")(..." + JSON.stringify(args) + ")</script>";
    let timer, browser, stopped = false;
    function stop(error) {
        if (stopped) return;
        stopped = true;
        clearTimeout(timer);
        if (error) { console.error(error); process.exitCode = 1; }
        server.close();
        server.closeAllConnections();
        browser?.kill();
    }
    function watchdog() {
        clearTimeout(timer);
        timer = setTimeout(() => stop(Error("Browser replay timed out")), 30000 + 2 * ms);
    }
    const server = http.createServer((req, res) => {
        const file = req.url.slice(1).split("?")[0];
        if (!file) return res.writeHead(200, { "Content-Type": "text/html" }).end(html);
        if (files.has(file)) return res.writeHead(200, { "Content-Type": "text/javascript" })
            .end(fs.readFileSync(path.join(root, file)));
        if (file !== "progress" || req.method !== "POST") return res.writeHead(404).end();
        let body = "";
        req.on("data", chunk => { body += chunk; });
        req.on("end", () => {
            res.end();
            try {
                const row = JSON.parse(body);
                if (row.error || row.done) return stop(row.error);
                if (row.turn) {
                    const position = history[row.turn * 2 - 2];
                    row.played = position.san;
                    row.san = new Chess(position.before).move(row.move).san;
                }
                console.log(JSON.stringify(row));
                watchdog();
            } catch (err) { stop(err); }
        });
    });
    server.listen(0, "127.0.0.1", () => {
        watchdog();
        browser = spawn(chrome, ["--headless=new", "--no-first-run", "--disable-background-networking",
            "--disable-gpu", "--user-data-dir=" + profile, "http://127.0.0.1:" + server.address().port + "/"],
        { windowsHide: true, stdio: ["ignore", "ignore", "inherit"] });
        browser.on("error", stop);
        browser.on("close", code => {
            stop(Error("Chrome closed before completing the replay, code " + code));
            fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
        });
    });
}

run(...process.argv.slice(2));
