import { t as tr } from "./i18n";
import "./media-breadcrumbs.css";
export function MediaBreadcrumbs({
  folders,
  navigate,
  disabled,
}: {
  folders: { id: string; name: string }[];
  navigate: (id: string | null) => void;
  disabled: boolean;
}) {
  return (
    <nav className="media-breadcrumbs" aria-label={tr("Media folders")}>
      <button
        type="button"
        className="secondary"
        disabled={disabled}
        aria-current={!folders.length ? "location" : undefined}
        onClick={() => navigate(null)}
      >
        {tr("Media")}
      </button>
      {folders.map((folder, index) => (
        <span className="media-breadcrumb-segment" key={folder.id}>
          <span className="media-path-separator" aria-hidden="true">
            /
          </span>
          <button
            type="button"
            className="secondary"
            disabled={disabled}
            aria-current={index === folders.length - 1 ? "location" : undefined}
            onClick={() => navigate(folder.id)}
          >
            {folder.name}
          </button>
        </span>
      ))}
    </nav>
  );
}
