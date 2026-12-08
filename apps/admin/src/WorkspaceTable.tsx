import type { ReactNode } from "react";
import { AppIcon } from "./AppIcon";
import { appLinkTarget, followAppLink, openAppRoute } from "./routes";
import { t as tr } from "./i18n";

export function WorkspaceList({
  label,
  children,
  add,
  tools,
  busy,
}: {
  label: string;
  children: ReactNode;
  add?: { label: string; href: string };
  tools?: ReactNode;
  busy?: boolean;
}) {
  return (
    <section
      className="song-library-table-page workspace-list-page"
      aria-label={label}
      aria-busy={busy}
    >
      <WorkspaceListHeader label={label} add={add} tools={tools} busy={busy} />
      <div className="song-library-table-scroll" tabIndex={0}>
        {children}
      </div>
    </section>
  );
}

export function WorkspaceListHeader({
  label,
  add,
  tools,
  busy,
}: {
  label: string;
  add?: { label: string; href: string };
  tools?: ReactNode;
  busy?: boolean;
}) {
  return (
    <div className="song-library-toolbar workspace-list-toolbar">
      <h1 className="workspace-list-title">{label}</h1>
      {(tools || add) && (
        <div className="workspace-list-actions">
          {tools}
          {add && (
            <button
              type="button"
              disabled={busy}
              onClick={() => openAppRoute(add.href)}
            >
              <AppIcon name="add" />
              {add.label}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function WorkspaceTable({
  label,
  headings,
  children,
  empty,
  className,
}: {
  label: string;
  headings: string[];
  children: ReactNode;
  empty?: string;
  className?: string;
}) {
  return (
    <table
      className={["song-library-table workspace-table", className]
        .filter(Boolean)
        .join(" ")}
      aria-label={label}
    >
      <thead>
        <tr>
          {headings.map((heading) => (
            <th key={heading} scope="col">
              {heading}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {children}
        {empty && (
          <tr>
            <td colSpan={headings.length}>{empty}</td>
          </tr>
        )}
      </tbody>
    </table>
  );
}

export function WorkspaceRecordLink({
  href,
  children,
}: {
  href: string;
  children: ReactNode;
}) {
  return (
    <a
      className="workspace-record-link"
      href={href}
      onClick={(event) => followAppLink(event, false)}
    >
      {children}
    </a>
  );
}

export function WorkspaceBack({
  href,
  label,
  beforeNavigate,
}: {
  href: string;
  label: string;
  beforeNavigate?: () => Promise<boolean>;
}) {
  return (
    <a
      className="workspace-back secondary song-library-back"
      href={href}
      aria-label={tr("Back to {v0}", { v0: label })}
      onClick={(event) => {
        const path = appLinkTarget(event, false);
        if (!path) return;
        event.preventDefault();
        if (beforeNavigate) {
          void beforeNavigate().then((allowed) => {
            if (allowed) openAppRoute(path);
          });
        } else openAppRoute(path);
      }}
    >
      <AppIcon name="back" />
      {label}
    </a>
  );
}
