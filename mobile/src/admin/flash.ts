/** A one-line confirmation handed from a form screen to the screen it returns to. */
let pending = "";

export function flash(message: string): void {
  pending = message;
}

/** The waiting message, once. */
export function takeFlash(): string {
  const message = pending;
  pending = "";
  return message;
}
