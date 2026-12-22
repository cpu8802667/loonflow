import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router-dom';


import ArrowBackIosNewOutlinedIcon from '@mui/icons-material/ArrowBackIosNewOutlined';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogContentText from '@mui/material/DialogContentText';
import DialogTitle from '@mui/material/DialogTitle';
import Tab from '@mui/material/Tab';
import Tabs from '@mui/material/Tabs';
import TextField from '@mui/material/TextField';
import Tooltip from '@mui/material/Tooltip';
import { useSearchParams } from 'react-router-dom';
import useSnackbar from '../../../hooks/useSnackbar';
import { addWorkflow, getWorkflowDetail, updateWorkflow } from '../../../services/workflow';
import { createEmptyWorkflowFullDefinition, IAdvancedSchema, IFormSchema, IProcessSchema, IWorkflowFullDefinition } from '../../../types/workflow';
import WorkflowAdvanced from '../WorkflowAdvanced';
import WorkflowBasic from '../WorkflowBasic';
import WorkflowForm from '../WorkflowForm';
import WorkflowProcess from '../WorkflowProcess';
import checkWorkflowCompatibility from './checkWorkflowCompatibility';
import { checkWorkflowProblems } from './WorkflowValidation';
import useWorkflowDraft from './useWorkflowDraft';
import DraftLibrary from './DraftLibrary';
import Typography from '@mui/material/Typography';

