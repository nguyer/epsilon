export function LoadingShell() {
  const output = /\/(audience|confidence)\/?$/.test(location.pathname);
  return (
    <div className="app-loading-shell" aria-hidden="true">
      {!output && (
        <>
          <div />
          <div className="app-loading-columns">
            <div />
            <div />
            <div />
            <div />
          </div>
        </>
      )}
    </div>
  );
}
