/**
 * Sends a photo, scan or voice note to be read, and gives back rows as they are read (ADR-119). A recording goes as
 * it is, not as text inside JSON, so it is a third smaller. The answer comes line by line; an older server that
 * answers with plain JSON still works.
 */
import { CAPTURE_STREAM_TYPE, type CaptureResult, type CaptureStreamEvent, type CaptureTarget } from "@bizora/contracts";
import { api } from "./api";

export type CaptureInput = { target: CaptureTarget; note?: string } & ({ files: { mimeType: string; data: string }[] } | { recording: Blob });
export type CaptureOutcome = { result: CaptureResult } | { error: { code: string | null; message: string | null } };

export async function readCapture(input: CaptureInput, onRows?: (rows: Record<string, string>[]) => void): Promise<CaptureOutcome> {
  const note = input.note?.trim();
  const response =
    "recording" in input
      ? await api(`/api/v1/captures/voice?${new URLSearchParams({ target: input.target, ...(note ? { note } : {}) })}`, {
          method: "POST",
          // Browsers add codec details ("audio/webm;codecs=opus"); the server wants the plain type.
          headers: { "content-type": (input.recording.type || "audio/webm").split(";")[0] as string, accept: CAPTURE_STREAM_TYPE },
          body: input.recording,
        })
      : await api("/api/v1/captures", { method: "POST", headers: { "content-type": "application/json", accept: CAPTURE_STREAM_TYPE }, body: JSON.stringify({ target: input.target, files: input.files, ...(note ? { note } : {}) }) });
  if (!response.ok || !response.body || !(response.headers.get("content-type") ?? "").includes(CAPTURE_STREAM_TYPE)) {
    const payload = await response.json().catch(() => null);
    if (!response.ok) return { error: { code: payload?.error?.code ?? null, message: payload?.error?.message ?? null } };
    return { result: payload.data as CaptureResult };
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (value) buffer += decoder.decode(value, { stream: true });
    let end = buffer.indexOf("\n");
    while (end >= 0) {
      const line = buffer.slice(0, end).trim();
      buffer = buffer.slice(end + 1);
      end = buffer.indexOf("\n");
      if (!line) continue;
      const event = JSON.parse(line) as CaptureStreamEvent;
      if (event.type === "rows") onRows?.(event.rows);
      else if (event.type === "done") return { result: event.data };
      else return { error: { code: event.error.code, message: event.error.message } };
    }
    // The answer stopped before its last line: the network dropped.
    if (done) throw new TypeError("The answer was cut off.");
  }
}
