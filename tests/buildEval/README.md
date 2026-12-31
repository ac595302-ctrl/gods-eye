# Build eval: real-model regression set for the Build prompts

Every other Build test uses a stand-in model. This set sends fixed requests (cases.json) to the real model through
the real Build UI of a production server, so a prompt change can be judged on requests outside its target.

Gate a prompt change (one real model run per case, spends Codex allowance):

```bash
node tests/buildEval/run.mjs --build
```

```bash
npx tsx tests/buildEval/check.ts <new run folder> --compare <baseline run folder>
```

- `--standin` answers every request in the page: it checks the harness only, never the prompt.
- `--cases ring,chair` runs some cases. `--out <folder>` chooses where results go (default `../out/eval/runs/<time>`).
- `GE_EVAL_PHOTO` replaces the portrait photo (default `~/Downloads/Two Men Walking.png`; never committed).
- `--lock <folder>` (or `GE_HEAVY_LOCK`) shares the machine with other builds and browser runs: the folder is created
  around the build and each case, removed after, with a 45 s pause between cases.
- `--weekly-start <percent>` keeps the original usage baseline when resuming an interrupted run with the same `--out`
  and the remaining `--cases`.
- The runner refuses to start while Codex was active in the last 30 minutes, reads usage before, every 3 runs and
  after, and stops if weekly use rises 10 points or reaches 80%. A guard in the page allows one real request per case.

Saved per case: `request.json` (what the UI sent; pictures and surfaces summarised), `response.ndjson` (the whole
reply), `run.json`, screenshots. `check.ts` judges them again without a model, so a check can be fixed and re-run
for free. Screenshots are "production build, browser" (headless installed Chrome), never the native app.

Limits: one run per case is one sample of a model that varies; the checks catch broken, detached, dishonest or
rewritten output, not whether it looks good. Read the screenshots.
