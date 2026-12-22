import React, { useEffect, useRef, useState } from 'react';
import InlineTableField from '../../../formFields/InlineTableField';
import InlineTableDesigner from '../InlineTableDesigner';
import SensitiveField from '../../../formFields/SensitiveField';
import { useTranslation } from 'react-i18next';
import { IWorkflowComponent } from "../../../../types/workflow";
import ImageField from '../../../formFields/ImageField';
import {
    CheckboxField,
    DateField,
    DateTimeField,
    DepartmentField,
    ExternalDataField,
    FileField,
    NumberField,
    RadioField,
    RichTextField,
    SelectField,
    TextAreaField,
    TextField,
    TicketActStateField,
    TicketCreatedAtField,
    TicketCreatorField,
    TicketCurrentAssigneeInfosField,
    TicketNodesField,
    TimeField,
    UserField,
    WorkflowInfoField
} from '../../../formFields';

interface RenderFormComponentProps {
    component: IWorkflowComponent;
    handleComponentUpdate: (updatedComponent: IWorkflowComponent) => void;
    /** 工单 ID，用于附件组件上传与带权限的下载 */
    ticketId?: string;
    workflowId?: string;
    versionId?: string;
    designMode?: boolean;
    selectedInlineColumnKey?: string;
    onSelectInlineColumn?: (component: IWorkflowComponent, key: string) => void;
}

