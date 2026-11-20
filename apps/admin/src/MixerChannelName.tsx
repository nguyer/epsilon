import { useLayoutEffect, useRef } from "react";
export function MixerChannelName({
  name,
  title = name,
}: {
  name: string;
  title?: string;
}) {
  const container = useRef<HTMLDivElement>(null),
    text = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const fit = () => {
      if (!container.current || !text.current || !container.current.clientWidth)
        return;
      text.current.style.fontSize = "13px";
      const width = text.current.getBoundingClientRect().width;
      if (width > container.current.clientWidth)
        text.current.style.fontSize = `${Math.max(1, Math.floor((130 * container.current.clientWidth) / width) / 10)}px`;
    };
    fit();
    const observer = new ResizeObserver(fit);
    if (container.current) observer.observe(container.current);
    return () => observer.disconnect();
  }, [name]);
  return (
    <div className="mixer-channel-name" ref={container} title={title}>
      <span ref={text}>{name}</span>
    </div>
  );
}
