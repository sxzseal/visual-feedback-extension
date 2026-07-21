// Visual Feedback — Service Worker (Background)
// Handles message passing, storage management, badge updates, screenshots,
// context menu, and keyboard commands.

const ACTIVE_TABS_KEY = 'vf_active_tabs';
const ICON_SIZES = [16, 48, 128];
const ACTIVE_DOT_COLOR = '#4CAF50';
const STORAGE_MIGRATION_KEY = 'vf_migration_v2';

let activeTabs = new Set();
let activeTabsLoaded = false;
let baseIconBitmapsPromise = null;
let activeIconImageDataPromise = null;

// Normalize any URL to origin + pathname. Query strings, hashes, and fragments
// vary per SPA render but shouldn't split annotations across storage rows.
function normalizeUrl(url) {
  if (!url) return url;
  try {
    const u = new URL(url);
    return u.origin + u.pathname;
  } catch {
    return url;
  }
}

function storageKey(url) {
  return `annotations_${normalizeUrl(url)}`;
}

function loadBaseIconBitmaps() {
  if (!baseIconBitmapsPromise) {
    baseIconBitmapsPromise = (async () => {
      const entries = await Promise.all(
        ICON_SIZES.map(async (size) => {
          const url = chrome.runtime.getURL(`icons/icon${size}.png`);
          const response = await fetch(url);
          const blob = await response.blob();
          const bitmap = await createImageBitmap(blob);
          return [size, bitmap];
        })
      );
      return Object.fromEntries(entries);
    })();
  }
  return baseIconBitmapsPromise;
}

async function buildActiveIconImageData() {
  const bitmaps = await loadBaseIconBitmaps();
  const result = {};

  for (const size of ICON_SIZES) {
    const canvas = new OffscreenCanvas(size, size);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmaps[size], 0, 0, size, size);

    const radius = Math.max(2, Math.round(size * 0.16));
    const ringWidth = Math.max(1, Math.round(size * 0.04));
    const inset = Math.max(0, Math.round(size * 0.015));
    const cx = size - radius - inset;
    const cy = size - radius - inset;

    ctx.beginPath();
    ctx.arc(cx, cy, radius + ringWidth, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();

    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fillStyle = ACTIVE_DOT_COLOR;
    ctx.fill();

    result[size] = ctx.getImageData(0, 0, size, size);
  }

  return result;
}

function getActiveIconImageData() {
  if (!activeIconImageDataPromise) {
    activeIconImageDataPromise = buildActiveIconImageData().catch((error) => {
      activeIconImageDataPromise = null;
      throw error;
    });
  }
  return activeIconImageDataPromise;
}

async function applyActionIcon(tabId, active) {
  try {
    if (active) {
      const imageData = await getActiveIconImageData();
      await chrome.action.setIcon({ tabId, imageData });
    } else {
      await chrome.action.setIcon({
        tabId,
        path: {
          16: 'icons/icon16.png',
          48: 'icons/icon48.png',
          128: 'icons/icon128.png',
        },
      });
    }
  } catch {}
}

async function ensureActiveTabsLoaded() {
  if (activeTabsLoaded) return;

  try {
    const result = await chrome.storage.session.get(ACTIVE_TABS_KEY);
    const storedTabIds = Array.isArray(result[ACTIVE_TABS_KEY]) ? result[ACTIVE_TABS_KEY] : [];
    activeTabs = new Set(storedTabIds.filter(Number.isInteger));
  } catch {
    activeTabs = new Set();
  }

  activeTabsLoaded = true;
}

async function persistActiveTabs() {
  try {
    await chrome.storage.session.set({
      [ACTIVE_TABS_KEY]: Array.from(activeTabs),
    });
  } catch {}
}

async function isTabActive(tabId) {
  if (!Number.isInteger(tabId)) return false;
  await ensureActiveTabsLoaded();
  return activeTabs.has(tabId);
}

async function setTabActive(tabId, isActive) {
  if (!Number.isInteger(tabId)) return;

  await ensureActiveTabsLoaded();

  if (isActive) {
    activeTabs.add(tabId);
  } else {
    activeTabs.delete(tabId);
  }

  await persistActiveTabs();
}

async function sendTabMessage(tabId, message) {
  try {
    return await chrome.tabs.sendMessage(tabId, message);
  } catch {
    return null;
  }
}

async function ensureOverlayReady(tabId) {
  const existing = await sendTabMessage(tabId, { type: 'PING' });
  if (existing?.ok) return true;

  try {
    await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      files: ['content/overlay.js'],
    });
  } catch {}

  try {
    await chrome.scripting.insertCSS({
      target: { tabId, allFrames: true },
      files: ['content/overlay.css'],
    });
  } catch {}

  const ready = await sendTabMessage(tabId, { type: 'PING' });
  return Boolean(ready?.ok);
}

