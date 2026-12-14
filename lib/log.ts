// Consistent, readable server-side logs explaining each processing decision.
// Format: [samantha][doc:<first 8 of id>][<stage>] <message>

export type LogStage = "extract" | "patient" | "practitioner" | "contact" | "confidence" | "routing" | "import";

export type DocLogger = (stage: LogStage, message: string) => void;

export function createDocLogger(documentId: string): DocLogger {
  const prefix = `[samantha][doc:${documentId.slice(0, 8)}]`;
  return (stage, message) => console.log(`${prefix}[${stage}] ${message}`);
}

/** Logger that discards output (tests, scripts). */
export const silentLogger: DocLogger = () => {};

export const fmt = (n: number) => n.toFixed(2);
