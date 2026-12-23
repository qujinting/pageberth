import * as React from "react";
import { api } from "./api";
import type { User } from "./types";

interface AuthState {
  loading: boolean;
  needsSetup: boolean;
  user: User | null;
  features: {
    adminConsole: boolean;
    maxUploadBytes: number;
    registration: boolean;
  };
  refresh: () => Promise<void>;
  setUser: (u: User | null) => void;
  logout: () => Promise<void>;
}

const AuthContext = React.createContext<AuthState | null>(null);
const DEFAULT_FEATURES = { adminConsole: false, maxUploadBytes: 10 * 1024 * 1024, registration: false };

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [loading, setLoading] = React.useState(true);
const [needsSetup, setNeedsSetup] = React.useState(false);
const [user, setUser] = React.useState<User | null>(null);
const [features, setFeatures] = React.useState(DEFAULT_FEATURES);

  const refresh = React.useCallback(async () => {
    try {
      const data = await api<{
        needsSetup: boolean;
        user: User | null;
        features?: { adminConsole?: boolean; maxUploadBytes?: number; registration?: boolean };
      }>("/api/auth/status");
      setNeedsSetup(data.needsSetup);
      setUser(data.user);
      setFeatures({
        adminConsole: Boolean(data.features?.adminConsole),
        maxUploadBytes: data.features?.maxUploadBytes || 10 * 1024 * 1024,
        registration: Boolean(data.features?.registration),
      });
    } catch {
      setUser(null);
      setFeatures(DEFAULT_FEATURES);
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void refresh();
  }, [refresh]);

  const logout = React.useCallback(async () => {
    try {
      await api("/api/auth/logout", { method: "POST" });
    } catch {
      /* session is cleared locally regardless */
    }
    setUser(null);
    setFeatures((f) => ({ ...f, adminConsole: false }));
  }, []);

  const value = React.useMemo(
    () => ({ loading, needsSetup, user, features, refresh, setUser, logout }),
    [loading, needsSetup, user, features, refresh, logout],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = React.useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
