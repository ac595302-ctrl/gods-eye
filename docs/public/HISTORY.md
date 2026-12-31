[![Install](tabs/install.svg)](../../INSTALL/README.md) [![Install with an agent](tabs/agent.svg)](../../INSTALL/AGENTS.md) [![Docs](tabs/docs.svg)](README.md) [![Gallery](tabs/gallery.svg)](GALLERY.md) [![History (current)](tabs/history-active.svg)](HISTORY.md) [![Vision](tabs/vision.svg)](VISION.md) [![About me](tabs/about.svg)](ABOUT.md) [![Donations](tabs/donations.svg)](DONATIONS.md)

# How I built God’s Eye Preview

I’ve been working on God’s Eye in one form or another for over a year now. I actually went back through my apps in Google AI Studio to see how far back I could find it. Here’s the earliest one I found.

![Google AI Studio lists God's Eye, Personal Ontology, first opened November 5, 2025 and updated June 9, 2026](gallery/ai-studio.jpg)

*Google AI Studio shows I first opened this version on November 5, 2025. June 9, 2026 is when I last updated it.*

If you’d told me back then that I’d be putting a radio in it, I probably would’ve asked you why lol.

## November 2025 to March 2026

I’ve always been interested in intel dashboards. I was also really curious about what I could build with AI, so I figured I’d try making one myself.

I started with Gemini 2.5 Pro and later used Gemini 3 Pro in Google AI Studio. One of the things I wanted to do was follow a story from the first headline all the way back to the original source.

I’m a finance major, so say I’m following AMD. I see an article about Lisa Su testifying in front of Congress. I want to know who else was there, what they said and whether any of it comes up again on the next earnings call. A few months go by. How am I supposed to remember the name of that first article?

That’s where Neural Map and Unified Memory come in. I want to be able to start with the person I remember and work my way back to the source.

## April and June 2026

I got a free month of Codex in April and figured I’d give it a shot. I ended up switching over and later got on the student plan. Over the next several months I used everything from GPT 5.5 through GPT 6.1 Sol and all the models in between. I’ve spent most of my time on this project in ChatGPT and Codex.

The first commit I still have in the development repo is from **June 9, 2026**. I was already calling it God’s Eye v3 by then.

## October 2026

I got Claude Pro in October and eventually upgraded to Max. I started using Claude Code alongside Codex and ended up working with Opus 5.5, Fable 5.2 and Opus 5.6.

On October 5, I got the desktop app, its own research profile and the local server launching together through Electron. By October 22 I was working on how the app figures out who’s who in a news article and how you can correct it when it gets somebody wrong.

Here’s an actual issue I ran into testing it. I searched for Dario Amodei and got a whole bunch of articles about him. Then I went to Anthropic on the map and couldn’t find the guy. You’d think you could just have the app create a person once their name shows up enough times. Well, what happens when five outlets run the same story? What if the article just says Amodei and it mentions both Dario and Daniela?

I still spend a lot of time on questions like that.

## November 2026

Global Feed is probably my favorite part of the app. On November 24 I added a search that works across the tabs and changed Live Wire so you could follow a story under one headline as updates came in.

What I like about this is that if something happens in another city, I can read what the local paper is saying, watch the coverage or put on a radio station from the area while I do something else. So yeah, that’s how I ended up with a radio.

[See Global Feed, World Map and the rest of the app](GALLERY.md)

## December 2026

Tibo from OpenAI was giving away Pro subscriptions in December and I was lucky enough to get a month of Pro 100. I used GPT 6.3 Astra to finish up a release candidate.

By this point I’d gotten pretty specific about what I wanted the coding agents to show me. One of my tests used Apollo 11. I put together 24 records and 41 connections from NASA material, then narrowed the map down to 10 records and 14 connections. I had Codex open the app on my Mac, send that selection to Report Studio and open the report to see what actually made it over.

It kept the right 10. If I’d used all 24 for the test, it could’ve ignored the selection entirely and I wouldn’t have caught it.

## How much AI did I use?

My best guess is **around 70 billion tokens** across the different versions of God’s Eye. It could be more. I have no good way to estimate how much Gemini I used in AI Studio from November 2025 through March 2026, so take that number as a rough estimate.

I built this solo. Along the way I also used Gemma, Cursor and Grok Build.

## Where the first 5,000 commits went

If you’re looking at the first commit in this repo wondering how a whole desktop app showed up overnight, here’s where the rest of it went.

![The private development repository on main with 258 branches, 10 tags and 5,039 commits](gallery/preview-history.jpg)

*December 31, 2026 · The development repo after I merged the situation and feed changes into main.*

I kept the experiments in a separate repo and started this one with a snapshot of the app. I wanted y’all to be able to pick it up, build your own version and show me what you’d do differently.

[Project home](../../README.md) · [Architecture](ARCHITECTURE.md) · [About me](ABOUT.md)
