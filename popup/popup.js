// Visual Feedback — Popup Script
document.addEventListener('DOMContentLoaded', async () => {
  const btnToggle = document.getElementById('btnToggle');
  const status = document.getElementById('status');
  const statusText = document.getElementById('statusText');
  const count = document.getElementById('annotationCount');
  const btnCopyMd = document.getElementById('btnCopyMd');
  const btnCopyJson = document.getElementById('btnCopyJson');
  const btnClear = document.getElementById('btnClear');
  const copyFeedback = document.getElementById('copyFeedback');

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const tabId = tab.id;
  const tabUrl = tab.url;

  let isActive = false;

  // Get current state
  chrome.runtime.sendMessage({ type: 'GET_STATE', data: { tabId } }, (res) => {
    isActive = res?.active || false;
    updateUI();
  });

  // Load annotations
  function refreshAnnotations() {
    chrome.runtime.sendMessage({ type: 'GET_ANNOTATIONS', data: { url: tabUrl } }, (res) => {
      const annotations = res?.annotations || [];
      count.textContent = annotations.length;
      const hasAnnotations = annotations.length > 0;
      btnCopyMd.disabled = !hasAnnotations;
      btnCopyJson.disabled = !hasAnnotations;
      btnClear.disabled = !hasAnnotations;
    });
  }
  refreshAnnotations();

  function updateUI() {
    if (isActive) {
      status.classList.add('active');
      statusText.textContent = '✅ 标注中 — 去页面点击元素';
      btnToggle.textContent = '⏹ 停止标注';
      btnToggle.className = 'btn btn-stop';
    } else {
      status.classList.remove('active');
      statusText.textContent = '未激活';
      btnToggle.textContent = '🖱 开始标注';
      btnToggle.className = 'btn btn-start';
    }
  }

  // Toggle button — the main action
  btnToggle.addEventListener('click', () => {
    isActive = !isActive;
    chrome.runtime.sendMessage({ type: 'SET_STATE', data: { tabId, active: isActive } });
    updateUI();
    if (isActive) {
      // Close popup so user can interact with page
      setTimeout(() => window.close(), 300);
    }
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

  // Clear
  btnClear.addEventListener('click', () => {
    if (!confirm('确定要清除所有注解吗？')) return;
    chrome.runtime.sendMessage({ type: 'CLEAR_ANNOTATIONS', data: { url: tabUrl, tabId } }, () => {
      // Tell content script to clear its local array + pins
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
