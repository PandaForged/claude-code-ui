/**
 * Claude Code — Section 508 / WCAG 2.1 AA Compliant Chat Interface
 * app.js — State management, API streaming, UI logic, focus management
 */

'use strict';

/* ============================================================
   1. STATE
   ============================================================ */
const state = {
  conversations: [],      // [{ id, title, messages: [{role, content, ts}] }]
  activeConvId: null,
  settings: {
    apiKey: '',
    model: 'claude-sonnet-4-6',
    systemPrompt: '',
    temperature: 1,
    maxTokens: 8192,
  },
  theme: 'auto',          // 'auto' | 'light' | 'dark' | 'high-contrast'
  fontSize: 'normal',     // 'normal' | 'large' | 'x-large'
  isStreaming: false,
  pendingDeleteId: null,  // conversation id awaiting delete confirmation
  _dialogTriggers: {},    // dialogId → triggering element (for focus return)
  _abortController: null, // for cancelling fetch
};

/* ============================================================
   2. PERSISTENCE
   ============================================================ */
const STORAGE_KEY = 'claude-code-state';

function saveState() {
  try {
    const toSave = {
      conversations: state.conversations,
      activeConvId: state.activeConvId,
      settings: state.settings,
      theme: state.theme,
      fontSize: state.fontSize,
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(toSave));
  } catch (e) {
    console.warn('Failed to save state:', e);
  }
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const saved = JSON.parse(raw);
    Object.assign(state, {
      conversations: saved.conversations || [],
      activeConvId: saved.activeConvId || null,
      settings: { ...state.settings, ...(saved.settings || {}) },
      theme: saved.theme || 'auto',
      fontSize: saved.fontSize || 'normal',
    });
  } catch (e) {
    console.warn('Failed to load state:', e);
  }
}

/* ============================================================
   3. DOM REFERENCES
   ============================================================ */
const dom = {};

function cacheDom() {
  dom.body              = document.body;
  dom.appShell          = document.querySelector('.app-shell');
  dom.sidebar           = document.getElementById('sidebar');
  dom.sidebarToggle     = document.getElementById('sidebar-toggle');
  dom.newChatBtn        = document.getElementById('new-chat-btn');
  dom.conversationList  = document.getElementById('conversation-list');
  dom.settingsBtn       = document.getElementById('settings-btn');
  dom.convTitle         = document.getElementById('conversation-title');
  dom.themeToggle       = document.getElementById('theme-toggle');
  dom.contrastToggle    = document.getElementById('contrast-toggle');
  dom.fontSizeSelect    = document.getElementById('font-size-select');
  dom.exportBtn         = document.getElementById('export-btn');
  dom.shortcutsBtn      = document.getElementById('shortcuts-btn');
  dom.emptyState        = document.getElementById('empty-state');
  dom.chatLog           = document.getElementById('chat-log');
  dom.typingIndicator   = document.getElementById('typing-indicator');
  dom.errorRegion       = document.getElementById('error-region');
  dom.chatForm          = document.getElementById('chat-form');
  dom.messageInput      = document.getElementById('message-input');
  dom.sendBtn           = document.getElementById('send-btn');
  dom.stopBtn           = document.getElementById('stop-btn');
  dom.announcer         = document.getElementById('aria-announcer');
  // Settings dialog
  dom.settingsDialog    = document.getElementById('settings-dialog');
  dom.apiKeyInput       = document.getElementById('api-key-input');
  dom.apiKeyToggle      = document.getElementById('api-key-toggle');
  dom.modelSelect       = document.getElementById('model-select');
  dom.systemPromptInput = document.getElementById('system-prompt-input');
  dom.temperatureInput  = document.getElementById('temperature-input');
  dom.temperatureDisplay= document.getElementById('temperature-display');
  dom.maxTokensInput    = document.getElementById('max-tokens-input');
  dom.settingsSaveBtn   = document.getElementById('settings-save-btn');
  // Other dialogs
  dom.shortcutsDialog   = document.getElementById('shortcuts-dialog');
  dom.confirmDeleteDialog = document.getElementById('confirm-delete-dialog');
  dom.confirmDeleteCancel = document.getElementById('confirm-delete-cancel');
  dom.confirmDeleteConfirm= document.getElementById('confirm-delete-confirm');
}

/* ============================================================
   4. ARIA ANNOUNCER
   ============================================================ */
function announce(text, priority) {
  // Use assertive for errors, polite for info
  dom.announcer.setAttribute('aria-live', priority === 'assertive' ? 'assertive' : 'polite');
  dom.announcer.textContent = '';
  // Small timeout forces re-announcement if same text
  setTimeout(() => { dom.announcer.textContent = text; }, 50);
}

