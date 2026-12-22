# Chess engine improvements and match results

The campaign started from commit `310447e` on 21 December 2026 UTC and
resumed the next day. Each candidate was saved separately before testing.
The final engine is `335d248a7273`. The original is `185c6e305620`.
These IDs are benchmark fingerprints of the four core scripts.

## Final ratings on separate openings

Each version played both colors from the same 40 openings in
`validation.json`. The candidate was frozen before its validation matches.
The ratings are relative to Stockfish 19 WASM in this Node.js setup. The
browser's default three-second setting has no measured rating.

| Base time | Stockfish levels | Games per version | Original Elo | Final Elo | Change | Final W/D/L | Final 95% interval |
|---|---|---:|---:|---:|---:|---:|---:|
| 100 ms | 1800 and 2000 | 160 | 1943 | 2027 | +84 | 100/12/48 | 1941–2112 |
| 300 ms | 2000 | 80 | 2070 | 2112 | +42 | 49/7/24 | 2001–2224 |

Compare the two versions within a row. The settings and sample sizes
change between rows. These are approximate estimates with overlapping
intervals. They cannot establish the exact size of an improvement.

## Direct matches against the original

| Base time | Games | Final W/D/L | Score | Estimated Elo change | Mean time, final vs original |
|---|---:|---:|---:|---:|---:|
| 100 ms | 160 | 94/38/28 | 70.6% | +152 | 80 vs 99 ms |
| 300 ms | 80 | 38/23/19 | 61.9% | +84 | 203 vs 246 ms |
| 1 second (stopped early) | 30 | 10/7/13 | 45.0% | -35 | 624 vs 686 ms |

The one-second run stopped after 15 of 20 opening pairs. Its approximate
interval spans -205 to +135 Elo. It gives no absolute Elo estimate. The
full-run verifier expected 40 games, so these 30 results are provisional.
The campaign recorded 2,990 Node.js games, including the partial run.

Each opening was played twice per color at 100 ms and once per color at
300 ms. The final engine scored better on 29 of 40 openings at 100 ms,
tied on six, and scored worse on five. Direct estimates use points scored
against the original. The table above uses two separate Stockfish matches,
so the two estimates answer different questions.

## Priorities and decisions

1. **Move generation.** Keep the smaller sliding attack tables, simpler
   pin detection, and faster capture generation. Check move legality
   against chess.js and fixed-depth node counts against the original.
2. **Search depth.** Reuse root positions, try the previous best replies
   first, and share the leading score between workers. Reopen weaker
   groups when the leading move no longer justifies the cutoff.
3. **Tactics.** Keep full-window searches and advanced pawn moves safe
   from shallow pruning. Reject the tested attack bonuses, countermoves,
   and quiescence cache. Keep the 44-position regression suite.
4. **King safety.** Retain the original shelter evaluation after the
   tested pawn-storm and defender bonuses lost their match.
5. **Passed pawns.** Separate advancement from the actual chance of
   promotion. Check the path, enemy king, and escorting king.
6. **Conversion and draws.** Solve king and pawn versus king directly.
   Verify against independent legal moves, including promotion,
   opposition, stalemate, and unfavorable rook-pawn endings.
7. **Final comparison.** Test on 40 separate opening positions at two
   clocks, plus a smaller direct match at one second per move.

## Screening method

Each local engine used three workers with an adaptive 100 ms base and
200 ms ceiling. Stockfish 19 single-threaded WASM had 100 ms per move
at levels 1800 and 2000. The two engines played both colors from each of
20 development openings. Books and background prediction were disabled.
Independent matches sometimes ran concurrently. The mean response times
include communication with the engine.

The experiments below include rejected changes. The choice to keep a
change considered direct scores, regressions, and reproducible tactical
or performance evidence. The 95% intervals treat each color pair as one
observation. Repeated openings reduce independence, and selecting among
many experiments can overstate gains. Do not sum the Elo differences.

## Per-change results

Records are wins/draws/losses. Parentheses give approximate 95% intervals. The match columns show the score and Elo difference against the indicated earlier version. The last column shows mean milliseconds per move in the direct match, candidate first.

