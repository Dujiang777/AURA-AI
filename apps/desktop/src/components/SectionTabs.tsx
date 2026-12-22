import { Search, X } from 'lucide-react';

export function SectionTabs<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly (readonly [T, string, number?])[];
  value: T;
  onChange: (next: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="section-tabs">
      {options.map(([key, title, count]) => (
        <button key={key} type="button" onClick={() => onChange(key)} aria-pressed={key === value}>
          {title}
          {count !== undefined && <span>{count}</span>}
        </button>
      ))}
    </div>
  );
}

export function FilterBox({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
}) {
  return (
    <div className="filter-box">
      <Search size={15} />
      <input
        aria-label={label}
        placeholder={label}
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !e.nativeEvent.isComposing) onChange('');
        }}
      />
      {value && (
        <button aria-label="清空筛选" type="button" onClick={() => onChange('')}>
          <X size={14} />
        </button>
      )}
    </div>
  );
}