function RenderFormComponent({ component, handleComponentUpdate, ticketId, workflowId, versionId, designMode, selectedInlineColumnKey, onSelectInlineColumn }: RenderFormComponentProps): React.ReactElement {
    const { t } = useTranslation();
    const latestComponent = useRef(component); latestComponent.current = component;

    // 根据组件类型和multiple属性确定初始值
    const getInitialValue = () => {
        const defaultValue = component?.props?.value ?? component?.props?.defaultValue;
        if (defaultValue !== undefined) {
            return defaultValue;
        }

        // 对于用户和部门字段，如果multiple为true，初始值应该是数组
        if ((component?.type === 'user' || component?.type === 'department') && component?.props?.multiple) {
            return [];
        }

        return '';
    };

    const [value, setValue] = useState(getInitialValue());

    const handleFieldChange = (newValue: any) => {
        if (handleComponentUpdate && component) {
            const updatedComponent = {
                ...component,
                props: {
                    ...component.props,
                    value: newValue
                }
            };
            setValue(newValue);
            handleComponentUpdate(updatedComponent);
        }
    };

    // 同步value状态
    useEffect(() => {
        const currentValue = component?.props?.value ?? component?.props?.defaultValue;
        // Restoring an empty snapshot must clear local input state as well.
        setValue(currentValue !== undefined ? currentValue
            : (component?.type === 'user' || component?.type === 'department') && component?.props?.multiple ? [] : '');
    }, [component?.props?.value, component?.props?.defaultValue, component?.type, component?.props?.multiple]);

    // 添加防护措施，确保组件参数有效
    if (!component || !component.type) {
        console.warn('RenderFormComponent: Invalid component received', component);
        return <div>{t('common.invalidComponent')}</div>;
    }


    switch (component.type) {
        case 'sensitive':
            return <SensitiveField value={value} onChange={handleFieldChange} readonly={component.componentPermission === 'readonly'}
                designMode={designMode} ticketId={ticketId} fieldKey={component.componentKey} />;
        case 'inline_table':
            if (designMode) return <InlineTableDesigner tableId={component.id} columns={component.props.columns || []}
                selectedKey={selectedInlineColumnKey} onSelect={key => onSelectInlineColumn?.(latestComponent.current, key)}
                onChange={columns => { const props: IWorkflowComponent['props'] = { ...component.props, columns }; delete props.value; delete props.defaultValue;
                    latestComponent.current = { ...component, props }; handleComponentUpdate(latestComponent.current); }} />;
            return <InlineTableField value={value} columns={component.props.columns || []} maxRows={component.props.maxRows || 100}
                readonly={component.componentPermission === 'readonly'} onChange={handleFieldChange}
                context={{ ticketId, workflowId, versionId, fieldKey: component.componentKey }} />;
        case 'text':
            return (
                <TextField
                    value={value}
                    onChange={handleFieldChange}
                    mode={component.componentPermission === 'readonly' ? 'view' : 'edit'}
                    props={component.props}
                />
            );
        case 'textarea':
            return (
                <TextAreaField
                    value={value}
                    onChange={handleFieldChange}
                    mode={component.componentPermission === 'readonly' ? 'view' : 'edit'}
                    props={component.props}
                />
            );
        case 'number':
            return (
                <NumberField
                    value={value}
                    onChange={handleFieldChange}
                    mode={component.componentPermission === 'readonly' ? 'view' : 'edit'}
                    props={component.props}
                />
            );
        case 'select':
            return (
                <SelectField
                    value={value}
                    onChange={handleFieldChange}
                    mode={component.componentPermission === 'readonly' ? 'view' : 'edit'}
                    props={component.props}
                />
            );
        case 'radio':
            return (
                <RadioField
                    value={value}
                    onChange={handleFieldChange}
                    mode={component.componentPermission === 'readonly' ? 'view' : 'edit'}
                    props={component.props}
                />
            );
        case 'checkbox':
            return (
                <CheckboxField
                    value={value}
                    onChange={handleFieldChange}
                    mode={component.componentPermission === 'readonly' ? 'view' : 'edit'}
                    props={component.props}
                />
            );
        case 'time':
            return (
                <TimeField
                    value={value}
                    onChange={handleFieldChange}
                    mode={component.componentPermission === 'readonly' ? 'view' : 'edit'}
                    props={component.props}
                />
            );
        case 'date':
            return (
                <DateField
                    value={value}
                    onChange={handleFieldChange}
                    mode={component.componentPermission === 'readonly' ? 'view' : 'edit'}
                    props={component.props}
                />
            );
        case 'datetime':
            return (
                <DateTimeField
                    value={value}
                    onChange={handleFieldChange}
                    mode={component.componentPermission === 'readonly' ? 'view' : 'edit'}
                    props={component.props}
                />
            );
        case 'image':
            return <ImageField value={value} fieldRequired={component.componentPermission === 'required'} onChange={handleFieldChange} mode={component.componentPermission === 'readonly' ? 'view' : 'edit'} props={component.props} ticketId={ticketId} />;
        case 'file':
            return (
                <FileField
                    value={value}
                    fieldRequired={component.componentPermission === 'required'}
                    onChange={handleFieldChange}
                    mode={component.componentPermission === 'readonly' ? 'view' : 'edit'}
                    props={component.props}
                    ticketId={ticketId}
                />
            );
        case 'richtext':
            return (
                <RichTextField
                    value={value}
                    onChange={handleFieldChange}
                    mode={component.componentPermission === 'readonly' ? 'view' : 'edit'}
                    props={component.props}
                    ticketId={ticketId}
                />
            );
        case 'user':
            return (
                <UserField
                    value={value}
                    onChange={handleFieldChange}
                    mode={component.componentPermission === 'readonly' ? 'view' : 'edit'}
                    props={component.props}
                />
            );
        case 'department':
            return (
                <DepartmentField
                    value={value}
                    onChange={handleFieldChange}
                    mode={component.componentPermission === 'readonly' ? 'view' : 'edit'}
                    props={component.props}
                />
            );
        case 'externaldata':
            return (
                <ExternalDataField
                    value={value}
                    props={component.props}
                />
            );
        case 'creator_info':
            return (
                <TicketCreatorField
                    value={value}
                />
            );
        case 'sn':
            return <TextField value={value || '创建后自动生成'} onChange={() => {}} mode="view" props={component.props} />;
        case 'created_at':
            return (
                <TicketCreatedAtField
                    value={value}
                />
            );
        case 'ticket_node_infos':
            return (
                <TicketNodesField
                    value={value}
                />
            );
        case 'act_state':
            return (
                <TicketActStateField
                    value={value}
                />
            );
        case 'workflow_info':
            return (
                <WorkflowInfoField
                    value={value}
                />
            );
        case 'current_assignee_infos':
            return (
                <TicketCurrentAssigneeInfosField
                    value={value}
                />
            );
        // case 'textarea':
        //     return (
        //         <TextField
        //             field={fieldData}
        //             value={component.props?.defaultValue || ''}
        //             onChange={handleFieldChange}
        //             mode="design"
        //             size="small"
        //             variant="outlined"
        //             fullWidth
        //             multiline
        //             rows={3}
        //         />
        //     );
        // case 'number':
        //     return (
        //         <NumberField
        //             field={fieldData}
        //             value={component.props?.defaultValue || ''}
        //             onChange={handleFieldChange}
        //             mode="design"
        //             size="small"
        //             variant="outlined"
        //             fullWidth
        //         />
        //     );
        // case 'select':
        //     return (
        //         <SelectField
        //             field={fieldData}
        //             value={component.props?.defaultValue || ''}
        //             onChange={handleFieldChange}
        //             mode="design"
        //             size="small"
        //             variant="outlined"
        //             fullWidth
        //             multiple={component.props?.multiple || false}
        //             options={component.props?.optionsWithKeys || []}
        //         />
        //     );
        // case 'radio':
        //     return (
        //         <SelectField
        //             field={fieldData}
        //             value={component.props?.defaultValue || ''}
        //             onChange={handleFieldChange}
        //             mode="design"
        //             size="small"
        //             variant="outlined"
        //             fullWidth
        //             multiple={false}
        //             options={component.props?.optionsWithKeys || []}
        //         />
        //     );
        // case 'checkbox':
        //     return (
        //         <SelectField
        //             field={fieldData}
        //             value={component.props?.defaultValue || ''}
        //             onChange={handleFieldChange}
        //             mode="design"
        //             size="small"
        //             variant="outlined"
        //             fullWidth
        //             multiple={true}
        //             options={component.props?.optionsWithKeys || []}
        //         />
        //     );
        // case 'date':
        //     return (
        //         <DateTimeField
        //             field={fieldData}
        //             value={component.props?.defaultValue || ''}
        //             onChange={handleFieldChange}
        //             mode="design"
        //             size="small"
        //             variant="outlined"
        //             fullWidth
        //             type="date"
        //         />
        //     );
        // case 'time':
        //     return (
        //         <DateTimeField
        //             field={fieldData}
        //             value={component.props?.defaultValue || ''}
        //             onChange={handleFieldChange}
        //             mode="design"
        //             size="small"
        //             variant="outlined"
        //             fullWidth
        //             type="time"
        //         />
        //     );
        // case 'user':
        //     return (
        //         <UserField
        //             field={fieldData}
        //             value={component.props?.defaultValue || ''}
        //             onChange={handleFieldChange}
        //             mode="design"
        //             size="small"
        //             variant="outlined"
        //             fullWidth
        //             multiple={component.props?.multiple || false}
        //             users={component.props?.users || []}
        //         />    //     );
        // case 'department':
        //     return (
        //         <DepartmentField
        //             field={fieldData}
        //             value={component.props?.defaultValue || ''}
        //             onChange={handleFieldChange}
        //             mode="design"
        //             size="small"
        //             variant="outlined"
        //             fullWidth
        //             multiple={component.props?.multiple || false}
        //             departments={component.props?.departments || []}
        //         />
        //     );
        default:
            return (
                <TextField
                    value={value}
                    onChange={handleFieldChange}
                    mode={component.componentPermission === 'readonly' ? 'view' : 'edit'}
                    props={component.props}
                />
            );
    }
}

export default RenderFormComponent;
