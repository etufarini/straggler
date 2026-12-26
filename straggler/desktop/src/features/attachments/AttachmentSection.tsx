import { Download, FileUp, X, TextSearch } from 'lucide-react';
import { useListSelection } from '../../app/useListSelection';
import { useId } from 'react';
import AttachmentRow from './AttachmentRow';
import Feedback from '../../components/Feedback';
import { attachmentTypesLabel } from '../../domain/attachments';
import { fileName } from '../../domain/types';
import type { AttachmentController } from './useAttachments';

export default function AttachmentSection({
  controller,
}: {
  controller: AttachmentController & {
    confirm: (value: import('../../domain/types').Confirmation) => void;
  };
}) {
  const id = useId();
  const files = useListSelection(
    'attachments',
    controller.rows.filter((row) => row.attachment),
    controller.disabled,
  );
  function review() {
    const ids = files.selected.map((row) => row.id);
    controller.confirm({
      title: 'Remove ' + ids.length + ' attachments?',
      text:
        files.selected.map((row) => row.name).join('\n') +
        '\nThe chat copies will be deleted permanently. Your original files are kept.',
      destructive: true,
      actionLabel: 'Remove selected',
      action: async () => {
        await controller.removeFiles(ids);
        files.exit();
      },
    });
  }
  const ready = controller.rows.filter((row) => row.state === 'ready').length;
  const searchMode = !!controller.searchedFiles?.length;
  return (
    <section
      id="chat-attachments"
      tabIndex={-1}
      className="presence-section attachments-section"
      aria-labelledby={`${id}-title`}
    >
      <div className="presence-section-heading">
        <h2 id={`${id}-title`}>Attachments</h2>
        <span className="attachments-summary">
          {searchMode
            ? 'Search mode'
            : ready
              ? `${ready} ready · ${controller.approximate ? '~' : ''}${controller.tokens.toLocaleString('en-US')} tokens`
              : 'None'}
        </span>
      </div>
      {searchMode && (
        <p className="presence-note" role="status">
          <TextSearch size={14} /> Straggler searches large files on send. Smaller files can stay in
          context.
        </p>
      )}
      {files.button}
      {files.bar(
        <button ref={files.remove} className="selection-delete" onClick={review}>
          Remove
        </button>,
      )}
      {!!controller.rows.length && (
        <ul onKeyDown={files.keyDown} className="file-list">
          {controller.rows.map((row) => {
            if (files.active && row.attachment) return <li key={row.id}>{files.row(row)}</li>;
            const tokens = row.attachment ? controller.estimate(row.attachment) : null;
            return (
              <AttachmentRow
                onClickCapture={row.attachment ? files.modifier(row.id) : undefined}
                key={row.id}
                row={row}
                estimate={tokens}
                visionSupported={controller.visionSupported}
                searched={!!row.attachment && controller.searchedFiles?.includes(row.attachment.id)}
              >
                {row.state !== 'error' && (
                  <button
                    type="button"
                    className="file-action"
                    aria-label={`Download ${row.name}`}
                    title={
                      controller.temporary
                        ? 'Save this chat before downloading its attachments.'
                        : `Download ${row.name}`
                    }
                    disabled={row.state === 'reading' || controller.temporary}
                    onClick={() => row.attachment && void controller.downloadFile(row.attachment)}
                  >
                    <Download size={14} />
                  </button>
                )}
                <button
                  type="button"
                  className="file-action"
                  aria-label={`Remove ${row.name}`}
                  title={`Remove ${row.name}`}
                  disabled={controller.disabled}
                  onClick={() => void controller.removeFile(row)}
                >
                  <X size={14} />
                </button>
              </AttachmentRow>
            );
          })}
        </ul>
      )}
      <button
        type="button"
        className={`dropzone ${controller.dragged.length ? 'is-dragover' : ''}`}
        aria-label="Choose files"
        aria-describedby={`${id}-hint${controller.disabled ? ` ${id}-busy` : ''}`}
        disabled={controller.disabled}
        onClick={() => void controller.chooseFiles()}
      >
        <span className="dropzone-icon">
          <FileUp size={18} aria-hidden="true" />
        </span>
        <span className="dropzone-text">
          <strong>
            {controller.dragged.length
              ? `Attach ${controller.dragged.length} ${controller.dragged.length === 1 ? 'file' : 'files'}`
              : controller.rows.length
                ? 'Add files'
                : 'Drop files here'}
          </strong>
          <span id={`${id}-hint`}>
            {controller.dragged.length
              ? controller.dragged.map(fileName).join(', ')
              : controller.rows.length
                ? 'Drop here or choose'
                : 'or choose files'}
          </span>
          {!controller.rows.length && (
            <small className="dropzone-types">{attachmentTypesLabel}</small>
          )}
        </span>
      </button>
      {controller.disabled && (
        <p className="presence-note" id={`${id}-busy`}>
          {controller.generating
            ? 'Attachments can be changed when the response finishes.'
            : 'Wait for the current operation to finish.'}
        </p>
      )}
      {controller.error && (
        <Feedback
          title="Couldn’t update the attachments"
          details={controller.error}
          onDismiss={() => controller.setError('')}
        >
          {controller.error}
        </Feedback>
      )}
      {controller.notice && (
        <p className="success-message" role="status">
          {controller.notice}
        </p>
      )}
    </section>
  );
}
