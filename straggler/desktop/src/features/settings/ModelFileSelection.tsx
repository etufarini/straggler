import { fileName } from '../../domain/types';

export default function ModelFileSelection({
  path,
  emptyHint,
  buttonLabel,
  disabled,
  onChoose,
}: {
  path: string;
  emptyHint?: string;
  buttonLabel: string;
  disabled: boolean;
  onChoose: () => void;
}) {
  return (
    <div className="model-file-selection">
      {path ? (
        <details>
          <summary>{fileName(path)}</summary>
          <code>{path}</code>
        </details>
      ) : (
        <small>{emptyHint}</small>
      )}
      <button disabled={disabled} onClick={onChoose}>
        {buttonLabel}
      </button>
    </div>
  );
}
