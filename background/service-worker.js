// Visual Feedback — Service Worker (Background)
// Handles message passing, storage management, badge updates

// Track active state PER TAB
const activeTabs = new Set();

// Update badge
async function updateBadge(tabId) {
  try {
    const tab = await chrome.tabs.get(tabId);
    const url = tab.url;
    if (!url) return;
    
    const storageKey = `annotations_${url}`;
    const result = await chrome.storage.local.get(storageKey);
    const annotations = result[storageKey] || [];
    const count = annotations.length;
    const isActive = activeTabs.has(tabId);
    
    chrome.action.setBadgeText({ 
      text: isActive ? (count > 0 ? String(count) : '●') : (count > 0 ? String(count) : ''),
      tabId 
    });
    chrome.action.setBadgeBackgroundColor({ 
      color: isActive ? '#4CAF50' : '#666',
      tabId 
    });
  } catch (e) {}
}

// Listen for messages
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const { type, data } = message;
  
  switch (type) {
    case 'GET_STATE': {
      const tabId = sender.tab?.id || data?.tabId;
      sendResponse({ active: activeTabs.has(tabId) });
      break;
    }
    
    case 'SET_STATE': {
      const tabId = data.tabId;
      if (data.active) {
        activeTabs.add(tabId);
        // Force inject content script to make sure it's running
        chrome.scripting.executeScript({
          target: { tabId },
          files: ['content/overlay.js']
        }).catch(() => {});
        chrome.scripting.insertCSS({
          target: { tabId },
          files: ['content/overlay.css']
        }).catch(() => {});
        // Small delay to let script load, then activate
        setTimeout(() => {
          chrome.tabs.sendMessage(tabId, {
            type: 'STATE_CHANGED',
            data: { active: true }
          }).catch(() => {});
        }, 100);
      } else {
        activeTabs.delete(tabId);
        chrome.tabs.sendMessage(tabId, {
          type: 'STATE_CHANGED',
          data: { active: false }
        }).catch(() => {});
      }
      updateBadge(tabId);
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
      return true;
    }
    
    case 'GET_ANNOTATIONS': {
      const url = data.url;
      const storageKey = `annotations_${url}`;
      chrome.storage.local.get(storageKey, (result) => {
        sendResponse({ annotations: result[storageKey] || [] });
      });
      return true;
    }
    
    case 'CLEAR_ANNOTATIONS': {
      const url = data.url;
      const storageKey = `annotations_${url}`;
      chrome.storage.local.remove(storageKey, () => {
        const tabId = sender.tab?.id || data.tabId;
        if (tabId) updateBadge(tabId);
        sendResponse({ ok: true });
      });
      return true;
    }
    
    case 'OPEN_SIDE_PANEL': {
      const tabId = data.tabId;
      chrome.sidePanel.open({ tabId }).catch(() => {});
      sendResponse({ ok: true });
      break;
    }
    
    case 'ANNOTATION_UPDATED': {
      chrome.runtime.sendMessage({ type: 'REFRESH_PANEL', data }).catch(() => {});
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

// Clean up when tab closes
chrome.tabs.onRemoved.addListener((tabId) => {
  activeTabs.delete(tabId);
});

// Update badge when tab is activated
chrome.tabs.onActivated.addListener(({ tabId }) => {
  updateBadge(tabId);
});

// Update badge when URL changes
chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === 'complete') {
    updateBadge(tabId);
    // If this tab is active, re-activate overlay after navigation
    if (activeTabs.has(tabId)) {
      chrome.tabs.sendMessage(tabId, {
        type: 'STATE_CHANGED',
        data: { active: true }
      }).catch(() => {});
    }
  }
});
