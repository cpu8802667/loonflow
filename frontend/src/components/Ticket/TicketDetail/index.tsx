import RemoteUserPicker from '../../commonComponents/RemoteUserPicker';
import { visibleFieldKeys, formFields } from '../../../utils/fieldVisibility';
import {
  Autocomplete,
  Box,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Paper,
  TextField,
  Typography
} from "@mui/material";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from 'react-i18next';

import useSnackbar from "../../../hooks/useSnackbar";
import { getTicketDetailActions, getTicketDetailAdminActions, getTicketDetailForm, handleTicket, newTicket, saveTicketDraft } from "../../../services/ticket";
import { getTicketCreationActions, getTicketCreationForm } from "../../../services/workflow";
import { IFormSchema, IWorkflowAction, IWorkflowComponent, IWorkflowComponentRow } from "../../../types/workflow";
import FormFields from './FormFields';
import HistoryAutofill, { FillField } from './HistoryAutofill';
import useFillSession from './useFillSession';
import SLAPanel from './SLAPanel';
import ForceEditForm from './ForceEditForm';
import getButtonProps from './getButtonProps';
import TicketProgress from './TicketProgress';
import ChildTickets from './ChildTickets';
import { useFocusedSidebar } from '../../SidebarState';
import TicketHistory from './TicketFlowHistory';
import WorkflowDiagram from "./WorkflowDiagram";

interface TicketDetailProps {
  workflowId?: string;
  workflowVersionName?: string;
  ticketId?: string;
  onTicketHandledChange?: (ticketId: string, actionType?: string) => void;
  refreshToken?: number;
}