/* ============================================================
   5. THEME MANAGEMENT
   ============================================================ */
const THEMES = ['light', 'dark', 'high-contrast'];
const THEME_CLASSES = { light: 'theme-light', dark: 'theme-dark', 'high-contrast': 'theme-high-contrast' };
const THEME_LABELS  = { light: 'Light', dark: 'Dark', 'high-contrast': 'High Contrast' };

function applyTheme(theme) {
  dom.body.removeAttribute('data-theme-override');
  THEMES.forEach(t => dom.body.classList.remove(THEME_CLASSES[t]));

  if (theme === 'auto') {
    // Let CSS media queries handle it
  } else {
    dom.body.setAttribute('data-theme-override', theme);
    dom.body.classList.add(THEME_CLASSES[theme]);
  }

  // Update contrast toggle aria-pressed
  const isHC = theme === 'high-contrast';
  dom.contrastToggle.setAttribute('aria-pressed', String(isHC));

  // Update theme button label
  const label = theme === 'auto' ? 'System default' : THEME_LABELS[theme];
  dom.themeToggle.setAttribute('aria-label', `Toggle theme (currently: ${label})`);
}

function setTheme(theme) {
  state.theme = theme;
  applyTheme(theme);
  saveState();
  const label = theme === 'auto' ? 'system default' : THEME_LABELS[theme];
  announce(`Theme changed to ${label}`);
}

function cycleTheme() {
  const order = ['light', 'dark', 'high-contrast', 'auto'];
  const current = state.theme;
  const idx = order.indexOf(current);
  const next = order[(idx + 1) % order.length];
  setTheme(next);
}

function toggleHighContrast() {
  const next = state.theme === 'high-contrast' ? 'auto' : 'high-contrast';
  setTheme(next);
}

/* ============================================================
   6. FONT SIZE MANAGEMENT
   ============================================================ */
const FONT_SIZES = ['normal', 'large', 'x-large'];
const FONT_SIZE_LABELS = { normal: 'Normal', large: 'Large', 'x-large': 'Extra large' };

function setFontSize(size) {
  state.fontSize = size;
  dom.body.setAttribute('data-font-size', size);
  dom.fontSizeSelect.value = size;
  saveState();
  announce(`Font size changed to ${FONT_SIZE_LABELS[size]}`);
}

function cycleFontSize() {
  const idx = FONT_SIZES.indexOf(state.fontSize);
  const next = FONT_SIZES[(idx + 1) % FONT_SIZES.length];
  setFontSize(next);
}

/* ============================================================
   7. SIDEBAR MANAGEMENT
   ============================================================ */
let _sidebarOverlay = null;

function isMobile() {
  return window.matchMedia('(max-width: 768px)').matches;
}

function sidebarIsOpen() {
  return isMobile()
    ? dom.appShell.classList.contains('sidebar-open')
    : !dom.appShell.classList.contains('sidebar-collapsed');
}

function openSidebar() {
  if (isMobile()) {
    dom.appShell.classList.add('sidebar-open');
    dom.sidebarToggle.setAttribute('aria-expanded', 'true');
    if (_sidebarOverlay) _sidebarOverlay.style.display = 'block';
  } else {
    dom.appShell.classList.remove('sidebar-collapsed');
    dom.sidebarToggle.setAttribute('aria-expanded', 'true');
  }
}

function closeSidebar() {
  if (isMobile()) {
    dom.appShell.classList.remove('sidebar-open');
    dom.sidebarToggle.setAttribute('aria-expanded', 'false');
    if (_sidebarOverlay) _sidebarOverlay.style.display = 'none';
  } else {
    dom.appShell.classList.add('sidebar-collapsed');
    dom.sidebarToggle.setAttribute('aria-expanded', 'false');
  }
}

function toggleSidebar() {
  sidebarIsOpen() ? closeSidebar() : openSidebar();
}

function setupSidebarOverlay() {
  _sidebarOverlay = document.createElement('div');
  _sidebarOverlay.className = 'sidebar-overlay';
  _sidebarOverlay.setAttribute('aria-hidden', 'true');
  _sidebarOverlay.style.display = 'none';
  _sidebarOverlay.addEventListener('click', closeSidebar);
  document.body.appendChild(_sidebarOverlay);
}

/* ============================================================
   8. FOCUS MANAGEMENT
   ============================================================ */
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function getFocusableElements(container) {
  return [...container.querySelectorAll(FOCUSABLE)].filter(el => !el.closest('[hidden]') && !el.closest('[aria-hidden="true"]'));
}

