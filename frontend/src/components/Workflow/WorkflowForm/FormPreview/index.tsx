import { HelpOutline as HelpIcon } from '@mui/icons-material';
import { Alert, Box, Chip, Paper, Tooltip, Typography } from '@mui/material';
import Grid from '@mui/material/Grid2';
import React, { useEffect, useState } from 'react';
import { formFields, visibleFieldKeys } from '../../../../utils/fieldVisibility';
import { useTranslation } from 'react-i18next';
import { IFormSchema, IWorkflowComponent, IWorkflowComponentRow } from '../../../../types/workflow';

interface FormPreviewProps {
    formSchemaInfo: IFormSchema;
    renderFieldComponent: (component: IWorkflowComponent, handleComponentUpdate?: (updatedComponent: IWorkflowComponent) => void) => React.ReactNode;
}

function FormPreview({ formSchemaInfo, renderFieldComponent }: FormPreviewProps) {
    const { t } = useTranslation();
    const [previewSchema, setPreviewSchema] = useState(formSchemaInfo);
    useEffect(() => setPreviewSchema(formSchemaInfo), [formSchemaInfo]);
    const visible = visibleFieldKeys(previewSchema);
    const fields = formFields(previewSchema);
    const dependencies = fields.filter(field => ['radio', 'checkbox', 'select'].includes(field.type)).flatMap(source =>
        (source.props?.optionVisibility || []).flatMap((rule: any) => {
            const option = source.props?.optionsWithKeys?.find((item: any) => item.key === rule.optionKey);
            return option ? (rule.showFieldKeys || []).map((key: string) => ({ key, source, option })) : [];
        }));
    const linkedFields = fields.filter(field => dependencies.some(item => item.key === field.componentKey));
    const handleComponentUpdate = (updatedComponent: IWorkflowComponent) => {
        setPreviewSchema(current => ({ ...current, componentInfoList: current.componentInfoList.map(row =>
            row.type === 'row' ? { ...row, children: (row as IWorkflowComponentRow).children.map(field =>
                field.componentKey === updatedComponent.componentKey ? updatedComponent : field) } : row) }));
    };

    return (
        <Paper
            sx={{
                flex: 1,
                p: 3,
                overflow: 'auto',
                backgroundColor: 'background.paper',
                border: '1px solid',
                borderColor: 'divider'
            }}
        >
            {linkedFields.length > 0 && <Alert severity="info" sx={{ mb: 2 }}>
                <Typography variant="subtitle2">联动显示说明</Typography>
                <Typography variant="body2" sx={{ mb: 1 }}>以下字段受选项控制，未满足条件时默认隐藏。将鼠标放到标签上可查看字段标识；请在下方表单选择对应选项测试。</Typography>
                <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                    {linkedFields.map(field => <Box key={field.componentKey} sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                        <Tooltip title={field.componentKey}><Chip size="small" variant="outlined"
                            color={visible.has(field.componentKey) ? 'success' : 'default'}
                            label={`${visible.has(field.componentKey) ? '已显示' : '已隐藏'} · ${field.componentName}`} /></Tooltip>
                        <Typography variant="caption">
                            显示条件：{dependencies.filter(item => item.key === field.componentKey).map(item =>
                                `“${item.source.componentName}”选择“${item.option.label}”${visible.has(item.source.componentKey) ? '' : '（该控制字段当前也被隐藏，需先满足其上级条件）'}`
                            ).join('；或 ')}
                        </Typography>
                    </Box>)}
                </Box>
                <Typography variant="caption" display="block" sx={{ mt: 1 }}>图例：绿色“已显示”表示当前可见，灰色“已隐藏”表示当前未满足显示条件。此说明仅在设计预览中显示。</Typography>
            </Alert>}
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                {previewSchema.componentInfoList.map((component) => {
                    if (component.type === 'row') {
                        return (
                            <Grid container spacing={2} key={component.id}>
                                {(component as IWorkflowComponentRow).children.filter(field => visible.has(field.componentKey)).map((fieldComponent: IWorkflowComponent) => (
                                    <Grid
                                        key={fieldComponent.id}
                                        size={fieldComponent.layout.span || 12}
                                    >
                                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                                            <Box sx={{ display: 'flex', alignItems: 'center' }}>
                                                <Typography
                                                    variant="body2"
                                                    fontWeight="medium"
                                                    sx={{
                                                        minWidth: 80,
                                                    }}
                                                >
                                                    {fieldComponent.componentName}{fieldComponent.description && (
                                                        <Tooltip
                                                            title={fieldComponent.description}
                                                            placement="top"
                                                            arrow
                                                        >
                                                            <HelpIcon
                                                                sx={{
                                                                    fontSize: 16,
                                                                    color: 'text.secondary',
                                                                    cursor: 'help',
                                                                    ml: 0.25
                                                                }}
                                                            />
                                                        </Tooltip>
                                                    )}
                                                </Typography>

                                            </Box>
                                            <Box sx={{ flex: 1 }}>
                                                {renderFieldComponent(fieldComponent, handleComponentUpdate)}
                                            </Box>
                                        </Box>
                                    </Grid>
                                ))}
                            </Grid>
                        );
                    }
                    return null;
                })}
            </Box>

            {formSchemaInfo.componentInfoList.length === 0 && (
                <Box
                    sx={{
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        justifyContent: 'center',
                        height: 300,
                        color: 'text.secondary'
                    }}
                >
                    <Typography variant="h6">{t('workflow.noFormContent')}</Typography>
                    <Typography variant="body2">{t('workflow.pleaseAddComponentsInDesignMode')}</Typography>
                </Box>
            )}
        </Paper>
    );
}

export default FormPreview;
