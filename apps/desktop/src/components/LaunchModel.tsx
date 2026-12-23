import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Check, ChevronDown, Cpu, Network, Search } from 'lucide-react';
import type { ModelOption } from '../lib/types';
import { ProviderMark } from './ModuleArt';

export function LaunchModel({ options, current, task, disabled, choose, manage }: {
  options: ModelOption[]; current?: ModelOption; task: boolean; disabled: boolean;
  choose: (option: ModelOption) => void; manage: () => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const filtered = options.filter(o => (o.providerName + ' ' + o.model).toLowerCase().includes(query.trim().toLowerCase()));
  const active = Math.min(index, filtered.length - 1);

  useEffect(() => {
    if (!open) return;
    const position = () => {
      const anchor = trigger.current?.getBoundingClientRect();
      const el = panel.current;
      if (!el || !anchor) return;
      const below = innerHeight - anchor.bottom;
      const above = anchor.top > below && below < 335;
      el.style.left = Math.max(10,anchor.right - el.offsetWidth) + 'px';
      el.style.top = above ? 'auto' : anchor.bottom + 8 + 'px';
      el.style.bottom = above ? innerHeight - anchor.top + 8 + 'px' : 'auto';
      el.style.maxHeight = Math.max(160, (above ? anchor.top : below) - 20) + 'px';
    };
    position();
    panel.current?.querySelector('input')?.focus({preventScroll:true});
    window.addEventListener('resize', position);
    document.addEventListener('scroll', position, true);
    return () => {
      window.removeEventListener('resize', position);
      document.removeEventListener('scroll', position, true);
    };
  }, [open]);
  useEffect(() => {
    if (open) panel.current?.querySelector('[data-active=true]')?.scrollIntoView({block:'nearest'});
  }, [active,open,query]);
  function select(option: ModelOption) {
    choose(option);
    panel.current?.hidePopover();
    trigger.current?.focus({preventScroll:true});
  }

  if (!options.length || task) return <button type="button" className="model-quick" onClick={manage}
    title={options.length ? '多智能体任务使用团队配置，前往模型中心' : '前往模型中心添加服务'}>
    {options.length ? <Network size={15}/> : <Cpu size={15}/>}
    {options.length ? '团队配置' : '配置模型'}<ArrowUpRight size={13}/></button>;

  return <>
    <button ref={trigger} type="button" className="model-quick" aria-label="选择对话模型"
      title={current ? current.providerName + ' · ' + current.model : '请重新选择模型'}
      aria-haspopup="listbox" aria-expanded={open} disabled={disabled} onClick={() => {
        setIndex(Math.max(0, options.indexOf(current!)));
        setQuery('');
        panel.current?.togglePopover();
      }}>
      <ProviderMark vendor={current?.vendor ?? ''}/>
      <span className="truncate">{current?.model ?? '重新选择模型'}</span><ChevronDown size={13}/>
    </button>
    <div ref={panel} popover="auto" className="launch-picker" onToggle={e => setOpen(e.newState === 'open')}>
      <label><Search size={15}/><input type="search" role="combobox" aria-label="搜索对话模型"
        aria-controls="launch-models" aria-expanded={open} aria-activedescendant={active >= 0 ? 'model-choice-'+active : undefined}
        placeholder="搜索模型或供应商" value={query} onChange={e => {setQuery(e.target.value);setIndex(0);}}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing || !filtered.length) return;
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            setIndex((active + (e.key === 'ArrowUp' ? -1 : 1) + filtered.length) % filtered.length);
          } else if (e.key === 'Enter') { e.preventDefault(); select(filtered[active]); }
        }}/></label>
      <div role="listbox" id="launch-models" aria-label="可用模型">
        {!filtered.length && <p>没有匹配的模型</p>}
        {filtered.map((o,i) => <button key={o.providerId+':'+o.model} id={'model-choice-'+i}
          type="button" role="option" aria-selected={o === current} data-active={i === active}
          title={o.providerName + ' · ' + o.model} onClick={() => select(o)}>
          <ProviderMark vendor={o.vendor ?? ''}/>
          <span><b>{o.model}</b><small>{o.providerName}{o === options[0] && ' · 默认'}</small></span>
          {o === current && <Check size={15}/>}
        </button>)}
      </div>
      <button className="pl-link" type="button" onClick={manage}>管理模型服务<ArrowUpRight size={13}/></button>
    </div>
  </>;
}
