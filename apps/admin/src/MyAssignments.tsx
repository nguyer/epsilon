import { useEffect, useState } from "react";
import { usePreparation } from "./offline/Preparation";
import { useOfflineSession, useCurrentUser, canAccess } from "./auth";
import { StaffingIndicator } from "./StaffingIndicator";
import { AppIcon } from "./AppIcon";
import { appHref, followAppLink } from "./routes";
import { t as tr, getLanguage } from "./i18n";

import "./staffing.css";
export function MyAssignments() {
  const user = useCurrentUser();
  const { rows, assignments, reply, responseError, waiting } = usePreparation();
  const [error, setError] = useState("");
  const offline = useOfflineSession();
  useEffect(() => {
    const id = new URLSearchParams(location.search).get("assignment");
    if (!id || !assignments.some((assignment) => assignment.id === id)) return;
    document
      .getElementById(`assignment-${id}`)
      ?.scrollIntoView({ block: "nearest" });
  }, [assignments]);
  if (!assignments.length && !error && !responseError) return null;
  return (
    <section
      className="dashboard-assignments"
      aria-label={tr("My assignments")}
    >
      <h2>{tr("My assignments")}</h2>
      {(error || responseError) && (
        <p role="alert" className="error">
          {error || responseError}
        </p>
      )}
      <div className="dashboard-assignment-list">
        {assignments.map((assignment) => {
          const saved = rows.find((r) => r.id === assignment.serviceId);
          const links = (["plans", "charts", "slides"] as const).filter(
            (app) =>
              canAccess(user, app) &&
              (!offline || (app === "plans" ? saved?.plan : saved?.[app])),
          );
          return (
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
                  {links.includes("plans") ? (
                    <a
                      className="assignment-service-link"
                      href={appHref("/plans/services/" + assignment.serviceId)}
                      onClick={(event) => followAppLink(event, offline)}
                    >
                      {assignment.serviceTitle}
                    </a>
                  ) : (
                    assignment.serviceTitle
                  )}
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
                {links.length > 0 && (
                  <div className="assignment-links">
                    {links.map((app) => (
                      <a
                        key={app}
                        href={appHref(
                          "/" + app + "/services/" + assignment.serviceId,
                        )}
                        onClick={(event) => followAppLink(event, offline)}
                      >
                        <AppIcon
                          name={
                            app === "plans"
                              ? "calendar"
                              : app === "charts"
                                ? "book"
                                : "slides"
                          }
                        />
                        {app === "plans"
                          ? tr("Plans")
                          : app === "charts"
                            ? tr("Charts")
                            : tr("Slides")}
                      </a>
                    ))}
                  </div>
                )}
                {waiting.some((w) => w.id === assignment.id) && (
                  <small role="status">{tr("Waiting to sync")}</small>
                )}
              </div>
              <div className="assignment-response">
                {(["Confirmed", "Declined"] as const).map((status) => (
                  <button
                    key={status}
                    type="button"
                    className={
                      status === "Confirmed"
                        ? ""
                        : "secondary assignment-decline"
                    }
                    disabled={assignment.status === status}
                    onClick={() => {
                      setError("");
                      void reply(assignment, status).catch((e: Error) =>
                        setError(e.message),
                      );
                    }}
                  >
                    <AppIcon
                      name={status === "Confirmed" ? "check" : "close"}
                    />
                    {status === "Confirmed" ? tr("Confirm") : tr("Decline")}
                  </button>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
