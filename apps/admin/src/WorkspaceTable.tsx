import { ActionPopover } from "./SidebarItemMenu";
import "./service-type-filter.css";
import { useState, type ReactNode } from "react";
import { AppIcon } from "./AppIcon";
import { appLinkTarget, followAppLink, openAppRoute } from "./routes";
import { getLanguage, t as tr } from "./i18n";

export type WorkspaceNameFilter = [
  value: string,
  setValue: (value: string) => void,
];

export function searchText(value: string) {
  return value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLocaleLowerCase(getLanguage());
}

export function matchesWorkspaceName(name: string, filter: string) {
  return searchText(name).includes(searchText(filter.trim()));
}

export function WorkspaceNameSearch({
  filter,
}: {
  filter: WorkspaceNameFilter;
}) {
  const [value, setValue] = filter;
  return (
    <input
      className="workspace-name-search"
      type="search"
      aria-label={tr("Filter by name")}
      placeholder={tr("Filter by name")}
      value={value}
      onChange={(event) => setValue(event.target.value)}
    />
  );
}

type SortableHeading = {
  key: string;
  label: string;
  direction?: "ascending" | "descending";
  select: () => void;
};

export function useWorkspaceSort<Key extends string>(
  initialKey: Key,
  initiallyDescending = false,
) {
  const [sort, setSort] = useState({
    key: initialKey,
    descending: initiallyDescending,
  });
  const collator = new Intl.Collator(getLanguage(), {
    sensitivity: "base",
    numeric: true,
  });
  return {
    heading(key: Key, label: string): SortableHeading {
      return {
        key,
        label,
        direction:
          sort.key === key
            ? sort.descending
              ? "descending"
              : "ascending"
            : undefined,
        select: () =>
          setSort((previous) => ({
            key,
            descending:
              previous.key === key
                ? !previous.descending
                : key === initialKey && initiallyDescending,
          })),
      };
    },
    rows<Row>(
      rows: Row[],
      value: (row: Row, key: Key) => string | number | null,
    ) {
      return rows
        .map((row) => ({ row, sortValue: value(row, sort.key) }))
        .sort(({ sortValue: left }, { sortValue: right }) => {
          if (left === null || right === null)
            return Number(left === null) - Number(right === null);
          const order =
            typeof left === "number" && typeof right === "number"
              ? left - right
              : collator.compare(String(left), String(right));
          return sort.descending ? -order : order;
        })
        .map(({ row }) => row);
    },
  };
}

export function WorkspaceList({
  label,
  children,
  add,
  tools,
  nameFilter,
  busy,
}: {
  label: string;
  children: ReactNode;
  add?: { label: string; href: string };
  tools?: ReactNode;
  nameFilter?: WorkspaceNameFilter;
  busy?: boolean;
}) {
  return (
    <section
      className="song-library-table-page workspace-list-page"
      aria-label={label}
      aria-busy={busy}
    >
      <WorkspaceListHeader
        label={label}
        add={add}
        tools={
          nameFilter ? (
            <>
              <WorkspaceNameSearch filter={nameFilter} />
              {tools}
            </>
          ) : (
            tools
          )
        }
        busy={busy}
      />
      <div className="song-library-table-scroll" tabIndex={0}>
        {children}
      </div>
    </section>
  );
}

export function WorkspaceFilters({
  active,
  disabled,
  children,
}: {
  active: boolean;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="workspace-filters">
      <ActionPopover
        icon="filter"
        label={tr("Filters")}
        className="workspace-filter-toggle"
        active={active}
        disabled={disabled}
      >
        {children}
      </ActionPopover>
    </div>
  );
}

export function WorkspaceListHeader({
  label,
  add,
  tools,
  beforeAdd,
  busy,
}: {
  label: ReactNode;
  add?: { label: string; href: string };
  tools?: ReactNode;
  beforeAdd?: ReactNode;
  busy?: boolean;
}) {
  return (
    <div className="song-library-toolbar workspace-list-toolbar">
      <h1 className="workspace-list-title">{label}</h1>
      {(tools || beforeAdd || add) && (
        <div className="workspace-list-actions">
          {tools}
          {beforeAdd}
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
  headings: (string | SortableHeading)[];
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
          {headings.map((heading) =>
            typeof heading === "string" ? (
              <th key={heading} scope="col">
                {heading}
              </th>
            ) : (
              <th key={heading.key} scope="col" aria-sort={heading.direction}>
                <button type="button" onClick={heading.select}>
                  {heading.label}
                  {heading.direction && (
                    <AppIcon
                      name={
                        heading.direction === "descending"
                          ? "chevronDown"
                          : "chevronUp"
                      }
                    />
                  )}
                </button>
              </th>
            ),
          )}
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
  icon,
  children,
}: {
  href: string;
  icon?: string;
  children: ReactNode;
}) {
  return (
    <a
      className="workspace-record-link"
      href={href}
      onClick={(event) => followAppLink(event, false)}
    >
      {icon && <AppIcon name={icon} />}
      {children}
    </a>
  );
}

export function WorkspaceBack({
  href,
  label,
  beforeNavigate,
  disabled = false,
}: {
  href: string;
  label: string;
  beforeNavigate?: () => Promise<boolean>;
  disabled?: boolean;
}) {
  return (
    <a
      className="workspace-back"
      href={disabled ? undefined : href}
      role={disabled ? "link" : undefined}
      aria-disabled={disabled || undefined}
      aria-label={tr("Back to {v0}", { v0: label })}
      onClick={(event) => {
        if (disabled) return;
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
