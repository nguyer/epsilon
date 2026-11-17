import { useLayoutEffect, useEffect, useRef } from "react";
import type { SlideStyle } from "@church/slides-model";
export function SlideCanvas({
  text,
  style,
  blank = false,
  label,
  editable = false,
  onChange,
}: {
  text: string;
  style: SlideStyle;
  blank?: boolean;
  label: string;
  editable?: boolean;
  onChange?: (text: string) => void;
}) {
  const box = useRef<HTMLDivElement>(null),
    content = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (editable && content.current && content.current.innerText !== text)
      content.current.innerText = text;
  }, [text, editable]);
  useEffect(() => {
    if (!box.current || !content.current) return;
    const fit = () => {
      if (!box.current || !content.current) return;
      const scale = box.current.clientWidth / 1280;
      let size = style.fontSize * scale;
      content.current.style.fontSize = `${size}px`;
      while (
        (content.current.scrollHeight > content.current.clientHeight + 1 ||
          content.current.scrollWidth > content.current.clientWidth + 1) &&
        size > 8 * scale
      ) {
        size -= Math.max(0.1, scale);
        content.current.style.fontSize = `${size}px`;
      }
    };
    const observer = new ResizeObserver(fit);
    observer.observe(box.current);
    fit();
    return () => observer.disconnect();
  }, [text, style.fontSize, editable]);
  function changed() {
    if (content.current) {
      const raw = content.current.innerText.replace(/\r\n/g, "\n");
      if (raw.length > 2000) content.current.innerText = raw.slice(0, 2000);
      onChange?.(raw.slice(0, 2000));
    }
  }
  return (
    <div
      ref={box}
      className={`slide-canvas ${editable ? "slide-canvas-editable" : ""}`}
      role={editable ? "group" : "img"}
      aria-label={label}
      style={{
        background: blank ? "#000000" : style.background,
        color: style.foreground,
        textAlign: style.align,
      }}
    >
      <div
        ref={content}
        contentEditable={editable ? "plaintext-only" : undefined}
        suppressContentEditableWarning
        role={editable ? "textbox" : undefined}
        aria-label={editable ? "Slide text" : undefined}
        aria-multiline={editable ? true : undefined}
        tabIndex={editable ? 0 : undefined}
        onInput={editable ? changed : undefined}
        onPaste={
          editable
            ? (e) => {
                e.preventDefault();
                const selection = window.getSelection();
                if (!selection?.rangeCount) return;
                const range = selection.getRangeAt(0);
                if (!content.current?.contains(range.commonAncestorContainer))
                  return;
                range.deleteContents();
                const node = document.createTextNode(
                  e.clipboardData.getData("text/plain"),
                );
                range.insertNode(node);
                range.setStartAfter(node);
                range.collapse(true);
                selection.removeAllRanges();
                selection.addRange(range);
                changed();
              }
            : undefined
        }
      >
        {editable ? undefined : blank ? "" : text}
      </div>
    </div>
  );
}
