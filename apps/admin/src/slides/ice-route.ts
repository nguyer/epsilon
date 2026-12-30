// Discovery and media can take different paths. Prefer the nominated pair,
// never the mere presence of a TURN candidate in an offer.
type Candidate = { type?: string | null; address?: string | null };
export function isInternetPair(local?: Candidate, remote?: Candidate) {
  if (local?.type !== "host" || remote?.type !== "host") return true;
  const address = remote.address?.toLowerCase();
  if (!address) return false; // Some browsers redact host addresses.
  return !/\.local\.?$|^(?:10\.|127\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|169\.254\.|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|f[cd][a-f\d]{2}:|fe[89ab][a-f\d]:|::1$)/.test(
    address,
  );
}

export async function internetPath(pc: RTCPeerConnection) {
  try {
    const pair = pc.sctp?.transport?.iceTransport?.getSelectedCandidatePair?.();
    if (pair?.local && pair.remote)
      return isInternetPair(pair.local, pair.remote);
    const stats = await pc.getStats();
    let selected: string | undefined, nominated: string | undefined;
    stats.forEach((row) => {
      if (row.type === "transport" && row.selectedCandidatePairId)
        selected = row.selectedCandidatePairId;
      if (
        row.type === "candidate-pair" &&
        row.state === "succeeded" &&
        (row.nominated || row.selected)
      )
        nominated = row.id;
    });
    const chosen = stats.get(selected ?? nominated ?? "");
    if (chosen) {
      const candidate = (id: string) => {
        const row = stats.get(id);
        return { type: row?.candidateType, address: row?.address ?? row?.ip };
      };
      return isInternetPair(
        candidate(chosen.localCandidateId),
        candidate(chosen.remoteCandidateId),
      );
    }
  } catch {
    /* Selected pair details are optional in some web views. */
  }
  return true;
}
