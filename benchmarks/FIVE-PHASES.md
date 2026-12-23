# Five-phase engine measurements

The baseline is commit `cfd3c80` (benchmark ID `7c7b4c13693f`).
The candidate is `2a0024cd4c0c`. Both use the same time controls and opening
book policy. Node 26.15.0 ran the local tests on December 23, 2026.

## Changes and screening

1. Static exchange evaluation follows recaptures and sliding x-rays. It
   demotes unfavorable captures for move ordering. It approximates pins,
   so a negative exchange score alone never discards a move. Quiescence
   uses a material margin for nonchecking captures outside sparse endings.
2. Moves update both piece-square totals and material phase incrementally.
   Two entries share each transposition bucket within the original 4 MiB.
3. Deep scout searches without a hash move can lose one ply. A strong
   hash move earns an extension only after a reduced search of alternatives.
   Check and singular extensions share one extra ply per path. The initial
   more aggressive version scored 21/44 on tactics and slowed the endgame,
   so the retained version limits these changes to positions with at least
   12 pieces and requires greater depth.
4. Evaluation includes king-file exposure, combined king attacks, pawn
   support, minor-piece support, threats, passer clearance and king distance.
   The coefficients are hand-selected. They have no statistical calibration.
5. Trailing workers use the coordinator's score floor during the native
   search. If the leader drops below it, bound-only workers search again
   at the same depth. The final build also adds continuation history for
   ordering quiet replies based on the previous destination.

The cumulative builds solved 24 (baseline), 23, 23, 23, 22 and 25 of 44
puzzles respectively in a repeat run with three adaptive workers and a
100 ms base budget. The final build also solved 25 before adding continuation
history. Intermediate changes interact, and these small differences do not
establish individual strength gains. The final build averaged 71 ms per
puzzle versus 77 ms for the baseline in that run.

## Search

Three measured one-second runs after warm-up, single thread, no book.
All three runs agreed on completed depth for each position. The node totals
below are medians, including work on the interrupted iteration.

| Position | Original depth | New depth | Original nodes | New nodes | Original move | New move |
| --- | ---: | ---: | ---: | ---: | --- | --- |
| Opening | 12 | 13 | 2,063,361 | 1,715,714 | e2e4 | b1c3 |
| Middlegame | 12 | 12 | 2,192,128 | 1,662,976 | c6a5 | c6a5 |
| Endgame | 15 | 15 | 4,209,921 | 3,578,370 | b4f4 | b4f4 |

At fixed depths 10, 9 and 11 the node counts changed from 351,087 to
215,543, 216,308 to 254,962, and 129,051 to 132,062 respectively. The
additional evaluation work reduced throughput. The middlegame required
more work at fixed depth. Browser play uses a separate adaptive clock.

## Reproduction

Supply a checkout of the baseline as the engine directory for comparisons.
The browser command requires Chrome. See the WASM README for build steps.

```sh
node benchmarks/search.js 3 . 0 1000
node benchmarks/search.js 3 . 5
node benchmarks/tactics.js . 100
node benchmarks/browser-replay.js benchmarks/bird.pgn 12,15,17,21,25,29 . 500
node benchmarks/elo-test.js --against ../baseline --pairs 6 --ms 50
node benchmarks/elo-test.js --validation --levels 2000,2200 --pairs 4 --ms 100
```

## Match results

| Opponent | Clock | Wins | Draws | Losses | Points |
| --- | ---: | ---: | ---: | ---: | ---: |
| Baseline cfd3c80 | 50 ms | 4 | 2 | 6 | 5/12 |
| Stockfish 19 WASM 2000 | 100 ms | 6 | 0 | 2 | 6/8 |
| Stockfish 19 WASM 2200 | 100 ms | 2 | 2 | 4 | 3/8 |

The direct estimate was -58 Elo with an approximate 95% interval of -316
to +199. The Stockfish-relative estimate was 2147 (1903 to 2389).
These fixed-clock single-threaded matches overlapped in time. They do not
measure the adaptive worker improvements. The games and the tactical
sample do not establish a playing-strength gain. Treat this as a local
candidate pending broader validation.

All 66 automated tests passed. A six-worker Chrome replay returned legal
moves at all six selected positions. Rebuilding reproduced the embedded
module byte for byte.
