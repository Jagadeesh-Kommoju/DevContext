import { z } from "zod";

export const AdrStatusSchema = z.enum([
  "draft",
  "proposed",
  "accepted",
  "deprecated",
  "superseded",
  "rejected",
]);

export type AdrStatus = z.infer<typeof AdrStatusSchema>;

export const AdrFrontmatterSchema = z.object({
  id: z.string().regex(/^ADR-\d{4}$/),
  title: z.string().min(1).max(200),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  status: AdrStatusSchema,
  relatedFiles: z.array(z.string()).default([]),
  supersedes: z.array(z.string()).default([]),
  supersededBy: z.string().optional(),
  tags: z.array(z.string()).default([]),
});

export interface AdrRecord {
  id: string;
  title: string;
  date: string;
  status: AdrStatus;
  context: string;
  decision: string;
  alternatives: string[];
  consequences: string[];
  relatedFiles: string[];
  supersedes: string[];
  supersededBy?: string;
  tags: string[];
  filePath: string;
}

export interface CreateAdrInput {
  title: string;
  context: string;
  decision: string;
  alternatives?: string[];
  consequences?: string[];
  status?: AdrStatus;
  relatedFiles?: string[];
  supersedes?: string[];
  tags?: string[];
  date?: string;
}

export interface MemoryNote {
  filePath: string;
  kind: "convention" | "knowledge";
  lines: string[];
}
