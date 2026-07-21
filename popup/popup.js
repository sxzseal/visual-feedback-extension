// Visual Feedback — Popup Script
document.addEventListener('DOMContentLoaded', async () => {
  const btnToggle = document.getElementById('btnToggle');
  const annCount = document.getElementById('annCount');
  const annotationList = document.getElementById('annotationList');
  const btnCopyMd = document.getElementById('btnCopyMd');
  const btnCopyJson = document.getElementById('btnCopyJson');
  const btnClear = document.getElementById('btnClear');
  const btnSidePanel = document.getElementById('btnSidePanel');
  const chkInlineImages = document.getElementById('chkInlineImages');
  const chkAiProtocol = document.getElementById('chkAiProtocol');
  const toast = document.getElementById('toast');
  const toastText = document.getElementById('toastText');

  const inlineOn = () => chkInlineImages && chkInlineImages.checked;
  const aiProtocolOn = () => !chkAiProtocol || chkAiProtocol.checked;
  const exportOpts = () => ({ inlineImages: inlineOn(), aiProtocol: aiProtocolOn() });

  const ICON_EDIT = '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>';
  const ICON_STOP = '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="6" width="12" height="12" rx="1.5"/></svg>';
  const ICON_PIN = '<svg class="icon icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>';
  const ICON_IMAGE = '<svg class="icon icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>';

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  let currentTabId = tab.id;
  let currentTabUrl = tab.url;

  let isActive = false;
  let annotations = [];

  async function syncActiveTab() {
    const [currentTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!currentTab) return null;
    currentTabId = currentTab.id;
    currentTabUrl = currentTab.url;
    return currentTab;
  }

  // Get current state
  chrome.runtime.sendMessage({ type: 'GET_STATE', data: { tabId: currentTabId } }, (res) => {
    isActive = res?.active || false;
    updateToggleUI();
  });

  // Load and render annotations
  async function loadAnnotations() {
    await syncActiveTab();
    const url = currentTabUrl;
    chrome.runtime.sendMessage({ type: 'GET_ANNOTATIONS', data: { url } }, (res) => {
      if (url !== currentTabUrl) return;
      annotations = res?.annotations || [];
      renderList();
    });
  }
  loadAnnotations();

  function updateToggleUI() {
    if (isActive) {
      btnToggle.innerHTML = `${ICON_STOP}<span>停止标注</span>`;
      btnToggle.className = 'btn-toggle btn-stop';
    } else {
      btnToggle.innerHTML = `${ICON_EDIT}<span>开始标注</span>`;
      btnToggle.className = 'btn-toggle btn-start';
    }
  }

  function renderList() {
    annCount.textContent = annotations.length;
    btnCopyMd.disabled = annotations.length === 0;
    btnCopyJson.disabled = annotations.length === 0;

    if (annotations.length === 0) {
      annotationList.innerHTML = `
        <div class="empty-state">
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>
          <p>还没有标注</p>
        </div>`;
      return;
    }

    annotationList.innerHTML = '';
    annotations.forEach((ann, idx) => {
      const item = document.createElement('div');
      item.className = 'ann-item';

      const header = document.createElement('div');
      header.className = 'ann-item-header';
      const selectorSpan = document.createElement('span');
      selectorSpan.className = 'ann-item-selector';
      selectorSpan.textContent = ann.selector || '';
      header.appendChild(selectorSpan);

      const numSpan = document.createElement('span');
      numSpan.className = 'ann-item-num';
      const hasImg = ann.images && ann.images.length > 0;
      numSpan.innerHTML = hasImg ? ICON_IMAGE : ICON_PIN;
      const numText = document.createElement('span');
      numText.textContent = `#${idx + 1}`;
      numSpan.appendChild(numText);
      header.appendChild(numSpan);
      item.appendChild(header);

      const textDiv = document.createElement('div');
      textDiv.className = 'ann-item-text';
      if (ann.text) {
        textDiv.textContent = ann.text.length > 60 ? ann.text.slice(0, 60) + '...' : ann.text;
      } else {
        const em = document.createElement('em');
        em.textContent = '无文字描述';
        textDiv.appendChild(em);
      }
      item.appendChild(textDiv);

      const metaDiv = document.createElement('div');
      metaDiv.className = 'ann-item-meta';
      const metaBits = [];
      if (ann.tagName) metaBits.push(ann.tagName);
      if (ann.component) metaBits.push(ann.component);
      metaDiv.textContent = metaBits.join(' · ');
      item.appendChild(metaDiv);

      if (hasImg) {
        const imgWrap = document.createElement('div');
        imgWrap.className = 'ann-item-images';
        ann.images.slice(0, 3).forEach(src => {
          const img = document.createElement('img');
          img.src = src;
          imgWrap.appendChild(img);
        });
        if (ann.images.length > 3) {
          const more = document.createElement('span');
          more.className = 'more';
          more.textContent = `+${ann.images.length - 3}`;
          imgWrap.appendChild(more);
        }
        item.appendChild(imgWrap);
      }

      annotationList.appendChild(item);
    });
  }

  function showToast(msg) {
    toastText.textContent = msg || '已复制到剪贴板';
    toast.classList.add('show');
    setTimeout(() => { toast.classList.remove('show'); }, 1500);
  }

  // Toggle annotation on CURRENT tab
  btnToggle.addEventListener('click', () => {
    isActive = !isActive;
    chrome.runtime.sendMessage({ type: 'SET_STATE', data: { tabId: currentTabId, active: isActive } });
    updateToggleUI();
    if (isActive) {
      // Close popup so user can interact with page immediately
      setTimeout(() => window.close(), 200);
    }
  });

  // Copy Markdown
  btnCopyMd.addEventListener('click', () => {
    const md = exportAsMarkdown(currentTabUrl, annotations, exportOpts());
    navigator.clipboard.writeText(md).then(() => showToast());
  });

  // Copy JSON
  btnCopyJson.addEventListener('click', () => {
    const json = exportAsJSON(currentTabUrl, annotations, exportOpts());
    navigator.clipboard.writeText(json).then(() => showToast());
  });

  // Side panel
  btnSidePanel.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'OPEN_SIDE_PANEL', data: { tabId: currentTabId } });
  });

  // Clear all
  btnClear.addEventListener('click', () => {
    if (annotations.length === 0) return;
    if (!confirm('确定清除当前页面所有标注？')) return;
    chrome.runtime.sendMessage({ type: 'CLEAR_ANNOTATIONS', data: { url: currentTabUrl, tabId: currentTabId } }, () => {
      chrome.tabs.sendMessage(currentTabId, { type: 'CLEAR_PAGE_ANNOTATIONS' }).catch(() => {});
      annotations = [];
      renderList();
    });
  });

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === 'REFRESH_PANEL') {
      loadAnnotations();
    } else if (msg.type === 'ACTIVE_STATE_CHANGED' && msg.data?.tabId === currentTabId) {
      isActive = Boolean(msg.data.active);
      updateToggleUI();
    }
  });
});
