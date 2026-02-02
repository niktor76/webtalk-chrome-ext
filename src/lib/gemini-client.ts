// Gemini Live API Client - Using @google/genai SDK
// Based on: https://ai.google.dev/gemini-api/docs/live?example=mic-stream

import { GoogleGenAI, Modality, type Session, type LiveServerMessage } from '@google/genai';

export interface GeminiImage {
  base64: string;
  alt?: string;
}

export interface GeminiSessionConfig {
  apiKey: string;
  pageContent: string;
  pageTitle: string;
  voiceName?: string;
  modelId?: string;
  images?: GeminiImage[];
  autoStart?: boolean; // Start with automatic summary
}

export type GeminiEventType = 'connected' | 'audio' | 'transcript' | 'error' | 'closed' | 'interrupted';

export interface GeminiEvent {
  type: GeminiEventType;
  data?: ArrayBuffer | string;
  error?: string;
}

export type GeminiEventHandler = (event: GeminiEvent) => void;

// Default model for native audio
const DEFAULT_MODEL_ID = 'gemini-2.5-flash-native-audio-preview-12-2025';

export class GeminiLiveClient {
  private session: Session | null = null;
  private eventHandler: GeminiEventHandler | null = null;
  private isConnected = false;
  private ai: GoogleGenAI;

  constructor(private config: GeminiSessionConfig) {
    this.ai = new GoogleGenAI({ apiKey: config.apiKey });
  }

