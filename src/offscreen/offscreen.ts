// Offscreen Document - Audio I/O and Gemini WebSocket connection
// This document runs in the background and handles:
// - Microphone capture (16kHz PCM mono)
// - Audio playback (24kHz from Gemini) with proper buffering
// - Gemini Live API WebSocket connection
//
// Audio buffering strategy based on:
// https://github.com/AnelMusic/Gemini_Audio_Streaming_Buffermanagement

import { GeminiLiveClient, GeminiSessionConfig } from '../lib/gemini-client';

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
let audioProcessor: ScriptProcessorNode | null = null;
let geminiClient: GeminiLiveClient | null = null;
let isCapturing = false;

// Improved playback state with precise scheduling
let audioBuffer: Float32Array = new Float32Array(0);  // Accumulated samples
let chunksReceived = 0;
let isPlaying = false;
let nextScheduledTime = 0;
let playbackStarted = false;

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
          clearPlaybackBuffer();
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
  if (audioProcessor) {
    audioProcessor.disconnect();
    audioProcessor = null;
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
  audioBuffer = new Float32Array(0);
  chunksReceived = 0;
  isPlaying = false;
  playbackStarted = false;
  nextScheduledTime = 0;
}

/**
 * Start capturing audio from the microphone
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
    const source = captureContext.createMediaStreamSource(mediaStream);

    // Use ScriptProcessorNode for raw PCM access
    // Note: ScriptProcessorNode is deprecated but still works
    // AudioWorklet would be better but requires more setup
    const bufferSize = 4096;
    audioProcessor = captureContext.createScriptProcessor(bufferSize, 1, 1);

    audioProcessor.onaudioprocess = (event) => {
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

    source.connect(audioProcessor);
    audioProcessor.connect(captureContext.destination);

    isCapturing = true;
    console.log('[Offscreen] Microphone capture started');

  } catch (error) {
    const message = error instanceof Error ? error.message : 'Microphone access denied';
    console.error('[Offscreen] Microphone capture failed:', message);
    throw new Error(`Microphone access failed: ${message}`);
  }
}

/**
 * Convert Float32Array audio to 16-bit PCM ArrayBuffer
 */
function convertToPCM16(float32Array: Float32Array): ArrayBuffer {
  const buffer = new ArrayBuffer(float32Array.length * 2);
  const view = new DataView(buffer);

  for (let i = 0; i < float32Array.length; i++) {
    // Clamp to [-1, 1] and convert to 16-bit signed integer
    const sample = Math.max(-1, Math.min(1, float32Array[i]));
    const int16 = sample < 0 ? sample * 0x8000 : sample * 0x7FFF;
    view.setInt16(i * 2, int16, true); // Little-endian
  }

  return buffer;
}

/**
 * Queue audio data for playback with buffering
 * Based on: https://github.com/AnelMusic/Gemini_Audio_Streaming_Buffermanagement
 */
function queueAudioForPlayback(pcmData: ArrayBuffer): void {
  if (!playbackContext) return;

  // Convert 16-bit PCM to Float32
  const newSamples = decodePCM16ToFloat32(pcmData);

  // Append to buffer (reuse array when possible to reduce GC)
  const combinedBuffer = new Float32Array(audioBuffer.length + newSamples.length);
  combinedBuffer.set(audioBuffer);
  combinedBuffer.set(newSamples, audioBuffer.length);
  audioBuffer = combinedBuffer;

  chunksReceived++;

  // Calculate level for visualizer
  const level = calculateAudioLevel(newSamples);
  notifyServiceWorker({
    type: 'AUDIO_LEVEL',
    level,
    direction: 'output'
  });

  // Check if we have enough buffer to start playback
  if (!playbackStarted && chunksReceived >= MIN_CHUNKS_BEFORE_PLAY && audioBuffer.length >= MIN_BUFFER_SAMPLES) {
    console.log('[Offscreen] Buffer threshold reached, starting playback');
    playbackStarted = true;
    schedulePlayback();
  } else if (playbackStarted && !isPlaying) {
    // Continue scheduling if we have data
    schedulePlayback();
  }
}

/**
 * Convert 16-bit PCM to Float32Array
 */
function decodePCM16ToFloat32(pcmData: ArrayBuffer): Float32Array {
  const view = new DataView(pcmData);
  const numSamples = pcmData.byteLength / 2;
  const float32 = new Float32Array(numSamples);

  for (let i = 0; i < numSamples; i++) {
    const int16 = view.getInt16(i * 2, true); // Little-endian
    float32[i] = int16 / 0x8000; // Convert to float [-1, 1]
  }

  return float32;
}

/**
 * Schedule audio playback with precise timing for gapless audio
 * Based on Web Audio API best practices for continuous streaming
 */
function schedulePlayback(): void {
  if (!playbackContext || audioBuffer.length === 0) {
    isPlaying = false;
    if (playbackStarted && audioBuffer.length === 0) {
      notifyServiceWorker({ type: 'PLAYBACK_ENDED' });
      playbackStarted = false;
    }
    return;
  }

  isPlaying = true;

  // Calculate chunk size - play in ~100ms chunks for responsive visualization
  const chunkSamples = Math.min(audioBuffer.length, Math.floor(PLAYBACK_SAMPLE_RATE * 0.1));

  if (chunkSamples === 0) {
    isPlaying = false;
    return;
  }

  // Extract chunk from buffer
  const chunkData = audioBuffer.slice(0, chunkSamples);
  audioBuffer = audioBuffer.slice(chunkSamples);

  // Create AudioBuffer for this chunk
  const audioBufferNode = playbackContext.createBuffer(1, chunkSamples, PLAYBACK_SAMPLE_RATE);
  audioBufferNode.getChannelData(0).set(chunkData);

  // Create source node
  const source = playbackContext.createBufferSource();
  source.buffer = audioBufferNode;
  source.connect(playbackContext.destination);

  // Schedule precisely for gapless playback
  const currentTime = playbackContext.currentTime;
  const startTime = Math.max(currentTime, nextScheduledTime);

  source.start(startTime);

  // Calculate when this chunk ends
  const chunkDuration = chunkSamples / PLAYBACK_SAMPLE_RATE;
  nextScheduledTime = startTime + chunkDuration;

  // Schedule next chunk slightly before this one ends
  const scheduleAhead = chunkDuration * 0.8; // Schedule at 80% of chunk duration
  setTimeout(() => {
    if (isPlaying) {
      schedulePlayback();
    }
  }, scheduleAhead * 1000);
}

/**
 * Calculate audio level (RMS) for visualizer
 */
function calculateAudioLevel(samples: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    sum += samples[i] * samples[i];
  }
  const rms = Math.sqrt(sum / samples.length);
  // Normalize to 0-1 range with some amplification
  return Math.min(1, rms * 3);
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
