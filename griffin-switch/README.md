# Griffin Switch

A standalone Manifest V3 Chrome extension that cycles through recently used tabs with visual previews, styled after macOS Cmd+Tab.

Nothing is sent off the computer. The extension has no remote code and makes no network requests. Tab order and downscaled thumbnails are stored only in `chrome.storage.session` and cleared automatically when Chrome closes.

Author: Krzysztof Wielogórski (contact@wielo.co)

## Usage

- **Hold and cycle:** Hold **Alt** (Windows/Linux/ChromeOS) or **Option** (macOS) and press **Q** to step forward through recently used tabs, or **Shift+Q** to step backward. Release the modifier key to switch to the highlighted tab.
- **Quick tap:** Quickly tap **Alt+Q** (or **Option+Q**) to bounce directly to the previous tab without keeping the overlay open.
- **Keyboard and mouse while open:** Use **ArrowLeft** / **ArrowRight** or **Tab** / **Shift+Tab** to move selection, **Enter** or click a card to switch, and **Escape** or click outside to cancel.
- **Restricted browser pages:** Chrome blocks overlays on `chrome://`, New Tab, Chrome Web Store, and some PDF tabs. Pressing the shortcut on those pages opens the toolbar popup with the same recently-used list and cached previews.
- **Previews:** Chrome only lets extensions capture the currently visible tab. Griffin Switch caches a downscaled thumbnail as you visit tabs; unvisited, sleeping, or restricted tabs show a monogram/favicon card until visited.

## Install

1. Open `chrome://extensions`.
2. Turn on **Developer mode**.
3. Choose **Load unpacked** and select the `griffin-switch` folder.
4. Optional: customize the shortcuts at `chrome://extensions/shortcuts`.

## Permissions

- `tabs` — list open tabs in the current window, track most-recently-used order, and activate the selected tab.
- `storage` — keep MRU order and downscaled thumbnails in `chrome.storage.session` across service worker restarts.
- `scripting` — attach the overlay to tabs that were already open before the extension was installed or reloaded.
- `<all_urls>` — capture local previews of visited tabs via `chrome.tabs.captureVisibleTab()` and display the centered overlay over web pages.

## Optional: Map `Ctrl+Tab` with an OS Remapper

Chrome does not allow extensions to bind `Ctrl+Tab` or `Ctrl+Shift+Tab`. If you want `Ctrl+Tab` to trigger Griffin Switch while Chrome is focused, keep the extension bound to `Alt+Q` / `Alt+Shift+Q` and translate `Ctrl+Tab` at the OS level.

### macOS (Karabiner-Elements)

Save as `~/.config/karabiner/assets/complex_modifications/griffin-switch.json` and enable it in **Karabiner-Elements → Complex Modifications**:

```json
{
  "title": "Griffin Switch: Map Ctrl+Tab in Chrome to Option+Q",
  "rules": [
    {
      "description": "Chrome: Ctrl+Tab -> Option+Q, Ctrl+Shift+Tab -> Option+Shift+Q",
      "manipulators": [
        {
          "type": "basic",
          "conditions": [
            {
              "type": "frontmost_application_if",
              "bundle_identifiers": ["^com\\.google\\.Chrome$"]
            }
          ],
          "from": {
            "key_code": "tab",
            "modifiers": { "mandatory": ["control", "shift"] }
          },
          "to": [
            {
              "key_code": "q",
              "modifiers": ["left_option", "left_shift"]
            }
          ]
        },
        {
          "type": "basic",
          "conditions": [
            {
              "type": "frontmost_application_if",
              "bundle_identifiers": ["^com\\.google\\.Chrome$"]
            }
          ],
          "from": {
            "key_code": "tab",
            "modifiers": { "mandatory": ["control"] }
          },
          "to": [
            {
              "key_code": "q",
              "modifiers": ["left_option"]
            }
          ]
        }
      ]
    }
  ]
}
```

### Windows (AutoHotkey v2)

```ahk
#Requires AutoHotkey v2.0

#HotIf WinActive("ahk_exe chrome.exe")
^Tab::Send("!q")
^+Tab::Send("!+q")
#HotIf
```
