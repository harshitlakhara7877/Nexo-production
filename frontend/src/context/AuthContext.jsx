import { createContext, useContext, useEffect, useState } from "react";
import api from "../services/api";

const AuthContext = createContext();

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  const fetchCurrentUser = async () => {
    try {
      const response = await api.get("/user/me");
      setUser(response.data.user);
    } catch (error) {
      setUser(null);
    } finally {
      setLoading(false);
    }
  };

  // Login and register only return a short user summary (`id`, no `_id` or
  // `following`), so load the same full user that a page refresh would.
  const loadSessionUser = async (summary) => {
    try {
      const response = await api.get("/user/me");
      setUser(response.data.user);
    } catch {
      setUser({ ...summary, _id: summary?._id ?? summary?.id });
    }
  };

  const login = async (credentials) => {
    const response = await api.post("/auth/login", credentials);

    await loadSessionUser(response.data.user);

    return response.data;
  };

  const register = async (userData) => {
    const response = await api.post("/auth/register", userData);

    await loadSessionUser(response.data.user);

    return response.data;
  };

  const logout = async () => {
    try {
      await api.post("/auth/logout");
    } finally {
      setUser(null);
    }
  };

  // Reload after a dropped connection. Keeps the current user if it fails.
  const refreshUser = async () => {
    try {
      const response = await api.get("/user/me");
      if (response.data?.user) setUser(response.data.user);
    } catch (error) {
      console.error("Refresh user error:", error);
    }
  };

  useEffect(() => {
    fetchCurrentUser();
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        setUser,
        loading,
        refreshUser,
        login,
        register,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);