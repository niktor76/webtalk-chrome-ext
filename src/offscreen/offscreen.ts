// Offscreen Document - Audio I/O and Gemini WebSocket connection
// This document runs in the background and handles:
// - Microphone capture (16kHz PCM mono)
// - Audio playback (24kHz from Gemini) with proper buffering
// - Gemini Live API WebSocket connection
//
// Audio buffering strategy based on:
// https://github.com/AnelMusic/Gemini_Audio_Streaming_Buffermanagement

import { GeminiLiveClient, GeminiSessionConfig } from '../lib/gemini-client';
import {
  convertToPCM16,
  decodePCM16ToFloat32,
  calculateAudioLevel,
  AudioChunkBuffer
} from '../lib/audio-utils';

// Audio configuration
const MICROPHONE_SAMPLE_RATE = 16000; // 16kHz for Gemini input
const PLAYBACK_SAMPLE_RATE = 24000;   // 24kHz from Gemini output

// Buffer settings for smooth playback
// Based on research: buffer ~170ms (4000 samples at 24kHz) before starting
const MIN_BUFFER_SAMPLES = 4000;  // ~170ms at 24kHz
const MIN_CHUNKS_BEFORE_PLAY = 3; // Wait for 3 chunks before starting

// State
let playbackContext: AudioContext | null = null;
let captureContext: AudioContext | null = null;
let mediaStream: MediaStream | null = null;
let scriptProcessor: ScriptProcessorNode | null = null;
let geminiClient: GeminiLiveClient | null = null;
let isCapturing = false;

// Improved playback state with chunk-based buffering (avoids O(N²) reallocation)
const audioBuffer = new AudioChunkBuffer();
let chunksReceived = 0;
let isPlaying = false;
let nextScheduledTime = 0;
let playbackStarted = false;
let schedulerRunning = false;

// Interruption handling - add grace period to prevent echo-triggered interruptions
let lastAudioReceiveTime = 0;
const INTERRUPTION_GRACE_PERIOD_MS = 500; // Ignore interruptions for 500ms after receiving audio

interface ExtractedImage {
  src: string;
  alt: string;
  width?: number;
  height?: number;
  base64?: string;
}

interface SessionConfig {
  apiKey: string;
  pageContent: string;
  pageTitle: string;
  pageUrl: string;
  voiceName?: string;
  modelId?: string;
  images?: ExtractedImage[];
  autoStart?: boolean; // Start with automatic summary (default: true)
}

/**
 * Start a Gemini Live session with audio I/O
 */
async function startSession(config: SessionConfig): Promise<void> {
  console.log('[Offscreen] Starting session for:', config.pageTitle);

  try {
    // Initialize audio contexts with latencyHint for better performance
    // Use 'playback' for lower jitter on output
    playbackContext = new AudioContext({
      sampleRate: PLAYBACK_SAMPLE_RATE,
      latencyHint: 'playback'
    });

    // Resume playback context - required by Chrome's autoplay policy
    // AudioContexts may start in "suspended" state and must be explicitly resumed
    console.log('[Offscreen] Playback AudioContext initial state:', playbackContext.state);
    console.log('[Offscreen] Playback AudioContext sample rate:', playbackContext.sampleRate);
    await playbackContext.resume();
    console.log('[Offscreen] Playback AudioContext after resume:', playbackContext.state);

    // Request microphone permission and start capture
    await startAudioCapture();

    // Connect to Gemini Live API
    // Convert images to GeminiImage format (only include those with base64 data)
    const geminiImages = config.images
      ?.filter(img => img.base64)
      .map(img => ({ base64: img.base64!, alt: img.alt }));

    const geminiConfig: GeminiSessionConfig = {
      apiKey: config.apiKey,
      pageContent: config.pageContent,
      pageTitle: config.pageTitle,
      voiceName: config.voiceName || 'Aoede',
      modelId: config.modelId,
      images: geminiImages,
      autoStart: config.autoStart !== false, // Default to true
    };

    geminiClient = new GeminiLiveClient(geminiConfig);

    // Set up event handlers
    geminiClient.onEvent((event) => {
      switch (event.type) {
        case 'connected':
          notifyServiceWorker({ type: 'SESSION_CONNECTED' });
          break;
        case 'audio':
          if (event.data instanceof ArrayBuffer) {
            queueAudioForPlayback(event.data);
          }
          break;
        case 'transcript':
          notifyServiceWorker({
            type: 'TRANSCRIPT',
            text: event.data as string
          });
          break;
        case 'interrupted':
          // Clear buffer on interruption (user started speaking)
          // BUT: ignore if we're in the grace period (likely echo, not user)
          if (shouldHonorInterruption()) {
            console.log('[Offscreen] Honoring interruption - clearing buffer');
            clearPlaybackBuffer();
          } else {
            console.log('[Offscreen] Ignoring interruption (within grace period)');
          }
          break;
        case 'error':
          notifyServiceWorker({
            type: 'SESSION_ERROR',
            error: event.error
          });
          break;
        case 'closed':
          notifyServiceWorker({ type: 'SESSION_CLOSED' });
          break;
      }
    });

    // Connect to Gemini
    await geminiClient.connect();

  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    console.error('[Offscreen] Session start failed:', message);
    notifyServiceWorker({
      type: 'SESSION_ERROR',
      error: message
    });
    await stopSession();
  }
}