function trapFocus(dialog, e) {
  const focusable = getFocusableElements(dialog);
  if (!focusable.length) return;
  const first = focusable[0];
  const last  = focusable[focusable.length - 1];

  if (e.key === 'Tab') {
    if (e.shiftKey) {
      if (document.activeElement === first) {
        e.preventDefault();
        last.focus();
      }
    } else {
      if (document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  }
}

function openDialog(id, triggerEl) {
  const dialog = document.getElementById(id);
  if (!dialog) return;
  state._dialogTriggers[id] = triggerEl || document.activeElement;

  // Populate settings before showing
  if (id === 'settings-dialog') populateSettingsForm();

  dialog.showModal();

  // Focus first focusable element
  const focusable = getFocusableElements(dialog);
  if (focusable.length) {
    // Small delay for dialog animation
    setTimeout(() => focusable[0].focus(), 50);
  }

  // Focus trap
  const trapHandler = (e) => trapFocus(dialog, e);
  dialog._trapHandler = trapHandler;
  dialog.addEventListener('keydown', trapHandler);
}

function closeDialog(id) {
  const dialog = document.getElementById(id);
  if (!dialog) return;
  if (dialog._trapHandler) {
    dialog.removeEventListener('keydown', dialog._trapHandler);
    delete dialog._trapHandler;
  }
  dialog.close();

  // Return focus to trigger
  const trigger = state._dialogTriggers[id];
  if (trigger && trigger.isConnected) {
    trigger.focus();
  }
  delete state._dialogTriggers[id];
}

/* ============================================================
   9. CONVERSATION MANAGEMENT
   ============================================================ */
function generateId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

function createConversation() {
  const conv = {
    id: generateId(),
    title: 'New Conversation',
    messages: [],
  };
  state.conversations.unshift(conv);
  state.activeConvId = conv.id;
  saveState();
  renderConversationList();
  renderMessages();
  updateConversationTitle();
  // Focus textarea
  dom.messageInput.focus();
  announce('New conversation started');
  // Close sidebar on mobile
  if (isMobile()) closeSidebar();
}

function switchConversation(id) {
  if (state.isStreaming) cancelStream();
  state.activeConvId = id;
  saveState();
  renderConversationList();
  renderMessages();
  updateConversationTitle();
  dom.messageInput.focus();
  if (isMobile()) closeSidebar();
}

function getActiveConversation() {
  return state.conversations.find(c => c.id === state.activeConvId) || null;
}

function updateConversationTitle() {
  const conv = getActiveConversation();
  const title = conv ? conv.title : 'Claude Code';
  dom.convTitle.textContent = title;
  document.title = conv ? `${title} — Claude Code` : 'Claude Code';
}

function autoTitleConversation(conv, firstUserMessage) {
  // Generate title from first message (truncate at 50 chars)
  const title = firstUserMessage.trim().replace(/\s+/g, ' ').slice(0, 50);
  conv.title = title.length < firstUserMessage.trim().length ? title + '…' : title;
  saveState();
  renderConversationList();
  updateConversationTitle();
}

function requestDeleteConversation(id) {
  state.pendingDeleteId = id;
  openDialog('confirm-delete-dialog', document.activeElement);
}

function confirmDeleteConversation() {
  const id = state.pendingDeleteId;
  if (!id) return;
  closeDialog('confirm-delete-dialog');

  state.conversations = state.conversations.filter(c => c.id !== id);
  if (state.activeConvId === id) {
    state.activeConvId = state.conversations[0]?.id || null;
  }
  state.pendingDeleteId = null;
  saveState();
  renderConversationList();
  renderMessages();
  updateConversationTitle();
  announce('Conversation deleted');
}

/* ============================================================
   10. RENDER — CONVERSATION LIST
   ============================================================ */
function renderConversationList() {
  const list = dom.conversationList;
  list.innerHTML = '';

  if (!state.conversations.length) {
    const empty = document.createElement('li');
    empty.className = 'sr-only';
    empty.textContent = 'No conversations yet. Start a new chat.';
    list.appendChild(empty);
    return;
  }

  state.conversations.forEach(conv => {
    const li = document.createElement('li');
    li.className = 'conversation-item';
    li.setAttribute('role', 'listitem');

    const isCurrent = conv.id === state.activeConvId;
    if (isCurrent) li.setAttribute('aria-current', 'true');

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'conversation-item__btn';
    btn.textContent = conv.title;
    btn.setAttribute('aria-label', `Switch to conversation: ${conv.title}`);
    btn.addEventListener('click', () => switchConversation(conv.id));

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'conversation-item__delete';
    delBtn.setAttribute('aria-label', `Delete conversation: ${conv.title}`);
    delBtn.innerHTML = `<svg aria-hidden="true" focusable="false" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path><path d="M10 11v6"></path><path d="M14 11v6"></path><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"></path></svg>`;
    delBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      requestDeleteConversation(conv.id);
    });

    li.appendChild(btn);
    li.appendChild(delBtn);
    list.appendChild(li);
  });
}

