# Chess engine benchmarks

See the [improvement plan and measured results](IMPROVEMENTS.md) and the
[Reti game follow-up](RETI.md).

## Replaying the December 22 Reti game

Run these commands from the repository root after installing benchmark dependencies.

```sh
node benchmarks/replay-reti.js . 100 16
node benchmarks/replay-reti.js . 200 16
node --no-turbofan benchmarks/search.js 5 . 2
```

The replay starts a fresh single-threaded search at each of six White decisions.
It preserves the game's move history, skips the opening book, and compares
Edgar's choice with the bundled Stockfish 17.1 Lite at the specified depth.
Scores before and after each decision come from independent searches from
White's perspective. They can differ even when the engines agree.
The final argument to `search.js` adds plies to all three fixed-depth cases.
Use zero or omit it for the original suite. Replace `.` with another engine
directory to measure a saved version.

## Nodes per move at fixed time

Run `node --no-turbofan benchmarks/throughput.js . 3` to measure three
rounds at 100 and 200 ms. Replace `.` with a baseline directory to compare.
The script warms up one single-threaded engine, then resets position history
and caches before each search. The ten positions include the starting board,
six decisions from the game and three independent openings. The clock excludes
game reconstruction and includes the interrupted iteration. The counter uses
the engine's existing search and quiescence counts. Compare nodes per move
and actual elapsed time together. Run versions sequentially on an idle machine.

## Automated Elo matches

Use Node.js 22 or newer. From the repository root, install the pinned
Stockfish 19 WASM engine and the independent chess.js referee once.
The installation uses about 205 MB under `benchmarks/node_modules`.

```sh
npm ci --prefix benchmarks --ignore-scripts
node --test tests/engine.test.js benchmarks/tournament.test.js
node benchmarks/elo-test.js
```

The default run plays 100 games at 100 ms per move. Each of five
Stockfish settings (1400, 1600, 1800, 2000, 2200) gets ten openings
with colors reversed for each pair. A game with 80 timed moves takes
roughly eight seconds plus overhead. A full run can take 15 minutes
or longer. Games run sequentially.

| Goal | Command |
| --- | --- |
| Quick check, two games | `node benchmarks/elo-test.js --levels 1600 --pairs 1 --ms 50` |
| Adaptive clock, three workers, 40 games | `node benchmarks/elo-test.js --adaptive 3 --levels 1400,1600 --pairs 10 --ms 100` |
| Focus on nearby opponents, 80 games | `node benchmarks/elo-test.js --levels 1500,1700 --pairs 20 --ms 100` |
| Initial ladder followed by 200 more games | `node benchmarks/elo-test.js --refine 100` |
| Test against a trusted local engine checkout | `node benchmarks/elo-test.js --against ../previous-version --pairs 20 --ms 250` |
| Compare two adaptive versions | `node benchmarks/elo-test.js --adaptive 3 --against ../previous-version --pairs 12 --ms 100` |

`--pairs` applies to each opponent. The 20 lines in `openings.json`
cycle when more pairs are requested. Stockfish accepts levels 1320–3190.
`--validation` selects 40 separate openings in `validation.json`.
`--offset N` skips the first N openings, wrapping within the selected list.
`--candidate <directory>` loads a trusted snapshot in place of the working
tree. Keep both engine directories unchanged for the duration of a match.
`--refine N` starts a separate N-pair run at the fitted rating, clamped
to that range. If the first stage is a sweep, the follow-up uses the
highest or lowest tested level. The follow-up begins with the next opening.

The single-threaded adapter supports UCI `position startpos moves` and
`go movetime`. It replays moves to preserve castling, en passant and
repetition history, then calls the game engine with its opening book
disabled. The browser's worker pool is outside this benchmark. Both sides
receive the same requested time budget. Actual response times can differ,
especially for old versions with less frequent deadline checks. Check the
reported mean times before drawing conclusions. The adapter runs trusted
JavaScript from the supplied directory, which must contain compatible
`chess.js`, `bitboard.js`, `ai.js` and `getcapture.js` files.

### Checking games and tactics

After a completed run, replace `RUN` with its timestamped directory name.
The verifier replays every PGN with chess.js and checks the openings,
colors, results, termination conditions, and rating summary.

```sh
node benchmarks/verify.js benchmarks/results/RUN
node benchmarks/analyze.js benchmarks/results/analysis.jsonl 4000 benchmarks/results/RUN/games.pgn
node benchmarks/tactics.js . 350
node --no-turbofan benchmarks/verify-kpk.js
```

The optional offline analyzer evaluates each position with full-strength
Stockfish at the specified node budget. Scores are from White's perspective,
in centipawns or moves to mate. Multiple input files are supported. Use
distinct parent directory and filename combinations to identify each PGN.
Repeating a command resumes from the existing JSONL file.

The 44 tactical positions come from mistakes in earlier benchmark games.
Stockfish 19 compared two lines at 120,000 nodes. The chosen move led the
runner-up by at least 85 centipawns and stayed first for the final two
completed comparisons. A solve means an exact move match. This selection
favors positions earlier versions found difficult. Use it as a diagnostic,
with separate matches to measure playing strength. The command accepts an
engine directory and the base time in milliseconds for three workers.

The separate king-and-pawn verifier uses chess.js to check every legal
king pair for a white pawn on files a through d, both turns, plus file
reflections. It compares the lookup table with the legal successor
positions, including captures, promotions and stalemates. Allow a few
minutes for this exhaustive check.

### Reading the results

