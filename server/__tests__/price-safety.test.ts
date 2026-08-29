import { isFinitePositive, isPlausiblePrice, isValidOhlc, isValidVolume, isWithinPriceBand, XAUUSD_PRICE_BAND } from "../price-safety";

let passed = 0;
let failed = 0;
function check(label: string, condition: boolean) {
  if (condition) {
    passed++;
    console.log(`✓ ${label}`);
  } else {
    failed++;
    console.error(`✗ ${label}`);
  }
}

check("accepts a finite positive market price", isFinitePositive(4600.25));
check("rejects zero, negative, NaN and infinity", !isFinitePositive(0) && !isFinitePositive(-1) && !isFinitePositive(NaN) && !isFinitePositive(Infinity));
check("accepts normal price movement for the same instrument", isPlausiblePrice(4000, 4600));
check("rejects a scale-decoded gold price", !isPlausiblePrice(1.17, 4600));
check("rejects a scale-decoded gold price without a reference", !isWithinPriceBand(1.17, XAUUSD_PRICE_BAND));
check("rejects zero and non-finite volumes", !isValidVolume(0) && !isValidVolume(NaN));
check(
  "accepts coherent OHLC data",
  isValidOhlc({ open: 4600, high: 4620, low: 4580, close: 4610, volume: 100 }),
);
check(
  "rejects malformed OHLC data",
  !isValidOhlc({ open: 4600, high: 4500, low: 4580, close: 4610, volume: 100 })
    && !isValidOhlc({ open: 4600, high: 4620, low: 0, close: 4610, volume: 100 }),
);

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exitCode = 1;