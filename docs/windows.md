# LearnHarness on Windows

There are two ways to have LearnHarness on a Windows PC. Both show the same site as the browser and the iPhone app: you sign in with your own account and see your own courses, sessions and cards. Nothing is copied to the PC.

## Option 1: install the site from Edge or Chrome (no download)

1. Open the LearnHarness site in Microsoft Edge or Google Chrome and sign in (site password, then your username and password).
2. **Edge:** click **⋯** (top right) → **Apps** → **Install this site as an app**. **Chrome:** click **⋮** → **Cast, save and share** → **Install page as app** (or the install icon at the right end of the address bar).
3. Click **Install**. LearnHarness now has its own window, a Start menu entry and, if you like, a taskbar pin.

It always runs the current version of the site, shows no security warning, and there is nothing to update.

## Option 2: the Windows app

1. Open the [latest release](https://github.com/katalan1245/learnharness/releases/latest) and download `LearnHarness-<version>-x64-setup.exe`.
2. Run it. The app isn't signed (that needs a paid certificate), so Windows SmartScreen says **"Windows protected your PC"**. Click **More info** → **Run anyway**. Your browser may also ask you to keep the download. This happens once per version you download by hand.
3. On first launch the app asks **Where is your LearnHarness?** Enter the site's address (the one you open in the browser or on the iPhone) and click **Connect**. The app remembers it and opens the site. Sign in the same way as in the browser. **Use This PC Only** instead runs a separate, empty LearnHarness on this PC.

The app updates itself: it checks this fork's releases at startup and once a day, downloads in the background, and installs when you quit (or click **Restart** in **Settings → General**). Changes to the site itself show up at once, without an update, because the window loads the site.

Press **Alt** to show the menu. **LearnHarness → Connect to Server…** points the app at another server, and **Use Local Server** switches to the separate LearnHarness on this PC only (its data stays in `%APPDATA%\LearnHarness\data`, not on the site).

## Which one?

For most people, Option 1 is simpler. The Windows app adds an app-style title bar and menu, and the local-server mode. In the app, as on the website, attachments are uploaded, and desktop-only sign-ins (ChatGPT or subscription connections) are not available, because the AI runs on the server with the keys in your Settings.
