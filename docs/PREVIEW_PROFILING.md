# Profiling the packaged preview

Run from a development checkout with Playwright installed. Use the actual packaged executable with its sibling app.asar. The runner creates a temporary profile, checks the profile path and origin, and refuses an occupied loopback port 3497. Never point the runner at a profile directory. Close other workloads for comparable timings.

```sh
export GODS_EYE_DESKTOP_TEST_EXECUTABLE="$HOME/Applications/God's Eye Preview.app/Contents/MacOS/God's Eye Preview"
npm run perf:profile:test
PROFILE_CYCLES=3 PROFILE_IDLE_SECONDS=60 PROFILE_LEAK_CHECK=1 npm run perf:profile
```

The first output path is a private temporary results directory. Retain it locally if needed. For a comparison use the same machine, display, settings and workload and set PROFILE_BASELINE to the prior results directory. PROFILE_GATE=1 exits with failure on a warning. A changed archive hash is expected for a new build. Compare the same two builds several times before attributing a change.

- **flames.html** contains sampled CPU and heap allocation call stacks for the first visit to each view and five idle seconds. Hover a frame for its location. Tables rank exclusive cost. Widths normalize independently. Sampling excludes time spent waiting, and optimized bundles may have shortened symbols. Allocation samples describe objects surviving to sampling end under default V8 behavior.
- **summary.md** ranks subsequent renderer task time, including route activation and an 800 ms observation window. Compare it with screenshots or data-ready assertions before drawing conclusions about perceived latency. Initial launcher time is separate.
- **run.json** records the package hash, memory, process metrics, timings, retained DOM and listener counts. Python 3 on macOS supplies optional physical footprint and disk counters for matched processes. Missing processes and new processes are excluded from disk deltas. Working sets can share pages.
- Use 2–10 rounds and 5–1,800 seconds idle. Collection mode forces garbage collection only at checkpoints. It changes the workload. In this mode growth over every round exceeding 4 MiB of JS heap, 500 nodes or 50 listeners triggers review after at least three rounds. Warm task increases must exceed both 20 ms and 25% to warn. These are initial triage thresholds. Inspect object retaining paths before calling a leak.
- Renderer API calls use offline responses. This exercises navigation, unavailable states and idle work. It cannot measure real provider latency, live GPU rendering, full backend load or large graphs. Run the separate synthetic CPU and query checks below for source changes. Keep raw profiles, paths and screenshots out of Git.

```sh
GODS_EYE_NEURAL_CROWD_BENCH=1 node --import tsx tests/neuralTokenCrowding.test.ts
node --import tsx tests/feedOverviewReadWidth.test.ts
```
