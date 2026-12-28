type Account = { address: string; churchName?: string; name?: string };

export function sortedAccounts<T extends Account>(
  accounts: readonly T[],
  language: string,
) {
  const { compare } = new Intl.Collator(language, { sensitivity: "base" });
  const server = (entry: Account) =>
    entry.churchName?.trim() || entry.address.replace(/^https?:\/\//i, "");
  return [...accounts].sort(
    (a, b) =>
      compare(server(a), server(b)) ||
      compare(a.address, b.address) ||
      compare(a.name ?? "", b.name ?? ""),
  );
}
