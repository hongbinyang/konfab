import { useEffect, useRef, useState, type ComponentProps } from "react";
import Markdown from "react-markdown";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";

/** react-markdown passes its syntax-tree node, which isn't a DOM attribute. */
function withoutNode<T extends { node?: unknown }>(props: T): Omit<T, "node"> {
  const rest = { ...props };
  delete rest.node;
  return rest;
}

/**
 * The text of a fenced code block as written: Markdown ends every block with
 * one newline of its own, which isn't part of the code. Blank lines the
 * writer left at the end stay.
 */
export function codeText(rendered: string): string {
  return rendered.endsWith("\n") ? rendered.slice(0, -1) : rendered;
}

type Copy = "idle" | "copied" | "failed";

/** A code block with a button that copies exactly its code. */
function CodeBlock(props: ComponentProps<"pre">) {
  const pre = useRef<HTMLPreElement>(null);
  const [state, setState] = useState<Copy>("idle");
  useEffect(() => {
    if (state !== "copied") return;
    const timer = setTimeout(() => setState("idle"), 2000);
    return () => clearTimeout(timer);
  }, [state]);
  const copy = () => {
    const code = pre.current?.querySelector("code") ?? pre.current;
    const text = codeText(code?.textContent ?? "");
    void Promise.resolve()
      .then(() => navigator.clipboard.writeText(text))
      .then(
        () => setState("copied"),
        () => setState("failed"),
      );
  };
  return (
    <div className="code-block">
      <pre ref={pre} {...props} />
      <button
        type="button"
        className="code-copy"
        aria-label="Copy code"
        onClick={copy}
      >
        {state === "copied" ? "Copied" : "Copy"}
      </button>
      {/* Screen readers hear both results; only the failure is shown, since
          the button itself says Copied. */}
      <span
        className={state === "copied" ? "sr-only" : "code-copy-status"}
        role="status"
      >
        {state === "failed"
          ? "Couldn't copy. Select the code and copy it."
          : state === "copied"
            ? "Copied"
            : ""}
      </span>
    </div>
  );
}

const DOCUMENT = [remarkGfm];
const CHAT = [remarkGfm, remarkBreaks];

/**
 * Markdown with the common chat formats: lists, tables, task lists,
 * strikethrough, code and links (GitHub-flavoured Markdown). Raw HTML isn't
 * rendered. In chat, a single newline is a line break, as in Slack; documents
 * such as SKILL.md keep Markdown's usual paragraph wrapping.
 */
export function RichText({
  children,
  chat = false,
}: {
  children: string;
  chat?: boolean;
}) {
  return (
    <div className="rich-text">
      <Markdown
        remarkPlugins={chat ? CHAT : DOCUMENT}
        components={{
          // Wide tables scroll sideways instead of widening the page.
          table: (props) => (
            <div className="table-scroll">
              <table {...withoutNode(props)} />
            </div>
          ),
          pre: (props) => <CodeBlock {...withoutNode(props)} />,
          a: (props) => (
            <a
              {...withoutNode(props)}
              target="_blank"
              rel="noopener noreferrer"
            />
          ),
        }}
      >
        {children}
      </Markdown>
    </div>
  );
}