/* ============================================================
   11. RENDER — MESSAGES
   ============================================================ */
function renderMessages() {
  const conv = getActiveConversation();

  if (!conv || !conv.messages.length) {
    dom.chatLog.innerHTML = '';
    dom.chatLog.hidden = true;
    dom.emptyState.hidden = false;
    dom.emptyState.removeAttribute('aria-hidden');
    return;
  }

  dom.emptyState.hidden = true;
  dom.emptyState.setAttribute('aria-hidden', 'true');
  dom.chatLog.hidden = false;
  dom.chatLog.innerHTML = '';

  conv.messages.forEach(msg => {
    const el = createMessageElement(msg);
    dom.chatLog.appendChild(el);
  });

  scrollToBottom();
}

function createMessageElement(msg) {
  const article = document.createElement('article');
  article.className = `message message--${msg.role}`;
  article.setAttribute('aria-label', `${msg.role === 'user' ? 'User' : 'Assistant'} message`);

  // Avatar
  const avatar = document.createElement('div');
  avatar.className = 'message__avatar';
  avatar.setAttribute('aria-hidden', 'true');
  avatar.textContent = msg.role === 'user' ? 'U' : 'A';

  // Body
  const body = document.createElement('div');
  body.className = 'message__body';

  const bubble = document.createElement('div');
  bubble.className = 'message__bubble';

  if (msg.role === 'assistant') {
    renderMarkdown(bubble, msg.content);
  } else {
    // User messages: plain text with newlines preserved
    bubble.textContent = msg.content;
    bubble.style.whiteSpace = 'pre-wrap';
  }

  const time = document.createElement('time');
  time.className = 'message__time';
  time.setAttribute('aria-label', `Sent at ${formatTime(msg.ts)}`);
  time.textContent = formatTime(msg.ts);

  body.appendChild(bubble);
  body.appendChild(time);
  article.appendChild(avatar);
  article.appendChild(body);

  return article;
}

