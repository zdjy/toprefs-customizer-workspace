export interface KnowledgeMetadata {
  title: string; slug: string; description: string; date: string; status: string;
  lifecycle: 'current' | 'planned' | 'reference' | 'archived';
  kind: 'overview' | 'spec' | 'decision' | 'guide' | 'record' | 'template';
  owner: string; topic: string; updated: string; tags: string[];
  superseded_by?: string; archived_reason?: string;
  [key: string]: unknown;
}
export interface KnowledgeDocument { path: string; raw: string; meta: KnowledgeMetadata; body: string; headings: string[]; hrefs: string[] }
export interface KnowledgeIssue { path: string; code: string; message: string }
export interface KnowledgeInspection { documents: KnowledgeDocument[]; errors: KnowledgeIssue[]; warnings: KnowledgeIssue[] }
export const KNOWLEDGE_LIFECYCLES: string[]
export const KNOWLEDGE_KINDS: string[]
export function isKnowledgeDate(value: unknown): boolean
export function parseKnowledgeDocument(path: string, raw: string): KnowledgeDocument
export function inspectKnowledge(files: Record<string, string>): KnowledgeInspection
export function assertKnowledge(files: Record<string, string>): KnowledgeInspection
export function assertKnowledgeChange(files: Record<string, string>, path: string, raw: string): KnowledgeInspection
export function knowledgeLinks(doc: KnowledgeDocument, documents: KnowledgeDocument[]): { href: string; type: string; slug?: string; path?: string; heading?: string }[]
