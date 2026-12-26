export function formatBytes(value: number, locale: string) {
  const index =
    value >= 1e12
      ? 4
      : value >= 1e9
        ? 3
        : value >= 1e6
          ? 2
          : value >= 1e3
            ? 1
            : 0;
  return new Intl.NumberFormat(locale, {
    style: "unit",
    unit: ["byte", "kilobyte", "megabyte", "gigabyte", "terabyte"][index],
    unitDisplay: "short",
    maximumFractionDigits: 2,
  }).format(value / 1000 ** index);
}
