const paths: Record<string, string> = {
  upload: "M12 16V3M7 8l5-5 5 5M4 16v5h16v-5",
  move: "M3 7V4h6l3 3h9v5M3 7v13h9M14 17h8M18 13l4 4-4 4",
  video: "M3 5h13v14H3ZM16 9l5-3v12l-5-3",
  download: "M12 3v12M7 10l5 5 5-5M4 16v5h16v-5",
  trash: "M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7",
  undo: "M9 4 3 10l6 6M3 10h11a7 7 0 0 1 7 7v3",
  rename: "M15 4l5 5M4 20l5-1L21 7a2 2 0 0 0-5-5L4 14Z",
  close: "M6 6l12 12M18 6 6 18",
  bold: "M6 4h7a4 4 0 0 1 0 8H6Zm0 8h8a4 4 0 0 1 0 8H6Z",
  italic: "M10 4h10M4 20h10M15 4 9 20",
  alignLeft: "M4 5h16M4 10h10M4 15h16M4 20h10",
  alignCenter: "M4 5h16M7 10h10M4 15h16M7 20h10",
  alignTop: "M3 4h18M5 9h14M8 13h8",
  alignMiddle: "M3 4h18M5 10h14M8 14h8M3 20h18",
  alignBottom: "M8 11h8M5 15h14M3 20h18",
  capitalA: "M4 20 12 4l8 16M7 14h10",
  folder: "M3 7V4h6l3 3h9v13H3ZM3 7h9",
  fullscreen:
    "M9 9 3 3M3 8V3h5M15 9l6-6M16 3h5v5M15 15l6 6M21 16v5h-5M9 15l-6 6M8 21H3v-5",
  add: "M12 5v14M5 12h14",
  settings:
    "M9 3h6l.5 3 2 1 2.5-1 3 5-2.5 2v2l2.5 2-3 5-2.5-1-2 1-.5 3H9l-.5-3-2-1L4 22l-3-5 2.5-2v-2L1 11l3-5 2.5 1 2-1Z",
  exit: "M10 3H4v18h6M14 8l5 4-5 4M8 12h11",
  user: "M8 7a4 4 0 1 0 8 0 4 4 0 0 0-8 0M4 21v-2a8 8 0 0 1 16 0v2",
  popout: "M14 3h7v7M21 3l-9 9M10 5H3v16h16v-7",
  song: "M9 18V5l11-2v13M9 8l11-2M3 18a3 3 0 1 0 6 0 3 3 0 0 0-6 0M14 16a3 3 0 1 0 6 0 3 3 0 0 0-6 0",
  prayer:
    "M12 3v10m0-10c-1.1 0-1.8.8-2 2l-1 6-4 5 4 4 3-5m0-12c1.1 0 1.8.8 2 2l1 6 4 5-4 4-3-5M3 18l4 4 2-2M21 18l-4 4-2-2",
  reading: "M12 5C8 3 5 3 2 4v15c4-1 7-1 10 1 3-2 6-2 10-1V4c-3-1-6-1-10 1v15",
  announcement: "M3 9h5l11-5v16L8 15H3ZM8 15l2 6H6l-2-6M22 10v4",
  message:
    "M9 4a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0ZM5 10v1a7 7 0 0 0 14 0v-1M12 18v4M8 22h8",
  other: "M4 5h16v14H4ZM8 9h8M8 13h5",
};
export function SlidesIcon({ name }: { name: string }) {
  return (
    <svg
      className="slides-icon"
      viewBox={name === "settings" ? "-1 -1 26 28" : "0 0 24 24"}
      aria-hidden="true"
      focusable="false"
    >
      <path d={paths[name] ?? paths.other} />
      {name === "settings" && <circle cx="12" cy="13" r="3" />}
    </svg>
  );
}
