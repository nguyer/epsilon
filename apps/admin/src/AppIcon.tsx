const checkCloud = "M7 19H6a5 5 0 0 1-.7-10 6.7 6.7 0 0 1 12.95-.6";
const openCloud = "M9 19H6a5 5 0 0 1-.7-10 6.7 6.7 0 0 1 12.95-.6";
const downloadMark = {
  cloud: openCloud,
  d: "M16.6 12.2v9.2m-4.5-4.6 4.5 4.6 4.5-4.6",
  width: 2.45,
};
const cloudIcons: Record<
  string,
  {
    cloud?: string;
    d: string;
    width: number;
    animation?: string;
    transform?: string;
  }
> = {
  offline: {
    d: "M3 3l18 18M6 18H5a4 4 0 0 1-.6-8M9 5a6 6 0 0 1 9 4 4.5 4.5 0 0 1 2.5 8",
    width: 1.7,
  },
  queued: {
    cloud:
      "M10 19H6a5 5 0 0 1-.7-10 6.7 6.7 0 0 1 13.1.4 4.8 4.8 0 0 1 3.2 1.6",
    d: "M22.9 17.4a5.5 5.5 0 1 1-11 0 5.5 5.5 0 1 1 11 0M17.4 14.6v2.8l2 1.2",
    width: 1.45,
  },
  synced: { cloud: checkCloud, d: "M8.4 13.85l5.4 5.4 8.8-9.22", width: 2.8 },
  attention: {
    cloud: checkCloud,
    d: "M15 12.2Q16 10.7 17 12.2l5.7 8.5q.8 1.5-1 1.5H10.3q-1.8 0-1-1.5Z",
    width: 1.65,
  },
  syncing: {
    cloud: openCloud,
    d: "M21.4 14.8a4.7 4.7 0 0 0-8.7-.1m-.2-3v3.4h3.4 M12.6 18.4a4.7 4.7 0 0 0 8.7.1m.2 3v-3.4h-3.4",
    width: 1.65,
    animation: "sync-spin",
    transform: "translate(17 16.6) scale(.89) translate(-17 -16.6)",
  },
  available: downloadMark,
  downloading: { ...downloadMark, animation: "download-arrow" },
};
const paths: Record<string, string> = {
  phone:
    "M8 2h8a1.5 1.5 0 0 1 1.5 1.5v17A1.5 1.5 0 0 1 16 22H8a1.5 1.5 0 0 1-1.5-1.5v-17A1.5 1.5 0 0 1 8 2ZM10.5 19h3",
  tablet:
    "M6 2h12a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2ZM10 19h4",
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0ZM15 15l6 6",
  disconnect:
    "M21 10V5.5A1.5 1.5 0 0 0 19.5 4h-16A1.5 1.5 0 0 0 2 5.5v10A1.5 1.5 0 0 0 3.5 17H11M10 17v3M6.5 20h6M15.5 14l6 6m0-6-6 6",
  switchAccounts: "M3 7h17l-4-4m4 4-4 4M21 17H4l4-4m-4 4 4 4",
  help: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM9.5 9a2.5 2.5 0 1 1 4.1 1.92C12.5 11.8 12 12.1 12 13.5M12 17h.01",
  link: "M10 13a5 5 0 0 0 7 0l4-4a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7 0l-4 4a5 5 0 0 0 7 7l2-2",
  lock: "M5 11h14v10H5ZM8 11V7a4 4 0 0 1 8 0v4M12 15v2",
  globe:
    "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM3 12h18M12 3c5 4 5 14 0 18-5-4-5-14 0-18Z",
  bell: "M18 8a6 6 0 0 0-12 0v4l-2 4v1h16v-1l-2-4ZM10 21h4",
  hamburger: "M4 6h16M4 12h16M4 18h16",
  folder: "M3 5h6l2 2h10v12H3ZM3 9h18",
  outputs: "M2 4h14v4M7 16H2V4m7 6h13v10H9zM4 19h2",
  display: "M3 4h18v13H3ZM8 21h8m-4-4v4",
  palette:
    "M12 3a9 9 0 0 0 0 18h1.5a2 2 0 0 0 1.5-3.3 1.6 1.6 0 0 1 1.2-2.7H18a3 3 0 0 0 3-3 9 9 0 0 0-9-9ZM7.5 12h.01M9 8h.01M13.5 7.5h.01M17 10h.01",
  audio: "M4 9h4l5-4v14l-5-4H4Z M16 9a4 4 0 0 1 0 6m2-8a7 7 0 0 1 0 10",
  pedal: "M10 3h4v3h3l2 4v10H5V10l2-4h3ZM8 12h8m-8 4h8",
  chevronRight: "m9 6 6 6-6 6",
  back: "m14 5-7 7 7 7M7 12h14",
  forward: "M4 12h16m-6-6 6 6-6 6",
  loop: "M18 2l3 3-3 3M3 11V8a3 3 0 0 1 3-3h15M6 22l-3-3 3-3m15-3v3a3 3 0 0 1-3 3H3",
  transpose: "M8 20V4m-4 4 4-4 4 4M17 4v16m-4-4 4 4 4-4",
  flag: "M5 21V4Q9 1 13 4T21 4V14Q17 17 13 14T5 14",
  lyricList: "M3 5h1m4 0h13M3 12h1m4 0h13M3 19h1m4 0h13",
  minus: "M5 12h14",
  close: "M6 6l12 12M18 6 6 18",
  check: "m5 12 4 4L19 6",
  upload: "M12 16V4m-5 5 5-5 5 5M4 16v5h16v-5",
  save: "M4 3h13l3 3v15H4ZM8 3v6h8V3M8 21v-8h8v8",
  download: "M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5",

  play: "m8 4 12 8-12 8Z",
  pause: "M8 5v14M16 5v14",
  stop: "M6 6h12v12H6Z",
  chevronUp: "m6 15 6-6 6 6",
  chevronDown: "m6 9 6 6 6-6",
  bible:
    "M6 3h14v18H6C2 21 2 16 6 16h14M3 18.5V6c0-2 1-3 3-3v13M13 6.5v6M11 8.5h4",
  filter: "M3 4h18l-7 8v7l-4 2v-9Z",
  move: "M3 7V4h6l3 3h9v5M3 7v13h9M14 17h8M18 13l4 4-4 4",
  edit: "m16 3 5 5L8 21H3v-5ZM14 5l5 5",
  highlight: "m14 3 7 7-8 8H9l-3-3v-4zm-9 13-3 5h7l2-3M4 23h16",
  eraser:
    "m3 14 10-10a2 2 0 0 1 3 0l5 5a2 2 0 0 1 0 3l-9 9H8l-5-5a2 2 0 0 1 0-2Zm6-6 7 7M11 21h10",
  text: "M4 7V4h16v3M12 4v16m-4 0h8",
  redo: "M15 5 20 10l-5 5M20 10H10a5 5 0 0 0 0 10h2",
  undo: "M9 5 4 10l5 5M4 10h10a5 5 0 0 1 0 10h-2",
  trash: "M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7",
  grip: "M9 5h.01M15 5h.01M9 12h.01M15 12h.01M9 19h.01M15 19h.01",
  print: "M6 9V3h12v6M6 18H3V9h18v9h-3M6 14h12v7H6ZM17 12h.01",
  lyricsSheet: "M5 3h10l4 4v14H5ZM15 3v5h4M8 11h8M8 14h8M8 17h6",
  archive: "M3 4h18v5H3ZM5 9v12h14V9M9 13h6",
  restore: "M3 4h18v5H3ZM5 9v12h14V9M12 18v-6m-3 3 3-3 3 3",
  reload: "M4 9C6 1 17 1 20 10M20 4V10H14M20 15C18 23 7 23 4 14M4 20V14H10",
  popout: "M14 3h7v7M21 3l-9 9M10 5H3v16h16v-7",
  copy: "M8 8h13v13H8ZM16 8V3H3v13h5",
  add: "M12 5v14M5 12h14",
  addTag: "M3 4h9l9 9-8 8-10-10ZM7 8h.01",
  media: "M3 4h18v16H3ZM3 16l6-6 5 5 3-3 4 4M16 7h.01",
  storage:
    "M5 4h14l3 10v5a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1v-5L5 4ZM2 14h20M6 17h.01M10 17h.01",
  server: "M3 4h18v6H3ZM3 14h18v6H3ZM6 7h.1M6 17h.1M15 7h3M15 17h3",
  settings:
    "M9 3h6l1 3 3 1 2 5-2 2 1 3-4 3-3-1-3 1-4-3 1-3-2-2 2-5 3-1ZM9 12a3 3 0 1 0 6 0 3 3 0 0 0-6 0",
  calendarAdd: "M4 10h16M8 3v4M16 3v4M20 12V5H4v16h8m5-8v8m-4-4h8",
  calendar: "M4 5h16v16H4ZM4 10h16M8 3v4M16 3v4M8 14h2M14 14h2M8 18h2",
  stopwatch:
    "M9 2h6m-3 0v3m6 2 2-2M12 22a8.5 8.5 0 1 0 0-17 8.5 8.5 0 1 0 0 17Zm0-8.5 3-4",
  clock: "M12 21a9 9 0 1 0 0-18 9 9 0 1 0 0 18ZM12 7v5l3 2",
  location:
    "M12 22S5 15 5 10a7 7 0 0 1 14 0c0 5-7 12-7 12Z M12 12a2 2 0 1 0 0-4 2 2 0 1 0 0 4Z",
  music:
    "M9 18V5l11-2v13M9 8l11-2M3 18a3 3 0 1 0 6 0 3 3 0 0 0-6 0M14 16a3 3 0 1 0 6 0 3 3 0 0 0-6 0",
  book: "M12 5C8 3 5 3 2 4v15c4-1 7-1 10 1 3-2 6-2 10-1V4c-3-1-6-1-10 1v15",
  slides: "M3 4h18v13H3ZM12 17v5M7 22h10M7 8h10M7 12h7",
  cast: "M3 10V5h18v14h-8M3 14a5 5 0 0 1 5 5M3 10a9 9 0 0 1 9 9M3 19h.2",
  bookmark: "M6 3h12v18l-6-4-6 4z",
  group:
    "M10.5 7.5a3.5 3.5 0 1 0-7 0 3.5 3.5 0 0 0 7 0ZM20.5 7.5a3 3 0 1 0-6 0 3 3 0 0 0 6 0ZM1.5 20v-1a5.5 5.5 0 0 1 11 0v1h-11ZM11.3 15.6A6 6 0 0 1 22.5 19v1h-10",
  user: "M8 7a4 4 0 1 0 8 0 4 4 0 0 0-8 0M4 21v-2a8 8 0 0 1 16 0v2",
};
export function AppIcon({ name }: { name: string }) {
  const icon = Object.hasOwn(cloudIcons, name) ? cloudIcons[name] : undefined;
  const previous =
    name === "stopPrevious"
      ? "stop"
      : name === "pianoKeysPrevious"
        ? "pianoKeys"
        : undefined;
  return (
    <svg
      className={previous ? "app-icon app-icon-with-arrow" : "app-icon"}
      viewBox={previous ? "-3 0 32 24" : "0 0 24 24"}
      aria-hidden="true"
      focusable="false"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {previous && <path d="M6 8l-4 4 4 4M2 12h4" />}
      {previous === "stop" ? (
        <path d={paths.stop} transform="translate(5 0)" />
      ) : name === "pianoKeys" || previous === "pianoKeys" ? (
        <g transform={previous ? "translate(5 0)" : undefined}>
          <rect x="3" y="4" width="18" height="16" rx="1" />
          <path d="M9 12v8M15 12v8" />
          <path d="M7.5 4h3v8h-3zM13.5 4h3v8h-3z" fill="currentColor" />
        </g>
      ) : icon ? (
        <>
          {icon.cloud && <path d={icon.cloud} />}
          <g className={icon.animation}>
            <path
              d={icon.d}
              strokeWidth={icon.width}
              transform={icon.transform}
            />
          </g>
          {name === "attention" && (
            <>
              <path d="M16 14.9v2.6" strokeWidth="1.8" />
              <circle
                cx="16"
                cy="20"
                r=".9"
                fill="currentColor"
                stroke="none"
              />
            </>
          )}
        </>
      ) : name === "more" ? (
        <g fill="currentColor" stroke="none">
          <circle cx="5" cy="12" r="1.65" />
          <circle cx="12" cy="12" r="1.65" />
          <circle cx="19" cy="12" r="1.65" />
        </g>
      ) : name === "settings" ? (
        <>
          <path d="m9.5 3-.6 2.2-1.5.9-2.2-.6-2.5 4.3 1.6 1.6v1.8l-1.6 1.6 2.5 4.3 2.2-.6 1.5.9.6 2.2h5l.6-2.2 1.5-.9 2.2.6 2.5-4.3-1.6-1.6v-1.8l1.6-1.6-2.5-4.3-2.2.6-1.5-.9L14.5 3Z" />
          <circle cx="12" cy="12" r="3" />
        </>
      ) : (
        <path
          d={name === "exit" ? "M9 4H4v16h5M14 8l4 4-4 4M8 12h10" : paths[name]}
        />
      )}
    </svg>
  );
}
