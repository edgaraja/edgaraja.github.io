# Browser worker search experiment

The baseline is commit `7cb2c83`. The updated engine fingerprint for these
games is `31213b752321`. Tests ran locally on an AMD Ryzen 7 4800H with
Chrome 159 and Node 26.15.0.

## Search policy

Adaptive and short fixed searches still divide the legal root moves. After
a completed depth, a worker that searched more than twice as many nodes as
the least busy worker can transfer one alternative to that worker. The
worker keeps its current leading move and at least one assigned move. The
previous score threshold and retry protocol still apply.

With two or more workers and a fixed budget of at least 250 ms, each worker
searches all legal moves at its own pace. The primary uses the normal move
ordering. Helpers break ties differently, and a helper behind the leading
depth can use its leading move as an ordering hint. The coordinator takes
completed results only, preferring a proven win, then depth, then agreement.
This is an independent search experiment with private transposition tables.
It works without shared memory or new hosting headers.

The cutoff is a heuristic. At 100 ms, six independent workers solved 22/44
tactics in the first trial, compared with 24/44 for the baseline. Retaining
split search and enabling balancing at this clock gave 25/44. Timing affects
these small samples. A separate deterministic check of all 44 positions at
depth six found identical moves, scores and node counts between the original
and optimized single-worker searches.

## Games

Each configuration played both colors from the first four validation
openings against Stockfish 19 WASM at 2200, using a fixed 250 ms budget.
The four matches ran concurrently. All 32 PGNs were replayed to verify
each recorded result and termination. The Elo estimates use the existing
paired-opening approximation in report.js.

| Workers | W/D/L | Points | Estimated Elo | Approx. 95% interval |
|---:|---:|---:|---:|---:|
| 1 | 5/0/3 | 5/8 | 2289 | 1980 to 2598 |
| 2 | 4/1/3 | 4.5/8 | 2244 | 1940 to 2547 |
| 4 | 6/1/1 | 6.5/8 | 2455 | 2090 to 2820 |
| 6 | 7/0/1 | 7/8 | 2538 | 2126 to 2950 |

Eight games per configuration cannot establish an Elo ranking. These
games compare worker counts on the updated engine only. See the benchmark
README for the replay, tactics and fixed-worker match commands.

## Chrome fixed-clock comparison

Chrome replayed White moves 1, 12, 15, 17, 21, 25 and 29 from bird.pgn
three times per build and worker count, with a one-second fixed budget.
The results below average the seven position medians. All 168 searches
returned legal moves. Nodes include duplicated work between helpers as
well as the final partial iteration. Depth counts completed iterations.

| Workers | Original nodes/s | Updated nodes/s | Original depth | Updated depth |
|---:|---:|---:|---:|---:|
| 1 | 1,611,777 | 1,788,453 | 11.43 | 11.43 |
| 2 | 2,295,976 | 3,486,612 | 10.43 | 11.57 |
| 4 | 3,665,164 | 6,788,318 | 10.71 | 11.71 |
| 6 | 4,874,122 | 9,536,844 | 10.71 | 11.57 |

Four workers reached the highest average depth by a single extra ply on
one of the seven positions compared with six workers. Hardware, system load,
browser scheduling and the position can affect the outcome.

At 250 ms fixed, a separate 44-position tactics run solved 23 with one
worker and 24 each with two, four and six workers. All moves were legal.
