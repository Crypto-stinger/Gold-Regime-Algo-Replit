import type { BacktestResult } from "../shared/schema";

export interface IStorage {
  saveBacktestResult(result: BacktestResult): Promise<BacktestResult>;
  getBacktestResult(id: string): Promise<BacktestResult | undefined>;
  listBacktestResults(): Promise<BacktestResult[]>;
  deleteBacktestResult(id: string): Promise<void>;
}

export class MemStorage implements IStorage {
  private results: Map<string, BacktestResult>;

  constructor() {
    this.results = new Map();
  }

  async saveBacktestResult(result: BacktestResult): Promise<BacktestResult> {
    this.results.set(result.id, result);
    return result;
  }

  async getBacktestResult(id: string): Promise<BacktestResult | undefined> {
    return this.results.get(id);
  }

  async listBacktestResults(): Promise<BacktestResult[]> {
    return Array.from(this.results.values()).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }

  async deleteBacktestResult(id: string): Promise<void> {
    this.results.delete(id);
  }
}

export const storage = new MemStorage();
