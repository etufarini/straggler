import { useId, useState, type ReactNode } from 'react';

export function SectionTabs({
  label,
  sections,
}: {
  label: string;
  sections: { name: string; content: ReactNode }[];
}) {
  const id = useId();
  const [selected, select] = useState(0);
  return (
    <>
      <div className="section-tabs" role="tablist" aria-label={label}>
        {sections.map(({ name }, index) => (
          <button
            key={name}
            type="button"
            id={id + '-tab-' + index}
            role="tab"
            aria-selected={selected === index}
            aria-controls={id + '-panel-' + index}
            tabIndex={selected === index ? 0 : -1}
            onClick={() => select(index)}
            onKeyDown={(event) => {
              const count = sections.length;
              let next;
              switch (event.key) {
                case 'ArrowLeft':
                  next = (index + count - 1) % count;
                  break;
                case 'ArrowRight':
                  next = (index + 1) % count;
                  break;
                case 'Home':
                  next = 0;
                  break;
                case 'End':
                  next = count - 1;
                  break;
                default:
                  return;
              }
              event.preventDefault();
              select(next);
              document.getElementById(id + '-tab-' + next)?.focus();
            }}
          >
            {name}
          </button>
        ))}
      </div>
      {sections.map(({ name, content }, index) => (
        <div
          key={name}
          id={id + '-panel-' + index}
          role="tabpanel"
          aria-labelledby={id + '-tab-' + index}
          hidden={selected !== index}
          tabIndex={0}
        >
          {content}
        </div>
      ))}
    </>
  );
}
