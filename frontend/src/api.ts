export class ApiError extends Error {
  constructor(message: string, public status: number) { super(message); }
}

export async function api<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  let response: Response;
  const form = body instanceof FormData;
  const timeout = AbortSignal.timeout(form ? 30000 : path.endsWith("/guess") ? 25000 : 12000);
  try {
    response = await fetch(`/api${path}`, {
      method: body === undefined ? "GET" : "POST",
      credentials: "same-origin",
      headers: body === undefined || form ? {} : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : form ? body : JSON.stringify(body),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new ApiError("ติดต่อเซิร์ฟเวอร์ไม่ได้ ลองเช็กการเชื่อมต่ออีกครั้ง", 0);
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new ApiError(data.error || (response.status === 413 ? "ข้อมูลที่ส่งมีขนาดใหญ่เกินกำหนด" : "เซิร์ฟเวอร์ยังไม่พร้อม ลองอีกครั้งนะ"), response.status);
  return data as T;
}

export function time(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map(n => String(n).padStart(2, "0")).join(":");
}
