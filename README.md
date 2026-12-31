<h1 align="center">
  <img src="docs/logo.svg" alt="" width="128" /><br />
  Command Palette
</h1>

<p align="center">English | <a href="README.ja.md">日本語</a></p>

<p align="center">
  <a href="https://chromewebstore.google.com/detail/command-palette/jdlhbhfaboadmockabjooddhdcogggln"><img src="docs/chrome-web-store-badge.png" alt="Available in the Chrome Web Store" height="58" /></a>
  <a href="https://microsoftedge.microsoft.com/addons/detail/agmjaaiokeicfoddncoeghilmhjcmceh"><img src="docs/edge-badge.png" alt="Get it from Microsoft Edge" height="58" /></a>
</p>

A Chrome extension that brings the feel of Arc's command palette to Chrome. Press `Cmd+T` (`Ctrl+T` on Windows) to open the palette and control the browser, switch tabs, search bookmarks, history, and recently closed tabs, open URLs, and search the web from the keyboard.

![Command Palette demo](docs/demo.gif)

## Usage

| Key | Action |
|---|---|
| `Cmd+T` / `Ctrl+T` | Open the palette |
| `Cmd+Shift+S` / `Ctrl+Shift+S` | Open the palette over the current page |
| `↑` `↓` / `Ctrl+P` `Ctrl+N` | Move through results |
| `Enter` | Run |
| `Option+1`–`9` / `Alt+1`–`9` | Run the 1st–9th result |
| `Shift+Enter` / `Shift+Click` | Move a tab from another window into the current window and open it |
| `Cmd+Enter` / `Ctrl+Enter` | Open the page in a background tab and keep the palette open |
| `Cmd+Shift+Enter` / `Ctrl+Shift+Enter` (or with Click) | Open the page in an incognito window |
| `Shift+Delete` | Remove the selected history, bookmark, or space result, or close the selected tab (`Ctrl+Z` restores a removed bookmark) |
| `Tab` | On empty input, filter to commands; after a registered keyword, start a site search. Accept the suggested text shown in gray (`→` also works) |
| `Backspace` | On empty input, go back one step |
| `Esc` | Close and return to the previous tab |

## Features

### Feels like Arc

* **New tab is the palette**: Opening a new tab opens the palette instead of the address bar
* **30+ browser actions**: Run tab and window actions, zoom, open Chrome's settings pages, and more by name from the palette
* **Tab cleanup**: `Archive Stale Tabs` closes tabs you haven't looked at in a while, and `Close Duplicate Tabs` closes tabs with the same URL, across all windows
* **Site search**: Like Chrome's custom search engines, type a keyword to search that site
* **Spaces**: Like Arc's Spaces, save the tabs in the current window under a name and reopen them all later. When a space is open in several windows, sync it with a command
* **Favorites and pins**: Sites you keep open, like Gmail, rank at the top by name or alias, and jump to the open tab if there is one. Chrome's pinned tabs work like Arc's favorites and carry over to new windows

### Built on Chrome, not around it

* **Browse bookmarks by folder**: Filter Chrome bookmarks by folder name, or step into a folder to list its contents
* **Reading list**: Add to, mark as read, and open from Chrome's reading list in the palette
* **Uses Chrome's own data**: Tabs, bookmarks, history, and the reading list are Chrome's own, so there is nothing to migrate and everything stays as it was if you remove the extension
* **Move tabs**: Move a tab from another window into the current one, keeping the page's state

### Also

* **Japanese and English**: The UI follows the browser's language, in Japanese or English. Either way, you can search in English, Japanese, or hiragana
* **Predicts what you type next**: Suggests the rest of your input in gray, like “travel” after “kyoto”, from the titles of your history, bookmarks, tabs, and more
* **Find pages by meaning**: Find open tabs and history with a similar meaning even when the title doesn't contain your words, like “travel” for a page of cheap flights
* **Results your way**: Pages and commands you pick often in the palette rank higher. Typos and abbreviations also find commands, tabs, bookmarks, and history. Choose which kinds, such as tabs, bookmarks, or history, appear as results

Open settings with the `Command Palette Settings` command.

## Tests

```sh
npm test
```

## Inspired by [Arc](https://arc.net/)

Rest in peace.

## License

[MIT](LICENSE)
