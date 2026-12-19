'use client';

import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { AuthUser } from '@worksphere/shared';
import { apiFetch } from './api';

interface AuthContextValue {
  user: AuthUser | null;
  accessToken: string | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  setSession: (user: AuthUser, accessToken: string, refreshToken: string) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const STORAGE_KEY = 'worksphere_session';

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [refreshToken, setRefreshToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { user: AuthUser; accessToken: string; refreshToken: string };
        setUser(parsed.user);
        setAccessToken(parsed.accessToken);
        setRefreshToken(parsed.refreshToken);
      }
    } catch {
      localStorage.removeItem(STORAGE_KEY);
    } finally {
      setLoading(false);
    }
  }, []);

  const setSession = useCallback((nextUser: AuthUser, nextAccess: string, nextRefresh: string) => {
    setUser(nextUser);
    setAccessToken(nextAccess);
    setRefreshToken(nextRefresh);
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ user: nextUser, accessToken: nextAccess, refreshToken: nextRefresh })
    );
  }, []);

  const login = useCallback(
    async (email: string, password: string) => {
      const data = await apiFetch<{ user: AuthUser; accessToken: string; refreshToken: string }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      setSession(data.user, data.accessToken, data.refreshToken);
    },
    [setSession]
  );

  const logout = useCallback(async () => {
    if (accessToken) {
      await apiFetch('/auth/logout', {
        method: 'POST',
        token: accessToken,
        body: JSON.stringify({ refreshToken }),
      }).catch(() => undefined);
    }
    setUser(null);
    setAccessToken(null);
    setRefreshToken(null);
    localStorage.removeItem(STORAGE_KEY);
  }, [accessToken, refreshToken]);

  return (
    <AuthContext.Provider value={{ user, accessToken, loading, login, logout, setSession }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
