import { IApiResponse, ISimpleEntity } from './common';
import { ISimpleUser } from './user';
import { IFormSchema, IWorkflowAction } from './workflow';


export interface ITicketListQueryParam {
  searchKey?: string;
  page: number;
  perPage: number;
  category: string;
  parentTicketId?: string;
  [propName: string]: any;
}

export interface TicketFieldFilter {
  fieldId: string;
  operator: string;
  value: any;
}

export interface IWorkflowListQueryParam {
  searchKey?: string;
}

export interface INewTicketReqParam {
  fillSessionId?: string;
  workflowId: string;
  actionId: string;
  fields: any;
  workflowVersion?: string;
}

export interface IActionProps {
  nodeId?: string;
  targetAssigneeId?: string;
  comment?: string;
}

export interface IHandleTicketReqParam {
  fillSessionId?: string;
  ticketId: string;
  actionType: string;
  actionId: string;
  comment?: string;
  fields?: any;
  actionProps?: IActionProps;
}

export interface ITicketDetailReqParam {
  ticketId: string;
}

export interface IChangeTicketNodeParam {
  nodeId: string;
  comment?: string;
}

export interface IDeliverTicketParam {
  targetUesrname: string;
  comment?: string;
}

export interface IAddNodeTicketParam {
  targetUsername: string;
  comment?: string;
}

export interface ICloseTicketParam {
  comment?: string;
}

export interface ICommentTicketParam {
  commment: string;
}

export interface IDelTicketParam {
  commment: string;
}

export interface IRetreatTicketParam {
  comment: string;
}


export interface ITicketListResEntity {
  sn?: string;
  currentNodeNames?: string[];
  currentAssigneeNames?: string[];
  elapsedMinutes?: number;
  id: number;
  title: string;
  node: ISimpleEntity,
  workflowInfo: ISimpleEntity;
  creatorInfo: ISimpleUser;
  actState: string
  createdAt: string;
  updatedAt: string;
}

export interface ITicketListResData {
  workflowCounts?: { workflowId: string; pendingCount: number; name: string }[];
  page: number;
  perPage: number;
  total: number;
  ticketList: ITicketListResEntity[]
}
export interface INewTicketResData {
  ticketId: string;
}

export interface ITicketListRes extends IApiResponse<ITicketListResData> { }

export interface INewTicketRes extends IApiResponse<INewTicketResData> { }


export interface ITicketActionsRes extends IApiResponse<{ actions: IWorkflowAction, actionBaseNodeId: string, canForceEdit?: boolean }> { }

export interface ITicketDetailFormRes extends IApiResponse<{ formSchema: IFormSchema }> { }

export interface IHandleTicketRes extends IApiResponse<{ ticketId: string }> { }

// flowlogs
export interface ITicketFlowHistoryItem {
    revision?: string;
  nodeInfo?: { id: string; name: string };
  id: string;
  processorInfo: ITicketProcessorInfo;
  createdAt: string; // ISO string
  actionName: string;
  actionType: string;
  comment: string;
}

export interface ITicketProcessorInfo {
  processorAlias: string;
  processorName?: string;
  processorEmail: string;
  processorPhone: string;
  processorType: string;
  processor: string;
  processor_alias?: string;
  processor_name?: string;
  processor_email?: string;
  processor_phone?: string;
  processor_type?: string;
}
export interface ITicketFlowHistoryResData {
  page: number;
  perPage: number;
  total: number;
  value: ITicketFlowHistoryItem[];
}

export interface ITicketFlowHistoryRes extends IApiResponse<ITicketFlowHistoryResData> { }

export interface ITicketCurrentNodeInfoItem {
  id: string;
  name: string;
}
export interface ITicketCurrentNodeInfosRes extends IApiResponse<{ currentNodeInfoList: ITicketCurrentNodeInfoItem[] }> { }
export interface ITicketProgressPerson {
  delegatedFor?: string[];
  id: string;
  name: string;
  alias: string;
  phone: string;
  email: string;
}

export interface ITicketProgressStep {
  assigneeType?: string;
  nodeType?: string;
  id: string;
  name: string;
  status: 'current' | 'visited' | 'pending';
  assigneeSource: 'actual' | 'configured';
  processors: ITicketProgressPerson[];
  processorCount: number;
}

export interface ITicketProgressRes extends IApiResponse<{ steps: ITicketProgressStep[] }> { }

export interface ITicketFlowOverview {
  ticketId: string; title: string; workflowName: string; versionName: string; actState: string;
  createdAt: string; endedAt: string | null; elapsedSeconds: number;
  progress: number; completedNodes: number; totalNodes: number; processingCount?: number; repeatCount?: number;
  administrators: ITicketProgressPerson[]; currentNodeIds: string[]; currentNodeNames: string[];
  processSchema: import('./workflow').IWorkflowDiagram;
}