function WorkflowDetailEditor() {
    const { t } = useTranslation();
    const [searchParams] = useSearchParams();
    const { workflowId } = useParams();
    const [activeTab, setActiveTab] = useState('basicInfo');
    const [workflowDetailInfo, setWorkflowDetailInfo] = useState<IWorkflowFullDefinition>(createEmptyWorkflowFullDefinition());
    const [workflowSourceDetailInfo, setWorkflowSourceDetailInfo] = useState<IWorkflowFullDefinition | null>(null);
    const [isInitialized, setIsInitialized] = useState(false);
    const [problems, setProblems] = useState<string[]>([]);
    const [showVersionDialog, setShowVersionDialog] = useState(false);
    const [versionName, setVersionName] = useState('');
    const [publishing, setPublishing] = useState(false);
    const [isCheckingCompatibility, setIsCheckingCompatibility] = useState(false);
    const [isCompatible, setIsCompatible] = useState(true);
    const [compatibilityMessages, setCompatibilityMessages] = useState<string[]>([]);

    const { showMessage } = useSnackbar();
    const navigate = useNavigate();
    const versionPathName = searchParams.get('version_name') || '';

    const NEW_WORKFLOW_ID = '00000000-0000-0000-0000-000000000000';
    const requestedId = searchParams.get('draft_id');
    const requestedRevision = Number(searchParams.get('draft_revision')) || undefined;
    const draft = useWorkflowDraft(workflowDetailInfo, setWorkflowDetailInfo, isInitialized,
        workflowId || NEW_WORKFLOW_ID, versionPathName || workflowSourceDetailInfo?.basicInfo.version || '', requestedId, requestedRevision);

    useEffect(() => {
        if (isInitialized) return;
        let cancelled = false;
        if (workflowId === NEW_WORKFLOW_ID) { setIsInitialized(true); return; }
        const load = async () => {
            try {
                const response = await getWorkflowDetail(workflowId!, versionPathName);
                if (cancelled) return;
                if (response.code !== 0) throw new Error(response.msg);
                setWorkflowDetailInfo(response.data.workflowFullDefination);
                setWorkflowSourceDetailInfo(response.data.workflowFullDefination);
                setIsInitialized(true);
            } catch {
                if (!cancelled) showMessage(t('common.fetchWorkflowFailed'), 'error');
            }
        };
        void load();
        return () => { cancelled = true; };
    }, [workflowId, versionPathName, showMessage, t, isInitialized]);

    const handleSaveDraft = async (copy = false) => {
        const saved = await draft.save(copy);
        showMessage(t(saved ? 'workflow.draft.saved' : 'workflow.draft.saveFailed'), saved ? 'success' : 'warning');
    };

    const handleTabChange = useCallback((event: React.SyntheticEvent, newValue: string) => {
        console.log(newValue);
        setActiveTab(newValue);
    }, []);

    const checkProblems = useCallback((workflowData: IWorkflowFullDefinition) => {
        const result = checkWorkflowProblems(workflowData);
        setProblems(result.problems);
    }, []);

    // 更新基础信息的回调函数
    const onBasicChange = useCallback((name: string, description: string, categoryId = '', category?: { name: string; prefix: string }) => {
        setWorkflowDetailInfo(prev => ({
            ...prev,
            basicInfo: {
                ...prev.basicInfo,
                name: name,
                ticketCategoryId: categoryId,
                ...(category ? { ticketCategoryName: category.name, snPrefix: category.prefix } : {}),
                description: description
            }
        }));
    }, []);

    // 更新表单架构的回调函数
    const onFormSchemaChange = useCallback((formSchema: IFormSchema) => {
        setWorkflowDetailInfo(prev => ({
            ...prev,
            formSchema: formSchema
        }));
    }, []);

    // 更新流程架构的回调函数
    const onProcessSchemaChange = useCallback((processSchema: IProcessSchema) => {
        console.log(processSchema);
        setWorkflowDetailInfo(prev => ({
            ...prev,
            processSchema: processSchema
        }));
    }, []);

    const onAdvancedSchemaChange = useCallback((advancedSchema: IAdvancedSchema) => {
        setWorkflowDetailInfo(prev => ({
            ...prev,
            advancedSchema: advancedSchema
        }));
    }, []);

    // 监听workflowDetailInfo变化，自动检查问题
    useEffect(() => {
        if (isInitialized) {
            checkProblems(workflowDetailInfo);
        }
    }, [workflowDetailInfo, isInitialized, checkProblems]);

    const handleReleaseWorkflow = async () => {
        if (publishing) return;
        setPublishing(true);
        try {
        if (!(await draft.save())) {
            showMessage(t('workflow.draft.saveBeforePublish'), 'warning');
            return;
        }
        if (workflowId === NEW_WORKFLOW_ID) {
            const response = await addWorkflow({ ...workflowDetailInfo, basicInfo: { ...workflowDetailInfo.basicInfo, version: versionName } })
            if (response.code === 0) {
                showMessage(t('common.releaseWorkflowSuccess'), 'success');
                setShowVersionDialog(false);
                await draft.archive();
                const newWorkflowId = response.data.workflowId;
                navigate(`/workflow/${newWorkflowId}?version_name=${versionName}`)
            } else {
                showMessage(response.msg || t('workflow.releaseWorkflowFail'), 'error');
            }
        } else {
            // update workflow
            const response = await updateWorkflow(workflowId!, { ...workflowDetailInfo, basicInfo: { ...workflowDetailInfo.basicInfo, version: versionName } })
            if (response.code === 0) {
                showMessage(t('workflow.releaseWorkflowSuccess'), 'success');
                setShowVersionDialog(false);
                await draft.archive();
                navigate(`/workflow/${workflowId}?version_name=${versionName}`)
            } else {
                showMessage(response.msg || t('workflow.releaseWorkflowFail'), 'error');
            }
        }

        } catch (error: any) {
            showMessage(error.response?.data?.msg || error.message || t('workflow.releaseWorkflowFail'), 'error');
        } finally {
            setPublishing(false);
        }
    };

    const handleCheckCompatibility = useCallback(async () => {
        setIsCheckingCompatibility(true);
        console.log('checkWorkflowCompatibility:', workflowSourceDetailInfo);
        const response = await checkWorkflowCompatibility(workflowDetailInfo, workflowSourceDetailInfo);
        setIsCompatible(response.isCompatible);
        setCompatibilityMessages(response.messages);
        setIsCheckingCompatibility(false);
    }, [workflowDetailInfo, workflowSourceDetailInfo]);

    const handleReleaseClick = useCallback(() => {
        // todo: check if need create a new version
        // todo: check if have issues
        if (workflowId !== NEW_WORKFLOW_ID) {
            handleCheckCompatibility();
        }
        setShowVersionDialog(true);
    }, [workflowId, handleCheckCompatibility]);

    const handleUseCurrentVersion = useCallback(() => {
        if (versionPathName) {
            setVersionName(versionPathName);
        }
    }, [versionPathName]);

    // 使用 useMemo 优化子组件渲染，避免不必要的重新渲染
    const basicComponent = useMemo(() => (
        <WorkflowBasic
            onBasicChange={onBasicChange}
            basicInfo={workflowDetailInfo.basicInfo}
            key="workflow-basic"
        />
    ), [workflowDetailInfo.basicInfo, onBasicChange]);

    const formComponent = useMemo(() => (
        <WorkflowForm
            onFormSchemaChange={onFormSchemaChange}
            formSchema={workflowDetailInfo.formSchema}
            key="workflow-form"
        />
    ), [workflowDetailInfo.formSchema, onFormSchemaChange]);

    const processComponent = useMemo(() => (
        <WorkflowProcess
            onProcessSchemaChange={onProcessSchemaChange}
            processSchema={workflowDetailInfo.processSchema}
            formSchema={workflowDetailInfo.formSchema}
            key="workflow-process" />
    ), [workflowDetailInfo.processSchema, workflowDetailInfo.formSchema, onProcessSchemaChange]);

    const advancedComponent = useMemo(() => (
        <WorkflowAdvanced
            formSchema={workflowDetailInfo.formSchema}
            onAdvancedChange={onAdvancedSchemaChange}
            advancedSchema={workflowDetailInfo.advancedSchema}
            key="workflow-advanced"
        />
    ), [workflowDetailInfo.advancedSchema, onAdvancedSchemaChange, workflowDetailInfo.formSchema]);

    return (
        <Box sx={{ width: '100%' }} >
            <Box sx={{
                borderBottom: 1,
                borderColor: 'divider',
                display: 'flex',
                alignItems: 'center',
                minHeight: '64px',
                flexWrap: 'wrap',
                gap: 1,
                padding: '8px 16px',
                position: 'relative'
            }}>
                <ArrowBackIosNewOutlinedIcon style={{ marginRight: '16px' }} onClick={() => navigate(`/workflow`)} />
                {workflowDetailInfo?.basicInfo?.name || t('workflow.unnamed')}
                <Box sx={{
                    flex: 1,
                    minWidth: 340
                }}>
                    <Tabs
                        value={activeTab}
                        onChange={handleTabChange}
                        centered
                    >
                        <Tab label={t('workflow.basicInfo')} value="basicInfo" />
                        <Tab label={t('workflow.formDesign')} value="formDesign" />
                        <Tab label={t('workflow.processDesign')} value="processDesign" />
                        <Tab label={t('workflow.advancedSetting')} value="advancedSetting" />
                    </Tabs>
                </Box>
                {problems.length > 0 && (
                    <Tooltip
                        title={
                            <Box>
                                <Box sx={{ fontWeight: 'bold', mb: 1 }}>{t('workflow.problemsFound')}</Box>
                                {problems.map((problem, index) => (
                                    <Box key={index} sx={{ mb: 0.5 }}>
                                        • {problem}
                                    </Box>
                                ))}
                            </Box>
                        }
                        arrow
                        placement="bottom"
                    >
                        <Box
                            style={{ color: 'red', cursor: 'pointer' }}
                            sx={{
                                maxWidth: 180,
                                fontSize: 12,
                                '&:hover': {
                                    textDecoration: 'underline'
                                }
                            }}
                        >
                            {t('workflow.problemsExist', { count: problems.length })}
                        </Box>
                    </Tooltip>
                )}

                <Box sx={{ ml: 'auto', display: 'flex', alignItems: 'center', gap: 1 }}>
                    <Typography variant="caption" color="text.secondary" sx={{ maxWidth: 180 }}>
                        {t('workflow.draft.' + draft.status)} {draft.status === 'saved' && draft.savedAt ? new Date(draft.savedAt).toLocaleTimeString() : ''}
                    </Typography>
                    <Button variant="outlined" disabled={!draft.hydrated || draft.status === 'saving' || publishing} onClick={() => void handleSaveDraft()}>{t('workflow.draft.save')}</Button>
                    {draft.status === 'conflict' && <Button onClick={() => void handleSaveDraft(true)}>{t('workflow.draft.saveCopy')}</Button>}
                    <DraftLibrary context={draft.context} onExport={draft.exportBackup} onLocal={backup => draft.recover({ ...backup, archived: true })}
                        onOpen={(item, revision) => {
                            draft.backup();
                            const query = new URLSearchParams({ draft_id: item.id });
                            if (item.sourceVersion) query.set('version_name', item.sourceVersion);
                            if (revision) query.set('draft_revision', String(revision));
                            navigate(`/workflow/${item.sourceWorkflowId || NEW_WORKFLOW_ID}?${query}`);
                        }} />
                </Box>
                <Button
                    variant="contained"
                    color="primary"
                    disabled={!draft.hydrated || problems.length > 0 || publishing}
                    sx={{ marginLeft: 1 }}
                    onClick={handleReleaseClick}
                >
                    {t('workflow.release')}
                </Button>
            </Box>
            {(draft.storageError || ['offline', 'conflict', 'archiveFailed'].includes(draft.status)) &&
                <Alert severity="warning" action={<Button onClick={draft.exportBackup}>{t('workflow.draft.export')}</Button>}>
                    {t(draft.storageError ? 'workflow.draft.storageError' : 'workflow.draft.' + draft.status)}
                </Alert>}
            <Box key={draft.generation} sx={{ pointerEvents: publishing ? 'none' : 'auto' }} component="fieldset" disabled={publishing} style={{ border: 0, padding: 0, margin: 0 }}>
                {!draft.hydrated && <Alert severity="info">{t('workflow.draft.loading')}</Alert>}
                {draft.hydrated && activeTab === 'basicInfo' && basicComponent}
                {draft.hydrated && activeTab === 'formDesign' && formComponent}
                {draft.hydrated && activeTab === 'processDesign' && processComponent}
                {draft.hydrated && activeTab === 'advancedSetting' && advancedComponent}
            </Box>

            <Dialog open={!!draft.recovery} fullWidth maxWidth="sm">
                <DialogTitle>{t('workflow.draftFound')}</DialogTitle>
                <DialogContent><DialogContentText>{t('workflow.draft.recoveryPrompt')}</DialogContentText>
                    <Typography sx={{ mt: 1 }}>{draft.recovery && new Date(draft.recovery.timestamp).toLocaleString()}</Typography>
                </DialogContent>
                <DialogActions>
                    <Button onClick={() => draft.recover(null)}>{t('workflow.draft.startFresh')}</Button>
                    <Button variant="contained" onClick={() => draft.recover(draft.recovery)}>{t('workflow.loadDraft')}</Button>
                </DialogActions>
            </Dialog>
            <Dialog
                open={showVersionDialog}
                onClose={() => setShowVersionDialog(false)}
                fullWidth
            >
                <DialogTitle>{t('workflow.setVersion')} ({versionPathName ? `${t('workflow.currentVersion')} : ${versionPathName}` : null})</DialogTitle>
                <DialogContent>
                    <DialogContentText>
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 2 }} style={{ marginTop: '10px' }}>
                            <TextField
                                fullWidth
                                label={t('workflow.versionName')}
                                required
                                value={versionName}
                                onChange={(e) => setVersionName(e.target.value)}
                            />
                            {versionPathName && (
                                <Button
                                    variant="text"
                                    size="small"
                                    onClick={handleUseCurrentVersion}
                                    sx={{
                                        minWidth: 'auto',
                                        whiteSpace: 'nowrap',
                                        textDecoration: 'underline',
                                        color: 'primary.main',
                                        '&:hover': {
                                            backgroundColor: 'transparent',
                                            textDecoration: 'underline'
                                        }
                                    }}
                                >
                                    {t('workflow.useCurrentVersion')}
                                </Button>
                            )}
                        </Box>
                        {!versionName && <Alert severity="error">{t('workflow.setVersionDescription')}</Alert>}
                        <Alert severity="info">{t('workflow.setVersionDescription2')}</Alert>
                        {isCheckingCompatibility && <Alert severity="info">{t('workflow.checkCompatibilityDescription')}</Alert>}
                        {!isCompatible && <Alert severity="error">{t('workflow.compatibilityMessages', { compatibilityMessages: compatibilityMessages.join(', ') })}</Alert>}

                    </DialogContentText>
                </DialogContent>
                <DialogActions>
                    <Button onClick={(e) => setShowVersionDialog(false)} color="primary">
                        {t('common.cancel')}
                    </Button>
                    <Button onClick={handleReleaseWorkflow} color="primary" variant="contained" disabled={!versionName || publishing}>
                        {t('common.confirm')}
                    </Button>
                </DialogActions>
            </Dialog>
        </Box>
    )
}

export default function WorkflowDetail() {
    const { workflowId } = useParams();
    const [params] = useSearchParams();
    return <WorkflowDetailEditor key={`${workflowId}:${params.get('version_name') || ''}:${params.get('draft_id') || ''}:${params.get('draft_revision') || ''}`} />;
}