function TicketDetail({ workflowId, workflowVersionName, ticketId, onTicketHandledChange, refreshToken }: TicketDetailProps) {
  useFocusedSidebar();
  const { t } = useTranslation();

  const [savingDraft, setSavingDraft] = useState(false);
  const [formActions, setFormActions] = useState<any>();
  const [adminFormActions, setAdminFormActions] = useState<any>();
  const [actionBaseNodeId, setActionBaseNodeId] = useState<string>();
  const [adminActionBaseNodeId, setAdminActionBaseNodeId] = useState<string>();
  const [canForceEdit, setCanForceEdit] = useState(false);
  const [editRefresh, setEditRefresh] = useState(0);
  const [openWorkflowDiagram, setOpenWorkflowDiagram] = useState(false);
  const [openCommentDialog, setOpenCommentDialog] = useState(false);
  const [actionRunning, setActionRunning] = useState<('common' | 'admin')>('common');
  const [dialogComment, setDialogComment] = useState<string>('');
  const [dialogActionType, setDialogActionType] = useState<string>('');
  const [selectedAssignee, setSelectedAssignee] = useState<{ label: string, value: string } | null>(null);
  const [interventionNodes, setInterventionNodes] = useState<{ id: string; name: string }[]>([]);
  const [interventionNodeId, setInterventionNodeId] = useState('');
  const [interventionTargetNodes, setInterventionTargetNodes] = useState<{ id: string; name: string }[]>([]);
  const [interventionTargetNodeId, setInterventionTargetNodeId] = useState('');
  const [closeConfirmed, setCloseConfirmed] = useState(false);
  const [submittingAction, setSubmittingAction] = useState(false);

  const [fields, setFields] = useState<any>();

  const { showMessage } = useSnackbar();

  console.log("ticketdetail")

  const [formSchema, setFormSchema] = useState<IFormSchema>();
  const filling = !!workflowId || formSchema?.workflowMetadata?.canRecordFill === true;
  const fillSession = useFillSession(formSchema?.workflowMetadata?.id, formSchema?.workflowMetadata?.versionId, filling, ticketId);
  const [beforeAutofill, setBeforeAutofill] = useState<{ schema: IFormSchema; fields: Record<string, any> } | null>(null);
  useEffect(() => { setBeforeAutofill(null); }, [workflowId, workflowVersionName, ticketId]);

  const handleDialogClose = () => {
    setOpenCommentDialog(false);
  }

  const handleWorkflowDiagramClose = () => {
    setOpenWorkflowDiagram(false);
  }
  const handleAssigneeSelectChange = (value: { label: string, value: string } | null) => {
    setSelectedAssignee(value);

  }

  const fetchTicketCreationForm = useCallback(async () => {
    const res = await getTicketCreationForm(workflowId!, workflowVersionName);
    if (res.code === 0) {
      setFormSchema(res.data.formSchema);
      setFields({});
      setBeforeAutofill(null);
    } else {
      showMessage(res.msg, 'error');
    }
  }, [workflowId, workflowVersionName, showMessage]);

  const fetchTicketCreationActions = useCallback(async () => {
    const res = await getTicketCreationActions(workflowId!, workflowVersionName);
    if (res.code === 0) {
      setFormActions(res.data.actions);
    } else {
      showMessage(res.msg, 'error');
    }
  }, [workflowId, workflowVersionName, showMessage]);

  const fetchTicketDetailFrom = useCallback(async (ticketId: string) => {
    const res = await getTicketDetailForm(ticketId);
    if (res.code === 0) {
      console.log("get ticketDetail form")
      setFormSchema(res.data.formSchema);
      // get component value and update fields
      const fields: { [key: string]: any } = {};
      res.data.formSchema.componentInfoList.forEach((component: IWorkflowComponentRow | IWorkflowComponent) => {
        if (component.type === 'row') {
          (component as IWorkflowComponentRow).children.forEach((fieldComponent: IWorkflowComponent) => {
            fields[fieldComponent.componentKey] = fieldComponent.props.value;
          });
        }
      });
      setFields(fields);

    } else {
      showMessage(res.msg, 'error');
    }
  }, [showMessage]);

  const fetchTicketDetailActions = useCallback(async (ticketId: string) => {
    const res = await getTicketDetailActions(ticketId);
    if (res.code === 0) {
      setFormActions(res.data.actions);
      setActionBaseNodeId(res.data.actionBaseNodeId);
    } else {
      showMessage(res.msg, 'error');
    }
  }, [showMessage]);

  const fetchTicketDetailAdminActions = useCallback(async (ticketId: string) => {
    const res = await getTicketDetailAdminActions(ticketId);
    if (res.code === 0) {
      setAdminFormActions(res.data.actions);
      setAdminActionBaseNodeId(res.data.actionBaseNodeId);
      setCanForceEdit(res.data.canForceEdit === true);
    } else {
      showMessage(res.msg, 'error');
    }
  }, [showMessage]);

  useEffect(() => {
    if (workflowId) {
      fetchTicketCreationForm();
      fetchTicketCreationActions();
    }
    if (ticketId) {
      fetchTicketDetailFrom(ticketId);
      fetchTicketDetailActions(ticketId);
      fetchTicketDetailAdminActions(ticketId);
    }
  }, [workflowId, workflowVersionName, fetchTicketCreationForm, fetchTicketCreationActions, refreshToken, ticketId, fetchTicketDetailFrom, fetchTicketDetailActions, fetchTicketDetailAdminActions]);

  const updateFormValue = (component: IWorkflowComponent) => {

    // 更新 fields 状态
    setFields({
      ...fields,
      [component.componentKey]: component.props.value
    });

    // 更新 formSchema 中的组件值
    if (formSchema) {
      const updatedFormSchema = {
        ...formSchema,
        componentInfoList: formSchema.componentInfoList.map((rowComponent: IWorkflowComponentRow | IWorkflowComponent) => {
          if (rowComponent.type === 'row') {
            return {
              ...rowComponent,
              children: (rowComponent as IWorkflowComponentRow).children.filter(field => field.componentPermission !== 'hidden').map((fieldComponent: IWorkflowComponent) => {
                if (fieldComponent.componentKey === component.componentKey) {
                  return {
                    ...fieldComponent,
                    props: {
                      ...fieldComponent.props,
                      value: component.props.value
                    }
                  };
                }
                return fieldComponent;
              })
            };
          }
          return rowComponent;
        })
      };
      setFormSchema(updatedFormSchema);
    }
  }

  const applyHistory = (incoming: FillField[], overwrite: boolean) => {
    if (!formSchema) return;
    const currentFields = fields || {};
    const nextFields: Record<string, any> = {};
    const editable = formFields(formSchema);
    for (const item of incoming) {
      const target = editable.find(field => field.componentKey === item.key);
      if (!target || !['required', 'optional'].includes(target.componentPermission || '')) continue;
      const current = Object.prototype.hasOwnProperty.call(currentFields, item.key) ? currentFields[item.key] : target.props?.value ?? target.props?.defaultValue;
      if (overwrite || current === null || current === undefined || current === '' || (Array.isArray(current) && !current.length)) nextFields[item.key] = item.value;
    }
    setBeforeAutofill({ schema: formSchema, fields: currentFields });
    setFields({ ...currentFields, ...nextFields });
    setFormSchema({ ...formSchema, componentInfoList: formSchema.componentInfoList.map(row => row.type !== 'row' ? row : {
      ...row, children: (row as IWorkflowComponentRow).children.map(field => Object.prototype.hasOwnProperty.call(nextFields, field.componentKey)
        ? { ...field, props: { ...field.props, value: nextFields[field.componentKey] } } : field)
    }) });
    showMessage(`已代填 ${Object.keys(nextFields).length} 个字段，请核对后提交`, 'success');
  };

  const handleActionClick = async (action: IWorkflowAction) => {
    const visible = visibleFieldKeys(formSchema);
    const defaults = Object.fromEntries(formFields(formSchema).map(field => [field.componentKey, field.props?.value ?? field.props?.defaultValue]));
    const visibleFields = Object.fromEntries(Object.entries({ ...defaults, ...fields }).filter(([key, value]) => visible.has(key) && value !== undefined));
    if (['force_forward', 'force_close', 'force_alter_node'].includes(action.type)) {
      const nodes = action.props?.activeNodes || [];
      setInterventionNodes(nodes);
      const targets = action.props?.targetNodes || nodes;
      setInterventionTargetNodes(targets);
      setInterventionTargetNodeId(targets.find((item: any) => item.id === nodes[0]?.id)?.id || targets[0]?.id || adminActionBaseNodeId || '');
      setInterventionNodeId(nodes.length === 1 ? nodes[0].id : nodes.length === 0 ? adminActionBaseNodeId || '' : '');
      setCloseConfirmed(false);
      setDialogComment('');
    }
    if (["forward", "consult", "force_forward"].includes(action.type)) {
      setSelectedAssignee(null);
      setDialogComment('');
    }
    if (action.type === 'save_draft') {
      if (savingDraft) return;
      setSavingDraft(true);
      try {
        const draftFields: Record<string, any> = {};
        formSchema?.componentInfoList.forEach(row => {
          if (row.type !== 'row') return;
          (row as IWorkflowComponentRow).children.forEach(field => {
            const value = field.props.value ?? field.props.defaultValue;
            if (value !== undefined) draftFields[field.componentKey] = value;
          });
        });
        const res = await saveTicketDraft({ workflowId, workflowVersion: workflowVersionName, ticketId, fillSessionId: fillSession.current, fields: { ...draftFields, ...fields } });
        if (res.code === 0) { showMessage('草稿已保存，可在“我的申请”继续填写', 'success'); onTicketHandledChange?.(res.data.ticketId, 'save_draft'); }
        else showMessage(res.msg, 'error');
      } catch { showMessage('草稿保存失败，请重试', 'error'); }
      finally { setSavingDraft(false); }
      return;
    }
    if (ticketId) {
      // handle ticket
      console.log('ticketId', ticketId)
      // if action typ
      if (["add_comment", "forward", "consult", "consult_submit"].indexOf(action.type) !== -1) {
        // show comment dialog
        setOpenCommentDialog(true)
        setDialogActionType(action.type)
        setActionRunning('common')
      } else if (["force_forward", "force_close", "force_alter_node"].indexOf(action.type) !== -1) {
        setActionRunning('admin')
        setOpenCommentDialog(true)
        setDialogActionType(action.type)
      }
      else {
        const res = await handleTicket({
          ticketId: ticketId, fillSessionId: fillSession.current, actionType: action.type, actionId: action.id, fields: visibleFields, actionProps: {
            comment: '',
            nodeId: actionBaseNodeId,
          }
        })
        if (res.code === 0) {
          showMessage(t('ticket.ticketHandled'), 'success')
          if (onTicketHandledChange) {
            onTicketHandledChange(res.data.ticketId, action.type)
          }
        } else {
          showMessage(res.msg, 'error')
        }
      }


    } else {
      // new ticket
      console.log('no ticketId')
      const res = await newTicket({ workflowId: workflowId!, actionId: action.id, fields: visibleFields, workflowVersion: workflowVersionName, fillSessionId: fillSession.current })
      if (res.code === 0) {
        showMessage(res.msg, 'success')
        if (onTicketHandledChange) {
          onTicketHandledChange(res.data.ticketId)
        }
      }
      else {
        showMessage(res.msg, 'error')
      }
    }
  }

  const handleDialogActionSubmit = async (actionType: string) => {
    if (submittingAction) return;
    if (actionRunning === 'admin') {
      if (!dialogComment.trim()) { showMessage('请填写干预原因', 'warning'); return; }
      if (actionType === 'force_forward' && !interventionNodeId) { showMessage('请选择要指派的当前节点', 'warning'); return; }
      if (actionType === 'force_forward' && !interventionTargetNodeId) { showMessage('请选择目标节点', 'warning'); return; }
      if (actionType === 'force_close' && !closeConfirmed) { showMessage('请确认关闭工单', 'warning'); return; }
    }
    console.log('comment submit')
    const actionProps: any = {
      comment: dialogComment, nodeId: actionRunning === 'admin' ? interventionNodeId : actionBaseNodeId
    }
    if (["forward", "consult", "force_forward"].indexOf(actionType) !== -1) {
      if (!selectedAssignee) {
        showMessage('请选择处理人', 'warning');
        return;
      }
      actionProps.targetAssigneeId = selectedAssignee?.value
    }
    if (actionType === 'force_forward') actionProps.targetNodeId = interventionTargetNodeId;
    setSubmittingAction(true);
    try {
    const res = await handleTicket({
      ticketId: ticketId!, actionType: actionType, actionId: '', actionProps
    })
    if (res.code === 0) {
      showMessage(t('common.operationSuccess'), 'success')
      if (onTicketHandledChange) {
        onTicketHandledChange(res.data.ticketId, actionType)
      }
    } else {
      showMessage(res.msg, 'error')
      return;
    }
    handleDialogClose()
    } catch { showMessage('操作失败，请重试', 'error'); }
    finally { setSubmittingAction(false); }
  }

  return (
    <Box sx={{ width: '100%', minWidth: 0, bgcolor: '#f5f6f8', p: { xs: 1, md: 2 }, borderRadius: 1 }}>
      <Box sx={{ mb: 2 }}>
        <Typography variant="subtitle1" fontWeight={600} sx={{ mb: 1.5 }}>{workflowId ? '新建工单' : '工单详情'}</Typography>
        {ticketId ? <TicketProgress ticketId={ticketId} refreshToken={refreshToken} />
          : <TicketProgress initialSteps={formSchema?.workflowMetadata?.creationSteps} />}
      </Box>
      {ticketId && <SLAPanel ticketId={ticketId} refreshToken={`${refreshToken}:${editRefresh}`} onChanged={() => setEditRefresh(value => value + 1)} />}
      <Paper
        sx={{
          flex: 1,
          p: { xs: 2, md: 3 },
          boxShadow: 'none',
          borderRadius: 1,
          overflow: 'auto',
          backgroundColor: 'background.paper',
          border: '1px solid',
          borderColor: 'divider'
        }}
      >
        <Typography variant="subtitle1" fontWeight={600} sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1, pb: 2, mb: 2, borderBottom: '1px solid', borderColor: '#e5e9ef' }}>

          <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', flexWrap: 'wrap', gap: 2 }}>表单详情
            {formSchema?.workflowMetadata?.sn && <Typography component="span" variant="body2" sx={{ fontFamily: 'monospace', color: 'primary.main', userSelect: 'all' }}>SN：{formSchema.workflowMetadata.sn}</Typography>}
          </Box>
          <Button variant="text" onClick={() => setOpenWorkflowDiagram(true)}>
            {formSchema?.workflowMetadata?.ticketDetailTitle
              ?? (formSchema?.workflowMetadata?.name && formSchema?.workflowMetadata?.versionName
                ? `${formSchema.workflowMetadata.name} - ${formSchema.workflowMetadata.versionName}`
                : formSchema?.workflowMetadata?.name)}
          </Button>
        </Typography>
        {workflowId && !ticketId && formSchema?.workflowMetadata?.versionId && <Box sx={{ display: 'flex', gap: 1, mb: 2, alignItems: 'center' }}>
          <HistoryAutofill key={`${workflowId}:${formSchema.workflowMetadata.versionId}`} workflowId={workflowId} versionId={formSchema.workflowMetadata.versionId} onApply={applyHistory} />
          {beforeAutofill && <Button size="small" onClick={() => { setFormSchema(beforeAutofill.schema); setFields(beforeAutofill.fields); setBeforeAutofill(null); }}>撤销代填</Button>}
        </Box>}
        <FormFields schema={formSchema} ticketId={ticketId} onChange={updateFormValue} />
        <Box sx={{ mt: 2.5, pt: 2.5, borderTop: '1px solid', borderColor: '#e5e9ef' }}>
          {[false, true].map(auxiliary => {
            const availableActions = workflowId ? [{ id: 'save_draft', name: '保存', type: 'save_draft', props: {} }, ...(formActions || [])] : (formActions || []);
            const actions = availableActions.filter((action: IWorkflowAction) =>
              ['add_comment', 'forward', 'consult', 'withdraw'].includes(action.type) === auxiliary);
            if (!actions.length) return null;
            return <Box key={String(auxiliary)} aria-label={auxiliary ? '辅助操作' : '流程操作'}
              sx={{ display: 'flex', justifyContent: 'center', flexWrap: 'wrap', gap: 1.5,
                mt: auxiliary ? 2 : 0, pt: auxiliary ? 2 : 0,
                borderTop: auxiliary ? '1px dashed #e5e9ef' : 'none' }}>
              {actions.map((action: IWorkflowAction) => {
                const translated = ['add_comment', 'forward', 'consult', 'consult_submit', 'withdraw'].includes(action.type);
                const duplicateName = actions.filter((item: IWorkflowAction) => item.name === action.name).length > 1;
                const label = translated ? t('ticket.actionName.' + action.type)
                  : duplicateName && action.targetNodeName ? `${action.name} → ${action.targetNodeName}` : action.name;
                return <Button key={action.id} disabled={savingDraft} size="small" {...getButtonProps(action.type)}
                  onClick={() => handleActionClick(action)}>{label}</Button>;
              })}
            </Box>;
          })}
        </Box>
      </Paper>
      {ticketId && <ChildTickets ticketId={ticketId} refreshToken={refreshToken} />}
      {!!ticketId && (!!adminFormActions?.length || canForceEdit) && (
        <Paper sx={{ mt: 2, p: 2, border: '1px solid', borderColor: 'divider' }}>
          <Typography variant="subtitle2" color="text.secondary" sx={{ mb: 1 }}>工单干预</Typography>
          <Box sx={{ display: 'flex', justifyContent: 'center', flexWrap: 'wrap', gap: 1.5, mt: 2.5, pt: 2.5, borderTop: '1px solid', borderColor: '#e5e9ef' }}>
            {canForceEdit && <ForceEditForm ticketId={ticketId} onSaved={() => { fetchTicketDetailFrom(ticketId); setEditRefresh(value => value + 1); }} />}
            {adminFormActions?.map((action: IWorkflowAction) => {
              const buttonProps = getButtonProps(action.type);
              return (
                <Button
                  key={action.id}
                  size="small"
                sx={{ minWidth: 88 }}
                {...buttonProps}
                  onClick={() => {
                    handleActionClick(action)
                  }}
                >
                  {t('ticket.actionName.' + action.type)}
                </Button>
              );
            })}
          </Box>
        </Paper >
      )
      }
      {
        ticketId && (
          <TicketHistory ticketId={ticketId} refreshToken={(refreshToken || 0) + editRefresh} canEdit={canForceEdit} />
        )
      }
      {!ticketId && <TicketHistory />}
      <Dialog
        maxWidth="lg"
        fullWidth
        open={openWorkflowDiagram}
        onClose={handleWorkflowDiagramClose}
        aria-labelledby="alert-dialog-title"
        aria-describedby="alert-dialog-description"
      >
        <DialogContent>
          <WorkflowDiagram workflowId={formSchema?.workflowMetadata?.id ?? ''} workflowVersionId={formSchema?.workflowMetadata?.versionId ?? ''} ticketId={ticketId ?? ''} />
        </DialogContent>
      </Dialog>

      <Dialog
        maxWidth="sm"
        fullWidth
        open={openCommentDialog}
        onClose={handleDialogClose}
        aria-labelledby="alert-dialog-title"
        aria-describedby="alert-dialog-description"
      >
        {actionRunning === 'admin' && <DialogTitle>{dialogActionType === 'force_close' ? '强制关闭' : '强制指派'}</DialogTitle>}
        {dialogActionType === 'force_forward' && interventionNodes.length > 1 && <DialogContent>
          <Autocomplete options={interventionNodes} getOptionLabel={item => item.name}
            value={interventionNodes.find(item => item.id === interventionNodeId) || null}
            onChange={(_, item) => setInterventionNodeId(item?.id || '')}
            renderInput={params => <TextField {...params} required label="当前处理节点" size="small" />} />
        </DialogContent>}
        {dialogActionType === 'force_forward' && interventionTargetNodes.length > 0 && <DialogContent>
          <Autocomplete options={interventionTargetNodes} getOptionLabel={item => item.name}
            value={interventionTargetNodes.find(item => item.id === interventionTargetNodeId) || null}
            isOptionEqualToValue={(item, selected) => item.id === selected.id}
            onChange={(_, item) => setInterventionTargetNodeId(item?.id || '')}
            renderInput={params => <TextField {...params} required label="目标节点" size="small"
              helperText="可选择本工作流版本中除结束以外的任意节点；跨节点指派会迁移所选当前分支，其他分支保留。" />} />
        </DialogContent>}
        {["forward", "consult", "force_forward"].indexOf(dialogActionType) !== -1 && (
          <DialogContent>
            <RemoteUserPicker label={t('ticket.selectAssignee')} multiple={false}
              ids={selectedAssignee ? [selectedAssignee.value] : []}
              onChange={ids => handleAssigneeSelectChange(ids[0] ? { value: ids[0], label: '' } : null)} />
          </DialogContent>
        )}
        <DialogContent>
          <TextField
            label={actionRunning === 'admin' ? '干预原因' : t('ticket.comment')}
            required={actionRunning === 'admin'}
            fullWidth
            multiline
            rows={4}
            value={dialogComment}
            onChange={(e) => setDialogComment(e.target.value)}
          />
          {dialogActionType === 'force_close' && <FormControlLabel control={<Checkbox checked={closeConfirmed}
            onChange={(_, checked) => setCloseConfirmed(checked)} />} label="确认关闭整个工单并清理所有待办" />}
        </DialogContent>
        <DialogActions>
          <Button onClick={handleDialogClose}>{t('common.cancel')}</Button>
          <Button disabled={submittingAction} onClick={() => handleDialogActionSubmit(dialogActionType)}>{t('common.submit')}</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

export default TicketDetail;
