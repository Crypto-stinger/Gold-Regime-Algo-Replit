import express, { type Request, Response, NextFunction } from "express";
import { registerRoutes } from "./routes";
import { serveStatic } from "./static";
import { createServer } from "http";
import https from "https";
import { loadCachedDataFromDB, autoRefreshIfStale, fetchGVZData, fetchCOTData, fetchSGEData } from "./data-fetcher";
import { storage } from "./storage";
import { autoConnectAndTrade } from "./routes";
import { startGoldviewfxScheduler } from "./goldviewfx-fetcher";
import { setupAuth, registerAuthRoutes, isAuthenticated, replitAuthEnabled } from "./replit_integrations/auth";
import { startWatchdog } from "./system-watchdog";

// Brighten console output by a notch — wraps every log line in bright-white
// ANSI so it stands out a little more in the workspace console without going
// full bold/glaring.
const BRIGHT = "\x1b[38;2;220;230;255m";
const RESET = "\x1b[0m";
const _origLog = console.log.bind(console);
const _origWarn = console.warn.bind(console);
const _origError = console.error.bind(console);
console.log = (...args: any[]) => _origLog(BRIGHT + args.map(a => typeof a === "string" ? a : JSON.stringify(a)).join(" ") + RESET);
console.warn = (...args: any[]) => _origWarn(BRIGHT + args.map(a => typeof a === "string" ? a : JSON.stringify(a)).join(" ") + RESET);
console.error = (...args: any[]) => _origError(BRIGHT + args.map(a => typeof a === "string" ? a : JSON.stringify(a)).join(" ") + RESET);

const app = express();
const httpServer = createServer(app);
const startupJobsEnabled = process.env.STARTUP_JOBS !== "disabled";

declare module "http" {
  interface IncomingMessage {
    rawBody: unknown;
  }
}

app.use(
  express.json({
    limit: "50mb",
    verify: (req, _res, buf) => {
      req.rawBody = buf;
    },
  }),
);

app.use(express.urlencoded({ extended: false }));

export function log(message: string, source = "express") {
  const formattedTime = new Date().toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  });

  console.log(`${formattedTime} [${source}] ${message}`);
}

const NOISY_GET_PATHS = new Set([
  "/api/locked-params",
  "/api/locked-params/changelog",
  "/api/agents/status",
  "/api/active-strategy-summary",
  "/api/strategies/recommended",
  "/api/backtests",
  "/api/backtests/leaderboard",
  "/api/market/status",
  "/api/market/db-status",
  "/api/chart-data",
  "/api/performance-score",
  "/api/watchlist/prices",
  "/api/live-trading/status",
  "/api/live-trading/account-info",
  "/api/live-trades",
  "/api/ai/chat/history",
  "/api/ai/auto-tune/status",
  "/api/ai-optimize/progress",
  "/api/batch-sweep/progress",
]);

app.use((req, res, next) => {
  const start = Date.now();
  const path = req.path;
  let capturedJsonResponse: Record<string, any> | undefined = undefined;

  const originalResJson = res.json;
  res.json = function (bodyJson, ...args) {
    capturedJsonResponse = bodyJson;
    return originalResJson.apply(res, [bodyJson, ...args]);
  };

  res.on("finish", () => {
    const duration = Date.now() - start;
    if (!path.startsWith("/api")) return;

    const isError = res.statusCode >= 400;
    const isQuietGet = req.method === "GET" && NOISY_GET_PATHS.has(path) && !isError;
    if (isQuietGet) return;

    const slowTag = duration > 1000 ? " (slow)" : "";
    let line = `${req.method} ${path} → ${res.statusCode} in ${duration}ms${slowTag}`;
    if (isError && capturedJsonResponse) {
      const msg = (capturedJsonResponse as any).message || JSON.stringify(capturedJsonResponse).slice(0, 200);
      line += ` — ${msg}`;
    }
    log(line);
  });

  next();
});

app.use("/api", (_req, res, next) => {
  res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
  res.setHeader("Pragma", "no-cache");
  res.setHeader("Expires", "0");
  next();
});