| Version | Engine | Stockfish W/D/L | Estimated Elo | Against | Match W/D/L | Difference | ms |
|---|---|---|---|---|---|---|---|
| Starting version | 185c6e305620 | 47/7/26 | 2001 (1882 to 2118) | - | - | - | - |
| Move generation | b8e17e0a20ba | 45/7/28 | 1981 (1864 to 2097) | 185c6e305620 | 36/21/23 | 57 (-50 to 164) | 92/97 |
| Root search | a977f351fd77 | 53/1/26 | 2032 (1910 to 2151) | b8e17e0a20ba | 30/22/28 | 9 (-97 to 115) | 90/91 |
| Passed pawns | db94460038bd | 47/8/25 | 2006 (1887 to 2124) | a977f351fd77 | 29/28/23 | 26 (-80 to 132) | 100/99 |
| Material values | c095d1bb4895 | 47/6/27 | 1996 (1878 to 2113) | db94460038bd | 22/32/26 | -17 (-124 to 89) | 96/95 |
| Threat scoring | c9d743e1178f | 47/8/25 | 2006 (1887 to 2124) | db94460038bd | 21/25/34 | -57 (-164 to 50) | 93/90 |
| King and pawn table | db95e9acdd50 | 47/5/28 | 1991 (1873 to 2108) | db94460038bd | 29/30/21 | 35 (-72 to 141) | 94/94 |
| King shelter and defense | a7124b0ddec4 | 48/5/27 | 2001 (1882 to 2118) | db95e9acdd50 | 22/26/32 | -44 (-150 to 63) | 95/93 |
| Selective search | dd4eb8a225f9 | 47/6/27 | 1996 (1878 to 2113) | db95e9acdd50 | 33/22/25 | 35 (-72 to 141) | 87/93 |
| Worker coordination | e3b90af4a39b | 52/5/23 | 2043 (1920 to 2163) | dd4eb8a225f9 | 36/26/18 | 80 (-29 to 188) | 84/87 |
| Deferred move ordering | 0b71ae874df7 | 44/8/28 | 1976 (1859 to 2092) | e3b90af4a39b | 28/33/19 | 39 (-67 to 146) | 82/83 |
| Quiescence bounds | 86a2badeeeaa | 47/4/29 | 1986 (1868 to 2103) | 0b71ae874df7 | 25/24/31 | -26 (-132 to 80) | 85/85 |
| Countermoves | e15fdd7644d1 | 53/8/19 | 2070 (1944 to 2193) | 0b71ae874df7 | 20/35/25 | -22 (-128 to 84) | 83/84 |
| Initiative | 335d248a7273 | 50/8/22 | 2037 (1915 to 2157) | 0b71ae874df7 | 26/29/25 | 4 (-102 to 110) | 78/81 |

- **Starting version** Reference run `2026-12-21T15-30-35-052Z`.
- **Move generation** Keep. Equal fixed-depth decisions with smaller lookup tables, faster startup, and a positive direct score. Local runs `2026-12-21T15-33-31-966Z` and `2026-12-21T15-33-31-950Z`.
- **Root search** Keep. Fewer fixed-depth nodes and 23/44 tactical solves at 350 ms versus 21/44. The direct result was close to even. Local runs `2026-12-21T15-46-22-288Z` and `2026-12-21T15-49-16-595Z`.
- **Passed pawns** Keep. In 4,502 quiet late-game positions the mean difference from Stockfish fell from 223 to 203 centipawns. The direct match slightly favored the change. Both runs resumed after a pause at games 64 and 15 respectively. Local runs `2026-12-21T15-56-11-975Z` and `2026-12-21T16-05-11-610Z`.
- **Material values** Reject. Changing piece values reduced static evaluation error on the calibration set but both match results were lower. Local runs `2026-12-22T03-35-42-138Z` and `2026-12-22T03-35-42-132Z`.
- **Threat scoring** Reject. Crediting attacks on loose pieces and overloaded defenders tied the prior Stockfish score and lost the direct match. Local runs `2026-12-22T03-53-24-153Z` and `2026-12-22T03-53-24-154Z`.
- **King and pawn table** Keep. All 165,676 canonical positions and their file reflections passed verification. The direct match favored the change at the same response time. Local runs `2026-12-22T03-57-02-513Z` and `2026-12-22T04-10-41-176Z`.
- **King shelter and defense** Reject. Extra scoring for pawn storms, defenders and overlapping attacks gained little against Stockfish and lost the direct match. Local runs `2026-12-22T04-11-23-450Z` and `2026-12-22T04-11-23-451Z`.
- **Selective search** Keep. The engine avoids shallow static cutoffs on full-window searches and protects advanced pawn moves. It solved 23/44 tactical positions versus 21/44 at 350 ms and averaged 6 ms less in the match. Local runs `2026-12-22T04-27-30-812Z` and `2026-12-22T04-27-30-827Z`.
- **Worker coordination** Keep. At each depth the previous leader must produce an exact score. Other workers can rule out weaker moves early and retry if that score falls. Tests cover retries and timeouts for both sides. Local runs `2026-12-22T04-42-53-894Z` and `2026-12-22T04-42-53-902Z`.
- **Deferred move ordering** Keep provisionally. The direct score favored trying a legal table move first. Fixed-depth timings were nearly unchanged and the Stockfish estimate fell. Confirm the combination on fresh openings. Local runs `2026-12-22T04-59-26-777Z` and `2026-12-22T04-59-26-776Z`.
- **Quiescence bounds** Reject. The cache saved a few nodes in two speed tests but had a negative direct score at equal average time. Local runs `2026-12-22T05-16-59-306Z` and `2026-12-22T05-16-59-307Z`.
- **Countermoves** Reject. Despite the highest Stockfish estimate in screening, this lost both direct matches. A second 80-game run starting seven openings later scored 23/26/31 (-35 Elo, approximate interval -141 to 72), giving 43/61/56 overall. Repeat run `2026-12-22T05-47-26-692Z`. Local runs `2026-12-22T05-32-25-511Z` and `2026-12-22T05-32-25-526Z`.
- **Initiative** Keep for validation. The Stockfish estimate rose and average response time fell slightly. The direct match was effectively even. The bonus fades when only a few pieces remain. Local runs `2026-12-22T05-47-45-067Z` and `2026-12-22T05-59-49-348Z`.