function formatTime(ts) {
  if (!ts) return '';
  try {
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

function scrollToBottom(smooth) {
  dom.chatLog.scrollTo({
    top: dom.chatLog.scrollHeight,
    behavior: smooth === false ? 'instant' : 'smooth',
  });
}

/* ============================================================
   12. MARKDOWN RENDERING
   ============================================================ */
function configureMarked() {
  // marked v9+ removed headerIds/mangle; use marked.use() for extensions
  marked.setOptions({
    gfm: true,
    breaks: true,
  });
}

function renderMarkdown(el, content) {
  let rawHtml;
  try {
    rawHtml = marked.parse(content || '');
  } catch {
    rawHtml = `<p>${escapeHtml(content || '')}</p>`;
  }

  const safeHtml = DOMPurify.sanitize(rawHtml, {
    USE_PROFILES: { html: true },
    ADD_TAGS: ['pre', 'code'],
  });

  el.innerHTML = safeHtml;

  // Add copy buttons and language labels to code blocks
  el.querySelectorAll('pre').forEach(pre => addCodeBlockHeader(pre));

  // Prism syntax highlighting
  if (typeof Prism !== 'undefined') {
    try {
      Prism.highlightAllUnder(el);
    } catch (e) {
      // non-fatal
    }
  }
}

function addCodeBlockHeader(pre) {
  const code = pre.querySelector('code');
  if (!code) return;

  // Detect language from class (e.g., "language-javascript")
  let lang = '';
  const match = code.className.match(/language-(\S+)/);
  if (match) lang = match[1];

  // Wrap in header
  const header = document.createElement('div');
  header.className = 'code-block__header';

  const langLabel = document.createElement('span');
  langLabel.className = 'code-block__lang';
  langLabel.textContent = lang;
  langLabel.setAttribute('aria-hidden', 'true');

  const copyBtn = document.createElement('button');
  copyBtn.type = 'button';
  copyBtn.className = 'copy-code-btn';
  copyBtn.setAttribute('aria-label', 'Copy code to clipboard');
  copyBtn.textContent = 'Copy';
  copyBtn.addEventListener('click', () => {
    copyToClipboard(code.textContent || '', copyBtn);
  });

  header.appendChild(langLabel);
  header.appendChild(copyBtn);
  pre.insertBefore(header, pre.firstChild);
}

function escapeHtml(text) {
  const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' };
  return text.replace(/[&<>"']/g, m => map[m]);
}

/* ============================================================
   13. CLIPBOARD
   ============================================================ */
async function copyToClipboard(text, btn) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      // Fallback: textarea + execCommand
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }

    if (btn) {
      const orig = btn.getAttribute('aria-label');
      btn.setAttribute('aria-label', 'Copied to clipboard');
      btn.setAttribute('data-copied', 'true');
      btn.textContent = 'Copied!';
      setTimeout(() => {
        btn.setAttribute('aria-label', orig || 'Copy code to clipboard');
        btn.removeAttribute('data-copied');
        btn.textContent = 'Copy';
      }, 2000);
    }
    announce('Code copied to clipboard');
  } catch {
    announce('Failed to copy to clipboard', 'assertive');
  }
}

/* ============================================================
   14. STREAMING — CLAUDE API
   ============================================================ */
async function sendMessage(userText) {
  if (state.isStreaming) return;
  if (!state.settings.apiKey) {
    showError('API key required. Open Settings (Ctrl+,) to add your Anthropic API key.');
    openDialog('settings-dialog', dom.sendBtn);
    return;
  }
  if (!userText.trim()) return;

  // Ensure active conversation
  if (!state.activeConvId) createConversation();
  const conv = getActiveConversation();
  if (!conv) return;

  // Show messages area
  dom.emptyState.hidden = true;
  dom.emptyState.setAttribute('aria-hidden', 'true');
  dom.chatLog.hidden = false;

  // Add user message
  const userMsg = { role: 'user', content: userText.trim(), ts: Date.now() };
  conv.messages.push(userMsg);

  // Auto-title on first message
  if (conv.messages.length === 1) {
    autoTitleConversation(conv, userText);
  }

  saveState();

  // Render user message immediately
  const userEl = createMessageElement(userMsg);
  dom.chatLog.appendChild(userEl);
  scrollToBottom();

  // Add placeholder assistant message
  const assistantMsg = { role: 'assistant', content: '', ts: Date.now() };
  conv.messages.push(assistantMsg);

  // Create assistant bubble (streaming)
  const assistantEl = document.createElement('article');
  assistantEl.className = 'message message--assistant';
  assistantEl.setAttribute('aria-label', 'Assistant message');

  const avatar = document.createElement('div');
  avatar.className = 'message__avatar';
  avatar.setAttribute('aria-hidden', 'true');
  avatar.textContent = 'A';

  const body = document.createElement('div');
  body.className = 'message__body';

  const bubble = document.createElement('div');
  bubble.className = 'message__bubble';

  // Streaming cursor
  const cursor = document.createElement('span');
  cursor.className = 'streaming-cursor';
  cursor.setAttribute('aria-hidden', 'true');
  bubble.appendChild(cursor);

  body.appendChild(bubble);
  assistantEl.appendChild(avatar);
  assistantEl.appendChild(body);
  dom.chatLog.appendChild(assistantEl);
  scrollToBottom();

  // UI state: streaming
  setStreamingState(true);

  // Build messages array for API (exclude empty assistant placeholder)
  const apiMessages = conv.messages
    .slice(0, -1) // exclude the placeholder we just added
    .map(m => ({ role: m.role, content: m.content }));

  let accumulatedText = '';
  let updateQueued = false;
  let renderTimeout = null;

  function scheduleRender() {
    if (updateQueued) return;
    updateQueued = true;
    // Throttle DOM updates to ~60fps
    renderTimeout = setTimeout(() => {
      updateQueued = false;
      renderStreamingBubble(bubble, accumulatedText);
      scrollToBottom();
    }, 16);
  }

  try {
    state._abortController = new AbortController();

    const body_payload = {
      model: state.settings.model,
      max_tokens: state.settings.maxTokens || 8192,
      messages: apiMessages,
      stream: true,
    };

    if (state.settings.systemPrompt && state.settings.systemPrompt.trim()) {
      body_payload.system = state.settings.systemPrompt.trim();
    }

    if (typeof state.settings.temperature === 'number') {
      body_payload.temperature = state.settings.temperature;
    }

    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': state.settings.apiKey,
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify(body_payload),
      signal: state._abortController.signal,
    });

    if (!response.ok) {
      const errData = await response.json().catch(() => ({}));
      const errMsg = errData?.error?.message || `HTTP ${response.status}: ${response.statusText}`;
      throw new Error(errMsg);
    }

    // Read SSE stream
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop(); // keep incomplete line

      for (const line of lines) {
        if (!line.startsWith('data: ')) continue;
        const data = line.slice(6).trim();
        if (data === '[DONE]') continue;

        try {
          const event = JSON.parse(data);
          if (event.type === 'content_block_delta' && event.delta?.type === 'text_delta') {
            accumulatedText += event.delta.text;
            scheduleRender();
          } else if (event.type === 'message_stop') {
            break;
          } else if (event.type === 'error') {
            throw new Error(event.error?.message || 'Stream error');
          }
        } catch (parseErr) {
          // Skip malformed events
        }
      }
    }

    // Final render without cursor
    if (renderTimeout) clearTimeout(renderTimeout);
    renderMarkdown(bubble, accumulatedText);
    scrollToBottom();

    // Persist final message
    assistantMsg.content = accumulatedText;
    assistantMsg.ts = Date.now();
    saveState();

    announce('Response complete');

  } catch (err) {
    if (renderTimeout) clearTimeout(renderTimeout);

    if (err.name === 'AbortError') {
      // User cancelled — keep partial text
      if (accumulatedText.trim()) {
        renderMarkdown(bubble, accumulatedText + '\n\n*[Response cancelled]*');
        assistantMsg.content = accumulatedText + '\n\n*[Response cancelled]*';
      } else {
        // Remove empty assistant message
        conv.messages = conv.messages.filter(m => m !== assistantMsg);
        assistantEl.remove();
      }
      saveState();
      announce('Response cancelled');
    } else {
      // Network/API error
      if (accumulatedText.trim()) {
        renderMarkdown(bubble, accumulatedText);
        assistantMsg.content = accumulatedText;
        saveState();
      } else {
        conv.messages = conv.messages.filter(m => m !== assistantMsg);
        assistantEl.remove();
      }
      showError(`Error: ${err.message}`);
    }
  } finally {
    setStreamingState(false);
    state._abortController = null;
  }
}

