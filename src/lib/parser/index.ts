import { parseReportStructure } from "./parse";
import { normalizeReport, type NormalizeOptions, type ParsedReport } from "./normalize";
import { looksLikeJsonReport, parseJsonReport } from "./json";

export { validateReport, sumEntries, compareTotals } from "./validate";
export type { ValidationResult, ValidateOptions, TotalComparison, TotalStatus } from "./validate";
export { contentHash, reportFingerprint, entrySignature, normalizeFoodName } from "./fingerprint";
export { PARSER_VERSION } from "./normalize";
export { JSON_PARSER_VERSION, JSON_SCHEMA_ID, extrasSummary, looksLikeJsonReport } from "./json";
export type { ParsedReport, ParsedEntry, ParsedActivity, ParsedWorkout, ParsedExercise, ReportExtras, Issue } from "./normalize";

/**
 * Parse pasted report text into a typed, reviewable ParsedReport. Pure and deterministic.
 * Gemini's structured JSON (schema evolv.v1) is detected automatically; anything else
 * goes through the tolerant text parser.
 */
export function parseReport(text: string, opts?: NormalizeOptions): ParsedReport {
  if (looksLikeJsonReport(text)) return parseJsonReport(text, opts);
  return normalizeReport(parseReportStructure(text), opts);
}
