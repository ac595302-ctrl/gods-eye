# Performance baseline, 6 December 2026

Owner request (6 Dec): app-wide performance "10x better, 10x less ram usage, 10x less battery intensive and 100x
better on 1% lows". This file records the measured baseline and the real ratios. It does not claim the 10x goal.

## Builds and method

- **Old:** release a414ece2 (before the 6 December program). **New:** release 6f89595a (sidebar timing, search
  history, sessions, OS windows).
- Packaged app, arm64, 1440 × 832 window at 2x, 60 Hz display, Apple M4 (Mac16,12), 16 GB.
- Disposable profile for each run. Every `/api` request gets an empty fixture answer. So these are lower bounds: real
  data costs more.
- Three runs of each build (energy: two clean runs of the new build). Tables show the median.
- **Memory:** `app.getAppMetrics()` working set of all processes of the measured instance.
- **Frames:** Electron frame subscription (painted frames) plus long animation frames from the page.
- **Energy:** kernel per-process energy (`energy.py`), 60 s idle, measured instance only. The probe matches processes
  by path, so the new build was measured from a cloned path (the operator runs the same release).
- Scripts: `~/Developer/claude-install-scripts/perf5/` (ab.sh, ab2.sh, compare.py, sidebar-probe.mjs).

## Memory (MB, all processes)

| State | Old | New | Old / new |
|---|---:|---:|---:|
| Command Center, idle 20 s | 756 | 751 | 1.01x |
| After Global Feed | 951 | 932 | 1.02x |
| After Intel Search | 953 | 944 | 1.01x |
| After Neural Map | 1025 | 934 | 1.10x |
| After World Map | 1010 | 895 | 1.13x |
| After Analytics | 908 | 923 | 0.98x |
| After Files | 929 | 982 | 0.95x |
| After Notepad | 917 | 980 | 0.94x |
| After Predictions | 959 | 927 | 1.03x |
| After Report Studio | 1035 | 915 | 1.13x |
| Back on Command Center, 30 s later | 847 | 844 | 1.00x |

Memory by process type (new build, idle): browser ~197 MB, GPU ~118 MB, backend utility ~270 MB, page ~166 MB.

## Feature switches (frames)

- Warm switches: 0 long animation frames on all 9 features, both builds.
- Cold first launch has long frames. Worst longest frame: old 441 ms, new 368 ms (1.20x). Worst p99 frame gap: old
  403 ms, new 371 ms (1.09x).
- Global Feed shows about 2.2 s with no new painted frame and no long frame, in both builds. The page is idle while it
  waits for its (empty) data; this is not jank.

## Sidebar collapse and expand (painted frames in 420 ms after a press)

72 presses per build, 6 features.

| | Old | New |
|---|---:|---:|
| Frames, median | 10 | 11 |
| Largest gap, median | 49 ms | 50 ms |
| Largest gap, 90th percentile | 72 ms | 65 ms |
| Largest gap, worst | 82 ms | 155 ms (one press, Command Center) |

The frame subscription records at most about 30 frames per second (calibrated: 53 frames in 2 s for a full window),
so about 12 frames in 420 ms is the method's ceiling. Both builds are near that ceiling.

## Idle energy (60 s, measured instance only)

| Feature | Power old / new | CPU | Wake-ups per second | Footprint |
|---|---|---|---|---|
| Command Center | 4 / 4 mW | 0.6% | ~7 | ~322 MB |
| World Map | 10 / 8.5 mW | 0.6% | ~7 | ~324 MB |

## Result

The new build is about 1.0x the old build (range 0.94x–1.20x). There is no 10x improvement.

- Idle energy is already near zero, so a 10x idle gain is not measurable with this probe.
- Memory is mostly fixed cost: the backend utility process (~270 MB) and the Chromium baseline (browser + GPU, ~315
  MB). A real 10x memory cut needs a different backend process model, not page changes.
- The largest frame costs are cold first opens of Global Feed, Neural Map and World Map.

## Limits

- Empty fixtures: no real Memory, maps or feeds. Active-use energy (scrolling, map pans, Build) is not measured here.
- Frame recorder ceiling of about 30 frames per second.
- Cold and warm runs differ a lot; the medians above are mostly warm.
- One machine, one display, one window size.

## 7 December: the same pace every time, and slower devices

Owner request (7 Dec): the 10x figure is dropped; the app must feel smooth every time, the sidebar at the same good pace,
maps opening at once, on every device, a TV included.

**Method.** Production build of source 87c16946 plus the visual-effects change, served on a scratch profile (public
feeds only; no Memory records, no Maps key). Real Chrome, headless, 1440 × 900. Painted frames come from the compositor
trace (DrawFrame events from the click), so there is no 30-frames-per-second recorder ceiling: a 60 Hz display gives
about 25 frames in 420 ms. CPU slowed 1x, 4x and 6x with the browser's throttling; weak graphics stood in by software
drawing (`--disable-gpu`). Four presses per case.

| Case | Frames in 420 ms | Largest gap | Motion starts after the click | Main-thread tasks over 50 ms |
| --- | ---: | ---: | ---: | --- |
| Global Feed, World Map, Neural Map; GPU; CPU 1x and 4x | 22–23 | 18–28 ms | 11–23 ms | none |
| The same; GPU; CPU 6x | 22–23 | 18–32 ms | 27–30 ms | none |
| Neural Map; software drawing; full effects | 17–19 | 22–25 ms | 29–47 ms | none |
| Neural Map; software drawing; blur off | 23 | 18–19 ms | 45–47 ms | none |
| Neural Map; software drawing; Automatic (now Light) | 22–23 | 17–31 ms | 46–47 ms | none |

**Change.** Visual effects (Settings › General): Automatic, Full or Light. Light turns off only the blur behind panels.
Automatic uses Light when the device asks for less transparency, or when the browser says drawing would be slow (a WebGL
context with `failIfMajorPerformanceCaveat` is refused, or the renderer is a software one). The check runs once when
the app is idle and is kept per browser. On this Mac (GPU) Automatic stays Full, so nothing changes here.

**Maps.** On the scratch profile World Map shows only its key notice and Neural Map is empty, so map loading was not
measured. Opening Neural Map from the sidebar settles in about 280 ms (1x) and 340–520 ms (6x), with one main-thread task
of about 110 ms at 6x. Real map loading needs a seeded graph and the Maps key on a test profile; it is still open.

**Limits.** Headless Chrome on one Mac; GPU speed itself cannot be slowed, so software drawing is the weak-graphics
stand-in; no real TV was tested. Empty Memory: a large graph or feed costs more in the click frame.
