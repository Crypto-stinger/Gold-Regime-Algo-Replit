import type { Express } from "express";
import { authStorage } from "./storage";
import { isAuthenticated, replitAuthEnabled } from "./replitAuth";

// Register auth-specific routes
export function registerAuthRoutes(app: Express): void {
  // Local/test mode: passport/session are not installed, so serve a lightweight
  // stub instead of touching req.isAuthenticated (which would be undefined).
  if (!replitAuthEnabled()) {
    app.get("/api/auth/user", (_req, res) => {
      res.json({
        id: "local-desktop-user",
        email: "local@gold-regime-lab",
        firstName: "Nigel",
        lastName: "Local",
        profileImageUrl: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
    });
    return;
  }

  // Get current authenticated user
  app.get("/api/auth/user", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user.claims.sub;
      const user = await authStorage.getUser(userId);
      res.json(user);
    } catch (error) {
      console.error("Error fetching user:", error);
      res.status(500).json({ message: "Failed to fetch user" });
    }
  });
}
