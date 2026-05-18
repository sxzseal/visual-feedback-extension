// Visual Feedback — Popup Script
document.addEventListener('DOMContentLoaded', async () => {
  const btnToggle = document.getElementById('btnToggle');
  const annCount = document.getElementById('annCount');
  const annotationList = document.getElementById('annotationList');
  const btnCopyMd = document.getElementById('btnCopyMd');
  const btnCopyJson = document.getElementById('btnCopyJson');
  const btnClear = document.getElementById('btnClear');
  const btnSidePanel = document.getElementById('btnSidePanel');
  const toast = document.getElementById('toast');

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const tabId = tab.id;
  const tabUrl = tab.url;

  let isActive = false;
  let annotations = [];

  // Get current state
  chrome.runtime.sendMessage({ type: 'GET_STATE', data: { tabId } }, (res) => {
    isActive = res?.active || false;
    updateToggleUI();
  });

  // Load and render annotations
  function loadAnnotations() {
    chrome.runtime.sendMessage({ type: 'GET_ANNOTATIONS', data: { url: tabUrl } }, (res) => {
      annotations = res?.annotations || [];
      renderList();
    });
  }
  loadAnnotations();

  function updateToggleUI() {
    if (isActive) {
      btnToggle.textContent = '⏹ 停止标注';
      btnToggle.className = 'btn-toggle btn-stop';
    } else {
      btnToggle.textContent = '🖱 开始标注';
      btnToggle.className = 'btn-toggle btn-start';
    }
  }

  function renderList() {
    annCount.textContent = `${annotations.length} 条`;
    btnCopyMd.disabled = annotations.length === 0;
    btnCopyJson.disabled = annotations.length === 0;

    if (annotations.length === 0) {
      annotationList.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon">📌</div>
          <p>还没有标注</p>
        </div>`;
      return;
    }

    annotationList.innerHTML = annotations.map((ann, idx) => {
      const imagesHtml = (ann.images && ann.images.length > 0)
        ? `<div class="ann-item-images">${ann.images.slice(0, 3).map(img => `<img src="${img}" />`).join('')}${ann.images.length > 3 ? `<span style="font-size:10px;color:#666;align-self:center;">+${ann.images.length - 3}</span>` : ''}</div>`
        : '';
      const textPreview = ann.text ? (ann.text.length > 60 ? ann.text.slice(0, 60) + '...' : ann.text) : '<em style="color:#666">无文字描述</em>';
      const hasImg = ann.images && ann.images.length > 0;
      
      return `
        <div class="ann-item">
          <div class="ann-item-header">
            <span class="ann-item-selector">${escapeHtml(ann.selector || '')}</span>
            <span class="ann-item-num">${hasImg ? '🖼' : '📌'} #${idx + 1}</span>
          </div>
          <div class="ann-item-text">${textPreview}</div>
          <div class="ann-item-meta">${ann.tagName || ''}${ann.className ? ' · ' + ann.className.split(' ').slice(0, 2).join(' ') : ''}</div>
          ${imagesHtml}
        </div>`;
    }).join('');
  }

  function escapeHtml(str) {
    const d = document.createElement('div');
    d.textContent = str;
    return d.innerHTML;
  }

  function showToast(msg) {
    toast.textContent = msg || '✅ 已复制到剪贴板';
    toast.style.display = 'block';
    setTimeout(() => { toast.style.display = 'none'; }, 1500);
  }

  // Toggle annotation on CURRENT tab
  btnToggle.addEventListener('click', () => {
    isActive = !isActive;
    chrome.runtime.sendMessage({ type: 'SET_STATE', data: { tabId, active: isActive } });
    updateToggleUI();
    if (isActive) {
      // Close popup so user can interact with page immediately
      setTimeout(() => window.close(), 200);
    }
  });

  // Copy Markdown
  btnCopyMd.addEventListener('click', () => {
    const md = exportAsMarkdown(tabUrl, annotations);
    navigator.clipboard.writeText(md).then(() => showToast());
  });

  // Copy JSON
  btnCopyJson.addEventListener('click', () => {
    const json = exportAsJSON(tabUrl, annotations);
    navigator.clipboard.writeText(json).then(() => showToast());
  });

  // Side panel
  btnSidePanel.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'OPEN_SIDE_PANEL', data: { tabId } });
  });

  // Clear all
  btnClear.addEventListener('click', () => {
    if (annotations.length === 0) return;
    if (!confirm('确定清除当前页面所有标注？')) return;
    chrome.runtime.sendMessage({ type: 'CLEAR_ANNOTATIONS', data: { url: tabUrl, tabId } }, () => {
      chrome.tabs.sendMessage(tabId, { type: 'CLEAR_PAGE_ANNOTATIONS' }).catch(() => {});
      annotations = [];
      renderList();
    });
  });
});
