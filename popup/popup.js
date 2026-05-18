// Visual Feedback — Popup Script
document.addEventListener('DOMContentLoaded', async () => {
  const toggle = document.getElementById('toggleActive');
  const status = document.getElementById('status');
  const count = document.getElementById('annotationCount');
  const btnCopyMd = document.getElementById('btnCopyMd');
  const btnCopyJson = document.getElementById('btnCopyJson');
  const btnSidePanel = document.getElementById('btnSidePanel');
  const btnClear = document.getElementById('btnClear');
  const copyFeedback = document.getElementById('copyFeedback');

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const tabId = tab.id;
  const tabUrl = tab.url;

  // Get current state
  chrome.runtime.sendMessage({ type: 'GET_STATE', data: { tabId } }, (res) => {
    const isActive = res?.active || false;
    toggle.checked = isActive;
    updateStatus(isActive);
  });

  // Load annotations
  function loadAnnotations() {
    chrome.runtime.sendMessage({ type: 'GET_ANNOTATIONS', data: { url: tabUrl } }, (res) => {
      const annotations = res?.annotations || [];
      count.textContent = annotations.length;
      const hasAnnotations = annotations.length > 0;
      btnCopyMd.disabled = !hasAnnotations;
      btnCopyJson.disabled = !hasAnnotations;
      btnClear.disabled = !hasAnnotations;
    });
  }
  loadAnnotations();

  function updateStatus(isActive) {
    if (isActive) {
      status.classList.add('active');
      status.innerHTML = `<span class="count" id="annotationCount">${count.textContent}</span>✅ 已激活 — 去页面标注吧`;
    } else {
      status.classList.remove('active');
      status.innerHTML = `<span class="count" id="annotationCount">${count.textContent}</span>未激活`;
    }
  }

  // Toggle
  toggle.addEventListener('change', () => {
    const isActive = toggle.checked;
    chrome.runtime.sendMessage({ type: 'SET_STATE', data: { tabId, active: isActive } });
    updateStatus(isActive);
  });

  // Copy as Markdown
  btnCopyMd.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'GET_ANNOTATIONS', data: { url: tabUrl } }, (res) => {
      const annotations = res?.annotations || [];
      const md = exportAsMarkdown(tabUrl, annotations);
      navigator.clipboard.writeText(md).then(() => showCopyFeedback());
    });
  });

  // Copy as JSON
  btnCopyJson.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'GET_ANNOTATIONS', data: { url: tabUrl } }, (res) => {
      const annotations = res?.annotations || [];
      const json = exportAsJSON(tabUrl, annotations);
      navigator.clipboard.writeText(json).then(() => showCopyFeedback());
    });
  });

  // Open side panel
  btnSidePanel.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'OPEN_SIDE_PANEL', data: { tabId } });
  });

  // Clear
  btnClear.addEventListener('click', () => {
    if (!confirm('确定要清除所有注解吗？')) return;
    chrome.runtime.sendMessage({ type: 'CLEAR_ANNOTATIONS', data: { url: tabUrl, tabId } }, () => {
      chrome.tabs.sendMessage(tabId, { type: 'CLEAR_PAGE_ANNOTATIONS' }).catch(() => {});
      count.textContent = '0';
      btnCopyMd.disabled = true;
      btnCopyJson.disabled = true;
      btnClear.disabled = true;
    });
  });

  function showCopyFeedback() {
    copyFeedback.style.display = 'block';
    setTimeout(() => { copyFeedback.style.display = 'none'; }, 2000);
  }
});
