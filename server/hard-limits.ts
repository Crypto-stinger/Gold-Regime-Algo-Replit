// ---------------------------------------------------------------------------
// HARD LIMITS — configurable per account type. These are the non-negotiable
// boundaries enforced at load time, in AI prompts, and in the risk validator.
// Changing these requires a code update and is logged as a strategy change.
// Extracted to its own module to avoid circular imports with storage.ts.
// ---------------------------------------------------------------------------
export const HARD_LIMITS = {
  leverage: 100,           // FTMO 2-Step Swing: 1:100
  maxDrawdownPct: 10,      // FTMO static max loss (10% of initial balance)
  startingBalance: 100000, // FTMO $100K account
  maxDailyLossPct: 5,      // FTMO daily loss limit (5% of initial balance)
  minStartingBalance: 1000, // Absolute floor for any account type
};
