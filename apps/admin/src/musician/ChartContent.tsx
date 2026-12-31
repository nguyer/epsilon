import type { CSSProperties } from "react";
import type { AlbumArt } from "@church/music-model";
import { AlbumArtwork } from "../AlbumArtwork";
import type { layoutChart } from "./chord-chart";
export function ChartContent({
  playingRow,
  layout,
  pageIndex,
  title,
  arrangementInfo,
  albumArt,
}: {
  playingRow?: number;
  layout: ReturnType<typeof layoutChart>;
  pageIndex: number;
  title: string;
  arrangementInfo: string;
  albumArt?: AlbumArt;
}) {
  return (
    <div
      className="chord-chart"
      style={{ padding: layout.padding, fontSize: layout.font }}
    >
      {pageIndex === 0 && (
        <div
          className="chord-chart-heading"
          data-chart-row={-1}
          style={
            { "--chart-heading-height": layout.header + "px" } as CSSProperties
          }
        >
          {albumArt && <AlbumArtwork covers={[albumArt]} fallback={<></>} />}
          <div className="chord-chart-heading-text">
            <h2>{title}</h2>
            <p>{arrangementInfo}</p>
          </div>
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
            {column.map((row, n) => {
              const anchor = {
                "data-chart-row": row.source,
                "data-chart-start": row.start,
                "data-chart-end": row.end,
              };
              return row.kind === "space" ? (
                <div className="chart-space" key={n} />
              ) : row.kind === "section" ? (
                <h3 key={n} {...anchor}>
                  {row.text}
                </h3>
              ) : row.kind === "note" ? (
                <p className="chart-note" key={n} {...anchor}>
                  {row.text}
                </p>
              ) : (
                <div
                  className="chart-line"
                  data-playing={
                    (row.source === playingRow &&
                      row.start ===
                        layout.chartRows[row.source + 1]?.[0]?.start) ||
                    undefined
                  }
                  key={n}
                  {...anchor}
                >
                  {row.chords && (
                    <div className="chart-chords">{row.chords}</div>
                  )}
                  {row.text && <div className="chart-lyrics">{row.text}</div>}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
