// Visual Feedback — Service Worker (Background)
// Handles message passing, storage management, badge updates, side panel

// Global active state (applies to ALL tabs)
let globalActive = false;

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
      sendResponse({ active: globalActive });
      break;
    }
    
    case 'SET_STATE': {
      globalActive = data.active;
      // Notify ALL tabs
      chrome.tabs.query({}, (tabs) => {
        tabs.forEach(tab => {
          chrome.tabs.sendMessage(tab.id, {
            type: 'STATE_CHANGED',
            data: { active: globalActive }
          }).catch(() => {});
          updateBadge(tab.id);
        });
      });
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

// When a new tab loads, if global mode is active, notify it
chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === 'complete' && globalActive) {
    chrome.tabs.sendMessage(tabId, {
      type: 'STATE_CHANGED',
      data: { active: true }
    }).catch(() => {});
  }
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
