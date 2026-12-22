import { Box, Tooltip, Typography } from '@mui/material';
import { HelpOutline } from '@mui/icons-material';
import { IFormSchema, IWorkflowComponent, IWorkflowComponentRow } from '../../../types/workflow';
import RenderFormComponent from '../../Workflow/WorkflowForm/RenderFormComponent';
import { visibleFieldKeys } from '../../../utils/fieldVisibility';

interface Props {
  schema?: IFormSchema;
  ticketId?: string;
  onChange: (component: IWorkflowComponent) => void;
}

export default function FormFields({ schema, ticketId, onChange }: Props) {
  const visible = visibleFieldKeys(schema);
  const rows = (schema?.componentInfoList || [])
    .filter((component): component is IWorkflowComponentRow => component.type === 'row')
    .map(row => ({ ...row, children: row.children.filter(field => visible.has(field.componentKey)) }))
    .filter(row => row.children.length);
  return <Box sx={{ border: '1px solid', borderColor: '#e5e9ef', borderRadius: 1.5, overflow: 'hidden' }}>
    {rows.map((row, rowIndex) => <Box key={row.id} sx={{ display: 'grid', gridTemplateColumns: 'repeat(12, minmax(0, 1fr))' }}>
      {row.children.map(field => {
        const span = row.children.length === 1 ? 12 : Math.min(12, Math.max(1, field.layout?.span || 12));
        const multiline = ['textarea', 'richtext', 'file', 'image', 'externaldata', 'inline_table'].includes(field.type);
        return <Box key={field.id} role="group" aria-label={field.componentName} sx={{
          gridColumn: { xs: 'span 12', md: `span ${span}` }, minWidth: 0,
          display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '128px minmax(0, 1fr)' },
          borderBottom: rowIndex === rows.length - 1 ? 'none' : '1px solid #e5e9ef',
          boxShadow: 'inset -1px 0 #e5e9ef',
        }}>
          <Box sx={{ bgcolor: '#f7f9fc', px: 2, py: 2, minWidth: 0,
            display: 'flex', alignItems: multiline ? 'flex-start' : 'center',
            justifyContent: { xs: 'flex-start', sm: 'flex-end' }, gap: 0.5,
            borderRight: { sm: '1px solid #e5e9ef' } }}>
            <Typography variant="body2" sx={{ color: '#596579', fontWeight: 500, lineHeight: 1.7,
              textAlign: { xs: 'left', sm: 'right' }, overflowWrap: 'anywhere' }}>
              {field.componentPermission === 'required' && <Box component="span" sx={{ color: 'error.main', mr: 0.5 }}>*</Box>}
              {field.componentName}
            </Typography>
            {field.description && <Tooltip title={field.description} arrow>
              <HelpOutline sx={{ fontSize: 15, color: 'text.secondary', flexShrink: 0, mt: 0.5 }} />
            </Tooltip>}
          </Box>
          <Box sx={{ minWidth: 0, minHeight: 68, px: { xs: 2, md: 2.5 }, py: 1.5,
            display: 'flex', alignItems: multiline ? 'flex-start' : 'center',
            overflowWrap: 'anywhere', color: 'text.primary',
            '& > *': { width: '100%', minWidth: 0, maxWidth: '100%' },
            '& .MuiTypography-root': { lineHeight: 1.8, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' },
            '& .MuiFormControl-root': { width: '100%', margin: 0 },
            '& .MuiInputBase-root': { bgcolor: 'background.paper', borderRadius: 1 },
            '& .MuiRadioGroup-root, & .MuiFormGroup-root': { gap: 0.5 },
            '& .MuiFormControlLabel-root': { mr: 2 },
            '& img, & table': { maxWidth: '100%' },
          }}>
            <RenderFormComponent component={field} handleComponentUpdate={onChange} ticketId={ticketId}
              workflowId={schema?.workflowMetadata?.id} versionId={schema?.workflowMetadata?.versionId} />
          </Box>
        </Box>;
      })}
    </Box>)}
  </Box>;
}
