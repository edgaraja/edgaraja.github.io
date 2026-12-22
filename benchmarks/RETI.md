# Reti game follow-up, December 22, 2026

The baseline was commit `4e9a5ed` (engine fingerprint `c8bdd19c6d66`).
The final engine (`9a2bff47b652`) includes the evaluation and threat handling
changes plus optimizations for ordinary moves, incremental piece-square
scores and slider attack tests. The node counter and deadlines are unchanged.

## Nodes searched per move

Each engine ran six measured searches on each of ten positions per budget.
Two runs of three rounds were made in baseline, final, final, baseline order.
The four runs were sequential, using Node 26.15.0 with TurboFan disabled,
one thread, cold search caches, a warm runtime and no opening book.

| Budget | Original nodes | Final nodes | Change | Original elapsed | Final elapsed | Mean completed depth |
|---|---:|---:|---:|---:|---:|---:|
| 100 ms | 24,692 | 30,210 | +22.3% | 99.61 ms | 99.61 ms | 7.20 to 7.57 |
| 200 ms | 48,749 | 60,270 | +23.6% | 199.58 ms | 199.59 ms | 8.60 to 8.60 |

At depth seven, the starting position and six game positions returned
identical scores, best moves and node counts before and after the final
low-level optimizations. The earlier evaluation changes do affect the tree.
An experiment with more aggressive pruning (`4f05dd0af7a4`) finished
a fixed-depth suite sooner but scored fewer points than the evaluation
version (`f405b568b670`). The final engine uses the original pruning margins.

## Stockfish 19 WASM matches

Scores count one point for a win and half a point for a draw. Each engine
played both colors from the same openings at a fixed budget per move.
Some matches ran concurrently. These single-threaded matches bypass the opening book. Stockfish's limited
strength settings introduce variation, and these samples are too small
to establish an Elo change.

| Budget | Level | Opening indices (zero-based) | Baseline | Evaluation version | Aggressive pruning | Final |
|---|---:|---|---:|---:|---:|---:|
| 100 ms | 2000 | 0–3 | 3/8 | 4.5/8 | 4/8 | 8/8 |
| 100 ms | 2200 | 4–5 | 3/4 | 0/4 | 2/4 | 1/4 |
| 100 ms | 2000 | Validation 0–1 | 3/4 | 4/4 | 1.5/4 | 2/4 |
| 200 ms | 2000 | 0–3 | 8/8 | 6.5/8 | 7/8 | 6.5/8 |
| 200 ms | 2200 | 4–5 | 1.5/4 | 4/4 | 1/4 | 2/4 |
| 200 ms | 2000 | Validation 0–1 | 1.5/4 | 3.5/4 | 3/4 | 4/4 |

The final engine scored 11/16 at 100 ms and 12.5/16 at 200 ms.
The original scored 9/16 and 11/16 respectively.

On the separate 44-position tactics suite with three adaptive workers,
the baseline solved 17 and 18 positions at 100 and 200 ms respectively.
The final engine solved 18 at both budgets. Timing and move choices vary between runs.

## Remaining problems

The new opening line plays 3.d4 after 1.Nf3 d5 2.g3 g6. Starting from
the later game positions independently, the final engine still chose
12.Nxe5 and missed 24.d5 at both clocks. The new pawn threat ordering
cannot by itself resolve the long tactical variations after those moves.

## Reproduction

Repeat for each engine directory and both budgets. See the README for
the game replay and fixed-depth commands.

```sh
node --no-turbofan benchmarks/throughput.js . 3
node benchmarks/elo-test.js --levels 2000 --pairs 4 --ms 100
node benchmarks/elo-test.js --levels 2200 --offset 4 --pairs 2 --ms 100
node benchmarks/elo-test.js --validation --levels 2000 --pairs 2 --ms 100
node benchmarks/tactics.js . 100
```
