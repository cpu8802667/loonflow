import {
  Autocomplete,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  Paper,
  TextField,
  Typography
} from "@mui/material";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from 'react-i18next';

import useSnackbar from "../../../hooks/useSnackbar";
import { getTicketDetailActions, getTicketDetailAdminActions, getTicketDetailForm, handleTicket, newTicket, saveTicketDraft } from "../../../services/ticket";
import { getSimpleUsers } from '../../../services/user';
import { getTicketCreationActions, getTicketCreationForm } from "../../../services/workflow";
import { ISimpleUser } from '../../../types/user';
import { IFormSchema, IWorkflowAction, IWorkflowComponent, IWorkflowComponentRow } from "../../../types/workflow";
import FormFields from './FormFields';
import getButtonProps from './getButtonProps';
import TicketProgress from './TicketProgress';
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


interface IOption {
  label: string;
  value: string;
}
function TicketDetail({ workflowId, workflowVersionName, ticketId, onTicketHandledChange, refreshToken }: TicketDetailProps) {
  useFocusedSidebar();
  const { t } = useTranslation();

  const [savingDraft, setSavingDraft] = useState(false);
  const [formActions, setFormActions] = useState<any>();
  const [adminFormActions, setAdminFormActions] = useState<any>();
  const [actionBaseNodeId, setActionBaseNodeId] = useState<string>();
  const [adminActionBaseNodeId, setAdminActionBaseNodeId] = useState<string>();
  const [openWorkflowDiagram, setOpenWorkflowDiagram] = useState(false);
  const [openCommentDialog, setOpenCommentDialog] = useState(false);
  const [actionRunning, setActionRunning] = useState<('common' | 'admin')>('common');
  const [dialogComment, setDialogComment] = useState<string>('');
  const [dialogActionType, setDialogActionType] = useState<string>('');
  const [users, setUsers] = useState<IOption[]>([]);
  const [selectedAssignee, setSelectedAssignee] = useState<{ label: string, value: string } | null>(null);

  const [fields, setFields] = useState<any>();
  const [loadingUsers, setLoadingUsers] = useState(false);

  const { showMessage } = useSnackbar();

  console.log("ticketdetail")

  const [formSchema, setFormSchema] = useState<IFormSchema>();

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
    console.log('updateFormValue', component.componentKey, component.props.value);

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

  const loadUsers = async (searchValue: string = '') => {
    if (loadingUsers) return;
    setLoadingUsers(true);
    try {
      const response = await getSimpleUsers(searchValue);
      if (response.code === 0) {
        setUsers(response.data.userInfoList.map((user: ISimpleUser) => ({ label: `${user.name}(${user.alias})`, value: user.id })) || []);
      }
    } catch (error) {
      console.error('加载用户列表失败:', error);
    } finally {
      setLoadingUsers(false);
    }
  };
  const handleActionClick = async (action: IWorkflowAction) => {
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
        const res = await saveTicketDraft({ workflowId, workflowVersion: workflowVersionName, ticketId, fields: { ...draftFields, ...fields } });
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
          ticketId: ticketId, actionType: action.type, actionId: action.id, fields: fields, actionProps: {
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
      const res = await newTicket({ workflowId: workflowId!, actionId: action.id, fields: fields, workflowVersion: workflowVersionName })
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
    console.log('comment submit')
    const actionProps: any = {
      comment: dialogComment, nodeId: actionRunning === 'admin' ? adminActionBaseNodeId : actionBaseNodeId
    }
    if (["forward", "consult", "force_forward"].indexOf(actionType) !== -1) {
      actionProps.targetAssigneeId = selectedAssignee?.value
    }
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
    }
    handleDialogClose()
  }

  return (
    <Box sx={{ width: '100%', minWidth: 0, bgcolor: '#f5f6f8', p: { xs: 1, md: 2 }, borderRadius: 1 }}>
      <Box sx={{ mb: 2 }}>
        <Typography variant="subtitle1" fontWeight={600} sx={{ mb: 1.5 }}>{workflowId ? '新建工单' : '工单详情'}</Typography>
        {ticketId ? <TicketProgress ticketId={ticketId} refreshToken={refreshToken} />
          : <TicketProgress initialSteps={formSchema?.workflowMetadata?.creationSteps} />}
      </Box>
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

          表单详情
          <Button variant="text" onClick={() => setOpenWorkflowDiagram(true)}>
            {formSchema?.workflowMetadata?.ticketDetailTitle
              ?? (formSchema?.workflowMetadata?.name && formSchema?.workflowMetadata?.versionName
                ? `${formSchema.workflowMetadata.name} - ${formSchema.workflowMetadata.versionName}`
                : formSchema?.workflowMetadata?.name)}
          </Button>
        </Typography>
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
      {!!ticketId && !!adminFormActions?.length && (
        <Paper sx={{ mt: 2, p: 2, border: '1px solid', borderColor: 'divider' }}>
          <Typography variant="subtitle2" color="text.secondary" sx={{ mb: 1 }}>{t('common.adminActions')}</Typography>
          <Box sx={{ display: 'flex', justifyContent: 'center', flexWrap: 'wrap', gap: 1.5, mt: 2.5, pt: 2.5, borderTop: '1px solid', borderColor: '#e5e9ef' }}>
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
          <TicketHistory ticketId={ticketId} refreshToken={refreshToken} />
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
        {["forward", "consult", "force_forward"].indexOf(dialogActionType) !== -1 && (
          <DialogContent>
            <Autocomplete
              options={users}
              getOptionLabel={(option) => option.label}
              value={selectedAssignee}
              onChange={(e, value) => handleAssigneeSelectChange(value)}
              onInputChange={(e, value) => {
                if (value.length > 0) {
                  loadUsers(value);
                }
              }}
              renderInput={(params) => (
                <TextField
                  {...params}
                  label={t('ticket.selectAssignee')}
                  placeholder={t('common.searchUserPlaceholder')}
                  InputProps={{
                    ...params.InputProps,
                    endAdornment: (
                      <>
                        {loadingUsers ? <CircularProgress color="inherit" size={20} /> : null}
                        {params.InputProps.endAdornment}
                      </>
                    ),
                  }}
                />
              )}
              loading={loadingUsers}
              size="small"
              fullWidth
            />
          </DialogContent>
        )}
        <DialogContent>
          <TextField
            label={t('ticket.comment')}
            fullWidth
            multiline
            rows={4}
            value={dialogComment}
            onChange={(e) => setDialogComment(e.target.value)}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={handleDialogClose}>{t('common.cancel')}</Button>
          <Button onClick={() => handleDialogActionSubmit(dialogActionType)}>{t('common.submit')}</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

export default TicketDetail;
