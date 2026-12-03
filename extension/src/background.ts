// Le content script doit pouvoir lire chrome.storage.session.
void chrome.storage.session
  ?.setAccessLevel({ accessLevel: 'TRUSTED_AND_UNTRUSTED_CONTEXTS' })
  .catch((err: unknown) => console.warn('LoonyRec Blur : setAccessLevel indisponible', err));

function toggle(tab?: chrome.tabs.Tab): void {
  if (tab?.id === undefined) return;
  chrome.tabs.sendMessage(tab.id, { type: 'toggle-toolbar' }).catch(() => {
    // Page sans content script (chrome://, store…) : rien à faire.
  });
}

chrome.action.onClicked.addListener((tab) => toggle(tab));
chrome.commands.onCommand.addListener((command, tab) => {
  if (command === 'toggle-blur') toggle(tab);
});
