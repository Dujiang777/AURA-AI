import { ModuleArt } from './ModuleArt';
import type { ReactNode } from 'react';
import { FileText, Workflow, ListChecks, GitBranch } from 'lucide-react';
import type { ViewKey } from '../lib/nav';
import WorkspaceIcon from './WorkspaceIcon';

interface Props {
  title: string;
  page: ViewKey;
  description: string;
  badge?: ReactNode;
  children?: ReactNode;
}

export default function ModuleHeader({ title, page, description, badge, children }: Props) {
  return (
    <div className="module-header">
      <span className="module-icon">
        <WorkspaceIcon name={page} size={26} />
      </span>
      <div className="module-title">
        <h1>{title}</h1>
        {badge && <span className="module-badge">{badge}</span>}
        <p>{description}</p>
      </div>
      {children && <div className="module-actions">{children}</div>}
    </div>
  );
}

export function EmptyModule({
  title,
  illustration,
  description,
  children,
}: Omit<Props, 'page' | 'badge'> & { illustration: 'history' | 'project' | 'folder' | 'plan' }) {
  const Symbol = illustration === 'plan' ? Workflow : FileText;
  const Back = illustration === 'plan' ? GitBranch : ListChecks;
  return (
    <div className="module-empty">
      {illustration === 'project' || illustration === 'history' ? (
        <div className="empty-scene">
          <ModuleArt scene={illustration} />
        </div>
      ) : (
        <div className="empty-art" aria-hidden="true" data-art={illustration}>
          <span>
            <Back size={25} strokeWidth={1.45} />
          </span>
          <span>
            <FileText size={25} strokeWidth={1.4} />
          </span>
          <span>
            <Symbol size={30} strokeWidth={1.5} />
          </span>
        </div>
      )}
      <h2>{title}</h2>
      <p>{description}</p>
      {children}
    </div>
  );
}
