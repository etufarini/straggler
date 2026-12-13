import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';
import { createPortal } from 'react-dom';
import { ChevronRight, MoreHorizontal } from 'lucide-react';

export function controlSlug(value: string): string {
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 48) || 'item'
  );
}

interface MenuItem {
  title?: string;
  label: string;
  controlId: string;
  icon: ReactNode;
  ariaLabel?: string;
  disabled?: boolean;
  disabledReason?: string;
  destructive?: boolean;
  separatorBefore?: boolean;
}

interface MenuCommand extends MenuItem {
  onSelect: () => void;
}

interface MenuSubmenu extends MenuItem {
  submenu: MenuCommand[];
}

export type ActionMenuItem = MenuCommand | MenuSubmenu;

function menuControls(panel: HTMLDivElement) {
  return Array.from(panel.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));
}

function positionMenu(panel: HTMLDivElement, trigger: HTMLElement, parent?: HTMLDivElement) {
  const margin = 8;
  const gap = 4;
  const anchor = trigger.getBoundingClientRect();
  const parentBounds = parent?.getBoundingClientRect();
  const roomOnRight = parentBounds ? innerWidth - margin - parentBounds.right - gap : 0;
  const roomOnLeft = parentBounds ? parentBounds.left - margin - gap : 0;

  if (parentBounds) {
    // Let the submenu wrap to fit beside its parent when there is usable space.
    const sideWidth = Math.max(roomOnRight, roomOnLeft);
    panel.style.setProperty(
      '--chat-menu-available-width',
      `${sideWidth >= 160 ? sideWidth : innerWidth - 2 * margin}px`,
    );
  }

  const bounds = panel.getBoundingClientRect();
  let top = anchor.bottom + gap;
  let left = anchor.right - bounds.width;

  if (parentBounds) {
    const openRight = roomOnRight >= bounds.width || roomOnRight >= roomOnLeft;
    top = anchor.top;
    left = openRight ? parentBounds.right + gap : parentBounds.left - gap - bounds.width;
  }

  panel.style.top = `${Math.max(margin, Math.min(top, innerHeight - bounds.height - margin))}px`;
  panel.style.left = `${Math.max(margin, Math.min(left, innerWidth - bounds.width - margin))}px`;
}