/**
 * Stop the current session and clean up
 */
async function stopSession(): Promise<void> {
  console.log('[Offscreen] Stopping session');

  isCapturing = false;

  // Stop audio capture
  if (scriptProcessor) {
    scriptProcessor.disconnect();
    scriptProcessor = null;
  }

  if (mediaStream) {
    mediaStream.getTracks().forEach(track => track.stop());
    mediaStream = null;
  }

  // Disconnect Gemini
  if (geminiClient) {
    geminiClient.disconnect();
    geminiClient = null;
  }

  // Close audio contexts
  if (captureContext) {
    await captureContext.close();
    captureContext = null;
  }

  if (playbackContext) {
    await playbackContext.close();
    playbackContext = null;
  }

  // Clear playback state
  clearPlaybackBuffer();
}

/**
 * Clear playback buffer (on interruption or stop)
 */
function clearPlaybackBuffer(): void {
  audioBuffer.clear();
  chunksReceived = 0;
  isPlaying = false;
  playbackStarted = false;
  nextScheduledTime = 0;
  schedulerRunning = false;
}

/**
 * Check if we should honor an interruption event
 * Returns false if we're within the grace period after receiving audio
 * This prevents echo-triggered false interruptions
 */
function shouldHonorInterruption(): boolean {
  const timeSinceLastAudio = Date.now() - lastAudioReceiveTime;
  return timeSinceLastAudio > INTERRUPTION_GRACE_PERIOD_MS;
}

/**
 * Start capturing audio from the microphone
 * Note: Uses ScriptProcessorNode (deprecated but stable)
 * TODO: Migrate to AudioWorklet for better performance
 */
async function startAudioCapture(): Promise<void> {
  console.log('[Offscreen] Starting microphone capture at', MICROPHONE_SAMPLE_RATE, 'Hz');

  try {
    // Check permission status first
    const permissionStatus = await navigator.permissions.query({ name: 'microphone' as PermissionName });
    console.log('[Offscreen] Microphone permission status:', permissionStatus.state);

    if (permissionStatus.state === 'denied') {
      throw new Error('Microphone permission denied. Please allow microphone access in Chrome settings.');
    }

    // Request microphone access
    console.log('[Offscreen] Requesting microphone access...');
    mediaStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        sampleRate: MICROPHONE_SAMPLE_RATE,
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true
      }
    });
    console.log('[Offscreen] Microphone access granted');

    // Create separate audio context for capture (16kHz)
    captureContext = new AudioContext({ sampleRate: MICROPHONE_SAMPLE_RATE });

    // Resume capture context - required by Chrome's autoplay policy
    if (captureContext.state === 'suspended') {
      console.log('[Offscreen] Resuming capture AudioContext...');
      await captureContext.resume();
      console.log('[Offscreen] Capture AudioContext state:', captureContext.state);
    }

    const source = captureContext.createMediaStreamSource(mediaStream);

    // Use ScriptProcessorNode for raw PCM access
    // Note: ScriptProcessorNode is deprecated but still works reliably
    const bufferSize = 4096;
    scriptProcessor = captureContext.createScriptProcessor(bufferSize, 1, 1);

    scriptProcessor.onaudioprocess = (event) => {
      if (!isCapturing || !geminiClient) return;

      const inputBuffer = event.inputBuffer.getChannelData(0);

      // Convert Float32Array to 16-bit PCM
      const pcmData = convertToPCM16(inputBuffer);

      // Send to Gemini
      geminiClient.sendAudio(pcmData);

      // Calculate audio level for visualizer
      // Only send input level when NOT playing output (to avoid color flickering)
      if (!isPlaying) {
        const level = calculateAudioLevel(inputBuffer);
        notifyServiceWorker({
          type: 'AUDIO_LEVEL',
          level,
          direction: 'input'
        });
      }
    };

    source.connect(scriptProcessor);
    scriptProcessor.connect(captureContext.destination);

    isCapturing = true;
    console.log('[Offscreen] Microphone capture started');

  } catch (error) {
    const message = error instanceof Error ? error.message : 'Microphone access denied';
    console.error('[Offscreen] Microphone capture failed:', message);
    throw new Error(`Microphone access failed: ${message}`);
  }
}

/**
 * Queue audio data for playback with buffering
 * Based on: https://github.com/AnelMusic/Gemini_Audio_Streaming_Buffermanagement
 *
 * Uses chunk array instead of buffer reallocation to avoid O(N²) copying.
 * Chunks are only flattened when actually scheduling playback.
 */
