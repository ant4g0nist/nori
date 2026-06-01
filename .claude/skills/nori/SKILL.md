---
name: nori
description: Convert a PDF or page images into faithful Markdown using your own vision. Renders PDF pages to images with a bundled macOS-native script, then you read each page and transcribe it — preserving headings, tables, fenced code, and LaTeX math, and rendering diagrams/flowcharts as ASCII art. Use when the user wants to turn a PDF or images into markdown, transcribe/OCR a document, or extract a paper's or slide deck's contents as text.
argument-hint: "<file.pdf | image... | dir/> [-o out.md] [-w 4] [-p 1-5] [--scale 2.0]"
allowed-tools: Read, Write, Bash(osascript -l JavaScript *), Bash(mktemp *)
---

# nori — PDF / images → Markdown

Convert documents to faithful markdown by **seeing** each page, not extracting text.
You do the conversion yourself with your own vision — there is no external AI engine and
no `claude-agent-sdk` involved. The only bundled helper is a macOS-native PDF rasterizer.

## Workflow

### 1. Parse the request

From the arguments, identify:
- **Input**: a single `.pdf`, one or more image files, or a directory of page images
  (`.png .jpg .jpeg .webp .gif .bmp .tiff`).
- **Output path** (`-o/--output`): default is `<name>.md` next to a PDF input, or
  `<name>.md` in the cwd for image input.
- **Page subset** (`-p/--pages`): e.g. `3`, `1-5`, `3,7,10-15` (1-based).
- **Scale** (`--scale`, default `2.0`): raise to `3.0` for dense or small-font pages.
- **Workers** (`-w/--workers`, default `4`): how many subagents transcribe pages at once.

### 2. Get page images

**If the input is a PDF**, rasterize it with the bundled renderer (macOS PDFKit, no deps):

```bash
WORK=$(mktemp -d "${TMPDIR:-/tmp}/nori.XXXXXX")
osascript -l JavaScript "${CLAUDE_SKILL_DIR}/scripts/render_pdf.js" "<pdf_path>" "$WORK" <scale>
```

It writes `$WORK/page_0001.png`, `page_0002.png`, … and prints the page count. These are
the images you'll read.

**If the input is images or a directory**, use those files directly (sort a directory's
entries by name). No rendering needed.

Rendering is sequential but fast (native PDFKit) — it is not the bottleneck.

### 3. Transcribe the pages (parallelize this)

Each page is one vision pass, so this is the slow part. The `-w/--workers` value (default
`4`) sets how many subagents transcribe pages **concurrently** — the native equivalent of
nori's `-w` flag.

- **Small inputs (≤ ~4 pages) or `-w 1`:** read the page images yourself in order and
  write each page's markdown to `$WORK/md_<NNNN>.md` (zero-padded, e.g. `md_0001.md`).
- **Otherwise, fan the pages out to subagents:**
  1. Split the pages into batches of ~4 pages each (keeps every subagent's context small),
     giving `ceil(pages / 4)` batches.
  2. Run the batches `-w` at a time. For each wave, **emit exactly `-w` Agent tool calls
     in a single message** (use the `general-purpose` agent type) — emitting fewer wastes
     the workers the user asked for, and one call per message runs serially and ignores
     `-w` entirely. Wait for the wave to finish, then send the next wave of `-w` calls.
     Only the final wave may have fewer than `-w` calls (when batches run out).

     > Worked example — 51 pages, `-w 4`: 13 batches of ~4 pages → 4 waves. Wave 1 is a
     > single message containing **4** Agent calls (pages 1-4, 5-8, 9-12, 13-16); wave 2
     > is the next 4, and so on. If you find yourself sending 2 calls when `-w` is 4, stop
     > and send 4.
  3. Give each subagent: the exact PNG paths for its batch, the conversion rules below,
     and an instruction to **Write** each page's markdown to `$WORK/md_<NNNN>.md`. Tell it
     to read only those images and write only those files — no exploring, no other output.

Keep `-w` to a sane ceiling (~8); beyond that you mostly just risk rate limits. Either way
you end up with one `md_<NNNN>.md` per page in `$WORK`, keeping the main context lean
regardless of document size.

**Conversion rules (per page):**
- Convert all text content faithfully to markdown.
- For diagrams, charts, flowcharts, or figures: reproduce them as **ASCII art inside a
  fenced code block**, preserving structure, labels, arrows, and relationships as
  faithfully as possible. If ASCII art genuinely can't capture it, fall back to a detailed
  description in a blockquote.
- For tables: reproduce as markdown tables.
- For code snippets: use fenced code blocks with the appropriate language.
- For math: use LaTeX within `$...$` or `$$...$$`.
- Maintain the document's logical structure (headings, lists, paragraphs).
- Output only the page's markdown — no preamble or commentary.

### 4. Assemble and write

Concatenate the per-page files in page order, separated by `\n\n---\n\n`. Because the
page numbers are zero-padded, `cat "$WORK"/md_*.md` already yields them in order — but
join with the `---` separator between pages. Write the result to the output path, report
it to the user, and remove `$WORK` when done.

## Notes

- **macOS only** — the renderer uses native PDFKit via JXA (`osascript`).
- Renders at `scale × 72dpi` (2.0 → ~144dpi). Bump `--scale` if text is too small to read
  cleanly; lower it for very large documents to save tokens.
- If a page can't be read or is blocked, insert `<!-- page N: could not transcribe -->`
  and continue rather than aborting the whole document.
- The renderer (`scripts/render_pdf.js`) is self-contained; you can run it standalone to
  inspect output before transcribing.
