import { useEffect, useState } from 'react';
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Typography } from '@mui/material';
import apiClient from '../../services/api';
import FileField, { FileFieldItem } from './FileField';

export default function ImageField({ value, fieldRequired, onChange, mode, props, ticketId }: {
  value: string | FileFieldItem[]; fieldRequired: boolean; onChange: (value: FileFieldItem[]) => void;
  mode: 'view' | 'edit'; props: any; ticketId?: string;
}) {
  const [images, setImages] = useState<{ name: string; url: string }[]>([]), [error, setError] = useState('');
  const [selected, setSelected] = useState<{ name: string; url: string } | null>(null);
  const key = typeof value === 'string' ? value : JSON.stringify(value || []);
  useEffect(() => {
    let cancelled = false; const urls: string[] = [];
    setImages([]); setError(''); setSelected(null);
    let files: FileFieldItem[] = [];
    try { const parsed = JSON.parse(key || '[]'); files = Array.isArray(parsed) ? parsed : []; } catch { setError('图片数据格式无效'); }
    Promise.all(files.map(async file => {
      try {
      if (!file.file_path?.startsWith('/api/v1.0/tickets/')) throw Error('图片地址无效');
      const response = await apiClient.get(file.file_path, { responseType: 'blob' });
      const blob = response.data as Blob;
      if (!['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/bmp'].includes(blob.type)) throw Error('图片格式不支持预览');
      if (cancelled) return null;
      const url = URL.createObjectURL(blob); urls.push(url);
      return { name: file.file_name, url };
      } catch {
        if (!cancelled) setError('部分图片加载失败，请刷新页面或检查查看权限');
        return null;
      }
    })).then(rows => { if (!cancelled) setImages(rows.filter((row): row is { name: string; url: string } => !!row)); })
      .catch(() => { if (!cancelled) setError('部分图片加载失败，请刷新页面或检查查看权限'); });
    return () => { cancelled = true; urls.forEach(url => URL.revokeObjectURL(url)); };
  }, [key]);
  return <Box>
    {error && <Alert severity="warning" sx={{ mb: 1 }}>{error}</Alert>}
    <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap', mb: images.length ? 1.5 : 0 }}>
      {images.map(image => <Box key={image.url} sx={{ width: 160 }}>
        <Button onClick={() => setSelected(image)} aria-label={`预览图片 ${image.name}`} sx={{ p: 0, width: 160, height: 120, border: '1px solid', borderColor: 'divider', bgcolor: 'grey.50', overflow: 'hidden' }}>
          <Box component="img" src={image.url} alt={image.name} loading="lazy" sx={{ width: '100%', height: '100%', objectFit: 'contain' }} />
        </Button><Typography variant="caption" sx={{ display: 'block', overflowWrap: 'anywhere', mt: 0.5 }}>{image.name}</Typography>
      </Box>)}
    </Box>
    {mode === 'edit' ? <FileField value={value} fieldRequired={fieldRequired} onChange={onChange} mode={mode} props={{ ...props, uploadKind: 'image', uploadLabel: '上传图片' }} ticketId={ticketId} />
      : !images.length && !error ? <Typography color="text.secondary">{key && key !== '[]' ? '图片加载中…' : '暂无图片'}</Typography> : null}
    <Dialog open={!!selected} onClose={() => setSelected(null)} fullWidth maxWidth="lg">
      <DialogTitle>{selected?.name}</DialogTitle><DialogContent dividers>{selected && <Box component="img" src={selected.url} alt={selected.name} sx={{ display: 'block', maxWidth: '100%', maxHeight: '75vh', objectFit: 'contain', mx: 'auto' }} />}</DialogContent>
      <DialogActions><Button onClick={() => setSelected(null)}>关闭</Button></DialogActions>
    </Dialog>
  </Box>;
}
