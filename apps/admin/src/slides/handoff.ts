// The current host sends each follower only its own one-use admission grant.
// Only the designated successor receives the key bindings. No account or
// remembered-device credentials are copied to the successor.
export type Ticket = { host: string; key: string; token: string };
export type Admission = Pick<Ticket, "key" | "token">;
export type Standby = {
  manifest?: string;
  host: string;
  offer: boolean;
  admissions: Admission[];
};
export type Backup = {
  id: string;
  host: string;
  offer: boolean;
  owner: string;
  tickets: Map<string, string>;
};

export function designate(id: string, offer: boolean): Backup {
  return {
    id,
    host: crypto.randomUUID(),
    offer,
    owner: crypto.randomUUID(),
    tickets: new Map(),
  };
}
export function invitations(
  plan: Backup,
  devices: { id: string; device: { key: string } }[],
) {
  const candidate = devices.find((d) => d.id === plan.id);
  if (!candidate) return;
  const tickets = new Map<string, Ticket>();
  for (const d of devices) {
    if (d === candidate) continue;
    const token = plan.tickets.get(d.id) ?? crypto.randomUUID();
    plan.tickets.set(d.id, token);
    tickets.set(d.id, { host: plan.host, key: candidate.device.key, token });
  }
  for (const id of plan.tickets.keys())
    if (!tickets.has(id)) plan.tickets.delete(id);
  return {
    tickets,
    standby: {
      host: plan.host,
      offer: plan.offer,
      admissions: devices
        .filter((d) => d !== candidate)
        .map((d) => ({ key: d.device.key, token: tickets.get(d.id)!.token })),
    },
    owner: { host: plan.host, key: candidate.device.key, token: plan.owner },
  };
}
export function uuid(s: unknown): s is string {
  return (
    typeof s === "string" &&
    /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(s)
  );
}
function admission(d: Admission) {
  return (
    d &&
    uuid(d.token) &&
    typeof d.key === "string" &&
    d.key.length > 0 &&
    d.key.length <= 256
  );
}
export function validTicket(d: Ticket) {
  return admission(d) && uuid(d.host);
}
export function validStandby(d: Standby) {
  return (
    d &&
    uuid(d.host) &&
    typeof d.offer === "boolean" &&
    (d.manifest === undefined || uuid(d.manifest)) &&
    Array.isArray(d.admissions) &&
    d.admissions.length <= 8 &&
    d.admissions.every(admission)
  );
}

// An explicit transfer still requires acceptance. A backup may act only on
// the last complete deck acknowledged by both ends of the control channel.
export function armedBackup(
  standby: Standby | undefined,
  received?: string,
  ready?: string,
) {
  return (
    !!standby &&
    !standby.offer &&
    !!received &&
    standby.manifest === received &&
    received === ready
  );
}
export const failoverDelay = 6000;
