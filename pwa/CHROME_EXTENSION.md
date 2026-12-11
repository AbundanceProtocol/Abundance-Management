# Save links from Chrome on your PC

The **Save to Abundance** extension does on the PC what the share button does on the phone. It saves the page you're on, or any link, into the **Links** section of Abundance Local, with a category and a comment. Links saved this way sync to your phone like everything else.

It talks only to the Abundance Local app on the same PC, so that app must be running. The tray icon by the clock is enough.

## Install (once)

Chrome only installs extensions from its Web Store automatically, so this one is added by hand:

1. From the Windows download (`AbundanceLocal-<version>-windows.zip`), move the **`chrome-extension`** folder somewhere permanent, for example `Documents\Abundance\chrome-extension`. Chrome runs the extension from that folder, so don't delete it.
2. In Chrome, go to `chrome://extensions`.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and choose the `chrome-extension` folder.
5. Click the puzzle-piece icon in Chrome's toolbar and pin **Save to Abundance**, so its icon is always visible.

It also works in Microsoft Edge, Brave and other Chrome-based browsers. In Edge, the page is `edge://extensions` and the switch is called **Developer mode**, at the bottom left.

## Use

- **Save this page:** click the Abundance icon in the toolbar, or press **Alt+Shift+S**.
- **Save a link without opening it:** right-click the link and choose **Save link to Abundance**.

Pick a category (or **+ New category…**), add a comment if you like, then click **Save to Links**. **Ctrl+Enter** also saves. The last category you used is selected next time.

## Update

Replace the files in your `chrome-extension` folder with the new ones. Then, on `chrome://extensions`, click the reload arrow on the **Save to Abundance** card.

## Troubleshooting

- **"Abundance Local isn't running on this PC":** open the app. Closing its window keeps it running in the tray; only **Quit** stops it.
- **The keyboard shortcut does nothing:** another extension may use Alt+Shift+S. Change it at `chrome://extensions/shortcuts`.
- **Is it safe?** The app accepts saved links only from browser extensions on this same PC. Websites can't add links, and nothing is sent over the internet.
