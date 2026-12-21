# ADR-119: Faster voice reads

## Status

Accepted on 21 Dec 2026. Builds on ADR-018 (AI capture), ADR-033 (voice through Bukzora AI), ADR-093 (cost monitoring) and ADR-094 (Flash-Lite). The first two steps of the owner's plan; step 3 (reading while recording) follows once the timings below have been looked at.

## Context

The owner found voice reads for sales and stock too slow, and asked for at most 6 seconds after Stop, whatever the length of the recording.

Before this change, all of the time came after Stop:

- **Upload.** The recording was sent at the browser's default rate (often 32 kbps or more), packed as base64 text inside JSON, a third larger again. A 3-minute note was about 1 MB.
- **A sleeping server.** Staging kept no API instance running, so the first read after a quiet spell waited for one to start.
- **Thinking.** `vertex_thinking` was unset, so Flash-Lite used its own default, which may think before answering.
- **A full transcript.** Every voice read also wrote out everything said, translated to English. The longer the note, the longer this took, before the answer could end.
- **Nothing shown early.** The phone waited for the whole answer.

Nobody had measured where the seconds went.

## Decision

### Settings (Terraform, staging)

- `vertex_thinking = "minimal"`. Reading sales and stock lines needs no long thought. My Books voice records use the same setting.
- `api_min_instances = 1`. One API instance stays warm. On request-based billing an idle minimum instance costs about $0.0000025 a vCPU-second and the same a GiB-second: about $10 a month for 1 vCPU and 512 MiB.
- Both take effect at the next `terraform apply` and can be undone the same way.

### Smaller recordings

- Recordings are one channel, at 16 kbps Opus on Android and 24 kbps AAC on iPhones (`CAPTURE_VOICE_BITS`). Speech stays clear. A 3-minute note is about 360 KB on Android and 540 KB on iPhones.
- A recording made in Bukzora goes to `POST /api/v1/captures/voice?target=…&note=…` as raw bytes, with its type in `Content-Type`.
  - It allows at most 4 MB (`CAPTURE_VOICE_MAX_BYTES`) and only the voice types of ADR-033.
  - It needs the same permissions, daily limit and checks as before, because it is read by the same code.
  - Photos, scans and voice notes forwarded from other apps still use the JSON route.

### Shorter answers

- Only a sale spoken at the counter (`cart`) asks for what was said, because the phone reads those words again (ADR-033).
- Every other read leaves `transcript` empty and answers sooner. "What we heard" no longer shows under lists and jobs; the rows are what the person checks.

### Rows as they are read

- With `Accept: application/x-ndjson`, both capture routes answer one JSON object a line:
  - `rows`, as each row is read;
  - then `done`, with the whole result;
  - or `error`.
- The model is asked for `rows` first (`propertyOrdering`), and its answer is streamed (`generateContentStream`).
- `RowStream` picks complete row objects out of the text as it arrives. Each row is checked by the same `sanitize` as the whole answer, so what is shown early is exactly what is kept.
- Anything refused before the model is asked (signed out, no permission, a bad recording, the daily limit) is still an ordinary error answer. A failure after the stream began is its last line.
- On the phone, `readCapture` reads the lines.
  - Review tables (sales, products, stock, deliveries, statements) add rows as they arrive and say "Reading… N rows so far".
  - A sale at the counter and a job still take the whole result at once; they are short.
  - An answer in plain JSON, from an older server, still works.

### Timings

- Each read keeps, in its `capture.drafted` audit entry and in the API's log, only sizes and times, never content:
  - `uploadMs`: from the request arriving to its body having been read;
  - `firstRowMs`: from asking the model to the first row;
  - `modelMs`;
  - `serverMs`.
- The model's time is also metered with each AI read (`server_ms` of `cost_usage_daily`, which does not change what a read costs).
- The Costs page shows "s a read". Days before this change have no time, so a range that includes them shows a lower average.

## Consequences

- After Stop, the wait is the upload of a recording about half the old size, plus a read that thinks less, writes less and shows its first rows early. Reads should no longer wait for a server to start.
- The wait still grows with the length of the recording. Reading pieces while the person is still speaking (step 3) is what would make it the same for any length; the timings decide whether it is needed.
- The 90-second limit of ADR-018 is unchanged.
- Tests: `capture-stream.test.ts` (raw recordings, streamed rows equal the kept rows, checks before the stream, daily limit, timings in the audit), `row-stream.test.ts`, the Vertex model test, and `capture.e2e.ts` through the new route.