Open `benchmarks/results/index.html` for run history. Each timestamped
directory contains an HTML report, ratings JSON, configuration, PGN and
one JSON record per game. Use `--output <parent-directory>` to place
the results folder elsewhere. Generated results are ignored by Git.

The referee checks every move, applies automatic threefold and 50-move
draws, and ends play on mate, stalemate or insufficient material.
An illegal move or engine failure stops the run. Each game is saved
immediately and the report updates after each complete color pair.
To rebuild it after interruption, run
`node benchmarks/report.js benchmarks/results/<run-directory>`.
An unmatched final game is excluded from the rating.

Each win counts as one point and each draw as half. The estimated rating
matches the observed score to the mean Elo expected score across opponents.
Against a previous version, the baseline is zero and the estimate is a
rating difference. A sweep has no finite point estimate. The approximate
95% range uses a Wilson score interval with one effective observation
per color pair, transformed back to Elo. The interval assumes independent
pairs and does not account for calibration error or repeated openings.
These local estimates depend on hardware, clock and opponents and cannot
be converted directly to online or tournament ratings.

## Adaptive browser clock

From the repository root, run the browser coordinator and worker scripts
in Node worker threads with a three-second base and three workers.

```sh
node --no-turbofan benchmarks/timing.js 3 3
```

The arguments are base seconds (1–30), worker count (1–6) and an optional
path to a trusted checkout for comparison. The benchmark bypasses the
opening book and reports the selected move, completed depth, elapsed time
and stopping reason. Worker startup and human-turn analysis are excluded.
Repeat runs with identical settings to compare timings.

In adaptive mode the browser compares all move groups at each completed depth. It can stop
early when the move and score stay stable, or extend up to twice the base
budget when the answer changes. Time checks are cooperative, so a busy
worker can finish slightly late. During human play a matching background
prediction can shorten the stability check. The engine still searches the
actual position before playing a predicted reply.

By default, the Elo runner uses a fixed move budget on one thread.
Use `--fixed-workers N` to run the browser's fixed clock with 1 to 6 workers.
For example, `node benchmarks/elo-test.js --validation --fixed-workers 6 --ms 250 --pairs 4 --levels 2200`
plays eight games against Stockfish. Use `node benchmarks/tactics.js . 100 6 fixed`
for a 100 ms tactics run. Without worker or clock arguments the tactics
script keeps its three-worker adaptive clock.
Pass `--adaptive N` with 1–6 workers to test the browser coordinator in
Node. The candidate can finish early or extend up to twice the base
`--ms` setting. Stockfish keeps its fixed budget. With `--against`, both
local versions use the same worker count and base clock. The baseline
must include a compatible `ai-worker.js` for adaptive matches. Caches reset
between games. The tournament disables opening books and background predictions.
Compare actual response times and keep the clock and worker count in
mind when comparing different runs.

## Fixed-depth search speed

From the repository root, run the tests and then the benchmark.

```sh
node --test
node --no-turbofan benchmarks/search.js 7
node --no-turbofan benchmarks/search.js 7 ../previous-version
```

The first argument sets the number of measured rounds. It defaults to three.
The optional second argument loads a compatible engine from a trusted local
directory so you can compare versions with the same benchmark positions.
The benchmark runs one warm-up round, clears the search and evaluation
caches before each position, and reports the median elapsed time. Each
position must produce the same move, score and node count on every measured
round. The search runs on one thread with a fixed depth and no opening book
or time limit. Browser games still use their normal time limits and workers.

Use the same machine, Node version and compiler flags for comparisons.
On Windows with Node 26.15.0, the default runtime sometimes terminated
during repeated searches with exit code -2147483645. Disabling TurboFan
allowed the benchmark to finish consistently. This flag only affects the
benchmark process.

## Local reference run

Seven measured rounds per version on Windows with Node 26.15.0 and
`--no-turbofan`. The baseline includes the earlier position-key fixes.

| Position | Depth | Before | After | Move in both runs |
| --- | ---: | ---: | ---: | --- |
| Opening | 5 | 350 ms | 330 ms | b1c3 |
| Middlegame | 4 | 99 ms | 98 ms | c8g4 |
| Endgame | 6 | 121 ms | 106 ms | b4f4 |

The promotion changes added ten nodes to the endgame search. The other
two node counts stayed the same. Small timing differences can come from
normal run-to-run variation. These positions measure search speed only.
Estimating playing strength would require a separate match series.

## Browser worker comparison

Use the last two optional arguments to limit the browser pool and select
Edgar's clock. The worker argument accepts 0 for automatic or 1 through 6
up to the available pool size. Omitting the timing argument keeps the page
default. Run each command three times and alternate their order.

```sh
node benchmarks/browser-replay.js benchmarks/bird.pgn 1,12,15,17,21,25,29 . 1000 1 fixed
node benchmarks/browser-replay.js benchmarks/bird.pgn 1,12,15,17,21,25,29 . 1000 6 fixed
```

Nodes include all workers, repeated positions and unfinished iterations.
Adaptive searches and fixed budgets below 250 ms split the root moves.
They report the last depth completed by the entire pool. After depth five
the coordinator can move one alternative from a heavily loaded worker
to the least loaded one before the next iteration.

At 250 ms or more, multiple fixed-clock WASM workers each search all moves.
Helpers break ordering ties differently and can try the current leader's
move first. Each has a private table. The coordinator prioritizes a winning
mate, then the deepest completed result, using agreement to break ties.
Node counts alone do not measure how much distinct work was done.
Fixed skips the opening book.
Forced moves, a proven mate or the depth limit can still end search early.
