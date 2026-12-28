'use client';
import { Slider } from 'radix-ui';
import type { StageState } from '../stage-frame';
import { Field, Select } from '../ui';

type P = { state: StageState; name: string; label: string; hint?: string };

export const NumberInput = ({ state, name, label, hint, min, max, step = 1, unit }: P & { min: number; max: number; step?: number; unit?: string }) => (
  <Field label={label} hint={hint}>
    {(id) => (
      <div className="relative">
        <input id={id} type="number" min={min} max={max} step={step} disabled={state.readOnly} value={String(state.params[name])} onChange={(e) => state.set({ [name]: e.target.value === '' ? min : +e.target.value })}
          className="field pr-10 tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none" />
        {unit && <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-[13px] text-muted">{unit}</span>}
      </div>
    )}
  </Field>
);
export const SelectInput = ({ state, name, label, hint, options }: P & { options: readonly (readonly [string, string])[] }) => (
  <Field label={label} hint={hint}>
    {(id) => <Select id={id} disabled={state.readOnly} value={String(state.params[name])} onChange={(v) => state.set({ [name]: v })} options={options.map(([value, text]) => ({ value, label: text }))} />}
  </Field>
);
export const SliderInput = ({ state, name, label, hint }: P) => (
  <Field label={label} hint={hint} aside={<span className="text-[13px] tabular-nums text-muted">{state.params[name]}%</span>}>
    {() => (
      <Slider.Root min={0} max={100} step={5} disabled={state.readOnly} value={[Number(state.params[name])]} onValueChange={([v]) => state.set({ [name]: v! })} className="relative flex h-5 touch-none items-center data-disabled:opacity-50">
        <Slider.Track className="relative h-1 flex-1 rounded-full bg-sunken"><Slider.Range className="absolute h-full rounded-full bg-brand" /></Slider.Track>
        <Slider.Thumb aria-label={label} className="block size-4 rounded-full border border-edge bg-white shadow-raise" />
      </Slider.Root>
    )}
  </Field>
);
export const PromptInput = ({ state, label, placeholder, rows = 5 }: { state: StageState; label: string; placeholder: string; rows?: number }) => (
  <Field label={label}>
    {(id) => <textarea id={id} rows={rows} maxLength={8000} disabled={state.readOnly} value={state.prompt} onChange={(e) => state.setPrompt(e.target.value)} placeholder={placeholder} className="field" />}
  </Field>
);
