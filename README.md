<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/lh_banner_dark.png">
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/lh_banner_light.png">
    <img src="docs/assets/lh_banner_light.png" alt="LearnHarness" width="640">
  </picture>
</p>

<p align="center"><strong>An agent harness for learning. A personal fork.</strong></p>

<p align="center">
  <a href="#whats-in-this-fork">What's in this fork</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#get-it">Get it</a> ·
  <a href="docs/README.md">Documentation</a> ·
  <a href="https://github.com/katalan1245/learnharness/issues">Issues</a>
</p>

This is a personal fork of [LearnHarness](https://github.com/amosblomqvist/learnharness) by Amos Blomqvist, used as one learning environment across an iPhone and a computer. It keeps the original teaching method and adds six looks, a cloud server with an iPhone app, courses, papers, videos and study tracking. The original project, its website and its community are upstream; please don't report this fork's problems there.

LearnHarness uses AI agents to plan and teach lessons from your current understanding to your goal. It builds a detailed picture of what you understand and how you reason. That picture is updated as you learn.

Instead of just giving you an explanation, it uses your answers and thinking to decide what you need next. Teaching builds understanding one reasoning step at a time. Practice makes it usable. A persistent knowledge graph carries it across sessions.

![A lesson with its paper open beside it](docs/assets/teaching-session.png)

## What's in this fork

- **Six looks.** Sleek Dark (default), Sleek Light, Editorial Paper, Editorial Ink, Friendly and Friendly Night, each a color palette and a font set. The older color themes are still there. ([guide](docs/themes.md))
- **One server for every device.** Run LearnHarness on a server (Railway is the easiest) and open it from the iPhone Home Screen app, a browser, or the desktop app. Everything lives in one place, so there is nothing to sync. See [Cloud server](docs/cloud-deploy.md).
- **An iPhone app.** The Home Screen app has its own layouts, upright and sideways, with model menus as bottom sheets and a Focus mode that hides everything but the lesson. ([guide](docs/iphone.md))
- **Courses.** A planner interviews you, checks what you know, researches the field and builds modules and lessons. Each lesson opens as a teaching session that knows the course. ([guide](docs/courses.md))
- **Exams.** A timed test on a course, a module or a paper, marked by your tutor, with the weak spots it finds and a way to turn missed questions into flashcards. ([guide](docs/exams.md))
- **Sharing.** Send a friend a course or card deck as a link or a file. They copy it into their own account, without your chats, progress or reviews. ([guide](docs/sharing.md))
- **Study together.** Learn a course with friends on your server: see how everyone is doing, set a finish date, take the same exams and compare scores, and leave each other notes. Everyone chooses what they show. ([guide](docs/study-together.md))
- **Papers.** Read PDFs in the app with highlights, notes and Ask about a passage. Turn a highlight into a flashcard with **Make card**, and search the full text, highlights and notes of every paper. ([guide](docs/papers.md))
- **Videos in lessons**, with **video notes**: pause, note the moment, and jump back to it later. ([guide](docs/videos-and-animations.md))
- **Animations** and interactive demos that the teacher builds for a step.
- **Side-by-side panels.** A paper, a demo, the Drawing Pad and the **Session Structure** timeline can sit next to each other beside the lesson. ([guide](docs/panels.md))
- **Progress.** Study time across devices, streaks, a 12-week calendar, cards reviewed, lessons finished and the topics that grew most. ([guide](docs/progress-and-reminders.md))
- **Daily backups.** The server copies your sessions, papers and cards every day, can send an encrypted copy to free cloud storage, and puts any copy back from Settings. ([guide](docs/backups.md))
- **Daily reminders on the iPhone.** One push a day with the cards due and the next lesson, which backs off when you're busy and skips days you've already studied. ([guide](docs/progress-and-reminders.md#daily-reminders-on-the-iphone))
- **Shortcuts you can change**, with one-key bindings and moving between panels by keyboard. ([guide](docs/keyboard.md))

<p align="center">
  <img src="docs/assets/course-page.png" alt="A course page" width="49%">
  <img src="docs/assets/progress.png" alt="The Progress dashboard" width="49%">
</p>

<p align="center">
  <img src="docs/assets/iphone.png" alt="The iPhone app: Sessions and a lesson" width="60%">
</p>

<p align="center">
  <img src="docs/assets/looks.png" alt="The six looks: Sleek Dark, Sleek Light, Editorial Paper, Editorial Ink, Friendly and Friendly Night" width="90%">
</p>

## How it works

1. **Measure.** Before teaching, the agent finds where your understanding ends on each part the lesson depends on. Your answers, confidence, and thinking show it where to start.
2. **Plan.** It works out a dependency map from that starting point to your goal. You can see the plan, and the lesson adapts when your understanding turns out different.
3. **Teach.** Each step builds on something you already understand. You predict, get an explanation, and check your understanding. Confusions are repaired before anything is built on them. The aim is for the goal to feel obviously true, not merely familiar.
4. **Practice.** Separate sessions pose varied problems that require the right knowledge to come to mind without being named first. Problems and hints adapt to your reasoning.

**Think out loud.** The thinking fields let you explain your reasoning, uncertainties, and reactions in your own words. This is how the agent gets a detailed picture rather than just a record of right and wrong answers. You can type or use dictation.

**Bring your files.** In the desktop app, attach PDFs, photos, or any other file with the paperclip, or drag them in. The file stays where it is: the message carries its path, and the agent reads it from there.

The agent can also research questions in the background, create visual explanations, show your own images in the lesson and mark them up with arrows and labels (including figures it crops straight out of your PDFs, such as lecture slides), and build interactive demonstrations.

## Knowledge that carries forward

What you are taught accumulates as propositions and reasoning chains: individual claims and the premises that lead to them. The graph shows this structure, with links back to the source sessions. You can also import notes.

Future teaching sessions can read the graph instead of starting from scratch. Practice sessions can draw their material from it. It stores the ideas and their connections, not ratings of your ability.

![LearnHarness knowledge graph](docs/assets/knowledge-graph.png)

## Get it

**On a server (recommended).** Deploy the fork to Railway or your own server, then open it from any device and add it to the iPhone Home Screen. The [cloud server guide](docs/cloud-deploy.md) walks through every step.

**Desktop app.** Installers for macOS, Windows and Linux are on this fork's [releases page](https://github.com/katalan1245/learnharness/releases). The Windows installer is unsigned, so Windows may show an "unknown publisher" warning, and the Mac build is unsigned too. The desktop app can run on its own or connect to your server.

Choose your models, then start a session with what you want to understand. You can use provider API keys, supported subscription connections in the desktop app, an installed [Claude Code CLI](docs/claude-code.md), or a [custom OpenAI-compatible endpoint](docs/custom-providers.md), including a local model server. Dictation supports cloud services, a custom transcription server, and on-device Parakeet with an explicitly downloaded speech model.

For optional web search, add a key under Settings → Providers → Search for Tavily, Brave, Exa, Firecrawl, hosted Ollama, or DeepSeek Search. DeepSeek Search sends queries to DeepSeek and uses your account balance. Adding a DeepSeek model key alone does not activate search.

See [Getting started](docs/getting-started.md) for model setup, dictation, files, and notes imports, and [context, caching, and costs](docs/compaction-accounting.md) for advanced cache preferences.

## Your keys, your data

- **Your keys and models.** No LearnHarness subscription or markup. Billing depends on your provider, CLI configuration, subscription, or local setup. The live cost meter estimates known API costs, not subscription, CLI, or custom-endpoint charges.
- **Your storage.** Your chats, graph, settings, and API keys live on your machine, or on your own server in cloud mode. Learning records are plain files you can inspect.
- **External services.** Models run through your configured providers. Model requests send the context needed for the task; web research and dictation also contact external services. Local storage does not mean offline processing.
- **Inspectable behavior.** System prompts are visible and editable. The app is open source under the AGPL-3.0 license.

## Development and support

```bash
npm ci
npm run plugins:setup
npm run dev        # http://localhost:3000
npm test           # fixtures and fake providers
```

See the [documentation index](docs/README.md) for all guides, [development](docs/development.md) for setup and checks, [architecture](docs/architecture.md) for the runtime, [keyboard shortcuts](docs/keyboard.md), [themes](docs/themes.md) for the theme file format, and [desktop builds and releases](docs/desktop-release.md).

For trusted local plugins, start with the [authoring guide and capability map](docs/plugin-authoring.md), or open **Settings → Community plugins → Download authoring skill** for the guide, examples and SDK in one ZIP. To publish a release ZIP for automatic Community catalog discovery, see [Get your plugin discovered](docs/plugin-authoring.md#get-your-plugin-discovered). Use [`examples/plugins/`](examples/plugins/) for small runnable templates, [`plugins/`](plugins/) for feature source projects, and the [host architecture](docs/plugin-architecture.md) for internals.

Questions and bug reports for this fork: [GitHub Issues](https://github.com/katalan1245/learnharness/issues).

Security vulnerabilities: report privately as described in [SECURITY.md](SECURITY.md), not in public issues.

## License

[AGPL-3.0](LICENSE)

This fork is under the same license as the original. Based on [LearnHarness](https://github.com/amosblomqvist/learnharness) by Amos Blomqvist.
