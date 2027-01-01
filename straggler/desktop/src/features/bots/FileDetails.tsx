import type { ReactNode } from 'react';
import { X, FileText, Copy } from 'lucide-react';
import { resultStatus, type Row } from './domain';
import { fileParts } from './fileNames';
import { rowTags } from './network';

export function FileDetails({
  selected,
  children,
  close,
  copyPath,
}: {
  selected: Row;
  children?: ReactNode;
  close: () => void;
  copyPath: () => void;
}) {
  const selectedPath = fileParts(selected.name);
  const tags = rowTags(selected);
  return (
    <>
      <div className="bot-detail-heading">
        <FileText size={18} aria-hidden="true" />
        <h3>{selectedPath.name}</h3>
        <button aria-label="Close file detail" onClick={close}>
          <X size={15} />
        </button>
      </div>
      {selectedPath.folder && (
        <div className="bot-folder">
          <span title={selected.name}>{selectedPath.folder}</span>
          <button title="Copy relative path" aria-label="Copy relative path" onClick={copyPath}>
            <Copy size={14} />
          </button>
        </div>
      )}
      <p>
        <span className="bot-status" data-status={resultStatus(selected)}>
          {resultStatus(selected)}
        </span>
      </p>
      {children}
      {selected.model && <small>{selected.model}</small>}
      {selected.reason && <p className="bot-reason">{selected.reason}</p>}
      {selected.answer && (
        <>
          <strong>Result</strong>
          <p>{selected.answer}</p>
        </>
      )}
      {Object.entries(selected.values).map(([k, v]) => (
        <p key={k}>
          {k} · {v}
        </p>
      ))}
      {!!selected.references?.length && (
        <details className="bot-knowledge">
          <summary>Reference passages</summary>
          <ul>
            {selected.references.map((label, i) => (
              <li key={label + i}>{label}</li>
            ))}
          </ul>
        </details>
      )}
      {selected.quote && (
        <>
          <strong>Original passage</strong>
          <blockquote>{selected.quote}</blockquote>
          <small>{selected.location}</small>
        </>
      )}
      {tags.size > 0 && (
        <div className="bot-tags detail-tags">
          {[...tags.values()].map((tag) => (
            <span key={tag}>{tag}</span>
          ))}
        </div>
      )}
    </>
  );
}
