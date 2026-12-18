import { ArrowCounterClockwise, Check, Palette, X } from '@phosphor-icons/react';
import { useEffect, useRef, useState } from 'react';
import { useApp } from '../context/AppContext';
import {
  DEFAULT_THEME_COLOR,
  normalizeHexColor,
  THEME_PRESETS,
} from '../lib/theme';

export function ThemeColorPicker() {
  const { publicConfig, userThemeColor, activeThemeColor, setUserThemeColor } = useApp();
  const [open, setOpen] = useState(false);
  const [hexDraft, setHexDraft] = useState(activeThemeColor);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setHexDraft(activeThemeColor);
  }, [activeThemeColor]);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, []);

  const siteDefault = normalizeHexColor(publicConfig.site.theme_color) ?? DEFAULT_THEME_COLOR;

  const handleHexChange = (val: string) => {
    setHexDraft(val);
    const valid = normalizeHexColor(val);
    if (valid) {
      setUserThemeColor(valid);
    }
  };

  return (
    <div ref={panelRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label="自定义主题色"
        aria-expanded={open}
        title="自定义主题色"
        className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#E5E7EB] bg-white px-2 text-xs font-medium text-[#4B5563] transition-colors hover:border-[#D1D5DB] hover:bg-[#FAFAFA] hover:text-[#111827]"
      >
        <Palette size={15} aria-hidden="true" />
        <span
          className="h-3 w-3 rounded-full border border-black/10"
          style={{ backgroundColor: activeThemeColor }}
          aria-hidden="true"
        />
      </button>

      {open && (
        <div className="absolute right-0 mt-2 w-72 rounded-xl border border-[#E5E7EB] bg-white p-4 shadow-lg">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <p className="text-xs font-semibold text-[#111827]">自定义主题色</p>
              <p className="mt-0.5 text-[11px] text-[#6B7280]">仅保存在当前浏览器，即时生效</p>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="关闭主题色面板"
              className="text-[#9CA3AF] hover:text-[#4B5563]"
            >
              <X size={14} />
            </button>
          </div>

          {/* Preset Swatches */}
          <div className="mb-3.5 grid grid-cols-6 gap-2">
            {THEME_PRESETS.map((preset) => {
              const selected = activeThemeColor.toUpperCase() === preset.hex.toUpperCase();
              return (
                <button
                  key={preset.hex}
                  type="button"
                  title={`${preset.name} (${preset.hex})`}
                  aria-label={`选择预设主题色 ${preset.name}`}
                  onClick={() => setUserThemeColor(preset.hex)}
                  className={`flex h-8 w-8 items-center justify-center rounded-full border transition-transform hover:scale-105 ${
                    selected ? 'border-[#111827] ring-2 ring-[#111827]/20' : 'border-black/10'
                  }`}
                  style={{ backgroundColor: preset.hex }}
                >
                  {selected && <Check size={14} weight="bold" className="text-white" aria-hidden="true" />}
                </button>
              );
            })}
          </div>

          {/* Custom Color Picker + HEX Input */}
          <div className="flex items-center gap-2">
            <label className="relative flex h-9 w-11 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-lg border border-[#E5E7EB]">
              <input
                type="color"
                aria-label="拾取自定义主题色"
                value={activeThemeColor}
                onChange={(e) => setUserThemeColor(e.target.value)}
                className="h-12 w-14 cursor-pointer border-0 bg-transparent p-0"
              />
            </label>
            <input
              type="text"
              aria-label="十六进制主题色"
              value={hexDraft}
              onChange={(e) => handleHexChange(e.target.value)}
              placeholder="#F26BAA"
              maxLength={7}
              className="w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1.5 font-mono text-xs text-[#111827] uppercase focus:border-brand focus:outline-none"
            />
          </div>

          {/* Reset to Site Default */}
          <div className="mt-3.5 flex items-center justify-between border-t border-[#F3F4F6] pt-3 text-[11px]">
            <span className="text-[#6B7280]">
              网站默认：<code className="font-mono text-[#374151]">{siteDefault}</code>
            </span>
            {userThemeColor && (
              <button
                type="button"
                onClick={() => setUserThemeColor(null)}
                className="inline-flex items-center gap-1 font-medium text-brand hover:text-brand-hover"
              >
                <ArrowCounterClockwise size={12} aria-hidden="true" />
                <span>恢复默认</span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
