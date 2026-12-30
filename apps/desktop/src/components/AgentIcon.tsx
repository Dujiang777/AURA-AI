import {
  Network,
  ScanSearch,
  Route,
  ChartNoAxesCombined,
  Terminal,
  ShieldCheck,
  Layers,
  type LucideIcon,
} from 'lucide-react';

const marks: Record<string, LucideIcon> = {
  supervisor: Network,
  researcher: ScanSearch,
  planner: Route,
  analyst: ChartNoAxesCombined,
  executor: Terminal,
  reviewer: ShieldCheck,
};
export default function AgentIcon({ name }: { name: string }) {
  const Mark = Object.hasOwn(marks, name) ? marks[name] : Layers;
  return (
    <span aria-hidden="true" className="agent-icon" data-agent={name}>
      <Mark size={17} strokeWidth={1.7} />
    </span>
  );
}
