import { getLanguage, t as tr, localizeMessage } from "./i18n";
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

// Use the same account and locale as fetch for uploads with byte progress.
export function sessionToken(): string | undefined {
  try {
    return JSON.parse(sessionStorage.getItem("church.slides.session") || "null")
      ?.token;
  } catch {
    return undefined;
  }
}

export function uploadForm<T>(
  path: string,
  body: FormData,
  progress: (percent: number) => void,
  token = sessionToken(),
  signal?: AbortSignal,
): Promise<T> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const xhr = new XMLHttpRequest();
    const abort = () => xhr.abort();
    xhr.open("POST", "/api" + path);
    xhr.responseType = "json";
    xhr.setRequestHeader("Accept-Language", getLanguage());
    if (token) xhr.setRequestHeader("Authorization", "Bearer " + token);
    let last = -1;
    xhr.upload.onprogress = (event) => {
      if (!event.lengthComputable || !event.total) return;
      const percent = Math.floor((100 * event.loaded) / event.total);
      if (percent !== last) {
        last = percent;
        progress(percent);
      }
    };
    xhr.onloadend = () => signal?.removeEventListener("abort", abort);
    xhr.onabort = () =>
      reject(signal?.reason ?? new TypeError(tr("Upload failed.")));
    xhr.onerror = () =>
      reject(new TypeError(tr("Connection lost. Try again when connected.")));
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve(xhr.response);
      else
        reject(
          new ApiError(
            localizeMessage(
              xhr.response?.issues?.[0]?.message ??
                xhr.response?.message ??
                tr("Upload failed."),
            ),
            xhr.status,
          ),
        );
    };
    signal?.addEventListener("abort", abort, { once: true });
    xhr.send(body);
  });
}
