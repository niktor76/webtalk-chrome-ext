// Settings Page - API key management, voice selection, model selection, and debug tools

const apiKeyInput = document.getElementById('api-key') as HTMLInputElement;
const toggleButton = document.getElementById('toggle-visibility') as HTMLButtonElement;
const saveButton = document.getElementById('save-btn') as HTMLButtonElement;
const startButton = document.getElementById('start-btn') as HTMLButtonElement;
const statusDiv = document.getElementById('status') as HTMLDivElement;
const hasKeySection = document.getElementById('has-key-section') as HTMLDivElement;
const noKeySection = document.getElementById('no-key-section') as HTMLDivElement;
const voiceSelect = document.getElementById('voice-select') as HTMLSelectElement;
const modelSelect = document.getElementById('model-select') as HTMLSelectElement;
const includeImagesCheckbox = document.getElementById('include-images') as HTMLInputElement;
const debugButton = document.getElementById('debug-btn') as HTMLButtonElement;
const changeKeyButton = document.getElementById('change-key-btn') as HTMLButtonElement;

// Load existing settings and show appropriate section
async function initialize(): Promise<void> {
  const result = await chrome.storage.local.get([
    'geminiApiKey',
    'selectedVoice',
    'selectedModel',
    'includeImages'
  ]);

  if (result.geminiApiKey) {
    // API key exists - show start button
    hasKeySection.style.display = 'block';
    noKeySection.style.display = 'none';
    apiKeyInput.value = result.geminiApiKey;

    // Load saved voice preference
    if (result.selectedVoice) {
      voiceSelect.value = result.selectedVoice;
    }

    // Load saved model preference
    if (result.selectedModel && modelSelect) {
      modelSelect.value = result.selectedModel;
    }

    // Load saved include images preference (default: true)
    if (includeImagesCheckbox) {
      includeImagesCheckbox.checked = result.includeImages !== false;
    }
  } else {
    // No API key - show input form
    hasKeySection.style.display = 'none';
    noKeySection.style.display = 'block';
  }

  // Update shortcut text based on platform
  const platformInfo = await chrome.runtime.getPlatformInfo();
  const isMac = platformInfo.os === 'mac';
  const shortcutText = document.querySelector('.shortcut kbd');
  if (shortcutText) {
    shortcutText.textContent = isMac ? 'Cmd+Shift+W' : 'Ctrl+Shift+W';
  }
}

// Toggle password visibility
toggleButton?.addEventListener('click', () => {
  if (apiKeyInput.type === 'password') {
    apiKeyInput.type = 'text';
    toggleButton.textContent = 'Hide';
  } else {
    apiKeyInput.type = 'password';
    toggleButton.textContent = 'Show';
  }
});

// Save API key
saveButton?.addEventListener('click', async () => {
  const apiKey = apiKeyInput.value.trim();

  // Basic validation
  if (!apiKey) {
    showStatus('Please enter an API key', 'error');
    return;
  }

  // Gemini API keys typically start with "AIza"
  if (!apiKey.startsWith('AIza')) {
    showStatus('Invalid API key format. Gemini keys start with "AIza"', 'error');
    return;
  }

  try {
    await chrome.storage.local.set({ geminiApiKey: apiKey });
    showStatus('API key saved!', 'success');

    // Re-initialize to show start button
    setTimeout(() => {
      statusDiv.className = 'status';
      initialize();
    }, 1000);
  } catch (error) {
    showStatus('Failed to save API key', 'error');
    console.error('Save error:', error);
  }
});

// Voice selection - save preference
voiceSelect?.addEventListener('change', async () => {
  const selectedVoice = voiceSelect.value;
  try {
    await chrome.storage.local.set({ selectedVoice });
    console.log('[Settings] Voice changed to:', selectedVoice);
  } catch (error) {
    console.error('[Settings] Failed to save voice preference:', error);
  }
});

// Model selection - save preference
modelSelect?.addEventListener('change', async () => {
  const selectedModel = modelSelect.value;
  try {
    await chrome.storage.local.set({ selectedModel });
    console.log('[Settings] Model changed to:', selectedModel);
  } catch (error) {
    console.error('[Settings] Failed to save model preference:', error);
  }
});

// Include images checkbox - save preference
includeImagesCheckbox?.addEventListener('change', async () => {
  const includeImages = includeImagesCheckbox.checked;
  try {
    await chrome.storage.local.set({ includeImages });
    console.log('[Settings] Include images:', includeImages);
  } catch (error) {
    console.error('[Settings] Failed to save include images preference:', error);
  }
});

// Start button - activate WebTalk on current tab
startButton?.addEventListener('click', async () => {
  try {
    // Get current tab
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

    if (!tab?.id) {
      showStatus('No active tab found', 'error');
      return;
    }

    // Get selected options
    const selectedVoice = voiceSelect.value;
    const selectedModel = modelSelect?.value || 'gemini-2.5-flash-native-audio-preview-12-2025';
    const includeImages = includeImagesCheckbox?.checked !== false;

    // Send message to service worker to start WebTalk
    await chrome.runtime.sendMessage({
      type: 'START_WEBTALK',
      tabId: tab.id,
      voiceName: selectedVoice,
      modelId: selectedModel,
      includeImages: includeImages
    });

    // Close popup
    window.close();
  } catch (error) {
    showStatus('Failed to start WebTalk', 'error');
    console.error('Start error:', error);
  }
});

// Change API key button
changeKeyButton?.addEventListener('click', () => {
  hasKeySection.style.display = 'none';
  noKeySection.style.display = 'block';
});

// Debug button - show extracted page content in page DOM (full-screen)
debugButton?.addEventListener('click', async () => {
  try {
    // Get current tab
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

    if (!tab?.id) {
      showStatus('No active tab found', 'error');
      return;
    }

    // Send message to content script to show debug modal in page DOM
    await chrome.tabs.sendMessage(tab.id, { type: 'SHOW_DEBUG_MODAL' });

    // Close the popup so user can see the full-screen modal
    window.close();
  } catch (error) {
    console.error('Debug modal error:', error);
    showStatus('Content script not loaded. Refresh the page.', 'error');
  }
});

function showStatus(message: string, type: 'success' | 'error'): void {
  statusDiv.textContent = message;
  statusDiv.className = `status ${type}`;

  // Auto-hide success messages
  if (type === 'success') {
    setTimeout(() => {
      statusDiv.className = 'status';
    }, 3000);
  }
}

// Initialize on load
initialize();
