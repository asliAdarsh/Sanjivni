import { getLocales } from "expo-localization";
import i18n from "i18next";
import { initReactI18next } from "react-i18next";

import en from "./en.json";
import hi from "./hi.json";

export type AppLanguage = "en" | "hi";
export const LANGUAGES: AppLanguage[] = ["en", "hi"];

export const resources = {
  en: { translation: en },
  hi: { translation: hi },
} as const;

export function deviceLanguage(): AppLanguage {
  const locales = getLocales();
  return locales[0]?.languageCode === "hi" ? "hi" : "en";
}

if (!i18n.isInitialized) {
  void i18n.use(initReactI18next).init({
    resources,
    lng: deviceLanguage(),
    fallbackLng: "en",
    supportedLngs: LANGUAGES,
    interpolation: { escapeValue: false },
    returnNull: false,
    react: { useSuspense: false },
  });
}

export async function setLanguage(language: AppLanguage): Promise<void> {
  await i18n.changeLanguage(language);
}

export default i18n;
