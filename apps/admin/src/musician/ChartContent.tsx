import type { layoutChart } from "./chord-chart";
export function ChartContent({
  layout,
  pageIndex,
  title,
  arrangementInfo,
}: {
  layout: ReturnType<typeof layoutChart>;
  pageIndex: number;
  title: string;
  arrangementInfo: string;
}) {
  return (
    <div
      className="chord-chart"
      style={{ padding: layout.padding, fontSize: layout.font }}
    >
      {pageIndex === 0 && (
        <div className="chord-chart-heading" style={{ height: layout.header }}>
          <h2>{title}</h2>
          <p>{arrangementInfo}</p>
        </div>
      )}
      <div
        className="chord-chart-columns"
        style={{
          gridTemplateColumns: `repeat(${layout.columns},minmax(0,1fr))`,
          gap: layout.gap,
        }}
      >
        {layout.pages[pageIndex]?.map((column, index) => (
          <div className="chord-chart-column" key={index}>
            {column.map((row, n) =>
              row.kind === "space" ? (
                <div className="chart-space" key={n} />
              ) : row.kind === "section" ? (
                <h3 key={n}>{row.text}</h3>
              ) : row.kind === "note" ? (
                <p className="chart-note" key={n}>
                  {row.text}
                </p>
              ) : (
                <div className="chart-line" key={n}>
                  {row.chords && (
                    <div className="chart-chords">{row.chords}</div>
                  )}
                  {row.text && <div className="chart-lyrics">{row.text}</div>}
                </div>
              ),
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
