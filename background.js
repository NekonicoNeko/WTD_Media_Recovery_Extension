// 面板只是独立操作窗口，不记录或锁定任何 X 标签页 ID。
// 每次点击「识别」时，由 panel.js 重新读取普通 Chrome 窗口的活动标签页。
chrome.action.onClicked.addListener(async () => {
  const url = chrome.runtime.getURL('panel.html');
  try {
    const windows = await chrome.windows.getAll({populate: true});
    const existing = windows.find(w => (w.tabs || []).some(t =>
      typeof t.url === 'string' && t.url.startsWith(url)));
    if (existing) {
      const panelTab = existing.tabs.find(t => t.url?.startsWith(url));
      // 仅激活旧面板，不重新加载，更不会将某个旧推文 ID 写进 URL。
      await chrome.tabs.update(panelTab.id, {active: true});
      await chrome.windows.update(existing.id, {focused: true});
      return;
    }
    await chrome.windows.create({url, type: 'popup', width: 740, height: 820});
  } catch (e) {
    console.error('无法打开 WTD 恢复面板', e);
  }
});
