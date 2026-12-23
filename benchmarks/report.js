const fs = require("node:fs");
const path = require("node:path");

// Invert the mean expected score over the actual opponent mix. A baseline
// engine has rating zero by definition, so the result is a difference.
function fit(levels, score) {
    if (score <= 0 || score >= 1) return null;
    let low = -10000, high = 10000;
    for (let i = 0; i < 50; i++) {
        const mid = (low + high) / 2;
        const expected = levels.reduce((sum, level) =>
            sum + 1 / (1 + 10 ** (((level ?? 0) - mid) / 400)), 0) / levels.length;
        if (expected < score) low = mid;
        else high = mid;
    }
    return Math.round((low + high) / 2) || 0;
}

function summarize(games) {
    if (!games.length || games.length % 2) throw Error("Expected complete pairs");
    const levels = [];
    for (let i = 0; i < games.length; i += 2) {
        const a = games[i], b = games[i + 1];
        if (a.pair !== b.pair || a.color === b.color || a.elo !== b.elo || a.opening !== b.opening) {
            throw Error("Mismatched game pair");
        }
        levels.push(a.elo);
    }
    const wins = games.filter(g => g.score === 1).length;
    const draws = games.filter(g => g.score === 0.5).length;
    const losses = games.length - wins - draws;
    const score = (wins + draws / 2) / games.length;
    // Approximate Wilson interval with one effective observation per
    // opening pair. The same opening from both sides can be correlated.
    const n = levels.length, z = 1.96;
    const center = (score * n + z*z / 2) / (n + z*z);
    const half = z * Math.sqrt(n * score * (1 - score) + z*z / 4) / (n + z*z);
    return { wins, draws, losses, score, rating: fit(levels, score),
        low: score === 0 ? null : fit(levels, center - half),
        high: score === 1 ? null : fit(levels, center + half) };
}

const pct = x => (100 * x).toFixed(1) + "%";
const estimate = s => s.rating ?? (s.score === 1 ? "All wins" : "All losses");
const clock = config => config.workers ? "Adaptive × " + config.workers : "Fixed";
const range = s => (s.low ?? "unbounded") + " to " + (s.high ?? "unbounded");
const html = (title, content) => `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>
body{background:#17231f;color:#f3f4df;font:16px/1.55 system-ui;margin:auto;max-width:900px;padding:5vw}
h1{font-size:clamp(26px,5vw,44px);line-height:1.12;letter-spacing:-.04em}
a,strong{color:#b7e4a2}section{background:#24362f;border-radius:14px;padding:20px;margin:24px 0;overflow:auto}
table{border-collapse:collapse;width:100%;white-space:nowrap}td,th{text-align:right;padding:10px;border-bottom:1px solid #476058}
td:first-child,th:first-child{text-align:left}p,small{color:#c0cdc4}strong{font-size:42px}
.bar{display:block;background:#50685e;height:6px;border-radius:3px}.bar i{display:block;height:100%;background:#b7e4a2}
</style><body><h1>${title}</h1>${content}</body></html>`;

function writeReport(dir, config, games) {
    const summary = summarize(games);
    const levels = [...new Set(games.map(g => g.elo))].map(elo => ({
        elo, ...summarize(games.filter(g => g.elo === elo))
    }));
    const meanMs = [0, 1].map(i => Math.round(games.reduce((s,g) => s + g.elapsed[i], 0) /
        games.reduce((s,g) => s + g.turns[i], 0)));
    const label = config.levels[0] === null ? "Elo difference vs baseline" : "Estimated Stockfish-relative Elo";
    const data = { config, played: games.length, label, summary, levels, meanMs };
    fs.writeFileSync(path.join(dir, "ratings.json"), JSON.stringify(data, null, 2));
    const rows = levels.map(s => `<tr><td>${s.elo ?? "Baseline"}</td><td>${s.wins}</td><td>${s.draws}</td>
        <td>${s.losses}</td><td>${pct(s.score)}<span class="bar"><i style="width:${pct(s.score)}"></i></span></td></tr>`).join("");
    fs.writeFileSync(path.join(dir, "report.html"), html("Chess engine match", `
        <a href="../index.html">All runs</a> &nbsp; <a href="games.pgn">Download PGN</a> &nbsp; <a href="ratings.json">Ratings JSON</a>
        <p>${config.started.slice(0,10)} · ${clock(config)} · ${config.ms} ms ${config.workers && !config.fixedPool ? "base" : "per move"} · ${games.length} of ${config.total} games · ${config.candidateId ?? "Pilot"}</p>
        ${config.workers && !config.fixedPool ? "<p>" + (config.baselineId ? "Both versions" : "The candidate") + " can move early or extend to " + 2 * config.ms + " ms. " + (config.baselineId ? "" : "Stockfish has a fixed budget. ") + "Background prediction and opening books are disabled.</p>" : ""}
        <section>${label}<br><strong>${estimate(summary)}</strong><br>Approximate 95% interval &nbsp; ${range(summary)}
        <p>${summary.wins} wins · ${summary.draws} draws · ${summary.losses} losses · ${pct(summary.score)} score</p></section>
        <section><table><thead><tr><th>Opponent</th><th>Wins</th><th>Draws</th><th>Losses</th><th>Score</th></tr></thead><tbody>${rows}</tbody></table></section>
        <p>Mean response time including communication was ${meanMs[0]} ms for the candidate and ${meanMs[1]} ms for the opponent.</p>
        <small>Each opening was played with colors reversed. The interval counts each pair once and assumes independent pairs.
        Repeated openings, small samples and short clocks limit precision. Ratings apply only to this test setup.
        ${config.baselineId ? "Baseline " + config.baselineId : "Stockfish 19 WASM used its built-in strength settings."}</small>`));
    const root = path.dirname(dir);
    const runs = fs.readdirSync(root).filter(name => /^\d{4}-[\dT-]+Z$/.test(name) &&
        fs.existsSync(path.join(root, name, "ratings.json"))).sort().reverse().map(name => {
        const r = JSON.parse(fs.readFileSync(path.join(root, name, "ratings.json"), "utf8"));
        return `<tr><td><a href="${name}/report.html">${r.config.started.slice(0,19).replace("T"," ")}</a></td>
          <td>${r.config.candidateId ?? "Pilot"}</td><td>${r.config.baselineId ?? r.config.levels.join(", ")}</td>
          <td>${clock(r.config)}</td><td>${r.config.ms}</td><td>${r.played}/${r.config.total}</td><td>${r.config.baselineId ? "Δ " : ""}${estimate(r.summary)}</td></tr>`;
    });
    fs.writeFileSync(path.join(root, "index.html"), html("Engine rating history", `<p>Compare runs with matching opponents and clocks. Δ indicates a rating difference against a local baseline.</p>
        <section><table><tr><th>Run (UTC)</th><th>Engine</th><th>Opponents</th><th>Clock</th><th>Base ms</th><th>Games</th><th>Elo</th></tr>${runs.join("")}</table></section>`));
    console.log(label, estimate(summary), "| approximate 95% interval", range(summary));
}

if (require.main === module) {
    const dir = path.resolve(process.argv[2]);
    const games = fs.readFileSync(path.join(dir, "games.jsonl"), "utf8").trim().split("\n").map(line => JSON.parse(line));
    if (games.length % 2) games.pop();
    writeReport(dir, JSON.parse(fs.readFileSync(path.join(dir, "config.json"), "utf8")), games);
}
module.exports = { writeReport, summarize, fit };
