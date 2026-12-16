import { useEffect, useState, useCallback, useRef } from "react";
import { api } from "./api";
import { StaffingIndicator } from "./StaffingIndicator";
import { AppIcon } from "./AppIcon";
import { appHref, followAppLink } from "./routes";
import { t as tr, getLanguage } from "./i18n";
import type { AssignmentStatus } from "@church/planning-model";
import "./staffing.css";
type Assignment = {
  id: string;
  revision: number;
  status: AssignmentStatus;
  serviceId: string;
  serviceTitle: string;
  serviceDate: string;
  startTime: string | null;
  location: string;
  groupName: string;
  roleName: string;
  endsAt: string;
};
export function MyAssignments() {
  const [assignments, setAssignments] = useState<Assignment[]>([]),
    [error, setError] = useState(""),
    [response, setResponse] = useState<{
      assignmentId: string;
      status: AssignmentStatus;
    }>();
  const pending = useRef<AbortController | null>(null);
  const responding = useRef(false);
  const refresh = useCallback(async () => {
    if (responding.current) return;
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    try {
      const data = await api<Assignment[]>(
        "/auth/assignments",
        "GET",
        undefined,
        controller.signal,
      );
      if (!controller.signal.aborted) {
        setAssignments(data);
        setError("");
      }
    } catch (e) {
      if (!controller.signal.aborted) setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    void refresh();
    const visible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    window.addEventListener("focus", visible);
    window.addEventListener("pageshow", visible);
    window.addEventListener("online", visible);
    document.addEventListener("visibilitychange", visible);
    return () => {
      pending.current?.abort();
      window.removeEventListener("focus", visible);
      window.removeEventListener("pageshow", visible);
      window.removeEventListener("online", visible);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [refresh]);
  useEffect(() => {
    const next = Math.min(
      ...assignments.map((a) => new Date(a.endsAt).getTime()),
    );
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(
      () => {
        setAssignments((all) =>
          all.filter((a) => new Date(a.endsAt).getTime() > Date.now()),
        );
      },
      Math.min(Math.max(next - Date.now() + 100, 100), 2147483647),
    );
    return () => clearTimeout(timer);
  }, [assignments]);
  useEffect(() => {
    const id = new URLSearchParams(location.search).get("assignment");
    if (!id || !assignments.some((assignment) => assignment.id === id)) return;
    document
      .getElementById(`assignment-${id}`)
      ?.scrollIntoView({ block: "nearest" });
  }, [assignments]);
  if (!assignments.length && !error) return null;
  return (
    <section
      className="dashboard-assignments"
      aria-label={tr("My assignments")}
    >
      <h2>{tr("My assignments")}</h2>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <div className="dashboard-assignment-list">
        {assignments.map((assignment) => (
          <div
            className="dashboard-assignment"
            id={`assignment-${assignment.id}`}
            key={assignment.id}
          >
            <div className="assignment-card-header">
              <span
                className={`assignment-card-status assignment-status assignment-${assignment.status.toLowerCase()}`}
              >
                <StaffingIndicator
                  status={
                    assignment.status === "Confirmed"
                      ? "confirmed"
                      : assignment.status === "Declined"
                        ? "declined"
                        : "unconfirmed"
                  }
                />
                {assignment.status === "Confirmed"
                  ? tr("Confirmed")
                  : assignment.status === "Declined"
                    ? tr("Declined")
                    : tr("Unconfirmed")}
              </span>
              <h3>
                <a
                  className="assignment-service-link"
                  href={appHref("/plans/services/" + assignment.serviceId)}
                  onClick={(event) => followAppLink(event, false)}
                >
                  {assignment.serviceTitle}
                </a>
              </h3>
            </div>
            <div>
              <p>
                {new Date(
                  assignment.serviceDate + "T12:00:00",
                ).toLocaleDateString(getLanguage(), {
                  weekday: "short",
                  month: "short",
                  day: "numeric",
                  year: "numeric",
                })}
                {assignment.startTime ? ` · ${assignment.startTime}` : ""}
                {assignment.location ? ` · ${assignment.location}` : ""}
              </p>
              <p>
                {assignment.groupName} · {assignment.roleName}
              </p>
            </div>
            <div className="assignment-response">
              {(["Confirmed", "Declined"] as const).map((status) => (
                <button
                  key={status}
                  type="button"
                  className={
                    status === "Confirmed" ? "" : "secondary assignment-decline"
                  }
                  disabled={!!response || assignment.status === status}
                  aria-busy={
                    response?.assignmentId === assignment.id &&
                    response.status === status
                  }
                  onClick={async () => {
                    responding.current = true;
                    pending.current?.abort();
                    setResponse({ assignmentId: assignment.id, status });
                    setError("");
                    try {
                      setAssignments(
                        await api<Assignment[]>(
                          `/auth/assignments/${assignment.id}`,
                          "PUT",
                          { revision: assignment.revision, status },
                        ),
                      );
                    } catch (e) {
                      setError((e as Error).message);
                      responding.current = false;
                      await refresh();
                    } finally {
                      responding.current = false;
                      setResponse(undefined);
                    }
                  }}
                >
                  <AppIcon name={status === "Confirmed" ? "check" : "close"} />
                  {status === "Confirmed" ? tr("Confirm") : tr("Decline")}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
