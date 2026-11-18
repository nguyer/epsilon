const paths: Record<string, string> = {
  media: "M3 4h18v16H3ZM3 16l6-6 5 5 3-3 4 4M16 7h.01",
  settings:
    "M9 3h6l1 3 3 1 2 5-2 2 1 3-4 3-3-1-3 1-4-3 1-3-2-2 2-5 3-1ZM9 12a3 3 0 1 0 6 0 3 3 0 0 0-6 0",
  calendar: "M4 5h16v16H4ZM4 10h16M8 3v4M16 3v4M8 14h2M14 14h2M8 18h2",
  music:
    "M9 18V5l11-2v13M9 8l11-2M3 18a3 3 0 1 0 6 0 3 3 0 0 0-6 0M14 16a3 3 0 1 0 6 0 3 3 0 0 0-6 0",
  book: "M12 5C8 3 5 3 2 4v15c4-1 7-1 10 1 3-2 6-2 10-1V4c-3-1-6-1-10 1v15",
  slides: "M3 4h18v13H3ZM12 17v5M7 22h10M7 8h10M7 12h7",
  user: "M8 7a4 4 0 1 0 8 0 4 4 0 0 0-8 0M4 21v-2a8 8 0 0 1 16 0v2",
};
export function AppIcon({ name }: { name: string }) {
  return (
    <svg
      className="app-icon"
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {name === "settings" ? (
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
