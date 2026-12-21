/**
 * Reads rows out of the model's JSON answer while it is still being written (ADR-119). The answer is
 * `{"rows":[{…},{…}],"warnings":[…],"transcript":"…"}`, with rows first. Each time more text arrives, every row
 * object that is now complete is returned once. The text is untrusted: a row that does not parse is skipped here and
 * judged again, with everything else, when the whole answer has come.
 */
export class RowStream {
  private position = 0;
  private started = false;
  private finished = false;
  private depth = 0;
  private inString = false;
  private escaped = false;
  private rowStart = -1;

  /** `text` is the whole answer so far; only what is new since the last call is scanned. */
  feed(text: string): unknown[] {
    const rows: unknown[] = [];
    if (this.finished) return rows;
    if (!this.started) {
      const key = /"rows"\s*:\s*\[/.exec(text);
      if (!key) return rows;
      this.started = true;
      this.position = key.index + key[0].length;
    }
    for (; this.position < text.length; this.position += 1) {
      const char = text[this.position];
      if (this.inString) {
        if (this.escaped) this.escaped = false;
        else if (char === "\\") this.escaped = true;
        else if (char === '"') this.inString = false;
        continue;
      }
      if (char === '"') this.inString = true;
      else if (char === "{" || char === "[") {
        if (this.depth === 0 && char === "{") this.rowStart = this.position;
        this.depth += 1;
      } else if (char === "}" || char === "]") {
        if (this.depth === 0) {
          // The end of the rows array.
          this.finished = true;
          this.position += 1;
          return rows;
        }
        this.depth -= 1;
        if (this.depth === 0 && char === "}" && this.rowStart >= 0) {
          try {
            rows.push(JSON.parse(text.slice(this.rowStart, this.position + 1)));
          } catch {
            // Left for the check of the whole answer.
          }
          this.rowStart = -1;
        }
      }
    }
    return rows;
  }
}
