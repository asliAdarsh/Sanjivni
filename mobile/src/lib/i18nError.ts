import type { TFunction } from "i18next";

/** Server/auth errors may be i18n keys or raw provider messages. */
export function translateError(t: TFunction, message: string | null | undefined): string | null {
  if (!message) return null;
  if (/^[a-z0-9_]+(\.[a-z0-9_]+)+$/i.test(message)) return t(message);
  return message;
}