async function ensurePageBridgeReady(tabId) {
  try {
    await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      files: ['content/page-bridge.js'],
      world: 'MAIN',
    });
  } catch {}
}

async function broadcastActiveState(tabId, active) {
  try {
    await chrome.runtime.sendMessage({
      type: 'ACTIVE_STATE_CHANGED',
      data: { tabId, active },
    });
  } catch {}
}

async function refreshViews(data = {}) {
  try {
    await chrome.runtime.sendMessage({ type: 'REFRESH_PANEL', data });
  } catch {}
}

async function updateBadge(tabId) {
  if (!Number.isInteger(tabId)) return;

  try {
    const tab = await chrome.tabs.get(tabId);
    const url = tab.url;
    if (!url) return;

    const key = storageKey(url);
    const result = await chrome.storage.local.get(key);
    const annotations = result[key] || [];
    const count = annotations.length;
    const tabIsActive = await isTabActive(tabId);

    await chrome.action.setBadgeText({
      text: count > 0 ? String(count) : '',
      tabId,
    });

    if (count > 0) {
      await chrome.action.setBadgeBackgroundColor({
        color: tabIsActive ? ACTIVE_DOT_COLOR : '#666',
        tabId,
      });
    }

    await applyActionIcon(tabId, tabIsActive);
  } catch {}
}

async function handleGetState(message, sender) {
  const tabId = sender.tab?.id ?? message.data?.tabId;
  return { active: await isTabActive(tabId) };
}

async function handleSetState(message, sender) {
  const tabId = message.data?.tabId ?? sender.tab?.id;
  const shouldBeActive = Boolean(message.data?.active);

  if (!Number.isInteger(tabId)) {
    return { error: 'Missing tabId' };
  }

  await setTabActive(tabId, shouldBeActive);

  if (shouldBeActive) {
    await ensureOverlayReady(tabId);
    await ensurePageBridgeReady(tabId);
  }

  await sendTabMessage(tabId, {
    type: 'STATE_CHANGED',
    data: { active: shouldBeActive },
  });

  await updateBadge(tabId);
  await broadcastActiveState(tabId, shouldBeActive);

  return { ok: true };
}

async function updateBadgeForUrl(url) {
  if (!url) return;
  try {
    const normalized = normalizeUrl(url);
    // Match by origin+pathname prefix — Chrome doesn't support pattern query on
    // arbitrary URLs, so query all and filter.
    const tabs = await chrome.tabs.query({});
    const matching = tabs.filter((t) => t.url && normalizeUrl(t.url) === normalized);
    await Promise.all(matching.map((tab) => updateBadge(tab.id)));
  } catch {}
}

async function handleSaveAnnotations(message, sender) {
  const { url, annotations } = message.data;
  const key = storageKey(url);

  try {
    await chrome.storage.local.set({ [key]: annotations });
  } catch (error) {
    return { error: error?.message || 'Storage quota exceeded' };
  }

  const tabId = sender.tab?.id ?? message.data?.tabId;
  if (Number.isInteger(tabId)) {
    await updateBadge(tabId);
  } else {
    await updateBadgeForUrl(url);
  }
  await refreshViews({ url });

  return { ok: true };
}

async function handleGetAnnotations(message) {
  const url = message.data.url;
  const key = storageKey(url);
  const result = await chrome.storage.local.get(key);
  return { annotations: result[key] || [] };
}

async function handleClearAnnotations(message, sender) {
  const url = message.data.url;
  const key = storageKey(url);
  const tabId = sender.tab?.id ?? message.data.tabId;

  await chrome.storage.local.remove(key);

  if (Number.isInteger(tabId)) {
    await updateBadge(tabId);
  } else {
    await updateBadgeForUrl(url);
  }
  await refreshViews({ url });

  return { ok: true };
}

async function handleRouteChanged(message, sender) {
  const tabId = sender.tab?.id;
  if (tabId) await updateBadge(tabId);
  await refreshViews(message.data || {});
  return { ok: true };
}

async function handleCaptureTab(message, sender) {
  try {
    const windowId = sender.tab?.windowId;
    const dataUrl = await chrome.tabs.captureVisibleTab(windowId, { format: 'png' });
    return { dataUrl };
  } catch (err) {
    return { error: err?.message || 'capture failed' };
  }
}

