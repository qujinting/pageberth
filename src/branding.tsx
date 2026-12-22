import * as React from "react";
import { api } from "./api";

export interface Branding {
  nameZh: string;
  nameEn: string;
  icon: string;
}

export const DEFAULT_BRANDING: Branding = {
  nameZh: "存念",
  nameEn: "Pageberth",
  icon: "",
};

interface BrandingState {
  brand: Branding;
  refresh: () => Promise<void>;
}

const BrandingContext = React.createContext<BrandingState>({
  brand: DEFAULT_BRANDING,
  refresh: async () => undefined,
});

function normalizeBranding(raw: Partial<Branding> | null | undefined): Branding {
  return {
    nameZh: typeof raw?.nameZh === "string" && raw.nameZh.trim() ? raw.nameZh.trim() : DEFAULT_BRANDING.nameZh,
    nameEn: typeof raw?.nameEn === "string" && raw.nameEn.trim() ? raw.nameEn.trim() : DEFAULT_BRANDING.nameEn,
    icon: typeof raw?.icon === "string" && raw.icon.startsWith("data:image/") ? raw.icon : "",
  };
}

export function BrandProvider({ children }: { children: React.ReactNode }) {
  const [brand, setBrand] = React.useState<Branding>(DEFAULT_BRANDING);

  const refresh = React.useCallback(async () => {
    try {
      const data = await api<Partial<Branding>>("/api/branding");
      setBrand(normalizeBranding(data));
    } catch {
      /* keep the current/default brand when the endpoint is temporarily unavailable */
    }
  }, []);

  React.useEffect(() => {
    void refresh();
  }, [refresh]);

  React.useEffect(() => {
    const isDefault = brand.nameZh === DEFAULT_BRANDING.nameZh && brand.nameEn === DEFAULT_BRANDING.nameEn;
    document.title = isDefault ? `${DEFAULT_BRANDING.nameZh} · 一起写点东西` : `${brand.nameZh} · ${brand.nameEn}`;
    const link = document.querySelector('link[rel="icon"]') as HTMLLinkElement | null;
    if (link) {
      if (brand.icon) {
        const mime = /^data:([^;]+);/.exec(brand.icon)?.[1] || "image/png";
        link.href = brand.icon;
        link.type = mime;
      } else {
        link.href = "/favicon.svg";
        link.type = "image/svg+xml";
      }
    }
  }, [brand]);

  const value = React.useMemo(() => ({ brand, refresh }), [brand, refresh]);
  return <BrandingContext.Provider value={value}>{children}</BrandingContext.Provider>;
}

export function useBranding(): BrandingState {
  return React.useContext(BrandingContext);
}
