# Plan: redesign (part D): the Sleek direction, with selectable looks

Your choices: **Sleek** (direction 2) for everyone. Settings → Appearance offers whole **looks** that switch colors and fonts, but never the layout. The "session names in serif" toggle is **removed**.

The draft this builds on is in the local branch `design/sleek`. Mockups: Sleek, Editorial and Friendly screenshots shown in chat.

## 1. Layout and structure (same for every look)
These come from the Sleek draft.
- **Desktop frame:** the sidebar sits on a near-black (light: pale grey) window frame, and each page is one raised, rounded sheet beside it (8px margin, 14px radius, hairline border, soft shadow).
- **Sidebar, top to bottom:**
  1. The logo tile and "LearnHarness" (goes home), plus the collapse button.
  2. **New session** button (accent, with its ⌘N hint) and a square **Practice** button beside it.
  3. Places: **Knowledge graph**, **Courses**, **Papers**. Papers leaves the filter tabs.
  4. Search sessions, with its ⌘⇧F hint. Keyboard behaviour is unchanged.
  5. One line: "Sessions", an **All · Teaching · Practice** switch, and the new-folder button.
  6. **Folders** first, then sessions grouped **Today / Yesterday / Previous 7 days / Previous 30 days / by month**. Each row is one line: a kind icon (spinner while working), the title, and a short time (`14m`, `1d`, `Dec 6`). A second line appears only for a state: **Working**, **Your turn**, **Problem waiting**, **Compacting**. Arrow keys follow what you see. The "compact session list" setting keeps working.
  7. Footer: Background agents as a small card with a status dot, then Settings.
- **Phone:** the same order on the Sessions screen: big "Sessions" title, round Activity and New-folder buttons, search, then chips **All / Teaching / Practice / Papers** (Papers stays a chip on the phone because there is no side rail), and the same date groups with taller rows. The tab bar is restyled. Swipe and long-press are unchanged. The sideways phone layout gets the same styling.
- **Screens restyled:**
  - **Home:** a glass composer with an accent glow when focused, an accent Teach/Practice switch, and the provider-key note as a pill.
  - **Courses list:** a "Library" header with a summary line, and a 2-column card grid (1 column on the phone). Each card has a colored initial tile, a status pill, progress, and an "Up next" strip.
  - **Course page:** a header card with status, title, goal, % and progress rail, Continue and Talk to the planner, and the pace line. Below it come the suggested-changes box, then numbered modules with lesson rows (done / in progress / locked / skipped).
  - **Lesson chat:** the header, your messages, artifact cards (demo, visual, video, animation, research), the phase dividers and the composer.
  - **Settings dialog, Background agents, dialogs and sheets:** restyled to match.
- **Labels:** every ALL-CAPS monospace label becomes sentence case in the UI font. This is done **in each component**, not with one global override.
- Every existing control stays reachable. No data, API or agent behavior changes.

## 2. Looks (Settings → Appearance)
A look = a color theme plus a font set. The theme list stays one list, grouped like this:

| Look | Mode | Fonts: titles / UI / reading / code | Colors |
|---|---|---|---|
| **Sleek Dark** (new default) | dark | Inter / Inter / Inter / Geist Mono | Sleek dark palette (accent `#8b7cff`) |
| **Sleek Light** | light | same | Sleek light palette (accent `#5b4be6`) |
| **Editorial Paper** | light | Schibsted Grotesk / Schibsted Grotesk / Newsreader (serif) / JetBrains Mono | Paper palette (oxblood `#9b3d22`) |
| **Editorial Ink** | dark | same | Ink palette (copper `#e0956a`) |
| **Friendly** | light | Nunito / Plus Jakarta Sans / Nunito Sans / JetBrains Mono | Friendly palette (violet `#6d5bf5`) |
| **Friendly Night** | dark | same | Friendly Night palette (`#a594ff`) |
| Existing presets (Catppuccin ×4, Rosé Pine ×2, Gruvbox Dark, Ivory, Pastel, NvChad Onedark), the old palette renamed **Classic**, and your imported themes | as now | Sleek's fonts | as now |

- The palettes are exactly the hex values in the three proposals.
- Anyone on the old "Default" theme moves to **Sleek Dark**, which keeps the same id. The old colors stay available as **Classic**.
- Looks change colors and fonts only. The layout, sizes and spacing are Sleek's in every look. Friendly's per-kind colors, Editorial's contents-page course layout and the drawings are **not** included.
- Your own Appearance choices still win on top of any look: reading font, reading size, color overrides, background and heading weight. If you pick a reading font, it replaces the look's reading font.
- **Removed:** the "Session names in serif" toggle and its setting (old saved values are ignored). The bundled Computer Modern font (`lh-cmu`) is deleted: titles were its only use, and math keeps KaTeX's own fonts.
- The Appearance picker shows each look with a small preview swatch in its own fonts.
- All fonts load through `next/font/google`. No new npm packages.

## 3. Files (expected)
- `app/layout.tsx`, `app/globals.css`, `src/core/themes.ts` (looks: palettes plus a font set per built-in theme), `src/core/settings.ts` (drop `sessionNameSerif`).
- `components/settings/appearance.tsx` and `components/settings/appearance-section.tsx`.
- `components/sidebar.tsx`, `components/sidebar-folders.tsx`, and the phone sessions screen and `components/phone/tab-bar.tsx`.
- `components/home.tsx`, `components/composer.tsx`, `components/top-bar.tsx`, `components/chat.tsx`, `components/phase-divider.tsx`, `components/activity-dock.tsx`.
- `components/courses/*` and `components/artifacts/*`.
- Every file with all-caps chrome labels.
- The animation player's colors follow the look (`src/core/animation-runtime.ts` already reads the theme variables).

## 4. Checks
- Update the tests that pin theme presets, the default theme, the sidebar's filter tabs and date lines, and `sessionNameSerif`. Add tests for: date grouping (Today / Yesterday / …), folders-first keyboard order, look fonts applying and the reading-font override winning, and old "Default" mapping to Sleek Dark.
- Full suite (known container-only failures aside), `tsc`, `eslint`.
- Browser screenshots of every screen in all six looks at phone, sideways phone and desktop sizes. WCAG AA contrast check of each look's text colors.
- Docker image build and smoke test. It ships as its own PR after PR #9.

## Not included
- Per-kind colors, illustrations and the course-page variants from Editorial and Friendly (they could be added later as a "rich look" option).
- New keyboard shortcuts. The hints (⌘N, ⌘⇧F, ⌘G, ⌘,) show the shortcuts that already exist, and follow your own bindings if you changed them.
- Desktop app (part C) comes after this.
