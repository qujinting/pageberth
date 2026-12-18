import * as React from "react";
import { CalendarClock, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";

const WEEKDAYS = ["一", "二", "三", "四", "五", "六", "日"];
const HOURS = Array.from({ length: 24 }, (_, i) => i);
const MINUTES = Array.from({ length: 60 }, (_, i) => i);
const PRESETS = [
  { label: "1 天后", days: 1 },
  { label: "7 天后", days: 7 },
  { label: "30 天后", days: 30 },
];

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function monthStart(ts: number): number {
  const d = new Date(ts);
  return new Date(d.getFullYear(), d.getMonth(), 1).getTime();
}

function startOfDay(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

function formatValue(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日 · ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/**
 * Modern in-app date + 24h time picker for public expiry. Replaces the inconsistent browser
 * datetime-local popup (which stacked a calendar beside three native time spinners).
 */
export function ExpiryDateTimePicker({
  value,
  onChange,
  disabled = false,
}: {
  value: number | null;
  onChange: (ts: number) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = React.useState(false);
  const [openTimePart, setOpenTimePart] = React.useState<"hour" | "minute" | null>(null);
  const [viewMonth, setViewMonth] = React.useState(() => monthStart(Date.now()));
  const rootRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // Escape closes the time-option panel first, then the calendar; the modal stays open.
      e.preventDefault();
      e.stopPropagation();
      if (openTimePart !== null) setOpenTimePart(null);
      else {
        setOpenTimePart(null);
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open, openTimePart]);

  React.useEffect(() => {
    if (disabled) {
      setOpenTimePart(null);
      setOpen(false);
    }
  }, [disabled]);

  React.useEffect(() => {
    if (value === null) setOpenTimePart(null);
  }, [value]);

  const now = Date.now();
  const todayStart = startOfDay(new Date(now));
  const view = new Date(viewMonth);
  const year = view.getFullYear();
  const month = view.getMonth();
  const valueDate = value !== null ? new Date(value) : null;

  const cells = React.useMemo(() => {
    const firstOffset = (new Date(year, month, 1).getDay() + 6) % 7; // Monday first
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    return Array.from({ length: 42 }, (_, i) => {
      const day = i - firstOffset + 1;
      return new Date(year, month, day);
    });
  }, [year, month]);

  function toggle() {
    if (disabled) return;
    if (!open) {
      const basis = value !== null && value > Date.now() ? value : Date.now();
      setViewMonth(monthStart(basis));
    }
    setOpenTimePart(null);
    setOpen((v) => !v);
  }

  function commit(ts: number) {
    onChange(ts);
  }

  function chooseDay(day: Date) {
    if (day.getTime() < todayStart) return;
    const base = value !== null ? new Date(value) : null;
    const next = new Date(day.getFullYear(), day.getMonth(), day.getDate(), base ? base.getHours() : 23, base ? base.getMinutes() : 59, 0, 0);
    setViewMonth(monthStart(next.getTime()));
    setOpenTimePart(null);
    commit(next.getTime());
  }

  function choosePreset(days: number) {
    const d = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
    d.setSeconds(0, 0);
    setViewMonth(monthStart(d.getTime()));
    setOpenTimePart(null);
    commit(d.getTime());
  }

  function chooseTime(hours: number, minutes: number) {
    if (value === null) return;
    const d = new Date(value);
    d.setHours(hours, minutes, 0, 0);
    setOpenTimePart(null);
    commit(d.getTime());
  }

  const selectedHours = valueDate ? valueDate.getHours() : null;
  const selectedMinutes = valueDate ? valueDate.getMinutes() : null;

  return (
    <div className="share-expiry-picker" ref={rootRef}>
      <button
        type="button"
        className={`share-expiry-trigger ${open ? "is-open" : ""} ${value === null ? "is-empty" : ""}`}
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={value !== null ? `公开有效期截止时间：${formatValue(value)}` : "选择公开有效期截止时间"}
        onClick={toggle}
      >
        <CalendarClock size={15} />
        <span className="share-expiry-trigger-value">{value !== null ? formatValue(value) : "选择日期和时间"}</span>
        <ChevronDown size={14} className="share-expiry-trigger-caret" />
      </button>

      {open && (
        <div className="share-expiry-popover" role="dialog" aria-label="选择公开有效期截止时间">
          <div className="share-calendar-head">
            <button
              type="button"
              className="share-calendar-nav"
              aria-label="上个月"
              onClick={() => setViewMonth(new Date(year, month - 1, 1).getTime())}
            >
              <ChevronLeft size={16} />
            </button>
            <strong className="share-calendar-title">
              {year} 年 {month + 1} 月
            </strong>
            <button
              type="button"
              className="share-calendar-nav"
              aria-label="下个月"
              onClick={() => setViewMonth(new Date(year, month + 1, 1).getTime())}
            >
              <ChevronRight size={16} />
            </button>
          </div>

          <div className="share-calendar-presets">
            <span>快捷选择</span>
            {PRESETS.map((preset) => (
              <button
                key={preset.days}
                type="button"
                className="share-preset"
                data-days={preset.days}
                onClick={() => choosePreset(preset.days)}
              >
                {preset.label}
              </button>
            ))}
          </div>

          <div className="share-calendar-weekdays" aria-hidden="true">
            {WEEKDAYS.map((d) => (
              <span key={d}>{d}</span>
            ))}
          </div>
          <div className="share-calendar-grid">
            {cells.map((day) => {
              const ts = day.getTime();
              const outside = day.getMonth() !== month;
              const past = ts < todayStart;
              const today = ts === todayStart;
              const selected = valueDate !== null && startOfDay(valueDate) === ts;
              return (
                <button
                  key={ts}
                  type="button"
                  className={`share-calendar-day ${outside ? "is-outside" : ""} ${today ? "is-today" : ""} ${selected ? "is-selected" : ""}`}
                  disabled={past}
                  aria-label={`${day.getFullYear()} 年 ${day.getMonth() + 1} 月 ${day.getDate()} 日`}
                  aria-pressed={selected}
                  onClick={() => chooseDay(day)}
                >
                  {day.getDate()}
                </button>
              );
            })}
          </div>

          <div className="share-time-row">
            <span className="share-time-label">时间</span>
            <button
              type="button"
              className={`share-time-trigger ${openTimePart === "hour" ? "is-open" : ""}`}
              disabled={value === null}
              aria-label="小时（24 小时制）"
              aria-haspopup="listbox"
              aria-expanded={openTimePart === "hour"}
              onClick={() => setOpenTimePart((part) => (part === "hour" ? null : "hour"))}
            >
              <span>{selectedHours !== null ? pad2(selectedHours) : "--"}</span>
              <ChevronDown size={12} aria-hidden="true" />
            </button>
            <span className="share-time-colon">:</span>
            <button
              type="button"
              className={`share-time-trigger ${openTimePart === "minute" ? "is-open" : ""}`}
              disabled={value === null}
              aria-label="分钟"
              aria-haspopup="listbox"
              aria-expanded={openTimePart === "minute"}
              onClick={() => setOpenTimePart((part) => (part === "minute" ? null : "minute"))}
            >
              <span>{selectedMinutes !== null ? pad2(selectedMinutes) : "--"}</span>
              <ChevronDown size={12} aria-hidden="true" />
            </button>
            <span className="share-time-hint">24 小时制</span>

            {openTimePart !== null && value !== null && (
              <div
                className="share-time-menu"
                role="listbox"
                data-time-part={openTimePart}
                aria-label={openTimePart === "hour" ? "选择小时" : "选择分钟"}
              >
                <div className="share-time-menu-head">
                  <span>{openTimePart === "hour" ? "选择小时" : "选择分钟"}</span>
                  <span>24 小时制</span>
                </div>
                <div className={`share-time-grid ${openTimePart === "hour" ? "is-hours" : "is-minutes"}`}>
                  {(openTimePart === "hour" ? HOURS : MINUTES).map((n) => {
                    const selected = openTimePart === "hour" ? selectedHours === n : selectedMinutes === n;
                    return (
                      <button
                        key={n}
                        type="button"
                        role="option"
                        data-value={pad2(n)}
                        aria-selected={selected}
                        className={`share-time-option ${selected ? "is-selected" : ""}`}
                        onClick={() =>
                          openTimePart === "hour" ? chooseTime(n, selectedMinutes ?? 0) : chooseTime(selectedHours ?? 23, n)
                        }
                      >
                        {pad2(n)}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
