const fs = require("node:fs");
const path = require("node:path");
const { summarize, writeReport } = require("./report");

async function main() {
    const { parseArgs } = require("node:util");
    const { values } = parseArgs({ options: {
        pairs: { type: "string", default: "10" },
        ms: { type: "string", default: "100" },
        adaptive: { type: "string" },
        "fixed-workers": { type: "string" },
        levels: { type: "string" },
        refine: { type: "string", default: "0" },
        output: { type: "string", default: __dirname },
        against: { type: "string" },
        candidate: { type: "string" },
        offset: { type: "string", default: "0" },
        validation: { type: "boolean", default: false },
        help: { type: "boolean" }
    } });
    if (values.help) {
        console.log("node benchmarks/elo-test.js [--candidate <engine-directory>] [--validation] [--offset 0] [--pairs 10] [--ms 100] [--adaptive <workers> | --fixed-workers <workers>] [--levels 1400,1600,1800,2000,2200 --refine 0 | --against <engine-directory>] [--output <parent-directory>]");
        return;
    }
    if (values.against && values.levels) throw Error("Choose either --against or --levels");
    const pairs = Number(values.pairs), ms = Number(values.ms);
    const fixedPool = values["fixed-workers"] !== undefined;
    if (fixedPool && values.adaptive !== undefined) throw Error("Choose one clock mode");
    const workers = Number(values["fixed-workers"] ?? values.adaptive ?? 0);
    if ((fixedPool || values.adaptive !== undefined) && (!Number.isInteger(workers) || workers < 1 || workers > 6)) {
        throw Error("Worker clock requires 1 to 6 workers");
    }
    const refine = Number(values.refine);
    if (!Number.isSafeInteger(refine) || refine < 0 || (values.against && refine)) {
        throw Error("--refine takes a nonnegative pair count for Stockfish matches only");
    }
    const against = values.against ? path.resolve(values.against) : null;
    const fingerprint = folder => {
        const hash = require("node:crypto").createHash("sha256");
        for (const file of ["chess.js", "bitboard.js", "ai.js", "getcapture.js"]) {
            hash.update(fs.readFileSync(path.join(folder, file)));
        }
        return hash.digest("hex").slice(0, 12);
    };
    const candidate = path.resolve(values.candidate ?? path.join(__dirname, ".."));
    const offset = Number(values.offset);
    if (!Number.isSafeInteger(offset) || offset < 0) throw Error("Invalid opening offset");
    const candidateId = fingerprint(candidate);
    const baselineId = against && fingerprint(against);
    const levels = against ? [null] : (values.levels ?? "1400,1600,1800,2000,2200").split(",").map(Number);
    if (![pairs, ms].every(n => Number.isSafeInteger(n) && n > 0) ||
        levels.some(n => n !== null && (!Number.isInteger(n) || n < 1320 || n > 3190)) ||
        new Set(levels).size !== levels.length) throw Error("Check pair count, move time and unique Elo levels (1320–3190)");
    const settings = { pairs, ms, workers, fixedPool, against, candidate, offset, candidateId, baselineId, levels,
        validation: values.validation, output: path.resolve(values.output, "results") };
    const initial = await run(settings);
    if (refine) {
        const target = initial.rating ?? (initial.score === 1 ? Math.max(...levels) : Math.min(...levels));
        const elo = Math.max(1320, Math.min(3190, target));
        console.log("Starting independent follow-up at Stockfish", elo);
        await run({ ...settings, pairs: refine, levels: [elo], offset: offset + pairs });
    }
}

async function run({ pairs, ms, workers, fixedPool, against, candidate, candidateId, baselineId, levels, output, validation, offset = 0 }) {
    const { players, play } = require("./tournament");
    const openings = validation ? require("./validation.json") : require("./openings.json");
    const started = new Date().toISOString();
    const dir = reserveRunDirectory(output, started);
    const total = pairs * levels.length * 2;
    console.log(dir, total, "games at", ms, "ms/move");
    const engines = players(against, workers, candidate, fixedPool);
    const games = [];
    try {
        await Promise.all(engines.map(engine => engine.command("uci", "uciok")));
        const config = { started, pairs, offset, validation, levels, ms, workers, fixedPool, candidateId, baselineId, total, node: process.version, engines: engines.map(e => e.id) };
        fs.writeFileSync(path.join(dir, "config.json"), JSON.stringify(config, null, 2));
        for (let i = 0; i < pairs; i++) {
            for (const elo of levels) {
                const opening = openings[(i + offset) % openings.length];
                const pair = games.length / 2 + 1;
                for (const color of i % 2 ? ["b", "w"] : ["w", "b"]) {
                    const game = await play(pair, opening, color, elo, engines, ms, games.length + 1);
                    fs.appendFileSync(path.join(dir, "games.pgn"), game.pgn + "\n\n");
                    delete game.pgn;
                    fs.appendFileSync(path.join(dir, "games.jsonl"), JSON.stringify(game) + "\n");
                    games.push(game);
                    console.log(game.round + "/" + total, elo ?? "baseline", color, game.result, game.reason, game.plies, "plies");
                }
                writeReport(dir, config, games);
            }
        }
        return summarize(games);
    } finally {
        engines.forEach(engine => engine.stop());
    }
}

// Parallel matches can start in the same millisecond. Claim each directory
// atomically while preserving the timestamp format used by the report index.
function reserveRunDirectory(output, started) {
    fs.mkdirSync(output, { recursive: true });
    for (let time = Date.parse(started); ; time++) {
        const dir = path.join(output, new Date(time).toISOString().replace(/[:.]/g, "-"));
        try {
            fs.mkdirSync(dir);
            return dir;
        } catch (error) {
            if (error.code !== "EEXIST") throw error;
        }
    }
}
module.exports = { reserveRunDirectory };

// Node's default test discovery also finds *-test.js.
if (require.main === module && !process.env.NODE_TEST_CONTEXT) {
    main().catch(error => { console.error(error); process.exitCode = 1; });
}
