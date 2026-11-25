import { t as tr, localizeMessage } from "./i18n";
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}
export async function api<T>(
  path: string,
  method = "GET",
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch("/api" + path, {
    method,
    signal,
    cache: path.startsWith("/auth/assignments") ? "no-store" : "default",
    headers:
      body === undefined || body instanceof FormData
        ? {}
        : { "Content-Type": "application/json" },
    body:
      body === undefined
        ? undefined
        : body instanceof FormData
          ? body
          : JSON.stringify(body),
  });
  if (!response.ok) {
    let message = tr("Request failed");
    try {
      const data = await response.json();
      message = data.issues?.[0]?.message ?? data.message ?? message;
    } catch {}
    throw new ApiError(localizeMessage(message), response.status);
  }
  return response.json();
}
