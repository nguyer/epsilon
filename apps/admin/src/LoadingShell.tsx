export function LoadingShell() {
  const output = /\/(audience|confidence)\/?$/.test(location.pathname);
  return (
    <div className="app-loading-shell" aria-hidden="true">
      {!output && (
        <>
          <div />
          <div className="app-loading-columns">
            <div className="app-loading-sidebar">
              {Array.from({ length: 5 }, (_, index) => (
                <span key={index} />
              ))}
            </div>
            <div className="app-loading-slides">
              {Array.from({ length: 6 }, (_, index) => (
                <span key={index} />
              ))}
            </div>
            <div className="app-loading-outputs">
              <span />
              <span />
            </div>
          </div>
        </>
      )}
    </div>
  );
}