function renderStreamingBubble(bubble, text) {
  // Render markdown for streaming content, then re-add cursor
  const cursor = bubble.querySelector('.streaming-cursor');
  if (cursor) cursor.remove();

  if (text) {
    try {
      const rawHtml = marked.parse(text);
      const safeHtml = DOMPurify.sanitize(rawHtml, { USE_PROFILES: { html: true } });
      bubble.innerHTML = safeHtml;
    } catch {
      bubble.textContent = text;
    }
  }

  // Re-append cursor
  const newCursor = document.createElement('span');
  newCursor.className = 'streaming-cursor';
  newCursor.setAttribute('aria-hidden', 'true');
  bubble.appendChild(newCursor);
}

function setStreamingState(streaming) {
  state.isStreaming = streaming;

  dom.sendBtn.hidden = streaming;
  dom.stopBtn.hidden = !streaming;
  dom.messageInput.disabled = streaming;
  dom.sendBtn.disabled = streaming;

  if (streaming) {
    dom.typingIndicator.setAttribute('aria-hidden', 'false');
    dom.typingIndicator.removeAttribute('hidden');
  } else {
    dom.typingIndicator.setAttribute('aria-hidden', 'true');
    dom.typingIndicator.hidden = true;
  }
}

function cancelStream() {
  if (state._abortController) {
    state._abortController.abort();
  }
}

/* ============================================================
   15. ERROR HANDLING
   ============================================================ */
