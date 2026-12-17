import { Alert, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, TextField } from '@mui/material';
import { useEffect, useRef, useState } from 'react';
import { getForceEditForm, saveForceEditForm } from '../../../services/ticket';
import { IFormSchema, IWorkflowComponent, IWorkflowComponentRow } from '../../../types/workflow';
import { formFields, visibleFieldKeys } from '../../../utils/fieldVisibility';
import FormFields from './FormFields';

export default function ForceEditForm({ ticketId, onSaved }: { ticketId: string; onSaved: () => void }) {
  const [open, setOpen] = useState(false), [loading, setLoading] = useState(false), [saving, setSaving] = useState(false);
  const [error, setError] = useState(''), [reason, setReason] = useState('');
  const [schema, setSchema] = useState<IFormSchema>();
  const [nodes, setNodes] = useState<{ id: string; name: string }[]>([]), [nodeId, setNodeId] = useState(''), [revision, setRevision] = useState('');
  const sequence = useRef(0);
  useEffect(() => {
    const request = sequence;
    return () => { request.current++; };
  }, []);
  const load = async (selected?: string) => {
    const request = ++sequence.current;
    setLoading(true); setError(''); setSchema(undefined);
    try {
      const result = await getForceEditForm(ticketId, selected);
      if (request !== sequence.current) return;
      if (result.code !== 0) { setError(result.msg); return; }
      setNodes(result.data.nodes); setNodeId(result.data.nodeId); setRevision(result.data.revision); setSchema(result.data.formSchema);
    } catch { if (request === sequence.current) setError('加载失败，请关闭后重试'); }
    finally { if (request === sequence.current) setLoading(false); }
  };
  const update = (updated: IWorkflowComponent) => setSchema(current => current && ({ ...current,
    componentInfoList: current.componentInfoList.map(row => row.type === 'row' ? { ...row,
      children: (row as IWorkflowComponentRow).children.map(field => field.componentKey === updated.componentKey ? updated : field) } : row) }));
  const close = () => { if (saving) return; sequence.current++; setOpen(false); setSchema(undefined); setReason(''); };
  const save = async () => {
    if (saving || !schema || !reason.trim()) { if (!reason.trim()) setError('请填写强制编辑原因'); return; }
    const visible = visibleFieldKeys(schema);
    const fields = Object.fromEntries(formFields(schema).filter(field => visible.has(field.componentKey) && field.props.value !== undefined)
      .map(field => [field.componentKey, field.props.value]));
    if (!Object.keys(fields).length) { setError('当前节点没有可提交的字段'); return; }
    setSaving(true); setError('');
    try {
      const result = await saveForceEditForm(ticketId, { nodeId, revision, reason: reason.trim(), fields });
      if (result.code !== 0) { setError(result.msg); return; }
      setOpen(false); setSchema(undefined); setReason(''); onSaved();
    } catch { setError('保存失败，请重试'); }
    finally { setSaving(false); }
  };
  return <>
    <Button variant="outlined" color="secondary" size="small" onClick={() => { setOpen(true); setReason(''); load(); }}>强制编辑</Button>
    <Dialog open={open} onClose={close} fullWidth maxWidth="lg">
      <DialogTitle>超管强制编辑表单</DialogTitle>
      <DialogContent>
        <Alert severity="warning" sx={{ mb: 2 }}>只能编辑所选当前节点可见的表单字段，未路由节点字段不可编辑。本操作不流转、不通知，修改写入后台审计，不新增流转记录。</Alert>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        {nodes.length > 1 && <TextField select fullWidth size="small" label="当前处理节点" value={nodeId} disabled={loading || saving}
          onChange={event => load(event.target.value)} sx={{ mb: 2 }}>{nodes.map(node => <MenuItem key={node.id} value={node.id}>{node.name}</MenuItem>)}</TextField>}
        {loading ? <CircularProgress size={24} /> : schema && <FormFields schema={schema} ticketId={ticketId} onChange={update} />}
        {!loading && schema && !formFields(schema).length && <Alert severity="info">当前没有已路由且可编辑的表单字段。</Alert>}
        <TextField required fullWidth label="强制编辑原因" multiline rows={2} sx={{ mt: 2 }} value={reason} disabled={saving}
          inputProps={{ maxLength: 1000 }} onChange={event => setReason(event.target.value)} />
      </DialogContent>
      <DialogActions><Button disabled={saving} onClick={close}>取消</Button><Button disabled={saving || loading || !schema || !nodeId} onClick={save}>保存修改</Button></DialogActions>
    </Dialog>
  </>;
}
