import * as React from "react";
import { api } from "./api";
import type { User } from "./types";

interface AuthState {
  loading: boolean;
  needsSetup: boolean;
  user: User | null;
  refresh: () => Promise<void>;
  setUser: (u: User | null) => void;
  logout: () => Promise<void>;
}

const AuthContext = React.createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [loading, setLoading] = React.useState(true);
  const [needsSetup, setNeedsSetup] = React.useState(false);
  const [user, setUser] = React.useState<User | null>(null);

  const refresh = React.useCallback(async () => {
    try {
      const data = await api<{ needsSetup: boolean; user: User | null }>("/api/auth/status");
      setNeedsSetup(data.needsSetup);
      setUser(data.user);
    } catch {
      setUser(null);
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
  }, []);

  const value = React.useMemo(
    () => ({ loading, needsSetup, user, refresh, setUser, logout }),
    [loading, needsSetup, user, refresh, logout],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = React.useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
