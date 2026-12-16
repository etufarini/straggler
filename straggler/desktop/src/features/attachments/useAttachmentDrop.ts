import { useEffect, useLayoutEffect, useRef } from 'react';
import { watchAttachmentDrop, type DragDropEvent } from '../../services/desktop';

export function useAttachmentDrop(
  onEvent: (event: DragDropEvent) => void,
  onError: (error: unknown) => void,
) {
  const handlers = useRef({ onEvent, onError });
  useLayoutEffect(() => {
    handlers.current = { onEvent, onError };
  });

  useEffect(() => {
    let disposed = false;
    let unsubscribe: (() => void) | undefined;
    void watchAttachmentDrop((event) => {
      if (!disposed) handlers.current.onEvent(event);
    })
      .then((unlisten) => {
        if (disposed) unlisten();
        else unsubscribe = unlisten;
      })
      .catch((error) => {
        if (!disposed) handlers.current.onError(error);
      });
    return () => {
      disposed = true;
      unsubscribe?.();
    };
  }, []);
}
