import type { ReactNode } from 'react';
import { ChevronDown, type LucideIcon } from 'lucide-react';
export default function SettingsPanel({
  title,
  icon: Icon,
  description,
  children,
  expanded,
}: {
  title: string;
  icon: LucideIcon;
  description: string;
  children: ReactNode;
  expanded?: boolean;
}) {
  return (
    <details className="model-panel" open={expanded || undefined}>
      <summary>
        <Icon size={18} aria-hidden="true" />
        <span className="row-description">
          <strong role="heading" aria-level={3}>
            {title}
          </strong>
          <small>{description}</small>
        </span>
        <ChevronDown size={16} aria-hidden="true" />
      </summary>
      <div className="settings-panel-body">{children}</div>
    </details>
  );
}