// One-time migration: consolidate old `annotations_<full-url-with-query>` rows
// into new `annotations_<origin+pathname>` keys. Called on install.
async function migrateStorageKeys() {
  try {
    const flag = await chrome.storage.local.get(STORAGE_MIGRATION_KEY);
    if (flag[STORAGE_MIGRATION_KEY]) return;

    const all = await chrome.storage.local.get(null);
    const merges = new Map();
    const oldKeys = [];

    for (const [k, v] of Object.entries(all)) {
      if (!k.startsWith('annotations_')) continue;
      const rawUrl = k.slice('annotations_'.length);
      const normalizedKey = storageKey(rawUrl);
      if (normalizedKey === k) continue; // already normalized
      oldKeys.push(k);
      const existing = merges.get(normalizedKey) || all[normalizedKey] || [];
      merges.set(normalizedKey, existing.concat(Array.isArray(v) ? v : []));
    }

    if (merges.size > 0) {
      const toSet = {};
      for (const [k, v] of merges) toSet[k] = v;
      await chrome.storage.local.set(toSet);
      await chrome.storage.local.remove(oldKeys);
    }

    await chrome.storage.local.set({ [STORAGE_MIGRATION_KEY]: true });
  } catch (err) {
    console.warn('[VisualFeedback] migration failed', err);
  }
}

// --- Context menu ---
function setupContextMenu() {
  try {
    chrome.contextMenus.removeAll(() => {
      chrome.contextMenus.create({
        id: 'vf-toggle',
        title: '切换 Visual Feedback 标注',
        contexts: ['page', 'selection', 'image', 'link'],
      });
      chrome.contextMenus.create({
        id: 'vf-annotate-here',
        title: '标注当前元素',
        contexts: ['page', 'selection', 'image', 'link'],
      });
    });
  } catch {}
}

chrome.contextMenus?.onClicked.addListener(async (info, tab) => {
  if (!tab?.id) return;
  if (info.menuItemId === 'vf-toggle') {
    const nextActive = !(await isTabActive(tab.id));
    await handleSetState({ data: { tabId: tab.id, active: nextActive } }, { tab });
  } else if (info.menuItemId === 'vf-annotate-here') {
    await ensureOverlayReady(tab.id);
    await ensurePageBridgeReady(tab.id);
    if (!(await isTabActive(tab.id))) {
      await handleSetState({ data: { tabId: tab.id, active: true } }, { tab });
    }
    await sendTabMessage(tab.id, { type: 'CONTEXT_MENU_ANNOTATE' });
  }
});

chrome.commands?.onCommand.addListener(async (command) => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) return;
  if (command === 'toggle-annotate') {
    const nextActive = !(await isTabActive(tab.id));
    await handleSetState({ data: { tabId: tab.id, active: nextActive } }, { tab });
  } else if (command === 'annotate-hovered') {
    await ensureOverlayReady(tab.id);
    await ensurePageBridgeReady(tab.id);
    if (!(await isTabActive(tab.id))) {
      await handleSetState({ data: { tabId: tab.id, active: true } }, { tab });
    }
    await sendTabMessage(tab.id, { type: 'CONTEXT_MENU_ANNOTATE' });
  }
});

chrome.runtime.onInstalled.addListener(() => {
  migrateStorageKeys();
  setupContextMenu();
});

chrome.runtime.onStartup?.addListener(() => {
  setupContextMenu();
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  (async () => {
    switch (message.type) {
      case 'GET_STATE':
        return handleGetState(message, sender);

      case 'SET_STATE':
        return handleSetState(message, sender);

      case 'SAVE_ANNOTATIONS':
        return handleSaveAnnotations(message, sender);

      case 'GET_ANNOTATIONS':
        return handleGetAnnotations(message);

      case 'CLEAR_ANNOTATIONS':
        return handleClearAnnotations(message, sender);

      case 'CAPTURE_TAB':
        return handleCaptureTab(message, sender);

      case 'OPEN_SIDE_PANEL': {
        const tabId = message.data.tabId;
        await chrome.sidePanel.open({ tabId });
        return { ok: true };
      }

      case 'ANNOTATION_UPDATED': {
        const tabId = sender.tab?.id;
        if (Number.isInteger(tabId)) {
          await updateBadge(tabId);
        } else {
          await updateBadgeForUrl(message.data?.url);
        }
        await refreshViews(message.data || {});
        return { ok: true };
      }

      case 'PAGE_CONTEXT_CHANGED':
        return handleRouteChanged(message, sender);

      default:
        return { error: 'Unknown message type' };
    }
  })()
    .then(sendResponse)
    .catch((error) => {
      sendResponse({ error: error?.message || 'Unknown error' });
    });

  return true;
});

chrome.tabs.onRemoved.addListener((tabId) => {
  (async () => {
    await ensureActiveTabsLoaded();
    if (!activeTabs.delete(tabId)) return;
    await persistActiveTabs();
  })();
});

chrome.tabs.onActivated.addListener(({ tabId }) => {
  updateBadge(tabId);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  (async () => {
    if (changeInfo.url || changeInfo.status === 'complete') {
      await updateBadge(tabId);
    }

    if (changeInfo.status === 'complete' && await isTabActive(tabId)) {
      await ensurePageBridgeReady(tabId);
      await sendTabMessage(tabId, {
        type: 'STATE_CHANGED',
        data: { active: true },
      });
    }
  })();
});

// Set up context menu on cold start (service worker wake).
setupContextMenu();
