import * as React from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";

export interface SelectOption<T extends string> {
  value: T;
  label: string;
  description?: string;
  disabled?: boolean;
  /** 可选层级缩进，用于页面树等嵌套选项。 */
  indent?: number;
}

export interface SelectProps<T extends string> {
  value: T;
  options: readonly SelectOption<T>[];
  onChange: (value: T) => void;
  disabled?: boolean;
  ariaLabel?: string;
  placeholder?: string;
  className?: string;
  menuClassName?: string;
}

interface MenuPosition {
  top?: number;
  bottom?: number;
  left: number;
  width: number;
  maxHeight: number;
}

/**
 * 全站统一下拉选择器：触发器、菜单与选项全部使用应用自绘组件，
 * 不再混用原生 <select> 弹层。菜单通过 Portal 挂到 body，避免被弹窗或滚动容器裁切。
 */
export function Select<T extends string>({
  value,
  options,
  onChange,
  disabled = false,
  ariaLabel,
  placeholder = "请选择",
  className = "",
  menuClassName = "",
}: SelectProps<T>) {
  const [open, setOpen] = React.useState(false);
  const [activeIndex, setActiveIndex] = React.useState(-1);
  const [position, setPosition] = React.useState<MenuPosition | null>(null);
  const rootRef = React.useRef<HTMLDivElement>(null);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const menuRef = React.useRef<HTMLDivElement>(null);
  const rawId = React.useId().replace(/[:]/g, "");
  const listboxId = `sd-select-menu-${rawId}`;

  const selectedIndex = React.useMemo(
    () => options.findIndex((option) => option.value === value),
    [options, value],
  );
  const selected = selectedIndex >= 0 ? options[selectedIndex] : undefined;

  const optionId = React.useCallback(
    (index: number) => `sd-select-option-${rawId}-${index}`,
    [rawId],
  );

  const firstEnabled = React.useCallback(
    (fromEnd = false) => {
      if (!options.length) return -1;
      if (fromEnd) {
        for (let i = options.length - 1; i >= 0; i--) if (!options[i].disabled) return i;
        return -1;
      }
      for (let i = 0; i < options.length; i++) if (!options[i].disabled) return i;
      return -1;
    },
    [options],
  );

  const nextEnabled = React.useCallback(
    (start: number, delta: number) => {
      if (!options.length) return -1;
      let index = start;
      for (let step = 0; step < options.length; step++) {
        index = (index + delta + options.length) % options.length;
        if (!options[index].disabled) return index;
      }
      return -1;
    },
    [options],
  );

  const updatePosition = React.useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const viewportW = window.innerWidth;
    const viewportH = window.innerHeight;
    const margin = 8;
    const gap = 6;
    const minWidth = Math.min(148, viewportW - margin * 2);
    const width = Math.min(Math.max(rect.width, minWidth), viewportW - margin * 2);
    const left = Math.min(Math.max(margin, rect.left), Math.max(margin, viewportW - margin - width));
    const estimatedHeight = Math.max(40, options.length * 38 + 10);
    const measuredHeight = menuRef.current?.scrollHeight ?? estimatedHeight;
    const needed = Math.min(Math.max(measuredHeight, 40), 320);
    const spaceBelow = Math.max(0, viewportH - rect.bottom - gap - margin);
    const spaceAbove = Math.max(0, rect.top - gap - margin);
    const openUp = spaceBelow < needed && spaceAbove > spaceBelow;
    const available = openUp ? spaceAbove : spaceBelow;
    const maxHeight = Math.max(48, Math.min(320, available));
    setPosition({
      left,
      width,
      maxHeight,
      ...(openUp ? { bottom: viewportH - rect.top + gap } : { top: rect.bottom + gap }),
    });
  }, [options.length]);

  const openMenu = React.useCallback(
    (prefer: "selected" | "first" | "last" = "selected") => {
      if (disabled) return;
      const preferred =
        prefer === "selected" && selectedIndex >= 0 && !options[selectedIndex]?.disabled
          ? selectedIndex
          : firstEnabled(prefer === "last");
      setActiveIndex(preferred);
      updatePosition();
      setOpen(true);
    },
    [disabled, firstEnabled, options, selectedIndex, updatePosition],
  );

  const closeMenu = React.useCallback((restoreFocus = false) => {
    setOpen(false);
    if (restoreFocus) triggerRef.current?.focus();
  }, []);

  React.useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (rootRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onViewportChange = (event: Event) => {
      if (event.type === "scroll" && menuRef.current?.contains(event.target as Node)) return;
      updatePosition();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onViewportChange);
    window.addEventListener("scroll", onViewportChange, true);
    return () => {
      document.removeEventListener("mousedown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onViewportChange);
      window.removeEventListener("scroll", onViewportChange, true);
    };
  }, [open, updatePosition]);

  React.useLayoutEffect(() => {
    if (open) updatePosition();
  }, [open, options.length, updatePosition]);

  React.useEffect(() => {
    if (!open) return;
    const active = triggerRef.current?.ownerDocument.getElementById(optionId(activeIndex));
    active?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, open, optionId]);

  React.useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  function selectOption(option: SelectOption<T>) {
    if (option.disabled) return;
    onChange(option.value);
    closeMenu(true);
  }

  function handleTriggerKeyDown(event: React.KeyboardEvent<HTMLButtonElement>) {
    if (disabled) return;
    if (!open) {
      if (event.key === "ArrowDown" || event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        openMenu(selectedIndex >= 0 ? "selected" : "first");
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        openMenu(selectedIndex >= 0 ? "selected" : "last");
      }
      return;
    }

    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        setActiveIndex((current) => nextEnabled(current < 0 ? -1 : current, 1));
        break;
      case "ArrowUp":
        event.preventDefault();
        setActiveIndex((current) => nextEnabled(current < 0 ? 0 : current, -1));
        break;
      case "Home":
        event.preventDefault();
        setActiveIndex(firstEnabled(false));
        break;
      case "End":
        event.preventDefault();
        setActiveIndex(firstEnabled(true));
        break;
      case "Enter":
      case " ":
        event.preventDefault();
        if (activeIndex >= 0 && options[activeIndex]) selectOption(options[activeIndex]);
        break;
      case "Escape":
        event.preventDefault();
        event.stopPropagation();
        closeMenu(true);
        break;
      case "Tab":
        setOpen(false);
        break;
      default:
        break;
    }
  }

  return (
    <div
      ref={rootRef}
      className={`sd-select ${open ? "is-open" : ""} ${disabled ? "is-disabled" : ""} ${className}`.trim()}
      data-open={open ? "true" : "false"}
    >
      <button
        ref={triggerRef}
        type="button"
        className="sd-select-trigger"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-label={ariaLabel}
        aria-activedescendant={open && activeIndex >= 0 ? optionId(activeIndex) : undefined}
        disabled={disabled}
        onClick={() => (open ? setOpen(false) : openMenu(selectedIndex >= 0 ? "selected" : "first"))}
        onKeyDown={handleTriggerKeyDown}
      >
        <span className={`sd-select-value ${selected ? "" : "is-placeholder"}`.trim()}>{selected?.label ?? placeholder}</span>
        <ChevronDown size={15} className="sd-select-caret" aria-hidden="true" />
      </button>

      {open &&
        position &&
        createPortal(
          <div
            ref={menuRef}
            id={listboxId}
            role="listbox"
            aria-label={ariaLabel}
            aria-activedescendant={activeIndex >= 0 ? optionId(activeIndex) : undefined}
            className={`sd-select-menu ${menuClassName}`.trim()}
            style={{
              left: position.left,
              width: position.width,
              maxHeight: position.maxHeight,
              ...(position.top !== undefined ? { top: position.top } : {}),
              ...(position.bottom !== undefined ? { bottom: position.bottom } : {}),
            }}
          >
            {options.map((option, index) => {
              const isSelected = option.value === value;
              const isActive = index === activeIndex;
              return (
                <button
                  key={option.value}
                  id={optionId(index)}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  aria-disabled={option.disabled || undefined}
                  tabIndex={-1}
                  className={`sd-select-option ${isSelected ? "is-selected" : ""} ${isActive ? "is-active" : ""}`.trim()}
                  disabled={option.disabled}
                  style={option.indent ? { paddingLeft: `${10 + option.indent * 14}px` } : undefined}
                  onMouseEnter={() => !option.disabled && setActiveIndex(index)}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => selectOption(option)}
                >
                  <span className="sd-select-option-mark" aria-hidden="true">
                    {isSelected && <Check size={14} strokeWidth={2.8} />}
                  </span>
                  <span className="sd-select-option-copy">
                    <span className="sd-select-option-label">{option.label}</span>
                    {option.description && <span className="sd-select-option-desc">{option.description}</span>}
                  </span>
                </button>
              );
            })}
          </div>,
          document.body,
        )}
    </div>
  );
}
