import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";

import {
  apiRequest,
  getStoredToken,
  setStoredToken,
  setUnauthorizedHandler,
} from "../lib/apiClient";
import type {
  AuthConfigResponse,
  AuthResponse,
  GoogleAuthPayload,
  LoginPayload,
  OtpSendResponse,
  OtpVerifyPayload,
  ProfileUpdatePayload,
  RegisterPayload,
  UserResponse,
} from "../types/api";

interface AuthContextValue {
  user: UserResponse | null;
  token: string | null;
  isLoading: boolean;
  login: (payload: LoginPayload) => Promise<UserResponse>;
  register: (payload: RegisterPayload) => Promise<UserResponse>;
  sendOtp: (phoneNumber: string, purpose: "login" | "register") => Promise<OtpSendResponse>;
  verifyOtp: (payload: OtpVerifyPayload) => Promise<UserResponse>;
  signInWithGoogle: (payload: GoogleAuthPayload) => Promise<UserResponse>;
  fetchAuthConfig: () => Promise<AuthConfigResponse>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<UserResponse | null>;
  updateProfile: (payload: ProfileUpdatePayload) => Promise<UserResponse>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(() => getStoredToken());
  const [user, setUser] = useState<UserResponse | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(() => Boolean(getStoredToken()));

  const clearSession = useCallback(() => {
    setStoredToken(null);
    setToken(null);
    setUser(null);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      clearSession();
    });
    return () => setUnauthorizedHandler(null);
  }, [clearSession]);

  const refreshUser = useCallback(async (): Promise<UserResponse | null> => {
    const activeToken = getStoredToken();
    if (!activeToken) {
      setUser(null);
      setIsLoading(false);
      return null;
    }
    try {
      const me = await apiRequest<UserResponse>("/api/auth/me");
      setUser(me);
      setToken(activeToken);
      return me;
    } catch {
      clearSession();
      return null;
    } finally {
      setIsLoading(false);
    }
  }, [clearSession]);

  useEffect(() => {
    void refreshUser();
  }, [refreshUser]);

  const login = useCallback(async (payload: LoginPayload): Promise<UserResponse> => {
    const res = await apiRequest<AuthResponse>("/api/auth/login", {
      method: "POST",
      body: payload,
      skipAuth: true,
    });
    setStoredToken(res.token);
    setToken(res.token);
    setUser(res.user);
    return res.user;
  }, []);

  const register = useCallback(async (payload: RegisterPayload): Promise<UserResponse> => {
    const res = await apiRequest<AuthResponse>("/api/auth/register", {
      method: "POST",
      body: payload,
      skipAuth: true,
    });
    setStoredToken(res.token);
    setToken(res.token);
    setUser(res.user);
    return res.user;
  }, []);

  const sendOtp = useCallback(
    async (phoneNumber: string, purpose: "login" | "register"): Promise<OtpSendResponse> => {
      return apiRequest<OtpSendResponse>("/api/auth/otp/send", {
        method: "POST",
        body: { phone_number: phoneNumber, purpose },
        skipAuth: true,
      });
    },
    []
  );

  const verifyOtp = useCallback(async (payload: OtpVerifyPayload): Promise<UserResponse> => {
    const res = await apiRequest<AuthResponse>("/api/auth/otp/verify", {
      method: "POST",
      body: payload,
      skipAuth: true,
    });
    setStoredToken(res.token);
    setToken(res.token);
    setUser(res.user);
    return res.user;
  }, []);

  const signInWithGoogle = useCallback(
    async (payload: GoogleAuthPayload): Promise<UserResponse> => {
      const res = await apiRequest<AuthResponse>("/api/auth/google", {
        method: "POST",
        body: payload,
        skipAuth: true,
      });
      setStoredToken(res.token);
      setToken(res.token);
      setUser(res.user);
      return res.user;
    },
    []
  );

  const fetchAuthConfig = useCallback(async (): Promise<AuthConfigResponse> => {
    return apiRequest<AuthConfigResponse>("/api/auth/config", { skipAuth: true });
  }, []);

  const logout = useCallback(async (): Promise<void> => {
    if (getStoredToken()) {
      try {
        await apiRequest<{ status: string }>("/api/auth/logout", { method: "POST" });
      } catch {
        // Proceed with clearing client state even if server revocation fails
      }
    }
    clearSession();
  }, [clearSession]);

  const updateProfile = useCallback(
    async (payload: ProfileUpdatePayload): Promise<UserResponse> => {
      const updated = await apiRequest<UserResponse>("/api/auth/me", {
        method: "PATCH",
        body: payload,
      });
      setUser(updated);
      return updated;
    },
    []
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        isLoading,
        login,
        register,
        sendOtp,
        verifyOtp,
        signInWithGoogle,
        fetchAuthConfig,
        logout,
        refreshUser,
        updateProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