function queueAudioForPlayback(pcmData: ArrayBuffer): void {
  if (!playbackContext) return;

  // Track when we last received audio (for interruption grace period)
  lastAudioReceiveTime = Date.now();

  // Convert 16-bit PCM to Float32
  const newSamples = decodePCM16ToFloat32(pcmData);

  // Append chunk to buffer (O(1) instead of O(N) copy)
  audioBuffer.push(newSamples);

  chunksReceived++;

  // Calculate level for visualizer
  const level = calculateAudioLevel(newSamples);
  notifyServiceWorker({
    type: 'AUDIO_LEVEL',
    level,
    direction: 'output'
  });

  // Check if we have enough buffer to start playback
  if (!playbackStarted && chunksReceived >= MIN_CHUNKS_BEFORE_PLAY && audioBuffer.totalSamples >= MIN_BUFFER_SAMPLES) {
    console.log('[Offscreen] Buffer threshold reached, starting playback');
    playbackStarted = true;
    startScheduler();
  } else if (playbackStarted && !schedulerRunning) {
    // Restart scheduler if we have data
    startScheduler();
  }
}

/**
 * Start the audio scheduler loop using requestAnimationFrame
 * More precise than setTimeout for smooth audio playback
 */
function startScheduler(): void {
  if (schedulerRunning) return;
  schedulerRunning = true;
  requestAnimationFrame(runScheduler);
}

/**
 * Audio scheduler loop - schedules chunks ahead of playback time
 * Uses Web Audio API timing for gapless audio
 */
function runScheduler(): void {
  if (!playbackContext || !schedulerRunning) {
    schedulerRunning = false;
    return;
  }

  // Ensure AudioContext is running - it can get suspended
  if (playbackContext.state === 'suspended') {
    playbackContext.resume().then(() => {
      console.log('[Offscreen] Playback context resumed during scheduler');
    });
  }

  // Check if we have samples to play
  if (audioBuffer.totalSamples === 0) {
    isPlaying = false;
    schedulerRunning = false;
    if (playbackStarted) {
      notifyServiceWorker({ type: 'PLAYBACK_ENDED' });
      playbackStarted = false;
    }
    return;
  }

  isPlaying = true;

  // Schedule audio ahead by this amount (lookahead buffer)
  const lookahead = 0.1; // 100ms lookahead
  const currentTime = playbackContext.currentTime;

  // One-time diagnostic log when playback starts
  if (nextScheduledTime === 0) {
    console.log('[Offscreen] Starting audio scheduling:', {
      contextState: playbackContext.state,
      currentTime: currentTime,
      bufferedSamples: audioBuffer.totalSamples,
      sampleRate: playbackContext.sampleRate,
      destination: playbackContext.destination ? 'connected' : 'missing'
    });
  }

  // Schedule chunks while we're within the lookahead window
  while (nextScheduledTime < currentTime + lookahead && audioBuffer.totalSamples > 0) {
    // Calculate chunk size - play in ~100ms chunks for responsive visualization
    const chunkSamples = Math.min(audioBuffer.totalSamples, Math.floor(PLAYBACK_SAMPLE_RATE * 0.1));

    if (chunkSamples === 0) break;

    // Extract chunk from buffer
    const chunkData = audioBuffer.extractSamples(chunkSamples);

    // Create AudioBuffer for this chunk
    const audioBufferNode = playbackContext.createBuffer(1, chunkSamples, PLAYBACK_SAMPLE_RATE);
    audioBufferNode.getChannelData(0).set(chunkData);

    // Create source node
    const source = playbackContext.createBufferSource();
    source.buffer = audioBufferNode;
    source.connect(playbackContext.destination);

    // Schedule precisely for gapless playback
    const startTime = Math.max(currentTime, nextScheduledTime);
    source.start(startTime);

    // Calculate when this chunk ends
    const chunkDuration = chunkSamples / PLAYBACK_SAMPLE_RATE;
    nextScheduledTime = startTime + chunkDuration;
  }

  // Continue the scheduler loop
  requestAnimationFrame(runScheduler);
}

/**
 * Notify the service worker of events
 */
function notifyServiceWorker(message: Record<string, unknown>): void {
  chrome.runtime.sendMessage(message).catch(() => {
    // Service worker might not be listening, ignore
  });
}

// Message listener from service worker
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  console.log('[Offscreen] Received message:', message.type);

  switch (message.type) {
    case 'START_SESSION':
      startSession(message.config as SessionConfig)
        .then(() => sendResponse({ success: true }))
        .catch((error: Error) => sendResponse({ success: false, error: error.message }));
      return true; // Async response

    case 'STOP_SESSION':
      stopSession()
        .then(() => sendResponse({ success: true }))
        .catch((error: Error) => sendResponse({ success: false, error: error.message }));
      return true;

    case 'GET_STATUS':
      sendResponse({
        isCapturing,
        isPlaying,
        hasConnection: geminiClient !== null
      });
      return false;

    default:
      sendResponse({ success: false, error: 'Unknown message type' });
      return false;
  }
});

console.log('[Offscreen] Audio handler loaded');
