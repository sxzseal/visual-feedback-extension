// Visual Feedback — Service Worker (Background)
// Handles message passing, storage management, badge updates, side panel

// Track active state per tab
const activeTabsState = {};

// Update badge text with annotation count
async function updateBadge(tabId) {
  try {
    const tab = await chrome.tabs.get(tabId);
    const url = tab.url;
    if (!url) return;
    
    const storageKey = `annotations_${url}`;
    const result = await chrome.storage.local.get(storageKey);
    const annotations = result[storageKey] || [];
    const count = annotations.length;
    
    chrome.action.setBadgeText({ 
      text: count > 0 ? String(count) : '', 
      tabId 
    });
    chrome.action.setBadgeBackgroundColor({ 
      color: '#4CAF50', 
      tabId 
    });
  } catch (e) {
    // Tab might not exist anymore
  }
}

// Listen for messages
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const { type, data } = message;
  
  switch (type) {
    case 'GET_STATE': {
      const tabId = sender.tab?.id || data?.tabId;
      sendResponse({ active: !!activeTabsState[tabId] });
      break;
    }
    
    case 'SET_STATE': {
      const tabId = data.tabId;
      activeTabsState[tabId] = data.active;
      updateBadge(tabId);
      // Notify content script
      chrome.tabs.sendMessage(tabId, {
        type: 'STATE_CHANGED',
        data: { active: data.active }
      }).catch(() => {});
      sendResponse({ ok: true });
      break;
    }
    
    case 'SAVE_ANNOTATIONS': {
      const { url, annotations } = data;
      const storageKey = `annotations_${url}`;
      chrome.storage.local.set({ [storageKey]: annotations }, () => {
        const tabId = sender.tab?.id;
        if (tabId) updateBadge(tabId);
        sendResponse({ ok: true });
      });
      return true; // async
    }
    
    case 'GET_ANNOTATIONS': {
      const url = data.url;
      const storageKey = `annotations_${url}`;
      chrome.storage.local.get(storageKey, (result) => {
        sendResponse({ annotations: result[storageKey] || [] });
      });
      return true; // async
    }
    
    case 'CLEAR_ANNOTATIONS': {
      const url = data.url;
      const storageKey = `annotations_${url}`;
      chrome.storage.local.remove(storageKey, () => {
        const tabId = sender.tab?.id || data.tabId;
        if (tabId) updateBadge(tabId);
        sendResponse({ ok: true });
      });
      return true; // async
    }
    
    case 'OPEN_SIDE_PANEL': {
      const tabId = data.tabId;
      chrome.sidePanel.open({ tabId }).catch(() => {});
      sendResponse({ ok: true });
      break;
    }
    
    case 'ANNOTATION_UPDATED': {
      // Broadcast to side panel
      chrome.runtime.sendMessage({
        type: 'REFRESH_PANEL',
        data: data
      }).catch(() => {});
      const tabId = sender.tab?.id;
      if (tabId) updateBadge(tabId);
      sendResponse({ ok: true });
      break;
    }
    
    default:
      sendResponse({ error: 'Unknown message type' });
  }
  
  return false;
});

// Clean up state when tab is closed
chrome.tabs.onRemoved.addListener((tabId) => {
  delete activeTabsState[tabId];
});

// Update badge when tab is activated
chrome.tabs.onActivated.addListener(({ tabId }) => {
  updateBadge(tabId);
});

// Update badge when tab URL changes
chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.url || changeInfo.status === 'complete') {
    updateBadge(tabId);
  }
});
