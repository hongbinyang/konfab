// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { codeText, RichText } from "../../web/src/RichText";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const html = (body: string, chat = true) =>
  render(<RichText chat={chat}>{body}</RichText>).container;

describe("message formatting", () => {
  it("renders a pipe table as a table that scrolls instead of widening the page", () => {
    const view = html(
      [
        "| What you see | What it is |",
        "|---|:--:|",
        "| `max_n_episodes=-1` | **all** demos |",
        "| 100% | done |",
      ].join("\n"),
    );
    const table = view.querySelector(".table-scroll > table");
    expect(table).not.toBeNull();
    expect(
      [...table!.querySelectorAll("th")].map((cell) => cell.textContent),
    ).toEqual(["What you see", "What it is"]);
    const rows = table!.querySelectorAll("tbody tr");
    expect(rows).toHaveLength(2);
    expect(rows[0].querySelector("code")?.textContent).toBe(
      "max_n_episodes=-1",
    );
    expect(rows[0].querySelector("strong")?.textContent).toBe("all");
  });

  it("renders bullet, numbered and task lists, strikethrough and quotes", () => {
    const view = html(
      [
        "- one",
        "  - nested",
        "- two",
        "",
        "1. first",
        "2. second",
        "",
        "- [x] done",
        "- [ ] open",
        "",
        "~~old~~ and > not a quote",
        "",
        "> quoted",
      ].join("\n"),
    );
    expect(view.querySelectorAll("ul ul li")).toHaveLength(1);
    expect(view.querySelectorAll("ol li")).toHaveLength(2);
    const boxes = view.querySelectorAll<HTMLInputElement>(
      "li.task-list-item input[type=checkbox]",
    );
    expect([...boxes].map((box) => box.checked)).toEqual([true, false]);
    expect(view.querySelector("del")?.textContent).toBe("old");
    expect(view.querySelector("blockquote")?.textContent?.trim()).toBe(
      "quoted",
    );
  });

  it("keeps single line breaks in chat, as Slack does, but not in documents", () => {
    expect(html("line one\nline two").querySelectorAll("br")).toHaveLength(1);
    expect(html("line one\nline two", false).querySelector("br")).toBeNull();
  });

  it("drops unsafe link targets and keeps mentions as plain text", () => {
    const view = html(
      "@codex see [click](javascript:alert(1)) and [data](data:text/html,x)",
    );
    for (const link of view.querySelectorAll("a"))
      expect(link.getAttribute("href") ?? "").not.toMatch(
        /^(javascript|data):/i,
      );
    expect(view.textContent).toContain("@codex see click and data");
  });

  it("doesn't render raw HTML and opens links in a new tab", () => {
    const view = html(
      '<img src=x onerror="alert(1)"> see https://example.com and [docs](https://example.com/docs)',
    );
    expect(view.querySelector("img")).toBeNull();
    const links = [...view.querySelectorAll("a")];
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "https://example.com",
      "https://example.com/docs",
    ]);
    for (const link of links) {
      expect(link.getAttribute("target")).toBe("_blank");
      expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    }
  });
});

describe("copying a code block", () => {
  const clipboard = (writeText: (text: string) => Promise<void>) =>
    vi.stubGlobal("navigator", { clipboard: { writeText } });
  const click = async (button: HTMLElement) => {
    await act(async () => {
      fireEvent.click(button);
      await Promise.resolve();
    });
  };

  it("gives each block its own button that copies exactly that block", async () => {
    const copied: string[] = [];
    clipboard(async (text) => {
      copied.push(text);
    });
    const first = "const a = 1;\n  indented\ttab";
    const second = 'x < y && z > "w" `tick` é 日本';
    const view = html(
      [
        "Two blocks and `inline`:",
        "```ts",
        first,
        "```",
        "",
        "```",
        second,
        "```",
      ].join("\n"),
    );
    const buttons = screen.getAllByRole("button", { name: "Copy code" });
    expect(buttons).toHaveLength(2);
    expect(view.querySelectorAll("p code")).toHaveLength(1);
    await click(buttons[1]);
    await click(buttons[0]);
    expect(copied).toEqual([second, first]);
    // The button isn't part of the code.
    expect(view.querySelector("pre")?.textContent).not.toContain("Copy");
  });

  it("keeps blank lines the writer left at the end, and drops only Markdown's own newline", async () => {
    expect(codeText("a\n")).toBe("a");
    expect(codeText("a\n\n")).toBe("a\n");
    expect(codeText("a")).toBe("a");
    const copied: string[] = [];
    clipboard(async (text) => {
      copied.push(text);
    });
    html(["```", "a", "", "```"].join("\n"));
    await click(screen.getByRole("button", { name: "Copy code" }));
    expect(copied).toEqual(["a\n"]);
  });

  it("says Copied for a moment, then Copy again", async () => {
    vi.useFakeTimers();
    clipboard(async () => {});
    html("```\nx\n```");
    const button = screen.getByRole("button", { name: "Copy code" });
    await click(button);
    expect(button.textContent).toBe("Copied");
    // Announced too: the button's own name stays "Copy code".
    const status = screen.getByRole("status");
    expect(status.textContent).toBe("Copied");
    expect(status.className).toBe("sr-only");
    act(() => vi.advanceTimersByTime(2000));
    expect(button.textContent).toBe("Copy");
    expect(status.textContent).toBe("");
  });

  it("says how to copy by hand when the clipboard refuses or is missing", async () => {
    clipboard(() => Promise.reject(new Error("denied")));
    html("```\nx\n```");
    await click(screen.getByRole("button", { name: "Copy code" }));
    expect(screen.getByRole("status").textContent).toBe(
      "Couldn't copy. Select the code and copy it.",
    );
    cleanup();
    vi.stubGlobal("navigator", {});
    html("```\nx\n```");
    await click(screen.getByRole("button", { name: "Copy code" }));
    expect(screen.getByRole("status").textContent).toBe(
      "Couldn't copy. Select the code and copy it.",
    );
  });
});
