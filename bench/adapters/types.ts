import type { Condition } from "../scenarios/types";
import type { TraceMetrics } from "../trace";

export type HarnessName = "claude-code" | "codex" | "pi" | "gemini-cli" | "copilot";

/** input is the uncached part of the prompt on every harness; cache reads and writes are separate. */
export interface TokenUsage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface Telemetry {
  tokens: TokenUsage | null;
  costUsd: number | null;
  turns: number | null;
  toolCalls: Record<string, number> | null;
  commands: string[] | null;
  finalMessage: string | null;
  model: string | null;
  trace?: TraceMetrics;
  /** skills the main thread loaded, first seen first; set only when a run loads one */
  skills?: string[];
}

export const EMPTY_TELEMETRY: Telemetry = {
  tokens: null,
  costUsd: null,
  turns: null,
  toolCalls: null,
  commands: null,
  finalMessage: null,
  model: null,
};

export interface Isolation {
  mode: string;
  env: Record<string, string>;
  args(condition: Condition, fixtureDir: string): string[];
  /** Copies the user's current login in again: a long run's first copy can expire mid-run. */
  refresh?(): Promise<void>;
  cleanup(): Promise<void>;
}

export interface IsolateOptions {
  home: string;
  tmp: string;
  /** credentials source for API-key auth; defaults to process.env */
  env?: NodeJS.ProcessEnv;
}

export interface Detection {
  available: boolean;
  version?: string;
  reason?: string;
}

export interface RunOptions {
  cwd: string;
  prompt: string;
  model: string | undefined;
  timeoutMs: number;
  env: Record<string, string>;
  rawLogPath: string;
  extraArgs?: string[];
}

export interface RunOutcome {
  exitCode: number | null;
  timedOut: boolean;
  durationMs: number;
  telemetry: Telemetry;
  rawLogPath: string;
  stderr?: string;
}

export interface Adapter {
  name: HarnessName;
  defaultModel: string | undefined;
  envPassthrough: string[];
  /** arguments that turn off the harness's web tools; absent when it has none to turn off */
  offlineArgs?: string[];
  detect(): Promise<Detection>;
  isolate(opts: IsolateOptions): Promise<Isolation | null>;
  run(opts: RunOptions): Promise<RunOutcome>;
}

export function addCount(counts: Record<string, number>, key: string): void {
  counts[key] = (counts[key] ?? 0) + 1;
}
