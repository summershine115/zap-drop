import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { en } from "./en";
import type { Locale, Translations } from "./types";
import { zhCN } from "./zh-CN";

export const LOCALE_STORAGE_KEY = "zapdrop.locale";

const DICTIONARIES: Record<Locale, Translations> = {
  "zh-CN": zhCN,
  en,
};

function isLocale(value: unknown): value is Locale {
  return value === "zh-CN" || value === "en";
}

export function detectSystemLocale(): Locale {
  if (typeof navigator === "undefined") {
    return "en";
  }
  const candidates =
    Array.isArray(navigator.languages) && navigator.languages.length > 0
      ? navigator.languages
      : [navigator.language];
  const primary = candidates.find(
    (entry) => typeof entry === "string" && entry.trim().length > 0,
  );
  if (primary && /^zh(?:$|[-_])/i.test(primary.trim())) {
    return "zh-CN";
  }
  return "en";
}

export function getStoredLocale(): Locale | null {
  if (typeof window === "undefined") {
    return null;
  }
  try {
    const raw = window.localStorage.getItem(LOCALE_STORAGE_KEY);
    return isLocale(raw) ? raw : null;
  } catch {
    return null;
  }
}

export function saveLocale(locale: Locale): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
  } catch {
    // Ignore storage quota or privacy-mode failures.
  }
}

export function resolveInitialLocale(): Locale {
  return getStoredLocale() ?? detectSystemLocale();
}

export function applyDocumentLocale(locale: Locale): void {
  if (typeof document !== "undefined" && document.documentElement) {
    document.documentElement.lang = locale;
  }
}

export function getTranslations(locale: Locale): Translations {
  return DICTIONARIES[locale];
}

interface I18nContextValue {
  locale: Locale;
  t: Translations;
  setLocale: (next: Locale) => void;
  toggleLocale: () => void;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(() => resolveInitialLocale());

  useEffect(() => {
    applyDocumentLocale(locale);
  }, [locale]);

  const setLocale = useCallback((next: Locale) => {
    applyDocumentLocale(next);
    saveLocale(next);
    setLocaleState(next);
  }, []);

  const toggleLocale = useCallback(() => {
    setLocaleState((current) => {
      const next: Locale = current === "zh-CN" ? "en" : "zh-CN";
      applyDocumentLocale(next);
      saveLocale(next);
      return next;
    });
  }, []);

  const value = useMemo<I18nContextValue>(
    () => ({
      locale,
      t: getTranslations(locale),
      setLocale,
      toggleLocale,
    }),
    [locale, setLocale, toggleLocale],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    throw new Error("useI18n must be used within an I18nProvider");
  }
  return ctx;
}

export { en, zhCN };
export type {
  ItemErrorReasonCode,
  Locale,
  NoticeDescriptor,
  RejectedReasonCode,
  RevocationReasonKey,
  Translations,
} from "./types";
