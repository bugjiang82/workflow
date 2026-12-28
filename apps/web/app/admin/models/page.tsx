'use client';
import { CircleAlert, CircleCheck, CircleDashed, Cloud, Lock, LockOpen, MoreHorizontal, Pencil, Plus, Power, Server, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { Suspense, useEffect, useState, type FormEvent } from 'react';
import type { ModelConfigDto, ModelLocation, ModelProtocol } from '@archflow/shared-types';
import { AppShell, PageHeader } from '@/components/app-shell';
import { toast, toastError } from '@/components/toast';
import { ActionButton, Button, Dialog, DialogActions, Empty, Field, IconButton, Menu, RadioCards, Select, Skeleton, Tag, buttonClass, cx } from '@/components/ui';
import { api, useMe, useModels } from '@/lib/api';
import { timeAgo } from '@/lib/format';

const PROTOCOLS: Record<ModelProtocol, { label: string; url: string; model: string }> = {
  openai: { label: 'OpenAI 兼容接口', url: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  anthropic: { label: 'Anthropic Claude', url: 'https://api.anthropic.com', model: '控制台里的模型 ID' },
  gemini: { label: 'Google Gemini', url: 'https://generativelanguage.googleapis.com', model: '控制台里的模型 ID' },
};
const LOCATIONS = [
  { key: 'local', title: '本地模型', hint: '部署在内网，涉密项目可用。例如 Ollama、vLLM、SGLang', icon: <Server size={17} /> },
  { key: 'cloud', title: '云端模型', hint: '资料会发往外部，涉密项目禁用。内网网关如果会转发到云端，也选这项', icon: <Cloud size={17} /> },
] as const;

const testModel = (id: string) => api<{ result: { ok: boolean; message: string } }>(`/api/admin/models/${id}/test`, { method: 'POST' });

/** 密钥只能经加密连接提交；未加密时引导切换 */
function useSecure(httpsPort: number | undefined) {
  const [state, setState] = useState({ secure: true, httpsUrl: '' });
  useEffect(() => {
    const port = httpsPort && httpsPort !== 443 ? `:${httpsPort}` : '';
    setState({ secure: window.isSecureContext, httpsUrl: `https://${location.hostname}${port}/admin/models` });
  }, [httpsPort]);
  return state;
}

function ModelForm({ model, secure, httpsUrl, onDone }: { model: ModelConfigDto | null; secure: boolean; httpsUrl: string; onDone: () => void }) {
  const [location, setLocation] = useState<ModelLocation>(model?.location ?? 'local');
  const [protocol, setProtocol] = useState<ModelProtocol>(model?.protocol ?? 'openai');
  const [clearKey, setClearKey] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const hints = PROTOCOLS[protocol];

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const key = String(f.get('apiKey') ?? '').trim();
    setError('');
    setBusy('正在保存…');
    try {
      const { model: saved } = await api<{ model: ModelConfigDto }>(model ? `/api/admin/models/${model.id}` : '/api/admin/models', {
        method: model ? 'PUT' : 'POST',
        body: {
          name: f.get('name'), location, protocol, baseUrl: f.get('baseUrl'), modelName: f.get('modelName'),
          ...(key ? { apiKey: key } : clearKey ? { apiKey: null } : {}),
        },
      });
      setBusy('已保存，正在测试连接…');
      const { result } = await testModel(saved.id).catch((err: Error) => ({ result: { ok: false, message: err.message } }));
      if (result.ok) toast(`已保存。${result.message}`);
      else toastError(`已保存，但测试没通过：${result.message}`);
      onDone();
    } catch (err) {
      setError((err as Error).message);
      setBusy('');
    }
  }

  return (
    <form onSubmit={submit} autoComplete="off" className="space-y-5">
      <RadioCards name="location" value={location} options={LOCATIONS} onChange={(l) => { setLocation(l); if (l === 'local') setProtocol('openai'); }} />
      <Field label="显示名称">{(id) => <input id={id} name="name" required maxLength={60} defaultValue={model?.name} placeholder={location === 'local' ? '例如：机房 Qwen' : '例如：DeepSeek'} className="field" />}</Field>
      {location === 'cloud' && (
        <Field label="接口类型" hint={protocol === 'openai' ? 'DeepSeek、通义千问、豆包、Kimi、智谱等国内模型大多用这种' : undefined}>
          {(id) => <Select id={id} value={protocol} onChange={(v) => setProtocol(v as ModelProtocol)} options={Object.entries(PROTOCOLS).map(([value, v]) => ({ value, label: v.label }))} />}
        </Field>
      )}
      <Field label="接口地址" hint={location === 'local' ? '填模型所在机器的内网 IP，一般以 /v1 结尾' : protocol === 'openai' ? '以服务商文档的 Base URL 为准，一般以 /v1 结尾' : undefined}>
        {(id) => <input id={id} name="baseUrl" required maxLength={500} inputMode="url" spellCheck={false} defaultValue={model?.baseUrl} placeholder={location === 'local' ? 'http://192.168.0.50:11434/v1' : hints.url} className="field" />}
      </Field>
      <Field label="模型名称" hint="与模型服务里的名称完全一致">
        {(id) => <input id={id} name="modelName" required maxLength={200} spellCheck={false} defaultValue={model?.modelName} placeholder={location === 'local' ? 'qwen3:32b' : hints.model} className="field" />}
      </Field>
      {secure ? (
        <div>
          <Field label={location === 'local' ? 'API 密钥（没有可不填）' : 'API 密钥'} hint="加密保存在服务器，保存后网页上不再显示，只能替换">
            {(id) => <input id={id} name="apiKey" type="password" maxLength={1024} autoComplete="new-password" spellCheck={false} disabled={clearKey} placeholder={model?.hasApiKey ? '已保存，留空则继续使用' : ''} className="field" />}
          </Field>
          {model?.hasApiKey && <label className="mt-2.5 flex items-center gap-2 text-[13px]"><input type="checkbox" checked={clearKey} onChange={(e) => setClearKey(e.target.checked)} className="size-4 accent-danger" />清除已保存的密钥</label>}
        </div>
      ) : (
        <p className="rounded-sm bg-warn-soft px-3 py-2.5 text-[13px] text-warn">当前连接没有加密，不能填写 API 密钥。<a href={httpsUrl} className="font-medium underline underline-offset-4">切换到加密连接</a></p>
      )}
      {error && <p role="alert" className="rounded-sm bg-danger-soft px-3 py-2 text-danger">{error}</p>}
      <DialogActions>
        {busy && <span role="status" className="mr-auto text-muted">{busy}</span>}
        <Button type="submit" variant="primary" disabled={!!busy}>保存并测试</Button>
      </DialogActions>
    </form>
  );
}

function ModelRow({ model, onEdit, onDelete, refresh }: { model: ModelConfigDto; onEdit: () => void; onDelete: () => void; refresh: () => Promise<unknown> }) {
  const t = model.lastTest;
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-3.5">
      <span className="flex size-10 shrink-0 items-center justify-center rounded-sm bg-sunken text-muted">{model.location === 'local' ? <Server size={18} /> : <Cloud size={18} />}</span>
      <div className={cx('min-w-0 flex-1 basis-60', !model.isEnabled && 'opacity-55')}>
        <p className="flex items-center gap-2"><span className="truncate font-medium text-ink">{model.name}</span>{!model.isEnabled && <Tag>已停用</Tag>}</p>
        <p className="truncate text-[13px] text-muted" title={model.baseUrl}>{model.modelName}，{model.baseUrl}</p>
      </div>
      <div className="w-64 min-w-0 text-[13px] max-md:w-full">
        <p className={cx('flex items-start gap-1.5', t ? (t.ok ? 'text-ok' : 'text-danger') : 'text-muted')}>
          <span className="mt-[3px] shrink-0">{t ? t.ok ? <CircleCheck size={14} /> : <CircleAlert size={14} /> : <CircleDashed size={14} />}</span>{t ? t.message : '还没有测试过'}
        </p>
        <p className="flex items-center gap-1.5 text-muted">{model.hasApiKey ? <Lock size={13} /> : <LockOpen size={13} />}{model.hasApiKey ? '密钥已加密保存' : '未设置密钥'}{t && `，${timeAgo(t.at)}测试`}</p>
      </div>
      <div className="flex items-center gap-1">
        <ActionButton size="sm" action={async () => {
          const { result } = await testModel(model.id);
          await refresh();
          if (result.ok) toast(result.message);
          else toastError(`测试没通过：${result.message}`);
        }}>测试连接</ActionButton>
        <Menu trigger={<IconButton label={`${model.name} 的更多操作`}><MoreHorizontal size={17} /></IconButton>} items={[
          { label: '编辑', icon: <Pencil size={15} />, onSelect: onEdit },
          { label: model.isEnabled ? '停用' : '启用', icon: <Power size={15} />, onSelect: async () => { await api(`/api/admin/models/${model.id}`, { method: 'PATCH', body: { isEnabled: !model.isEnabled } }); await refresh(); } },
          { label: '删除模型', icon: <Trash2 size={15} />, danger: true, onSelect: onDelete },
        ]} />
      </div>
    </li>
  );
}

