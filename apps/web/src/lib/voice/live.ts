/**
 * Live words while the person speaks (ADR-121), from the phone browser's own speech-to-text: Chrome on Android,
 * Safari on iPhone. It costs Bukzora nothing and shows the words as they are said. The browser's maker turns the
 * sound into words (Google on Android, Apple on iPhone), usually over the network; Bukzora gets only the words.
 *
 * Browsers stop listening after a short silence. While the person has not paused or stopped, listening starts again
 * by itself, so a busy shop can keep talking between customers.
 */

type Alternative = { transcript: string };
type Result = { isFinal: boolean; 0: Alternative; length: number };
type ResultEvent = { resultIndex: number; results: { length: number; [index: number]: Result } };
type Recognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: ResultEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
};
type RecognitionClass = new () => Recognition;

function recognitionClass(): RecognitionClass | null {
  if (typeof window === "undefined") return null;
  const found = (window as unknown as { SpeechRecognition?: RecognitionClass; webkitSpeechRecognition?: RecognitionClass }).SpeechRecognition ?? (window as unknown as { webkitSpeechRecognition?: RecognitionClass }).webkitSpeechRecognition;
  return found ?? null;
}

/** Whether this browser can show words live. */
export function liveSupported() {
  return recognitionClass() !== null;
}

/** Why listening stopped for good: the microphone was refused, or the browser can't reach its speech service. */
export type LiveProblem = "microphone" | "network" | "unavailable";

export type LiveEvents = {
  /** Words the browser is sure of. Each call is new words, to add to what was said. */
  onFinal: (words: string) => void;
  /** Words it is still working out; replaced by the next call, cleared with "" once they are final. */
  onInterim: (words: string) => void;
  onProblem: (problem: LiveProblem) => void;
};

/** English as spoken in Nigeria first, as traders here speak it; the browser falls back to its own English. */
export const LIVE_LANGUAGE = "en-NG";

export class LiveListener {
  private recognition: Recognition | null = null;
  private wanted = false;
  private ended: (() => void) | null = null;

  constructor(private readonly events: LiveEvents) {}

  /** Starts listening, or listens again after a pause. */
  start() {
    const Class = recognitionClass();
    if (!Class) {
      this.events.onProblem("unavailable");
      return;
    }
    this.wanted = true;
    if (this.recognition) return;
    const recognition = new Class();
    recognition.lang = LIVE_LANGUAGE;
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;
    recognition.onresult = (event) => {
      let interim = "";
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const result = event.results[index];
        if (!result) continue;
        const words = result[0]?.transcript ?? "";
        if (result.isFinal) {
          if (words.trim()) this.events.onFinal(words.trim());
        } else interim += words;
      }
      this.events.onInterim(interim.trim());
    };
    recognition.onerror = (event) => {
      // "no-speech" and "aborted" are a quiet moment or our own stop: listening simply goes on, or ends.
      if (event.error === "not-allowed" || event.error === "service-not-allowed") {
        this.wanted = false;
        this.events.onProblem("microphone");
      } else if (event.error === "network") {
        this.wanted = false;
        this.events.onProblem("network");
      } else if (event.error === "language-not-supported" && recognition.lang === LIVE_LANGUAGE) {
        recognition.lang = typeof navigator !== "undefined" && navigator.language.startsWith("en") ? navigator.language : "en-US";
      }
    };
    recognition.onend = () => {
      this.recognition = null;
      this.events.onInterim("");
      if (this.wanted) {
        // The browser stopped after a silence: listen again, as the person has not paused.
        window.setTimeout(() => {
          if (this.wanted) this.start();
        }, 150);
        return;
      }
      this.ended?.();
      this.ended = null;
    };
    this.recognition = recognition;
    try {
      recognition.start();
    } catch {
      this.recognition = null;
      this.wanted = false;
      this.events.onProblem("unavailable");
    }
  }

  /** Stops listening and waits for the last words the browser was still working out. */
  pause(): Promise<void> {
    this.wanted = false;
    const recognition = this.recognition;
    if (!recognition) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = window.setTimeout(() => {
        // A browser that never says it ended: stop waiting.
        this.ended = null;
        this.recognition = null;
        resolve();
      }, 2500);
      this.ended = () => {
        window.clearTimeout(timer);
        resolve();
      };
      recognition.stop();
    });
  }

  /** Stops at once, keeping nothing more. */
  cancel() {
    this.wanted = false;
    this.ended = null;
    this.recognition?.abort();
    this.recognition = null;
  }
}
