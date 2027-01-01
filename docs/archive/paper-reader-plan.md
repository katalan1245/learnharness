# Paper reader (iPhone and PC)

Status: **owner's answers in (2026-12-18), awaiting approval of this plan.** Nothing is built.

## Goal

Read papers inside LearnHarness, on the iPhone and the PC, and turn what you read into
lessons: ask about a passage, highlight and annotate it, and pick up on the other device
at the same page.

## Decisions (owner, 2026-12-18)

- **First version:** the reader, "Ask about this", citation jumps, and last-page sync.
  Adding a paper from an arXiv or PDF link comes next, in its own round.
- **Opening a paper:** from the PDF chip in a lesson, and from a **Papers list** of all your
  PDFs across sessions.
- **Highlights and notes:** in the first version. One highlight color (yellow). Any
  highlight can carry an optional note.
- **"Ask about this"** always goes to the lesson the paper belongs to.
- **The teacher** can read your highlights and notes when it is relevant, through a tool.
  They are not added to every turn.
- **Cloud mode only** (your setup). In the local, offline mode the PDF chip stays as it is
  today.

## What exists today

- In cloud mode, an attached PDF is uploaded to the server (`/data/data/uploads/…`) and
  appears in the message as a file chip. The chip only shows the name; it opens nothing.
- `pdfjs-dist` is already a dependency; the PDF reader sub-agent uses it on the server.
- The PDF reader sub-agent's brief cites pages as "(p. N)".

## What gets built

1. **Serving the file:** `GET /api/papers/file?path=…` streams a PDF. It is signed-in only,
   limited to the uploads folder, and only for `.pdf` files.
2. **Reader screen:**
   - pages rendered in the browser with pdf.js, with a text layer so text can be selected;
   - scroll through pages, pinch or buttons to zoom, a page number you can tap to jump;
   - **iPhone upright:** a full-screen sheet with a close button;
   - **iPhone sideways:** the reader takes the media dock's place on the left, the lesson on
     the right;
   - **PC:** the right-hand panel, beside the lesson.
3. **Opening it:**
   - a PDF file chip in a lesson becomes tappable ("Open");
   - a **Papers list** of every PDF attached in any session, newest first, with its lesson's
     name. On the phone it is a "Papers" switch at the top of the Sessions tab; on the PC
     it is an entry in the sidebar.
4. **Selecting text** shows a small bar:
   - **Ask:** opens the paper's lesson with the passage quoted and the page number, ready to
     send (you can add to it first);
   - **Explain simpler:** the same, with a ready-made "explain this more simply" request;
   - **Highlight:** saves the selection as a yellow highlight;
   - **Note:** a highlight with a note, typed in a small sheet.
   Tapping an existing highlight shows its note, with Edit and Delete.
5. **Citation jumps:** "(p. N)" in a PDF brief, and the "read N pages" line, become links
   that open the reader at that page.
6. **Saved on the server, per paper** (`/data/data/papers/<id>.json`): last page,
   highlights (page, text, position) and notes. The phone and the PC both read and write it,
   so each opens where the other left off.
7. **Teacher tool `paper_notes`:** returns your highlights and notes for a paper attached to
   the lesson, with page numbers. The teacher's instructions say when to use it, for
   example when you ask about "what I highlighted".

## Testing

- Unit tests:
  - the file route refuses anything outside uploads, non-PDF files, and requests that are
    not signed in;
  - saving and reading highlights, notes and last page;
  - turning "(p. N)" into links;
  - the `paper_notes` tool.
- Playwright on iPhone sizes (upright and sideways) and on the desktop, with a sample PDF:
  - open from a chip and from the Papers list;
  - zoom and jump to a page;
  - select text: Ask, Highlight, Note;
  - a citation jump;
  - reopen on the last page.
- On your iPhone after deploy:
  - text selection with the iOS handles;
  - pinch-zoom;
  - the Home Screen app.

## Not included

- Adding a paper from an arXiv or PDF link (next round).
- Scanned-PDF text recognition (OCR); EPUB and other formats.
- Offline reading; the local (non-cloud) mode.
- Several highlight colors.
