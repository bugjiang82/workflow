'use client';
import { CircleAlert, CircleCheck, CircleDashed, Cloud, Lock, LockOpen, MoreHorizontal, Pencil, Plus, Power, RefreshCw, Server, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { Suspense, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { knownEfforts, type ModelChoice, type ModelConfigDto, type ModelLocation, type ModelOption, type ModelProtocol } from '@archflow/shared-types';
import { AppShell, PageHeader } from '@/components/app-shell';
import { toast, toastError } from '@/components/toast';
import { ActionButton, Button, Dialog, DialogActions, Empty, Field, IconButton, Menu, RadioCards, Select, Skeleton, Tag, buttonClass, cx } from '@/components/ui';
import { api, useMe, useModels } from '@/lib/api';
import { timeAgo } from '@/lib/format';

const PROTOCOLS: Record<ModelProtocol, string> = { openai: 'OpenAI 兼容接口', anthropic: 'Anthropic Claude', gemini: 'Google Gemini' };
/** 常用服务商，选中后自动填好接口地址。地址取自各家文档（2026-12） */
const PROVIDERS: { key: string; label: string; protocol: ModelProtocol; url: string }[] = [
  { key: 'openai', label: 'OpenAI', protocol: 'openai', url: 'https://api.openai.com/v1' },
  { key: 'anthropic', label: 'Anthropic Claude', protocol: 'anthropic', url: 'https://api.anthropic.com' },
  { key: 'gemini', label: 'Google Gemini', protocol: 'gemini', url: 'https://generativelanguage.googleapis.com' },
  { key: 'deepseek', label: 'DeepSeek', protocol: 'openai', url: 'https://api.deepseek.com' },
  { key: 'qwen', label: '通义千问（阿里云百炼）', protocol: 'openai', url: 'https://dashscope.aliyuncs.com/compatible-mode/v1' },
  { key: 'kimi', label: 'Kimi', protocol: 'openai', url: 'https://api.moonshot.cn/v1' },
  { key: 'zhipu', label: '智谱 GLM', protocol: 'openai', url: 'https://open.bigmodel.cn/api/paas/v4' },
  { key: 'doubao', label: '豆包（火山方舟）', protocol: 'openai', url: 'https://ark.cn-beijing.volces.com/api/v3' },
];
const CUSTOM = 'custom';
/** 误贴了具体接口的地址（如 …/v1/responses）也能认出是哪家 */
const providerOf = (m: ModelConfigDto) => PROVIDERS.find((p) => p.protocol === m.protocol && p.url === m.baseUrl.replace(/\/responses$/, ''))?.key ?? CUSTOM;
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

/** 勾选要开放给团队的模型，可多选；列表里没有的可以手动添加 */
function ModelPicker({ protocol, options, chosen, onChange, load, hint, error }: {
  protocol: ModelProtocol; options: ModelOption[] | null; chosen: ModelChoice[]; onChange: (c: ModelChoice[]) => void; load: ReactNode; hint: string; error: string;
}) {
  const [query, setQuery] = useState('');
  const known = new Set(options?.map((o) => o.id));
  const all: ModelOption[] = [...chosen.filter((c) => !known.has(c.id)).map((c) => ({ ...c, name: null })), ...(options ?? [])];
  const q = query.trim();
  const shown = all.filter((o) => `${o.id} ${o.name ?? ''}`.toLowerCase().includes(q.toLowerCase()));
  const toggle = ({ id, efforts }: ModelChoice) => onChange(chosen.some((c) => c.id === id) ? chosen.filter((c) => c.id !== id) : [...chosen, { id, efforts }]);
  const add = () => { toggle({ id: q, efforts: knownEfforts(protocol, q) }); setQuery(''); };
  const canAdd = !!q && !all.some((o) => o.id === q);
  return (
    <fieldset>
      <div className="mb-1.5 flex min-h-8 items-center justify-between gap-2"><legend className="float-left text-[13px] font-medium text-ink">开放的模型{chosen.length > 0 && `（已选 ${chosen.length} 个）`}</legend>{load}</div>
      <div className="overflow-hidden rounded-md border border-edge">
        <div className="flex gap-2 border-b border-line p-2">
          <input aria-label="搜索或输入模型名称" value={query} maxLength={200} spellCheck={false} onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (canAdd) add(); } }} placeholder="搜索，或输入列表里没有的模型名称" className="field min-h-8 py-1 text-[13px]" />
          {canAdd && <Button size="sm" onClick={add}><Plus size={14} />添加</Button>}
        </div>
        <ul className="max-h-60 overflow-y-auto p-1">
          {shown.map((o) => (
            <li key={o.id}>
              <label className="flex items-center gap-2.5 rounded-xs px-2 py-1.5 hover:bg-canvas">
                <input type="checkbox" checked={chosen.some((c) => c.id === o.id)} onChange={() => toggle(o)} className="size-4 shrink-0 accent-brand" />
                <span className="min-w-0 flex-1 truncate text-ink" title={o.id}>{o.id}</span>
                <span className="shrink-0 text-xs text-muted">{o.efforts?.length ? `${o.efforts.length} 档思考级别` : '默认思考级别'}</span>
              </label>
            </li>
          ))}
          {!shown.length && <li className="px-2 py-4 text-center text-[13px] text-muted">{q ? '没有匹配的模型' : hint}</li>}
        </ul>
      </div>
      {error && <p role="alert" className="mt-2 text-[13px] text-danger">{error}</p>}
    </fieldset>
  );
}

