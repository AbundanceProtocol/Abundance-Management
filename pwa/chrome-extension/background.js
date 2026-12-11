// Right-click menu: "Save link to Abundance" (on a link) and "Save page to Abundance" (anywhere on a
// page). Both open the same form as the toolbar button, filled in with that link or page.

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: "save-link", title: "Save link to Abundance", contexts: ["link"] });
    chrome.contextMenus.create({ id: "save-page", title: "Save page to Abundance", contexts: ["page"] });
  });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  const pending =
    info.menuItemId === "save-link"
      ? { url: info.linkUrl || "", title: info.linkText || info.selectionText || "" }
      : { url: info.pageUrl || (tab && tab.url) || "", title: (tab && tab.title) || "" };
  await chrome.storage.session.set({ pending });
  try {
    await chrome.action.openPopup();
  } catch {
    // Older Chrome can't open the toolbar popup from here: open the form in a small window.
    await chrome.windows.create({ url: "popup.html?window=1", type: "popup", width: 400, height: 520 });
  }
});
