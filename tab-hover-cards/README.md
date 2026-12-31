# Tab hover cards (Front Page)

A reusable patch for the OpenBot desktop app. OpenBot has no plugin point for the tab bar, so this is a patch and not a plugin.

It shows a card when you hover a thread tab or a title: the plan step and the latest note while the agent works (in agent threads also the live action), an open question, and the last reply when it is idle. Thread tabs also get a work label: Working, Needs you, Blocked, Waiting, Stopped or Done.

The patch also makes chat previews in the sidebar show coloured and maths text as readable words, not as formatting code.

Made for OpenBot v0.98.0.

## Apply it to a new OpenBot version

```sh
git clone --branch <version tag> https://github.com/openbot-hub/openbot.git && cd openbot
git apply --3way /path/to/tab-hover-cards.patch
bun install
bun run typecheck && bun run check:ui
bun x vitest run src/renderer/src/features/conversation/front-page-brief.test.ts
bun run package
```

If a file has changed too much, `--3way` leaves conflict marks in it. Fix those and run the checks again.

Then open an agent chat, click the arrow by its name, and select "Enable Front Page".

A self-built app is not signed by the OpenBot developer. macOS can ask for its permissions again after each new build.