app.get("/healthz", (_req, res) => {
  res.status(200).json({ status: "ok", uptime: process.uptime() });
});



(async () => {
  // Fail-loud on unsafe prod config: production should keep Replit auth on.
  // AUTH_MODE unset falls back to env-var presence (REPL_ID + SESSION_SECRET +
  // DATABASE_URL are all set in prod), so this only fires on real misconfig/drift.
  if (process.env.NODE_ENV === "production" && !replitAuthEnabled()) {
    console.warn(
      "[auth] WARNING: production is running with Replit auth DISABLED — all API routes are UNPROTECTED. Set AUTH_MODE=replit (or restore REPL_ID/SESSION_SECRET/DATABASE_URL) to require login."
    );
  }

  await setupAuth(app);
  registerAuthRoutes(app);

  const authExemptPaths = ["/api/login", "/api/logout", "/api/callback", "/api/auth/user", "/healthz", "/api/internal/batch-backtest", "/api/internal/seed-strategies", "/api/ctrader/auth-url"];
  app.use((req, res, next) => {
    if (!req.path.startsWith("/api") || authExemptPaths.includes(req.path)) {
      return next();
    }
    return isAuthenticated(req, res, next);
  });

  await registerRoutes(httpServer, app);

  if (startupJobsEnabled) {
    const { startSituationReportScheduler } = await import("./situation-report");
    startSituationReportScheduler();

    const { startMorningBriefingScheduler } = await import("./morning-briefing");
    startMorningBriefingScheduler();

    const { startDailyReviewScheduler } = await import("./daily-review");
    startDailyReviewScheduler();

    const { startStrategyLearnerScheduler } = await import("./strategy-learner");
    startStrategyLearnerScheduler();
  } else {
    log("Startup jobs disabled for this local dashboard session.", "startup");
  }

  app.use((err: any, _req: Request, res: Response, next: NextFunction) => {
    const status = err.status || err.statusCode || 500;
    const message = err.message || "Internal Server Error";

    console.error("Internal Server Error:", err);

    if (res.headersSent) {
      return next(err);
    }

    return res.status(status).json({ message });
  });

  // importantly only setup vite in development and after
  // setting up all the other routes so the catch-all route
  // doesn't interfere with the other routes
  if (process.env.NODE_ENV === "production") {
    serveStatic(app);
  } else {
    const { setupVite } = await import("./vite");
    await setupVite(httpServer, app);
  }

  // ALWAYS serve the app on the port specified in the environment variable PORT
  // Other ports are firewalled. Default to 5000 if not specified.
  // this serves both the API and the client.
  // It is the only port that is not firewalled.
  const port = parseInt(process.env.PORT || "5000", 10);

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    // Respond to restart requests PROMPTLY. Previously production ignored SIGTERM
    // to "keep the trader running", but the platform then force-killed the process
    // after a long grace period (~9 min in prod logs), turning a quick restart into
    // a long outage. Exiting fast lets the platform reboot in <1 min; on reboot
    // autoConnectAndTrade() auto-reconnects to cTrader and resumes trading, and
    // reconcile recovers any open positions. Net: far less downtime, self-healing.
    log(`Got ${signal} — shutting down promptly so the platform can restart us fast (trading auto-resumes on reboot).`, "shutdown");
    httpServer.close(() => process.exit(0));
    // Safety net: if the server doesn't close cleanly within 3s, exit anyway so we
    // never stall the restart and trigger a slow force-kill.
    setTimeout(() => process.exit(0), 3000).unref();
  };

  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));

  process.on("unhandledRejection", (reason: any) => {
    console.error("Caught an unhandled promise rejection (something async failed without being awaited):", reason?.message || reason);
  });

  process.on("uncaughtException", (err: any) => {
    console.error("Caught an uncaught exception (an unexpected error escaped):", err?.message || err);
  });

  const listenOptions =
    process.platform === "win32"
      ? { port, host: "0.0.0.0" }
      : { port, host: "0.0.0.0", reusePort: true };

  httpServer.listen(
    listenOptions,
    () => {
      log(`Server is up and listening on port ${port}.`);

      if (!startupJobsEnabled) {
        log("Background schedulers, auto-refresh, watchdog, and cTrader auto-connect are disabled.", "startup");
        return;
      }

      loadCachedDataFromDB()
        .then(async (counts) => {
          log(`Loaded price history from the database — ${counts.m1} 1-minute, ${counts.m15} 15-minute, ${counts.h1} 1-hour, ${counts.h4} 4-hour, and ${counts.daily} daily candles ready to use.`, "startup");
          try {
            await storage.seedHistoricalTrades();
            await storage.seedCuratedStrategies();
          } catch (err: any) {
            console.error("[seed] Failed to seed data:", err.message);
          }
          const refreshed = await autoRefreshIfStale();
          if (refreshed) {
            log(`Auto-refresh finished — price data is now up to date.`, "startup");
          }
          try {
            await fetchGVZData();
            log(`Gold volatility readings (GVZ) are loaded and ready.`, "startup");
          } catch (err: any) {
            log(`Couldn't load GVZ data — ${err.message}`, "startup");
          }
          try {
            await fetchCOTData();
            log(`Commitments of Traders (COT) data is loaded and ready.`, "startup");
          } catch (err: any) {
            log(`Couldn't load COT data — ${err.message}`, "startup");
          }
          try {
            await fetchSGEData();
            log(`Shanghai Gold Exchange (SGE) premium data is loaded and ready.`, "startup");
          } catch (err: any) {
            log(`Couldn't load SGE data — ${err.message}`, "startup");
          }
        })
        .catch((err: any) => {
          log(`Hit a problem loading or refreshing price data — ${err.message}`, "startup");
        })
        .finally(async () => {
          const STARTUP_DELAY = process.env.NODE_ENV === "production" ? 60_000 : 5_000;
          console.log(`Auto-connect: waiting ${STARTUP_DELAY / 1000} seconds before the first attempt to connect to cTrader.`);
          setTimeout(async () => {
            try {
              await autoConnectAndTrade();
            } catch (err: any) {
              log(`Auto-connect to cTrader didn't succeed — ${err.message}`, "startup");
            }
          }, STARTUP_DELAY);
          startGoldviewfxScheduler();
          startWatchdog();

          const DATA_REFRESH_INTERVAL = 60 * 60 * 1000;
          setInterval(async () => {
            try {
              const refreshed = await autoRefreshIfStale();
              if (refreshed) {
                log("Hourly refresh finished — candles are up to date.", "auto-refresh");
              }
            } catch (err: any) {
              log(`Hourly refresh hit a problem — ${err.message}`, "auto-refresh");
            }
          }, DATA_REFRESH_INTERVAL);
        });

      if (process.env.NODE_ENV === "production") {
        const KEEPALIVE_INTERVAL = 4 * 60 * 1000;
        // REPLIT_DOMAINS is a comma-separated list (e.g. "foo.replit.app,custom.com").
        // Using it raw as a hostname produces getaddrinfo ENOTFOUND. Split it, and
        // prefer a *.replit.app domain (always resolves) over a custom domain (which
        // may be unresolvable, e.g. stuck in registrar clientHold — see Known Issue #1).
        const domainList = (process.env.REPLIT_DOMAINS || process.env.REPL_SLUG || "")
          .split(",")
          .map((d) => d.trim())
          .filter(Boolean);
        const domain = domainList.find((d) => d.endsWith(".replit.app")) || domainList[0];
        if (domain) {
          const pingUrl = `https://${domain}/healthz`;
          setInterval(() => {
            https.get(pingUrl, (res) => {
              res.resume();
              log(`Keepalive ping went through — server has been up for ${Math.floor(process.uptime())} seconds.`, "keepalive");
            }).on("error", (err) => {
              log(`Keepalive ping couldn't reach the server — ${err.message}`, "keepalive");
            });
          }, KEEPALIVE_INTERVAL);
          log(`Keepalive is active — pinging ${pingUrl} every 4 minutes to stop the server going idle.`, "startup");
        } else {
          log("Heads up — couldn't find a public domain, so the keepalive pings are switched off.", "startup");
        }
      }
    },
  );
})();