export default function ActionMenu({
  label,
  title,
  controlId,
  className = 'chat-menu-button',
  triggerRef,
  disabled = false,
  items,
}: {
  label: string;
  title: string;
  controlId: string;
  className?: string;
  triggerRef?: RefObject<HTMLButtonElement | null>;
  disabled?: boolean;
  items: ActionMenuItem[];
}) {
  const [open, setOpen] = useState(false);
  const [submenuTrigger, setSubmenuTrigger] = useState<HTMLButtonElement | null>(null);
  const fallbackButton = useRef<HTMLButtonElement>(null);
  const button = triggerRef ?? fallbackButton;
  const menu = useRef<HTMLDivElement>(null);
  const submenu = useRef<HTMLDivElement>(null);
  const lastItem = useRef(false);
  const id = useId();
  const submenuId = `${id}-submenu`;
  const activeSubmenu = items.find(
    (item): item is MenuSubmenu =>
      'submenu' in item && item.controlId === submenuTrigger?.dataset.controlId,
  );

  function close(restoreFocus = false) {
    setSubmenuTrigger(null);
    setOpen(false);
    if (restoreFocus) button.current?.focus({ preventScroll: true });
  }
  function closeSubmenu() {
    setSubmenuTrigger(null);
    submenuTrigger?.focus();
  }
  function show(last = false) {
    lastItem.current = last;
    setOpen(true);
  }

  useLayoutEffect(() => {
    const opener = button.current;
    const panel = menu.current;
    const childPanel = submenu.current;
    if (!open || !opener || !panel) return;
    const position = () => {
      positionMenu(panel, opener);
      if (childPanel && submenuTrigger) positionMenu(childPanel, submenuTrigger, panel);
    };
    position();
    const observer = new ResizeObserver(position);
    observer.observe(panel);
    if (childPanel) observer.observe(childPanel);
    panel.addEventListener('scroll', position);
    return () => {
      observer.disconnect();
      panel.removeEventListener('scroll', position);
    };
  }, [open, submenuTrigger]);

  useLayoutEffect(() => {
    if (!open || !menu.current) return;
    const controls = menuControls(menu.current);
    controls.at(lastItem.current ? -1 : 0)?.focus();
  }, [open]);
  useLayoutEffect(() => {
    if (submenuTrigger && submenu.current) menuControls(submenu.current)[0]?.focus();
  }, [submenuTrigger]);

  useEffect(() => {
    if (!open) return;
    function outside(event: PointerEvent) {
      const target = event.target as Node;
      if (
        !menu.current?.contains(target) &&
        !submenu.current?.contains(target) &&
        !button.current?.contains(target)
      )
        close();
    }
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        if (submenuTrigger) closeSubmenu();
        else close(true);
      }
    }
    const dismiss = () => close();
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape, true);
    window.addEventListener('resize', dismiss);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape, true);
      window.removeEventListener('resize', dismiss);
    };
  }, [open, submenuTrigger]);

  function renderPanel(entries: ActionMenuItem[], isSubmenu = false) {
    const panelId = isSubmenu ? submenuId : id;
    return (
      <div
        ref={isSubmenu ? submenu : menu}
        id={panelId}
        role="menu"
        aria-label={isSubmenu ? undefined : label}
        aria-labelledby={isSubmenu ? submenuTrigger?.id : undefined}
        className="chat-menu"
        onKeyDown={(event) => {
          if (event.key === 'Tab') {
            close(true);
            return;
          }
          if (event.key === 'ArrowLeft' && isSubmenu) {
            event.preventDefault();
            closeSubmenu();
            return;
          }
          const controls = menuControls(event.currentTarget);
          const current = controls.indexOf(document.activeElement as HTMLButtonElement);
          let next: number;
          if (event.key === 'ArrowDown') next = (current + 1) % controls.length;
          else if (event.key === 'ArrowUp')
            next = (current + controls.length - 1) % controls.length;
          else if (event.key === 'Home') next = 0;
          else if (event.key === 'End') next = controls.length - 1;
          else return;
          event.preventDefault();
          controls[next]?.focus();
        }}
      >
        {entries.map((item, index) => {
          const hasSubmenu = 'submenu' in item;
          const expanded = activeSubmenu === item;
          const reasonIndex = item.disabledReason
            ? entries.findIndex((value) => value.disabledReason === item.disabledReason)
            : -1;
          const reasonId = reasonIndex >= 0 ? `${panelId}-reason-${reasonIndex}` : undefined;
          return (
            <Fragment key={item.controlId}>
              {item.separatorBefore && <div className="chat-menu-separator" role="separator" />}
              <button
                id={hasSubmenu ? `${panelId}-${item.controlId}` : undefined}
                type="button"
                role="menuitem"
                tabIndex={-1}
                className={item.destructive ? 'is-danger' : undefined}
                title={item.title}
                aria-label={item.ariaLabel}
                aria-disabled={item.disabled || undefined}
                aria-describedby={reasonId}
                aria-haspopup={hasSubmenu ? 'menu' : undefined}
                aria-expanded={hasSubmenu ? expanded : undefined}
                aria-controls={expanded ? submenuId : undefined}
                data-control-id={item.controlId}
                onFocus={() => {
                  if (!isSubmenu && !expanded) setSubmenuTrigger(null);
                }}
                onKeyDown={(event) => {
                  if (hasSubmenu && !item.disabled && event.key === 'ArrowRight') {
                    event.preventDefault();
                    setSubmenuTrigger(event.currentTarget);
                  }
                }}
                onClick={(event) => {
                  if (item.disabled) return;
                  if (hasSubmenu) {
                    if (expanded) closeSubmenu();
                    else setSubmenuTrigger(event.currentTarget);
                    return;
                  }
                  close(true);
                  item.onSelect();
                }}
              >
                {item.icon}
                <span>{item.label}</span>
                {hasSubmenu && <ChevronRight size={14} aria-hidden="true" />}
              </button>
              {item.disabledReason && reasonIndex === index && (
                <p className="menu-note" id={reasonId}>
                  {item.disabledReason}
                </p>
              )}
            </Fragment>
          );
        })}
      </div>
    );
  }

  return (
    <>
      <button
        ref={button}
        className={className}
        type="button"
        aria-label={label}
        title={title}
        data-control-id={controlId}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        disabled={disabled}
        onClick={() => (open ? close() : show())}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            show(event.key === 'ArrowUp');
          }
        }}
      >
        <MoreHorizontal size={16} />
      </button>
      {open &&
        createPortal(
          <>
            {renderPanel(items)}
            {activeSubmenu && renderPanel(activeSubmenu.submenu, true)}
          </>,
          document.body,
        )}
    </>
  );
}
