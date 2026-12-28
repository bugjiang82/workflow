'use client';
import { CircleAlert, CircleCheck, CircleDashed, Cloud, Lock, LockOpen, MoreHorizontal, Pencil, Plus, Power, RefreshCw, Server, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { Suspense, useEffect, useRef, useState, type FormEvent } from 'react';
import { knownEfforts, type ModelConfigDto, type ModelLocation, type ModelOption, type ModelProtocol, type ReasoningEffort } from '@archflow/shared-types';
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
const EFFORT_LABEL: Record<ReasoningEffort, string> = { none: '不思考', minimal: '极低', low: '低', medium: '中', high: '高', xhigh: '很高', max: '最高' };
const DEFAULT_EFFORT = 'default';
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

function ModelForm({ model, secure, httpsUrl, onDone }: { model: ModelConfigDto | null; secure: boolean; httpsUrl: string; onDone: () => void }) {
  const [location, setLocation] = useState<ModelLocation>(model?.location ?? 'cloud');
  const [provider, setProvider] = useState(model ? providerOf(model) : 'openai');
  const [customProtocol, setCustomProtocol] = useState<ModelProtocol>(model?.protocol ?? 'openai');
  const [customUrl, setCustomUrl] = useState(model?.baseUrl ?? '');
  const [key, setKey] = useState('');
  const [clearKey, setClearKey] = useState(false);
  const [options, setOptions] = useState<ModelOption[] | null>(null);
  const [manual, setManual] = useState(!!model);
  const [modelName, setModelName] = useState(model?.modelName ?? '');
  const [effort, setEffort] = useState<ReasoningEffort | null>(model?.reasoningEffort ?? null);
  const [name, setName] = useState(model?.name ?? '');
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
  const efforts = options?.find((o) => o.id === modelName)?.efforts ?? knownEfforts(protocol, modelName);
  // 已保存的级别即使不在已知范围内也保留显示，不悄悄改掉
  const effortChoices = effort && !efforts?.includes(effort) ? [...(efforts ?? []), effort] : efforts ?? [];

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
    setManual(false);
    setModelName('');
    setEffort(null);
  }
  function chooseModel(id: string) {
    const next = options?.find((o) => o.id === id)?.efforts ?? knownEfforts(protocol, id);
    if (effort && !next?.includes(effort)) setEffort(null);
    // 显示名称没改过就跟着模型走
    if (!name || name === modelName) setName(id.slice(0, 60));
    setModelName(id);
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
      if (!models.length) return setListError('没有找到可用于对话的模型，可以手动填写模型名称');
      setOptions(models);
      setManual(false);
    } catch (e) {
      if (current === request.current) setListError((e as Error).message);
    }
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!modelName.trim()) return setError('请选择或填写模型');
    setError('');
    setBusy('正在保存…');
    try {
      const { model: saved } = await api<{ model: ModelConfigDto }>(model ? `/api/admin/models/${model.id}` : '/api/admin/models', {
        method: model ? 'PUT' : 'POST',
        body: { ...target, name, modelName, reasoningEffort: effort, ...(key.trim() ? { apiKey: key.trim() } : clearKey ? { apiKey: null } : {}) },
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
  const loadButton = (label: string) => <ActionButton action={loadModels} disabled={!canLoad} icon={<RefreshCw size={15} />}>{label}</ActionButton>;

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
          {(id) => <Select id={id} value={protocol} onChange={(v) => { setCustomProtocol(v as ModelProtocol); resetList(); setEffort(null); }} options={Object.entries(PROTOCOLS).map(([value, label]) => ({ value, label }))} />}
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
      <div>
        <Field label="模型" hint={manual ? '与服务商文档里的名称完全一致' : options ? `共 ${options.length} 个可用于对话的模型，新发布的在前` : canLoad ? '列出可以使用的模型，从中选一个' : local ? '先填好接口地址，再获取可用的模型' : '先填好 API 密钥，再获取可用的模型'}
          aside={<button type="button" onClick={() => setManual(!manual)} className="text-[13px] text-brand underline-offset-4 hover:underline">{manual ? '从列表选择' : '手动填写'}</button>}>
          {(id) => manual ? (
            <div className="flex gap-2">
              <input id={id} maxLength={200} spellCheck={false} value={modelName} onChange={(e) => chooseModel(e.target.value)} placeholder={local ? 'qwen3:32b' : '例如：gpt-6.2-sol'} className="field" />
              {!options && loadButton('获取列表')}
            </div>
          ) : options ? (
            <Select id={id} value={modelName} onChange={chooseModel} placeholder="请选择模型" options={options.map((o) => ({ value: o.id, label: o.id, note: o.name ?? undefined }))} />
          ) : loadButton('获取可用模型')}
        </Field>
        {listError && <p role="alert" className="mt-2 text-[13px] text-danger">{listError}</p>}
      </div>
      <Field label="思考级别" hint={!modelName ? '先选择模型' : effortChoices.length ? '级别越高回答越仔细，也更慢、费用更高' : '平台不清楚这个模型支持哪些级别，将使用模型自己的默认设置'}>
        {(id) => <Select id={id} value={effort ?? DEFAULT_EFFORT} disabled={!effortChoices.length} onChange={(v) => setEffort(v === DEFAULT_EFFORT ? null : (v as ReasoningEffort))}
          options={[{ value: DEFAULT_EFFORT, label: '跟随模型默认' }, ...effortChoices.map((e) => ({ value: e, label: EFFORT_LABEL[e], note: e }))]} />}
      </Field>
      <Field label="显示名称" hint="团队在平台里看到的名字">{(id) => <input id={id} required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} placeholder={local ? '例如：机房 Qwen' : '例如：DeepSeek'} className="field" />}</Field>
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
        <p className="truncate text-[13px] text-muted" title={model.baseUrl}>{model.modelName}{model.reasoningEffort && `，思考级别${EFFORT_LABEL[model.reasoningEffort]}`}，{model.baseUrl}</p>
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
      <PageHeader title="模型配置" description="添加模型并测试连接。启用的模型会出现在各阶段和 AI 副驾驶的「服务器」选项里，供团队选用。">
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
