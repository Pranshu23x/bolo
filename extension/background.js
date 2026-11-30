// Opens the side panel from the toolbar icon or Alt+Shift+B, and relays Alt+Shift+M to it.
// All agent logic lives in the side panel page, which stays alive while it is open.
chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch((e) => console.error(e));
});

chrome.commands.onCommand.addListener((command) => {
  if (command === "toggle-mic") chrome.runtime.sendMessage({ type: "toggle-mic" }).catch(() => {});
});
