// Request microphone permission
// This runs inside an iframe injected by the content script
// Chrome will show: "WebTalk AI wants to use your microphone"

async function requestMicrophonePermission(): Promise<void> {
  try {
    console.log('[PermissionIframe] Requesting microphone permission...');

    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });

    // Permission granted - stop the stream immediately
    stream.getTracks().forEach(track => track.stop());

    console.log('[PermissionIframe] Microphone permission granted');

    // Notify parent (content script) of success
    window.parent.postMessage({ type: 'WEBTALK_PERMISSION_GRANTED' }, '*');

  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    console.error('[PermissionIframe] Microphone permission denied:', message);

    // Notify parent of failure
    window.parent.postMessage({
      type: 'WEBTALK_PERMISSION_DENIED',
      error: message
    }, '*');
  }
}

// Auto-request when iframe loads
requestMicrophonePermission();
