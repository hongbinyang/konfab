# Copy a code block

**Status:** built, 2026-12-14.

The lead wants to copy the content of a code block in a message with one click.

## What the lead sees

- Every fenced code block (three backticks) shows a small **Copy** button in its top-right corner. Inline code (`like this`) has none: it is short enough to select.
- The button is always visible, faint until the block is hovered or the button has focus, so it also works without a mouse and on touch screens.
- After a click the button reads **Copied** for 2 seconds. If copying fails, a line under the block says **Couldn't copy. Select the code and copy it.** It is visible text, not a tooltip, so it works with a keyboard and on touch screens, and it names no platform's shortcut.
- It is a real `<button type="button">` with the label "Copy code", reachable with Tab. A status that screen readers announce gives the result.

## Where

`RichText` renders every Markdown text in the page, so the button appears wherever a code block is shown: room messages, the activity timeline, the message editor's preview, and skill previews in the library. All of them benefit; there is no reason to treat skills differently.

## Rendering

`RichText` already replaces `table` and `a` for react-markdown. It also replaces `pre`:

```tsx
pre: (props) => <CodeBlock {...withoutNode(props)} />;
```

`CodeBlock` renders `<div class="code-block">` holding the original `<pre>` and the button. The button sits outside the `<pre>`, so it never becomes part of the code's text, its scrolling or its selection. The message's own text and formatting are unchanged.

## What is copied

The text of the block's `<code>` element at the moment of the click (`textContent`), with the one trailing newline that Markdown adds to every fenced block removed. Blank lines the writer left at the end of the block stay. Nothing else is changed: indentation, blank lines, tabs, Unicode and characters such as `<`, `&` and backticks are copied as they are. Each block copies only its own text.

## Clipboard

- `navigator.clipboard.writeText`. Konfab's page is served from `127.0.0.1`, which browsers treat as secure, so the clipboard is available there; a click is the user gesture it needs.
- If `navigator.clipboard` is missing (an insecure origin, an old browser) or `writeText` rejects (permission refused, the page not focused), the line under the block says how to copy by hand. Konfab doesn't fall back to `document.execCommand("copy")`: it is deprecated, and selecting the text by hand works everywhere.
- Nothing is sent anywhere: the text goes only to the system clipboard.

## Tests

- Component (`tests/web/rich-text.test.tsx`): each block has its own button; clicking copies exactly that block's text (multi-line, special characters, without the trailing newline) with a stubbed clipboard; **Copied** shows and then returns to **Copy**; a missing or rejecting clipboard shows **Couldn't copy**; inline code has no button.
- Browser (`tests/e2e`): in a room, a posted message with two code blocks; clicking the second copies its text, read back from the clipboard with permission granted to the test browser.
