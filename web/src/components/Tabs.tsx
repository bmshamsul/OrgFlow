import { useId, type KeyboardEvent, type ReactNode } from "react";

export type TabItem = { key: string; label: string; panel: ReactNode };

/** Tabs (ARIA tabs pattern): arrow keys move between tabs, Home and End jump to the ends. */
export function Tabs({
  label,
  tabs,
  active,
  onChange,
}: {
  label: string;
  tabs: TabItem[];
  active: string;
  onChange: (key: string) => void;
}) {
  const base = useId();
  const current = tabs.find((x) => x.key === active) ?? tabs[0];
  function onKey(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const last = tabs.length - 1;
    const next =
      event.key === "ArrowRight"
        ? (index + 1) % tabs.length
        : event.key === "ArrowLeft"
          ? (index - 1 + tabs.length) % tabs.length
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? last
              : -1;
    if (next < 0) return;
    event.preventDefault();
    const target = tabs[next];
    if (!target) return;
    onChange(target.key);
    document.getElementById(`${base}-tab-${target.key}`)?.focus();
  }
  return (
    <div className="tabs">
      <div role="tablist" aria-label={label} className="tablist">
        {tabs.map((tab, index) => (
          <button
            key={tab.key}
            id={`${base}-tab-${tab.key}`}
            type="button"
            role="tab"
            className="tab"
            aria-selected={tab.key === current?.key}
            aria-controls={`${base}-panel-${tab.key}`}
            tabIndex={tab.key === current?.key ? 0 : -1}
            onClick={() => onChange(tab.key)}
            onKeyDown={(event) => onKey(event, index)}
          >
            {tab.label}
          </button>
        ))}
      </div>
      {current ? (
        <div
          role="tabpanel"
          id={`${base}-panel-${current.key}`}
          aria-labelledby={`${base}-tab-${current.key}`}
          className="tabpanel"
          tabIndex={0}
        >
          {current.panel}
        </div>
      ) : null}
    </div>
  );
}
