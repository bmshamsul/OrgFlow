import { ApiError, apiFetch } from "../api";

/** Saves a blob under a name through a temporary link (the file never leaves the page). */
export function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Downloads through the API client's transport so the session cookie and CSRF rules apply. */
export async function downloadFrom(path: string, name: string): Promise<void> {
  const response = await apiFetch(`${window.location.origin}${path}`);
  if (!response.ok) throw new ApiError(response.status, `HTTP_${response.status}`, "");
  saveBlob(await response.blob(), name);
}
