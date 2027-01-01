import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App.jsx";
import { Toaster } from "./components/ui/sonner";
import { AuthProvider } from "./context/AuthContext";
import { BrowserRouter } from "react-router-dom";
import { FollowProvider } from "./context/FollowContext";
import { PostProvider } from "./context/PostContext";
import { NotificationProvider } from "./context/NotificationContext";
import { ThemeProvider } from "./context/ThemeContext";

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <BrowserRouter>
      <ThemeProvider>
        <AuthProvider>
          <FollowProvider>
            <PostProvider>
              <NotificationProvider>
                <App />
                <Toaster />
              </NotificationProvider>
            </PostProvider>
          </FollowProvider>
        </AuthProvider>
      </ThemeProvider>
    </BrowserRouter>
  </StrictMode>,
);

// feat: add notification system in backend

// feat: implement chat details and report/delete dialogs

// feat: enhance message service with delete conversation and report user functions