function Models() {
  const me = useMe();
  const isAdmin = me?.role === 'admin';
  const { data, error, mutate } = useModels(isAdmin);
  const { secure, httpsUrl } = useSecure(data?.httpsPort);
  const [editing, setEditing] = useState<ModelConfigDto | 'new' | null>(null);
  const [deleting, setDeleting] = useState<ModelConfigDto | null>(null);
  if (me && !isAdmin) return <Empty icon={<Lock size={22} />} title="只有系统管理员可以配置模型"><p className="mb-5">需要添加模型时，请联系管理员。</p><Link href="/dashboard" className={buttonClass('primary')}>回到任务大厅</Link></Empty>;

  return (
    <div className="max-w-5xl">
      <PageHeader title="模型配置" description="添加模型并测试连接。各阶段的「运行」目前仍是模拟执行，接入后会使用这里的模型。">
        <Button variant="primary" disabled={!data} onClick={() => setEditing('new')}><Plus size={16} />添加模型</Button>
      </PageHeader>
      {!secure && (
        <div className="mb-6 flex flex-wrap items-center gap-x-4 gap-y-3 rounded-lg bg-warn-soft px-4 py-3.5 text-warn">
          <LockOpen size={18} className="shrink-0" />
          <p className="flex-1 basis-72">当前连接没有加密，填写 API 密钥前请先切换。首次打开时浏览器会提示证书不受信任，这是服务器自己签发的证书，选择继续访问即可。</p>
          <a href={httpsUrl} className={buttonClass('outline', 'sm')}>切换到加密连接</a>
        </div>
      )}
      {error ? (
        <Empty title="模型列表没有加载出来"><p className="mb-4">{(error as Error).message}</p><Button onClick={() => mutate()}>重新加载</Button></Empty>
      ) : !data ? (
        <div className="space-y-3" aria-label="正在加载"><Skeleton className="h-5 w-24" /><Skeleton className="h-20 rounded-lg" /></div>
      ) : (
        <div className="space-y-9">
          {LOCATIONS.map((l) => {
            const models = data.models.filter((m) => m.location === l.key);
            return (
              <section key={l.key}>
                <h2 className="text-[15px]">{l.title}</h2>
                <p className="mb-3 text-[13px] text-muted">{l.key === 'local' ? '涉密项目只能使用这里的模型' : '涉密项目不能使用这里的模型'}</p>
                {models.length ? (
                  <ul className="divide-y divide-line overflow-hidden rounded-lg bg-surface shadow-card">
                    {models.map((m) => <ModelRow key={m.id} model={m} onEdit={() => setEditing(m)} onDelete={() => setDeleting(m)} refresh={mutate} />)}
                  </ul>
                ) : <p className="rounded-lg border border-dashed border-edge px-4 py-7 text-center text-muted">还没有添加{l.title}</p>}
              </section>
            );
          })}
        </div>
      )}
      <Dialog wide open={!!editing} onOpenChange={(o) => !o && setEditing(null)} title={editing === 'new' ? '添加模型' : '编辑模型'}>
        {editing && <ModelForm model={editing === 'new' ? null : editing} secure={secure} httpsUrl={httpsUrl} onDone={() => { setEditing(null); mutate(); }} />}
      </Dialog>
      <Dialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)} title={`删除「${deleting?.name ?? ''}」`} description="配置和已保存的密钥会从服务器上永久删除，不能恢复。">
        <DialogActions>
          <Button onClick={() => setDeleting(null)}>取消</Button>
          <ActionButton variant="danger" action={async () => {
            await api(`/api/admin/models/${deleting!.id}`, { method: 'DELETE' });
            await mutate();
            setDeleting(null);
            toast('模型已删除');
          }}>删除模型</ActionButton>
        </DialogActions>
      </Dialog>
    </div>
  );
}

export default function ModelsPage() {
  return <Suspense><AppShell><Models /></AppShell></Suspense>;
}