function ModelForm({ model, secure, httpsUrl, onDone }: { model: ModelConfigDto | null; secure: boolean; httpsUrl: string; onDone: () => void }) {
  const [location, setLocation] = useState<ModelLocation>(model?.location ?? 'cloud');
  const [provider, setProvider] = useState(model ? providerOf(model) : 'openai');
  const [customProtocol, setCustomProtocol] = useState<ModelProtocol>(model?.protocol ?? 'openai');
  const [customUrl, setCustomUrl] = useState(model?.baseUrl ?? '');
  const [key, setKey] = useState('');
  const [clearKey, setClearKey] = useState(false);
  const [options, setOptions] = useState<ModelOption[] | null>(null);
  const [chosen, setChosen] = useState<ModelChoice[]>(model?.models ?? []);
  const [name, setName] = useState(model?.name ?? PROVIDERS[0]!.label);
  const [listError, setListError] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  /** 地址或密钥改动后，之前发出的列表请求作废 */
  const request = useRef(0);

  const local = location === 'local';
  const preset = local ? undefined : PROVIDERS.find((p) => p.key === provider);
  const protocol = local ? 'openai' : preset?.protocol ?? customProtocol;
  const baseUrl = preset?.url ?? customUrl.trim();
  const target = { location, protocol, baseUrl };
  /** 换了服务商、地址或密钥，之前的列表就不作数了 */
  function resetList() {
    request.current++;
    setOptions(null);
    setListError('');
  }
  function changeProvider(l: ModelLocation, p: string) {
    setLocation(l);
    setProvider(p);
    resetList();
    setChosen([]);
    // 名称没改过就跟着服务商走
    const label = (key: string) => PROVIDERS.find((x) => x.key === key)?.label ?? '';
    if (!name || name === label(provider)) setName(label(p));
  }
  async function loadModels() {
    const current = ++request.current;
    setListError('');
    try {
      const { models } = await api<{ models: ModelOption[] }>('/api/admin/models/available', {
        method: 'POST',
        body: { ...target, ...(key.trim() ? { apiKey: key.trim() } : model?.hasApiKey && !clearKey ? { id: model.id } : {}) },
      });
      if (current !== request.current) return;
      if (!models.length) return setListError('没有找到可用于对话的模型，可以在下面手动添加');
      setOptions(models);
      // 列表里的思考级别更准，已勾选的一并更新
      setChosen((c) => c.map((m) => ({ id: m.id, efforts: models.find((o) => o.id === m.id)?.efforts ?? m.efforts })));
    } catch (e) {
      if (current === request.current) setListError((e as Error).message);
    }
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!chosen.length) return setError('请至少选择一个模型');
    setError('');
    setBusy('正在保存…');
    try {
      const { model: saved } = await api<{ model: ModelConfigDto }>(model ? `/api/admin/models/${model.id}` : '/api/admin/models', {
        method: model ? 'PUT' : 'POST',
        body: { ...target, name, models: chosen, ...(key.trim() ? { apiKey: key.trim() } : clearKey ? { apiKey: null } : {}) },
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

  const canLoad = !!baseUrl && (local || !!key.trim() || (!!model?.hasApiKey && !clearKey));

  return (
    <form onSubmit={submit} autoComplete="off" className="space-y-5">
      <RadioCards name="location" value={location} options={LOCATIONS} onChange={(l) => changeProvider(l, l === 'local' ? CUSTOM : 'openai')} />
      {!local && (
        <Field label="服务商" hint={preset && `接口地址：${preset.url}`}>
          {(id) => <Select id={id} value={provider} onChange={(p) => changeProvider('cloud', p)} options={[...PROVIDERS.map((p) => ({ value: p.key, label: p.label })), { value: CUSTOM, label: '其他（自己填写接口地址）' }]} />}
        </Field>
      )}
      {!local && !preset && (
        <Field label="接口类型" hint={protocol === 'openai' ? '国内模型和中转网关大多用这种' : undefined}>
          {(id) => <Select id={id} value={protocol} onChange={(v) => { setCustomProtocol(v as ModelProtocol); resetList(); setChosen([]); }} options={Object.entries(PROTOCOLS).map(([value, label]) => ({ value, label }))} />}
        </Field>
      )}
      {!preset && (
        <Field label="接口地址" hint={local ? '填模型所在机器的内网 IP，一般以 /v1 结尾' : protocol === 'openai' ? '以服务商文档的 Base URL 为准，一般以 /v1 结尾' : undefined}>
          {(id) => <input id={id} required maxLength={500} inputMode="url" spellCheck={false} value={customUrl} onChange={(e) => { setCustomUrl(e.target.value); resetList(); }} placeholder={local ? 'http://192.168.0.50:11434/v1' : 'https://'} className="field" />}
        </Field>
      )}
      {secure ? (
        <div>
          <Field label={local ? 'API 密钥（没有可不填）' : 'API 密钥'} hint="加密保存在服务器，保存后网页上不再显示，只能替换">
            {(id) => <input id={id} type="password" maxLength={1024} autoComplete="new-password" spellCheck={false} disabled={clearKey} value={key} onChange={(e) => { setKey(e.target.value); resetList(); }} placeholder={model?.hasApiKey ? '已保存，留空则继续使用' : ''} className="field" />}
          </Field>
          {model?.hasApiKey && <label className="mt-2.5 flex items-center gap-2 text-[13px]"><input type="checkbox" checked={clearKey} onChange={(e) => { setClearKey(e.target.checked); setKey(''); resetList(); }} className="size-4 accent-danger" />清除已保存的密钥</label>}
        </div>
      ) : (
        <p className="rounded-sm bg-warn-soft px-3 py-2.5 text-[13px] text-warn">当前连接没有加密，不能填写 API 密钥。<a href={httpsUrl} className="font-medium underline underline-offset-4">切换到加密连接</a></p>
      )}
      <ModelPicker protocol={protocol} options={options} chosen={chosen} onChange={setChosen} error={listError}
        load={<ActionButton size="sm" action={loadModels} disabled={!canLoad} icon={<RefreshCw size={14} />}>{options ? '重新获取' : '获取可用模型'}</ActionButton>}
        hint={canLoad ? '点「获取可用模型」，再勾选要开放给团队的模型，可以多选' : local ? '先填好接口地址，再获取可用的模型' : '先填好 API 密钥，再获取可用的模型'} />
      <Field label="显示名称" hint="用来区分不同的服务商或密钥">{(id) => <input id={id} required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} placeholder={local ? '例如：机房服务器' : '例如：DeepSeek'} className="field" />}</Field>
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
        <p className="truncate text-[13px] text-muted" title={model.models.map((m) => m.id).join('\n')}>{model.models.length} 个模型：{model.models.map((m) => m.id).join('、')}</p>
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
      <PageHeader title="模型配置" description="添加模型并测试连接。启用的模型会出现在各阶段和 AI 副驾驶的「服务器」选项里，供团队选用，思考级别由使用者自己选。">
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
