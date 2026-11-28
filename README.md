# quick-line-diff

[![diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/hangquytu2024-cpu/quick-line-diff/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/hangquytu2024-cpu/quick-line-diff/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)

A faster drop-in for makefun-diff 1.0.0: `run({ old, new })` in `solve.js` returns the same patch, byte for byte.

- Lines are interned to integer ids, so the search compares numbers, not strings.
- Myers's greedy search keeps the reference's tie-break (furthest into the old text, deletion on a tie, no edge pruning).
- The frontier of every step is written straight into one flat `Int32Array` (half a row per step, one parity only), and the edit script is rebuilt by walking it back, with no path objects.

`main.ts` reads `/input/cases.json`, answers each case with `run`, and writes `/output/answers.json`.
