# Privacy Policy

English | [日本語](PRIVACY.ja.md)

This page explains how Command Palette ("the extension") handles data.

## Summary

The extension does not send any data to the developer or to third parties. It does not collect or sell data, or use it for advertising. Everything it reads is used only inside your browser.

## Data it reads and why

| Data | Use |
|---|---|
| URLs and titles of open tabs | Show them as results, switch to the tab you choose, and run tab actions (close, pin, move, and so on). Also show tabs whose titles are similar in meaning to what you type (you can turn this off in settings). This is computed on your device with a model included in the extension, and the results are not stored |
| Browsing history | Show pages that match what you type, and remove a page you choose from your history. Also show pages whose titles are similar in meaning to what you type, computed the same way as for tabs (you can turn this off in settings) |
| Bookmarks | Show bookmarks that match what you type or a folder name, bookmark the current page, and remove a bookmark you choose (or put it back) |
| Reading list | Show it as results, add pages, and mark them as read |
| Tab group names | Find tabs by the name of their group, name the groups you create, and find a group with the same name when grouping tabs by domain |
| Titles of open tabs, browsing history, bookmarks, and tabs open on your other devices, and how often you visited each page in your history | Predict the rest of your input and show it in the search box. This is computed on your device, and the results are not stored |
| Position and size of connected displays | Move the window to the next display |
| Tabs saved as a space | Save the URLs and titles of the tabs in the current window (except pinned tabs), with their tab group names and colors, to reopen them all later |
| Recently closed tabs | Show closed tabs that match what you type, and reopen a closed tab |
| Tabs open on your other devices | Show them as results (the device name and page), and open one on this device. Read from the data your browser syncs; nothing is sent elsewhere |
| Results you pick in the palette | Record how often and when you last picked them, to rank them higher |

## Data it stores

What you enter on the settings page (how long before tabs are closed, Favorites, site search keywords, and so on) is stored in `chrome.storage.sync`. If sync is on in your browser, it is synced to your other devices through your browser account (a Google account in Chrome, a Microsoft account in Edge). The developer cannot see it. The theme you choose is also copied to the extension's `localStorage` on this device, so pages open in the right colors.

The time you last viewed each tab, and which space is open in which window (including the URLs of the tabs in that window), are stored in `chrome.storage.session` and are cleared when you quit the browser.

The results you pick in the palette (page URLs, commands, and bookmark folders), with how often and when you last picked them, are stored in `chrome.storage.local` to rank them higher. They stay on this device and are not synced. Removing a page from your history also removes its record.

Tabs you save as a space (URLs, titles, and tab group names and colors) are stored in `chrome.storage.local`. They stay on this device and are not synced. Deleting a space in the palette also deletes its saved tabs.

## Web search

When you run a web search from the palette, your query goes to the default search engine set in your browser, the same as searching from the address bar.

## Contact

Please open an issue at <https://github.com/takasa5/chrome-command-palette/issues>.

## Changes

If this policy changes, this page will be updated.
