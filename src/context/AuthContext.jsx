import { createContext, useContext } from "react";
// Legacy Ascend-only consumers remain signed out. ArkV2 accounts are exposed on /ascend.
const offline = {
      user: null,
      userData: null,
      loading: false,
      error: null,
      isAuthenticated: false,
      isEmailVerified: false,
      register: async () => ({ success: false, error: "Legacy Ascend accounts are disabled" }),
      login: async () => ({ success: false, error: "Legacy Ascend accounts are disabled" }),
      logout: async () => ({ success: false, error: "Legacy Ascend accounts are disabled" }),
      googleSignIn: async () => ({ success: false, error: "Legacy Ascend accounts are disabled" }),
      forgotPassword: async () => ({ success: false, error: "Legacy Ascend accounts are disabled" }),
      updateProfile: async () => ({ success: false, error: "Legacy Ascend accounts are disabled" }),
      updatePassword: async () => ({ success: false, error: "Legacy Ascend accounts are disabled" }),
      removeAccount: async () => ({ success: false, error: "Legacy Ascend accounts are disabled" }),
      updateData: async () => ({ success: false, error: "Legacy Ascend accounts are disabled" }),
      resendVerificationEmail: async () => ({
        success: false,
        error: "Legacy Ascend accounts are disabled",
      }),
      reloadUser: async () => ({ success: false, error: "Legacy Ascend accounts are disabled" }),
      twoFactorUser: null,
      completeTwoFactor: async () => {},
      clearError: () => {},
    };
const AuthContext = createContext(offline);
export const useAuth = () => useContext(AuthContext);
export const AuthProvider = ({ children }) => <AuthContext.Provider value={offline}>{children}</AuthContext.Provider>;
export default AuthContext;