function showError(message) {
  const alert = document.createElement('div');
  alert.className = 'error-alert';
  alert.setAttribute('role', 'alert');
  alert.setAttribute('aria-live', 'assertive');
  alert.setAttribute('tabindex', '-1');

  const icon = document.createElement('span');
  icon.className = 'error-alert__icon';
  icon.setAttribute('aria-hidden', 'true');
  icon.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line></svg>`;

  const text = document.createElement('span');
  text.textContent = message;

  const dismiss = document.createElement('button');
  dismiss.type = 'button';
  dismiss.className = 'error-alert__dismiss';
  dismiss.setAttribute('aria-label', 'Dismiss error');
  dismiss.innerHTML = `<svg aria-hidden="true" focusable="false" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>`;
  dismiss.addEventListener('click', () => alert.remove());

  alert.appendChild(icon);
  alert.appendChild(text);
  alert.appendChild(dismiss);
  dom.errorRegion.appendChild(alert);

  // Auto-dismiss after 8 seconds
  setTimeout(() => { if (alert.isConnected) alert.remove(); }, 8000);

  // Move focus to error
  setTimeout(() => alert.focus(), 50);
  announce(message, 'assertive');
}

/* ============================================================
   16. SETTINGS
   ============================================================ */
function populateSettingsForm() {
  dom.apiKeyInput.value      = state.settings.apiKey || '';
  dom.modelSelect.value      = state.settings.model || 'claude-sonnet-4-6';
  dom.systemPromptInput.value= state.settings.systemPrompt || '';
  dom.temperatureInput.value = state.settings.temperature ?? 1;
  dom.temperatureDisplay.textContent = (state.settings.temperature ?? 1).toFixed(2);
  dom.maxTokensInput.value   = state.settings.maxTokens || 8192;
}

function saveSettings() {
  state.settings.apiKey       = dom.apiKeyInput.value.trim();
  state.settings.model        = dom.modelSelect.value;
  state.settings.systemPrompt = dom.systemPromptInput.value.trim();
  state.settings.temperature  = parseFloat(dom.temperatureInput.value);
  state.settings.maxTokens    = parseInt(dom.maxTokensInput.value, 10) || 8192;
  saveState();
  closeDialog('settings-dialog');
  announce('Settings saved');
}

/* ============================================================
   17. EXPORT
   ============================================================ */
function exportConversation() {
  const conv = getActiveConversation();
  if (!conv || !conv.messages.length) {
    announce('No conversation to export', 'assertive');
    return;
  }

  const lines = [`# ${conv.title}`, `Exported: ${new Date().toLocaleString()}`, ''];

  conv.messages.forEach(msg => {
    const role = msg.role === 'user' ? 'User' : 'Assistant';
    const ts = formatTime(msg.ts);
    lines.push(`## ${role} (${ts})`);
    lines.push('');
    lines.push(msg.content);
    lines.push('');
  });

  const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${conv.title.replace(/[^a-z0-9]/gi, '-').toLowerCase()}-${Date.now()}.txt`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  announce('Conversation exported');
}

/* ============================================================
   18. TEXTAREA AUTO-RESIZE
   ============================================================ */
function autoResizeTextarea(el) {
  el.style.height = 'auto';
  el.style.height = Math.min(el.scrollHeight, 200) + 'px';
}

/* ============================================================
   19. KEYBOARD SHORTCUTS
   ============================================================ */
function handleGlobalKeydown(e) {
  const tag = document.activeElement?.tagName?.toLowerCase();
  const inInput = tag === 'textarea' || tag === 'input';
  const inDialog = !!document.querySelector('dialog[open]');

  // Escape: close dialog or cancel streaming
  if (e.key === 'Escape') {
    if (inDialog) {
      // Find open dialog
      const openDlg = document.querySelector('dialog[open]');
      if (openDlg) closeDialog(openDlg.id);
    } else if (state.isStreaming) {
      cancelStream();
    }
    return;
  }

  // Don't intercept shortcuts inside dialogs (except Escape)
  if (inDialog) return;

  // Ctrl shortcuts
  if (e.ctrlKey && !e.shiftKey && !e.altKey) {
    switch (e.key) {
      case 'Enter':
        if (inInput && document.activeElement === dom.messageInput) {
          e.preventDefault();
          submitMessage();
        }
        return;
      case ',':
        e.preventDefault();
        openDialog('settings-dialog', document.activeElement);
        return;
      case 'n':
      case 'N':
        if (!inInput) {
          e.preventDefault();
          createConversation();
        }
        return;
      case '/':
        e.preventDefault();
        openDialog('shortcuts-dialog', document.activeElement);
        return;
    }
  }

  // Alt shortcuts
  if (e.altKey && !e.ctrlKey && !e.shiftKey) {
    switch (e.key) {
      case 'c':
      case 'C':
        e.preventDefault();
        toggleHighContrast();
        return;
      case 'f':
      case 'F':
        e.preventDefault();
        cycleFontSize();
        return;
    }
  }
}

/* ============================================================
   20. FORM SUBMIT
   ============================================================ */
function submitMessage() {
  const text = dom.messageInput.value;
  if (!text.trim() || state.isStreaming) return;
  dom.messageInput.value = '';
  autoResizeTextarea(dom.messageInput);
  sendMessage(text);
}

/* ============================================================
   21. EVENT BINDING
   ============================================================ */
function bindEvents() {
  // Global keyboard
  document.addEventListener('keydown', handleGlobalKeydown);

  // Sidebar toggle
  dom.sidebarToggle.addEventListener('click', toggleSidebar);

  // New chat
  dom.newChatBtn.addEventListener('click', createConversation);

  // Settings open
  dom.settingsBtn.addEventListener('click', () => openDialog('settings-dialog', dom.settingsBtn));

  // Theme toggle (cycles light→dark→hc→auto)
  dom.themeToggle.addEventListener('click', cycleTheme);

  // High contrast toggle
  dom.contrastToggle.addEventListener('click', toggleHighContrast);

  // Font size select
  dom.fontSizeSelect.addEventListener('change', () => setFontSize(dom.fontSizeSelect.value));

  // Export
  dom.exportBtn.addEventListener('click', exportConversation);

  // Keyboard shortcuts dialog
  dom.shortcutsBtn.addEventListener('click', () => openDialog('shortcuts-dialog', dom.shortcutsBtn));

  // Chat form submit
  dom.chatForm.addEventListener('submit', (e) => {
    e.preventDefault();
    submitMessage();
  });

  // Textarea: Ctrl+Enter to send, auto-resize
  dom.messageInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.ctrlKey) {
      e.preventDefault();
      submitMessage();
    }
  });
  dom.messageInput.addEventListener('input', () => autoResizeTextarea(dom.messageInput));

  // Stop streaming
  dom.stopBtn.addEventListener('click', cancelStream);

  // Settings save
  dom.settingsSaveBtn.addEventListener('click', saveSettings);

  // Temperature range live update
  dom.temperatureInput.addEventListener('input', () => {
    const val = parseFloat(dom.temperatureInput.value).toFixed(2);
    dom.temperatureDisplay.textContent = val;
    dom.temperatureInput.setAttribute('aria-valuenow', val);
  });

  // API key show/hide toggle
  dom.apiKeyToggle.addEventListener('click', () => {
    const isPassword = dom.apiKeyInput.type === 'password';
    dom.apiKeyInput.type = isPassword ? 'text' : 'password';
    dom.apiKeyToggle.setAttribute('aria-pressed', String(isPassword));
    dom.apiKeyToggle.setAttribute('aria-label', isPassword ? 'Hide API key' : 'Show API key');
    // Toggle eye icons
    const eyeShow = dom.apiKeyToggle.querySelector('.eye-show');
    const eyeHide = dom.apiKeyToggle.querySelector('.eye-hide');
    if (eyeShow) eyeShow.style.display = isPassword ? 'none' : '';
    if (eyeHide) eyeHide.style.display = isPassword ? '' : 'none';
  });

  // Generic dialog close via data-close-dialog
  document.addEventListener('click', (e) => {
    const closeBtn = e.target.closest('[data-close-dialog]');
    if (closeBtn) {
      closeDialog(closeBtn.getAttribute('data-close-dialog'));
    }
  });

  // Click on backdrop closes dialog
  document.querySelectorAll('dialog').forEach(dlg => {
    dlg.addEventListener('click', (e) => {
      // Only close if clicking the backdrop (dialog element itself, not content)
      if (e.target === dlg) closeDialog(dlg.id);
    });
  });

  // Confirm delete
  dom.confirmDeleteConfirm.addEventListener('click', confirmDeleteConversation);
  dom.confirmDeleteCancel.addEventListener('click', () => closeDialog('confirm-delete-dialog'));

  // Language grammars are loaded statically via <script> tags (works on file://)

  // Handle viewport resize (sidebar behavior changes)
  const resizeObserver = new ResizeObserver(() => {
    // On wide screens, remove mobile-only sidebar-open class
    if (!isMobile()) {
      dom.appShell.classList.remove('sidebar-open');
      if (_sidebarOverlay) _sidebarOverlay.style.display = 'none';
    }
  });
  resizeObserver.observe(document.body);
}

/* ============================================================
   22. INITIALISATION
   ============================================================ */
function initApp() {
  loadState();
  cacheDom();
  configureMarked();
  setupSidebarOverlay();
  bindEvents();

  // Apply persisted theme & font size
  applyTheme(state.theme);
  dom.body.setAttribute('data-font-size', state.fontSize);
  dom.fontSizeSelect.value = state.fontSize;

  // On mobile: start with sidebar collapsed
  if (isMobile()) {
    closeSidebar();
  } else {
    // Restore sidebar state
    dom.sidebarToggle.setAttribute('aria-expanded', 'true');
  }

  // Ensure active conversation is valid
  if (state.activeConvId && !state.conversations.find(c => c.id === state.activeConvId)) {
    state.activeConvId = state.conversations[0]?.id || null;
  }

  // If no conversations, don't create one yet — let the user start
  if (!state.conversations.length) {
    state.activeConvId = null;
  }

  renderConversationList();
  renderMessages();
  updateConversationTitle();

  // Focus message input
  dom.messageInput.focus();

  // Greet screen readers
  announce('Claude Code loaded. Press Ctrl+, to configure your API key.');

  // Prompt API key if missing
  if (!state.settings.apiKey) {
    // Show subtle hint in empty state rather than forcing a dialog
    const hint = dom.emptyState.querySelector('.empty-state__hint');
    if (hint) {
      hint.innerHTML = 'Press <kbd>Ctrl</kbd>+<kbd>,</kbd> to configure your API key in Settings before chatting.';
    }
  }
}

// Wait for DOM
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initApp);
} else {
  initApp();
}
