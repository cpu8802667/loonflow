import apiClient from './api';
import { IWorkflowFullDefinition } from '../types/workflow';

export interface WorkflowDraft {
  id: string;
  title: string;
  sourceWorkflowId: string | null;
  sourceVersion: string;
  revision: number;
  archived: boolean;
  updatedAt: string;
  contentJson?: string;
  snapshotRevision?: number;
}
export interface DraftBackup {
  id: string;
  revision: number;
  contentJson: string;
  ackContent?: string;
  timestamp: number;
  archived?: boolean;
}
export function parseDraft(content: string): IWorkflowFullDefinition {
  const value = JSON.parse(content);
  if (!value?.basicInfo || !Array.isArray(value?.formSchema?.componentInfoList)
    || !Array.isArray(value?.processSchema?.nodeInfoList) || !Array.isArray(value?.processSchema?.edgeInfoList) || !value?.advancedSchema) {
    throw new Error('Invalid draft');
  }
  return value;
}
const unwrap = (response: any) => {
  if (response.data.code !== 0) throw new Error(response.data.msg);
  return response.data.data;
};
export async function listWorkflowDrafts(params: Record<string, unknown> = {}): Promise<{ drafts: WorkflowDraft[]; total: number }> {
  return unwrap(await apiClient.get('/api/v1.0/workflows/drafts', { params }));
}
export async function getWorkflowDraft(id: string, revision?: number): Promise<WorkflowDraft> {
  return unwrap(await apiClient.get(`/api/v1.0/workflows/drafts/${id}`, { params: { revision } })).draft;
}
export async function getDraftHistory(id: string): Promise<{ revision: number; createdAt: string }[]> {
  return unwrap(await apiClient.get(`/api/v1.0/workflows/drafts/${id}`, { params: { history: 1 } })).snapshots;
}
export async function putWorkflowDraft(id: string, revision: number, contentJson: string, sourceWorkflowId: string, sourceVersion: string): Promise<WorkflowDraft> {
  return unwrap(await apiClient.put(`/api/v1.0/workflows/drafts/${id}`, { revision, contentJson, sourceWorkflowId, sourceVersion })).draft;
}
export async function archiveWorkflowDraft(id: string, revision: number): Promise<WorkflowDraft> {
  return unwrap(await apiClient.put(`/api/v1.0/workflows/drafts/${id}`, { revision, archive: true })).draft;
}
