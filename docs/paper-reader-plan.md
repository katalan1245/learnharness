# Paper reader (iPhone and PC)

Status: **draft, awaiting the owner's answers and approval** (2026-12-18). Nothing is built.

## Goal

Read papers inside LearnHarness, on the iPhone and the PC, and turn what you read into
lessons: ask about a passage, get a picture or demo of a figure, and pick up on the
other device at the same page.

## What exists today

- You can add PDFs to a session's sources (the attach button and drop zone).
- The **PDF reader sub-agent** reads a PDF for the teacher and returns a brief with page
  citations. The learner only sees a "PDF — reading complete" line.
- The **picture maker** can crop and annotate a figure from a PDF page.
- There is **no way to look at the PDF yourself** inside the app.

## Proposal

1. **Reader screen**, opened from a PDF chip (in a lesson or in Sources):
   - pages rendered in the browser with pdf.js (Apache-2.0, works with AGPL);
   - scroll through pages, pinch to zoom (same gestures as the plan view), jump to page;
   - phone upright: full screen; phone sideways: the reader takes the media dock's place
     on the left with the lesson on the right; PC: the right-hand panel.
2. **Ask about this:** select text (or tap a figure) → "Ask", "Explain simpler",
   "Make a picture of this figure". The question goes to the lesson with the page number.
3. **Citations jump:** the PDF reader's page citations ("p. 4") become links that open the
   reader at that page.
4. **Reading position sync:** the last page per paper is saved on the server, so the phone
   and the PC open where you left off.
5. **Add from a link** (arXiv, or any direct PDF URL): the server downloads it into the
   session's sources.

## Questions for the owner

1. Which of the five parts are in the first version? (Recommended: 1, 2, 3, 4; 5 next.)
2. Where should a paper open from: only from lessons, or also a "Papers" list of all your
   PDFs across sessions?
3. Highlights and notes on a paper: in scope now, later, or never?
4. Should "Ask about this" start a new lesson when you are not in one, or always go to the
   lesson the paper belongs to?

## Not included

- Scanned-PDF text recognition (OCR).
- EPUB and other formats.
- Offline reading.
