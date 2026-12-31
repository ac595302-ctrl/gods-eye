# Contributing to God's Eye

The best way to help me right now is to **use the app for something you already care about**. Try it on a story you're following or a question you've been working on. I'd love to know what you kept open, what you ignored and what made you go back to your usual tools.

[Discussions](https://github.com/ac595302-ctrl/gods-eye/discussions) · [Try it](#try-it) · [Share it](#share-it) · [Build your own version](#build-your-own-version) · [Project wishlist](docs/public/REQUESTS.md) · [Developer guide](docs/DEVELOPER_GUIDE.md) · [Send a change](#send-a-change) · [Optional support](#optional-support)

## Join the discussion

[Ask a question](https://github.com/ac595302-ctrl/gods-eye/discussions/categories/q-a) if you're stuck, [pitch an idea](https://github.com/ac595302-ctrl/gods-eye/discussions/categories/ideas) if you're still figuring out how something should work, or [show us your fork](https://github.com/ac595302-ctrl/gods-eye/discussions/categories/show-and-tell). Keep screenshots free of private data. For a reproducible bug, use the issue tracker below.

## Try it

[Install the desktop preview](INSTALL/README.md). If you want a starting point, [try this short exercise](docs/public/OVERVIEW.md) without connecting any accounts.

If something breaks, [report a bug](https://github.com/ac595302-ctrl/gods-eye/issues/new?template=bug.md). Include your OS, app version or commit, what you clicked and what you expected. For a slow screen, mention how long it took the first time and whether it was faster the second time.

If a feature works but you still wouldn't use it, [tell me why](https://github.com/ac595302-ctrl/gods-eye/issues/new?template=request.md). A sentence like “I put three articles side by side and still had to open a spreadsheet to compare their dates” gives me something concrete to work on.

Use sample data in screenshots. Keep keys, private records and account details out of issues. [Report security problems privately](SECURITY.md).

## Share it

If you'd like to come back to the project, you can star [the repo](https://github.com/ac595302-ctrl/gods-eye). If you find a public release useful, send it to someone who follows the same stories you do. If you post about it, I'd love to hear what you tried, where you got stuck and what you'd change. Please use sample data in anything you share.

## Build your own version

Fork the repo. Keep one tool, add your own sources or take the whole thing in a direction I haven't considered. You don't owe me a pull request. If you want to show me what you made, [send me a screenshot or a short walkthrough](https://linktr.ee/godseye.alco).

Looking for a starting point? The **[project wishlist](docs/public/REQUESTS.md)** has small tests you can do today and bigger projects I'd love help with. Check [existing issues](https://github.com/ac595302-ctrl/gods-eye/issues) before starting a large change. If there's no discussion yet, [open a proposal](https://github.com/ac595302-ctrl/gods-eye/issues/new?template=request.md) with the smallest version you'd try first.

## Send a change

1. Read [AGENTS.md](AGENTS.md) and the [architecture walkthrough](docs/public/ARCHITECTURE.md). Follow the [developer guide](docs/DEVELOPER_GUIDE.md) for evidence, permissions, design, performance and testing. It also covers [adding a feature](docs/DEVELOPER_GUIDE.md#register-a-feature).
2. Work on a focused branch in your fork. Keep old saved windows and cross-app links working. Use a disposable profile for tests. Keep source text separate from instructions and preserve account and model permissions.
3. For code changes, run the relevant checks below. For docs, preview the rendered page and follow the links.
4. Open a pull request against `main`. Show the before and after, how to try it and what remains untested. If the change affects saved data, explain how to migrate and roll back.

### Checks for code changes

From a clean checkout with Node.js 24, run these commands in the repository root.

```sh
npm ci
npm run lint
npm run typecheck:strict-core
npm run typecheck:strict-platform
npm test
npm run build
```

For UI or lifecycle changes, run the affected [Playwright suites](scripts/runBrowserSuites.mjs) with isolated data. Check the [verification table](docs/DEVELOPER_GUIDE.md#verification) for additional tests by change type. For the Launcher, run `node INSTALL/test-install.mjs` and check the actual desktop startup on the platform you changed. Memory writes, migrations and packaging need their corresponding audits and release checks. State which checks used fixtures and which used live services or a packaged app.

Only submit work you have the right to share. Contributions intentionally submitted for inclusion generally use [Apache 2.0, section 5](LICENSE) unless explicitly stated otherwise. Flag exceptions up front and preserve [third-party notices](docs/public/LICENSE_STATUS.md).

## Optional support

If you believe in the project and want to help cover the AI tools I use to build it, [you can send an OpenAI gift card or credits](docs/public/DONATIONS.md). There's nothing in return. It won't move a request up the list or affect whether I merge a change. Trying the app and telling me what you'd improve is plenty.

Gig 'em!<br>
Alejandro Contreras Martinez