  /**
   * Connect to Gemini Live API using the SDK
   */
  async connect(): Promise<void> {
    const modelId = this.config.modelId || DEFAULT_MODEL_ID;

    console.log('[GeminiClient] Connecting to Gemini Live API...');
    console.log('[GeminiClient] Model:', modelId);

    const systemPrompt = this.buildSystemPrompt();

    const voiceName = this.config.voiceName || 'Aoede';
    console.log('[GeminiClient] Voice:', voiceName);

    try {
      this.session = await this.ai.live.connect({
        model: modelId,
        config: {
          responseModalities: [Modality.AUDIO],
          systemInstruction: systemPrompt,
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName: voiceName,
              },
            },
          },
        },
        callbacks: {
          onopen: () => {
            console.log('[GeminiClient] Connected to Gemini Live API');
            this.isConnected = true;
            this.emit({ type: 'connected' });
          },
          onmessage: (message: LiveServerMessage) => {
            this.handleMessage(message);
          },
          onerror: (e: ErrorEvent) => {
            console.error('[GeminiClient] Error:', e.message);
            this.emit({ type: 'error', error: e.message || 'Connection error' });
          },
          onclose: (e: CloseEvent) => {
            console.log('[GeminiClient] Connection closed:', e.reason);
            this.isConnected = false;
            this.emit({ type: 'closed' });
          },
        },
      });

      console.log('[GeminiClient] Session established');

      // Send images if available
      if (this.config.images && this.config.images.length > 0) {
        console.log('[GeminiClient] Sending', this.config.images.length, 'images to Gemini...');
        await this.sendImages(this.config.images);
      }

      // Auto-start with summary if enabled
      if (this.config.autoStart !== false) {
        console.log('[GeminiClient] Auto-starting with summary...');
        // Small delay to ensure connection is fully ready
        await new Promise(resolve => setTimeout(resolve, 500));
        this.requestInitialSummary();
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Connection failed';
      console.error('[GeminiClient] Connection failed:', message);
      throw new Error(message);
    }
  }

  /**
   * Send images to Gemini for visual context
   */
  private async sendImages(images: GeminiImage[]): Promise<void> {
    if (!this.session || !this.isConnected) {
      console.warn('[GeminiClient] Cannot send images - not connected');
      return;
    }

    for (let i = 0; i < images.length; i++) {
      const img = images[i];
      try {
        console.log(`[GeminiClient] Sending image ${i + 1}/${images.length}:`, img.alt || 'no alt');

        // Send image using the SDK's sendRealtimeInput method with media
        this.session.sendRealtimeInput({
          media: {
            data: img.base64,
            mimeType: 'image/jpeg',
          },
        });

        // Small delay between images to avoid overwhelming the connection
        if (i < images.length - 1) {
          await new Promise(resolve => setTimeout(resolve, 100));
        }
      } catch (error) {
        console.error(`[GeminiClient] Failed to send image ${i + 1}:`, error);
      }
    }

    console.log('[GeminiClient] All images sent');
  }

  /**
   * Build the system prompt with page content
   */
  private buildSystemPrompt(): string {
    const hasImages = this.config.images && this.config.images.length > 0;
    const imageInfo = hasImages
      ? `\n\nIMAGES:\nYou have been provided with ${this.config.images!.length} image(s) from the article. You can reference and discuss these images when relevant.`
      : '';

    return `You are a helpful AI assistant having a voice conversation about webpage content.

WEBPAGE INFORMATION:
Title: ${this.config.pageTitle}

CONTENT:
${this.config.pageContent}${imageInfo}

INSTRUCTIONS:
- When asked for a summary, provide a concise overview (~30 seconds) of the main points
- Answer questions about the webpage content above
- Be conversational and natural in your responses
- Keep responses concise and to the point
- If asked about something not in the content, say so
- Match the language of the webpage content (if content is German, respond in German; if English, respond in English)
- You can discuss, summarize, explain, or analyze the content${hasImages ? '\n- You can briefly mention key visuals from the images when summarizing' : ''}`;
  }

  /**
   * Send audio data to Gemini using the SDK
   * Audio must be 16-bit PCM, 16kHz, mono
   */
  sendAudio(audioData: ArrayBuffer): void {
    if (!this.session || !this.isConnected) {
      console.warn('[GeminiClient] Cannot send audio - not connected');
      return;
    }

    // Convert ArrayBuffer to base64
    const base64Audio = arrayBufferToBase64(audioData);

    // Send using the SDK's sendRealtimeInput method
    this.session.sendRealtimeInput({
      audio: {
        data: base64Audio,
        mimeType: 'audio/pcm;rate=16000',
      },
    });
  }

  /**
   * Send a text message to Gemini to trigger a response
   * Uses sendClientContent for ordered message delivery
   */
  sendText(text: string): void {
    if (!this.session || !this.isConnected) {
      console.warn('[GeminiClient] Cannot send text - not connected');
      return;
    }

    console.log('[GeminiClient] Sending text:', text.substring(0, 50) + '...');

    // Use sendClientContent for text messages (guarantees message order)
    this.session.sendClientContent({
      turns: [{ role: 'user', parts: [{ text: text }] }],
      turnComplete: true, // Signal that we want a response
    });
  }

  /**
   * Request an initial summary when conversation starts
   */
  private requestInitialSummary(): void {
    const hasImages = this.config.images && this.config.images.length > 0;
    const imageNote = hasImages ? ' You can also briefly mention any key visuals.' : '';

    // Send a text prompt to trigger the AI to start speaking
    this.sendText(
      `Please give me a brief summary of this content in about 30 seconds. ` +
      `Highlight the main points and key takeaways.${imageNote} ` +
      `After the summary, let me know you're ready for questions.`
    );
  }

  /**
   * Handle incoming messages from Gemini
   */
  private handleMessage(message: LiveServerMessage): void {
    // Handle interruption (user started speaking)
    if (message.serverContent?.interrupted) {
      console.log('[GeminiClient] Interrupted');
      this.emit({ type: 'interrupted' });
      return;
    }

    // Handle model turn with audio/text parts
    if (message.serverContent?.modelTurn?.parts) {
      for (const part of message.serverContent.modelTurn.parts) {
        // Audio data
        if (part.inlineData?.data) {
          const audioBuffer = base64ToArrayBuffer(part.inlineData.data);
          this.emit({ type: 'audio', data: audioBuffer });
        }

        // Text transcript
        if (part.text) {
          this.emit({ type: 'transcript', data: part.text });
        }
      }
    }

    // Handle turn complete
    if (message.serverContent?.turnComplete) {
      console.log('[GeminiClient] Turn complete');
    }

    // Handle setup complete
    if (message.setupComplete) {
      console.log('[GeminiClient] Setup complete');
    }
  }

  /**
   * Register event handler
   */
  onEvent(handler: GeminiEventHandler): void {
    this.eventHandler = handler;
  }

  /**
   * Emit event to handler
   */
  private emit(event: GeminiEvent): void {
    if (this.eventHandler) {
      this.eventHandler(event);
    }
  }

  /**
   * Disconnect from Gemini
   */
  disconnect(): void {
    console.log('[GeminiClient] Disconnecting...');
    this.isConnected = false;

    if (this.session) {
      this.session.close();
      this.session = null;
    }
  }
}

/**
 * Convert ArrayBuffer to base64 string
 */
function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

/**
 * Convert base64 string to ArrayBuffer
 */
function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}
