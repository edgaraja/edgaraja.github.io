# Edgar WebAssembly engine

The browser and the Node adapters load the same embedded module from
`bitboard.js`. The module is built from AssemblyScript. Each instance has
about 5.2 MiB of independent linear memory. It uses WebAssembly SIMD. Browsers
without it fall back to the JavaScript search. GitHub Pages needs no extra headers,
remote runtime, separate binary download or installation on a visitor's device.

## Build and verify

Run from the repository root with Node 26 and the benchmark dependencies installed.

```sh
npm ci --prefix benchmarks
npm install --prefix benchmarks/results/compiler --ignore-scripts assemblyscript@0.28.8
node wasm/build.js
node --test tests/engine.test.js tests/wasm.test.js benchmarks/tournament.test.js
node benchmarks/search.js 7
node benchmarks/search.js 3 . 5
node benchmarks/search.js 3 . 0 1000
node benchmarks/tactics.js . 100
node benchmarks/browser-replay.js benchmarks/bird.pgn 12,15,17,21,25,29 . 500
node benchmarks/elo-test.js --validation --levels 2000,2200 --pairs 4 --ms 100
```

Include the regenerated bitboard.js when publishing changes to the AssemblyScript
sources. The replay requires local Chrome. Set CHROME_PATH if necessary.

## Neural evaluation

Two small networks adjust the handcrafted score, one for positions with 12 or
more pieces at 50% strength and one for 4 to 11 pieces at 45%. Each has 768
inputs, 32 units per color and four output heads chosen by piece count. The
weights are embedded in bitboard.js. Nothing else is downloaded.

They were trained on the CC0 [Lichess evaluation export](https://database.lichess.org/)
and, for the first network, also the [TCEC archive](https://github.com/TCEC-Chess/tcecgames)
(CC BY-SA 3.0). In offline matches on one thread, the first network scored
+135 Elo at 400 ms per move over the same engine without it (200 games). The
second added +43 Elo at 100 ms per move (1,200 games).

## Repetition

A position that repeats once inside the current search scores as a draw. Positions
from the game itself need two earlier occurrences. This finds perpetual checks
sooner. It scored +19 Elo over 1,400 offline games.

## Execution

- ai.js prepares the board, legal root move IDs, piece-square tables,
  Zobrist keys and history once per search. It calls iterate once per depth
  so workers can coordinate, report scores and observe deadlines.
- engine.ts searches inside WASM, including root move generation, legality,
  castling, promotions, en passant, child boards, incremental hashes,
  repetition, alpha-beta search with principal variation search and late
  move reductions, capture search, ordering, evaluation, transpositions and
  the king-and-pawn solver. Its only imported function is the clock.
- Worker scores are White-relative in the UI and side-to-move relative in
  the native search. iterateBound returns -1 for a failed coordinator
  threshold, 0 for an interrupted search or no move, and a positive move ID
  for a completed result. If no exact worker result reaches the threshold,
  the coordinator requests full retries at that same depth.
- attacks.ts provides shared attack calculations, attack maps and pins.
- JavaScript keeps the game and UI state, root move objects, opening book,
  worker scheduling and Stockfish integration. The original JS engine is
  retained for environments where WASM cannot be instantiated.
- Search heuristics and evaluation were rewritten. Search scores, node counts
  and chosen moves can differ from the JS engine. Native search caps recursion
  at 94 plies and imports up to 500 prior position occurrences.

## Memory layout

The module uses fixed offsets with the stub runtime and no managed heap
allocations. Keep the bridge and engine offsets synchronized.

| Byte offset | Use |
| ---: | --- |
| 4096 | Attack scratch masks, results and ray tables |
| 16384 | Tapered piece-square values with material |
| 20480 | Piece hashes |
| 27000 | Castling, en passant and turn hashes |
| 28000 | Prior position hashes |
| 30000 | Nodes, score and predicted reply |
| 32768 | Quiet move history |
| 50000 | Pawn table flags and temporary push values |
| 55296 | 256 pawn structure cache entries of 40 bytes |
| 65536 | 96 position frames of 4096 bytes |
| 458752 | Root subset mask |
| 491520 | Continuation history by color and consecutive destination squares |
| 507904 | 16384-byte filter for prior position hashes |
| 524288 | 131072 buckets with two 16-byte transposition entries each |
| 4718592 | Pawn endgame tables |

The pawn cache holds masks for both sides, passed pawns and static scores.
It checks both masks before reuse. King distances and blockades are
evaluated from the current position. Repetition checks verify the full
hash after a filter hit. Each worker owns its own memory.

Frame offsets 276, 280 and 284 hold the white-relative middlegame and
endgame totals and unsigned material phase. The extension flag is at
288 and the preceding destination at 292. Offset 272 holds a killer
move specific to the ply and must survive sibling board copies.

## Validation

The fourth search benchmark argument sets a fixed clock in milliseconds.
Use zero extra plies in that mode. The table gives all completed depths
and the run in the middle of the depth ordering, breaking ties by node
count. Omitting the clock retains the deterministic fixed-depth checks.

See [the five-phase benchmark](../benchmarks/FIVE-PHASES.md) for the
current search changes and measurements.

### Original WASM migration

Native perft matched the opening through depth five (4,865,609 leaves)
and three special-move positions. Tests also compare 256 randomized attack
maps for both colors and all 393,216 pawn table entries with the JS version.
The December 23 build solved 24/44 tactical positions with three adaptive
workers at a 100 ms base budget. Local timings vary with machine load.

Build 6ea0a4864d84 played 16 fixed-clock validation games against Stockfish
19 WASM at 100 ms per move on one thread. It scored 7/8 against 2000 and
4.5/8 against 2200, for 11 wins, one draw and four losses. The approximate
rating was 2276 with a 95% interval of 2010 to 2533. Four opening pairs per
level cannot establish a change from the earlier 2413 estimate or measure
the default browser setting.

Median elapsed milliseconds across seven fixed-depth rounds in Node 26.15.0

| Position | Depth | Original JS | WASM |
| --- | ---: | ---: | ---: |
| Opening | 5 | 37 | 2 |
| Middlegame | 4 | 160 | 9 |
| Endgame | 6 | 126 | 2 |

The middlegame choice changed from d8e7 to c8g4. The workloads differ
because evaluation and pruning changed, so these timings measure the two
engine versions together with their respective search strategies.
