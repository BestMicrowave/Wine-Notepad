# <img src=".github/readme-icon.png" alt="" width="48" align="absmiddle"> Wine Notepad

Wine Notepad is a text editor for Windows and Linux, and a clone of [Sublime Text](https://www.sublimetext.com) and [Notepad++](https://notepad-plus-plus.org). It pairs Sublime Text's command palette and multiple cursors with Notepad++'s macros, file compare, bookmarks and line tools.

## Download

Get it from the [latest release](https://github.com/BestMicrowave/Wine-Notepad/releases/latest).

| System | File | Needs |
| --- | --- | --- |
| Windows | `Wine-Notepad-Setup-….exe` | 64-bit Windows 10 or later |
| Ubuntu, Debian, Linux Mint | `Wine-Notepad-…-linux.deb` | A 64-bit Intel or AMD processor |
| Other Linux systems | `Wine-Notepad-…-linux.AppImage` | A 64-bit Intel or AMD processor |

**Windows** may warn about an unknown publisher, because the installer isn't signed. Choose **More info**, then **Run anyway**.

**On Linux**, open the `.deb` with your software installer. For the AppImage, turn on "Allow running as a program" in the file's properties, then open it.

After that, Wine Notepad offers new versions itself. To look for one, choose **Preferences > Check for updates**.

## Features

**From Sublime Text**

* Command palette (`Ctrl+Shift+P`)
* Go to any file (`Ctrl+P`), line (`Ctrl+G`) or symbol (`Ctrl+R`)
* Edit in several places at once (`Ctrl+D`, `Alt+F3`, `Ctrl+Shift+L`)
* Folder sidebar, minimap, split view (`Alt+Shift+2`) and pinned tabs
* Four colour themes, or let the app match your system's light or dark mode
* Your own shortcuts for any command, under **Preferences > Keyboard shortcuts**

**From Notepad++**

* Unsaved tabs come back after you close the app
* Macros: `Ctrl+Q` starts and stops recording, `Ctrl+Shift+Q` runs it. Run one many times or to the end of the file, or save it with its own shortcut.
* Compare two files, or a file with its saved version (`Ctrl+Alt+D`)
* Find and replace across a folder (`Ctrl+Shift+F`)
* Bookmarks (`Ctrl+F2` to set one, `F2` for the next)
* Sort lines, and remove duplicate lines, empty lines or trailing spaces
* Change a file's encoding and line endings
* Right-click a file and choose **Edit with Wine Notepad**, or make it the default with **Preferences > Open .txt files by default** (Windows)
* Follow a log file as it grows, with **View > Follow the end of the file**
* See any file as bytes with **View > Hex view** (`Ctrl+Shift+H`), and search it for text or bytes. Pictures, programs and other files that aren't text open there by themselves, whatever their size.
* Keep the window above others, with **View > Always on top**
* Print (`Ctrl+Alt+P`)

**For code**

* Errors are underlined as you type, and `F4` goes to the next one. Click the number of errors at the bottom to list them. JavaScript, TypeScript, JSON, CSS, HTML, XML and YAML work right away. Python, PowerShell, PHP, Ruby, Bash, Go, Lua, C and C++ are checked when the language is on your computer. Code that loads other files while it's checked waits until you say you trust it.
* `Ctrl+B` runs the file you're in and shows what it writes, and you can type answers for it. Click a line number in an error to go there. HTML opens in your browser.
* `Ctrl+Shift+B` runs a file with a command of your own, such as `python {file} --test`, and remembers it for that kind of file
* A program you run ends when you close the app

**To keep your work safe**

* File history (`Ctrl+Alt+H`) keeps earlier versions of the files you save, up to 10 million characters each, and brings any of them back
* **File > Recover a deleted file** brings back a file you saved in the app, even after it was deleted
* **File > Auto save** saves files as you type

**For notes**

* `Ctrl+Alt+N` starts a note that saves itself as you type, in the `Wine Notepad` folder of your Documents
* `Ctrl+Alt+O` opens an earlier note, and `Ctrl+Alt+F` searches all of them
* Markdown preview, with pictures and checklists you can tick (`Ctrl+Shift+M`)
* Spell check for notes, Markdown and plain text, in US or UK English. Right-click an underlined word for suggestions, or press `F7` for the next one. It works offline.

It doesn't have plugins, and files larger than 64 MB open only in the hex view.

## The issue list

Bugs and ideas are on the [issues page](https://github.com/BestMicrowave/Wine-Notepad/issues). Search it before you open a new issue. If yours is already there, add a reaction to it instead of a "+1" comment.

## Filing a bug

1. Start with a short **subject** that identifies the problem.
2. Describe what happened and what you expected instead.
3. List the **steps** that make it happen, with a sample of the text if that matters.
4. Include your system and its version, and your Wine Notepad version, which is under **Preferences > About Wine Notepad**.

## Filing a feature request

1. Start with a short **subject** that identifies the idea.
2. Explain what it would do and why it would help.
3. If Sublime Text or Notepad++ already does it, say which one.

## Building from source

You need [Git](https://git-scm.com) and [Node.js](https://nodejs.org) 24 or later.

```
git clone https://github.com/BestMicrowave/Wine-Notepad.git
cd Wine-Notepad
npm install
npm start
```

* `npm run lint` checks the code.
* `npm test` runs the unit tests, and `npm run test:app` drives the real app.
* `npm run dist` builds the Windows installer into `release/`. `npm run dist:linux` builds the Linux packages, and needs Linux. `npm run dist:mac` builds a Mac version that hasn't been tested yet, and needs a Mac.
* `npm run test:installer` installs, updates and uninstalls the Windows build, and `npm run test:linux` starts the Linux ones. GitHub runs them, and they aren't meant for a computer where you use the app.

`src/main` reads and writes files, `src/renderer` is the window, and `src/shared` is code that both use. The app is built on [Electron](https://www.electronjs.org) and the [Monaco editor](https://github.com/microsoft/monaco-editor).

### Releasing

1. Raise the version with `npm version patch --no-git-tag-version` and push it to `main`.
2. [Publish a release](https://github.com/BestMicrowave/Wine-Notepad/releases/new) whose tag matches the version, such as `v0.1.9`. Leave **Set as a pre-release** unticked, because the app only offers full releases.

GitHub then tests and builds the app on Windows and Linux, and adds the files to the release. Installed copies offer the update within six hours, or the next time they start.

---

Wine Notepad is an independent project. It isn't affiliated with Sublime HQ, Notepad++ or the Wine project.
