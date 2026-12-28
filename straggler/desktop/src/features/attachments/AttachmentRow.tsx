import { FileText, FileType, FileSpreadsheet, FileChartColumn, FileCode } from 'lucide-react';
import { importStatus, isFixture, type ImportProgress } from '../../services/desktop';
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import type { AttachmentRow as Row } from '../../domain/attachments';
import type { TokenEstimate } from '../../services/desktop';

function Reading({ id }: { id: string }) {
  const [progress, setProgress] = useState<ImportProgress | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (isFixture()) return;
    let active = true;
    const timer = setInterval(() => {
      void importStatus(id).then(
        (value) => {
          if (active) setProgress(value);
        },
        () => {
          if (active) setError('Progress unavailable.');
        },
      );
    }, 600);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [id]);
  return (
    <span role="status">
      {progress?.saving
        ? 'Saving…'
        : progress?.stopping
          ? 'Cancelling…'
          : progress?.total
            ? 'Extracting text · ' + progress.page + ' / ' + progress.total + ' pages'
            : 'Reading text…'}
      {progress && !progress.saving && !progress.stopping && (
        <button
          className="text-button"
          onClick={() =>
            void importStatus(id, true).then(setProgress, () =>
              setError('Could not cancel import.'),
            )
          }
        >
          Cancel import
        </button>
      )}
      {error}
    </span>
  );
}
const icons = {
  txt: FileText,
  md: FileCode,
  docx: FileType,
  xlsx: FileSpreadsheet,
  pptx: FileChartColumn,
  pdf: FileText,
};

export default function AttachmentRow({
  row,
  estimate,
  excluded = false,
  project = false,
  searched = false,
  visionSupported = false,
  children,
  onClickCapture,
}: {
  row: Row;
  estimate?: TokenEstimate | null;
  excluded?: boolean;
  project?: boolean;
  searched?: boolean;
  visionSupported?: boolean;
  children: ReactNode;
  onClickCapture?: React.MouseEventHandler<HTMLLIElement>;
}) {
  const Icon = icons[row.extension as keyof typeof icons] ?? FileText;
  const searchLabel = project ? 'In project search' : 'Searchable';
  return (
    <li
      onClickCapture={onClickCapture}
      className={`file-row type-${row.extension} is-${row.state}${excluded ? ' is-excluded' : ''}`}
    >
      <span className="file-tile">
        {row.attachment?.image ? (
          <img
            className="file-thumb"
            src={row.attachment.image.thumbnail}
            alt=""
            width={30}
            height={30}
          />
        ) : (
          <Icon size={17} aria-hidden="true" />
        )}
      </span>
      <div className="file-text">
        <span
          className="file-name"
          title={`${row.name} · ${row.size === null ? 'Size unavailable' : `${row.size.toLocaleString('en-US')} bytes`}`}
        >
          {row.name}
        </span>
        <div className="file-meta">
          <span className="file-ext">.{row.extension}</span>
          {row.state === 'reading' ? (
            <Reading id={row.id} />
          ) : row.state === 'error' ? (
            <span className="file-error" role="alert">
              {row.error}
            </span>
          ) : row.attachment?.image ? (
            <span role="status">
              {!visionSupported
                ? 'This model can’t read images. It won’t be sent.'
                : row.attachment.image.resized
                  ? 'Resized to 2,048 px'
                  : 'Image ready'}
            </span>
          ) : (
            <>
              <span>
                {estimate?.source === 'approximate' ? (project ? '≈ ' : '~') : ''}
                {estimate?.tokens.toLocaleString('en-US')} tokens
              </span>
              <span>{excluded ? 'Excluded' : searched ? searchLabel : 'In context'}</span>
            </>
          )}
        </div>
      </div>
      <div className={project ? 'project-file-actions' : 'file-actions'}>{children}</div>
    </li>
  );
}
