import { NoSuchToolError, type ToolCallRepairFunction, type ToolSet } from 'ai';

/**
 * Some models (measured 28 Nov on Ollama's glm-5.3) send a nested object as JSON text, e.g.
 * `"schedule": "{\"time\": \"08:00\", \"type\": \"daily\"}"`, and fail the tool's schema every
 * retry. A field that is JSON text is parsed back into what it says; nothing else is changed.
 */
export const repairStringifiedFields: ToolCallRepairFunction<ToolSet> = async ({
  toolCall,
  error,
}) => {
  if (NoSuchToolError.isInstance(error)) return null;
  const input = parseJson(toolCall.input);
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  let changed = false;
  const fixed = Object.fromEntries(
    Object.entries(input as Record<string, unknown>).map(([k, v]) => {
      if (typeof v === 'string' && /^\s*[[{]/.test(v)) {
        const parsed = parseJson(v);
        if (parsed !== undefined && typeof parsed === 'object') {
          changed = true;
          return [k, parsed];
        }
      }
      return [k, v];
    }),
  );
  return changed ? { ...toolCall, input: JSON.stringify(fixed) } : null;
};

function parseJson(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return undefined;
  }
}
